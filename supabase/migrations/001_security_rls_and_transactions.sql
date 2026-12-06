-- 合力發電池 LINE LIFF 進銷存系統｜資安與交易完整性升級遷移檔
-- 001_security_rls_and_transactions.sql
-- 原則：零破壞遷移，不刪除任何既有資料表、欄位與業務資料，只做安全補強與欄位擴充

-- ============================================================
-- 1. 欄位補齊（台灣個資法合規、經手人/車主分離、舊電池防重複綁定、合作廠商隔離）
-- ============================================================

alter table public.hlf_warranties
  add column if not exists operator_line_user_id text not null default '',
  add column if not exists customer_line_user_id text not null default '',
  add column if not exists privacy_notice_ack boolean not null default true,
  add column if not exists recycle_qty integer not null default 0 check (recycle_qty >= 0),
  add column if not exists old_battery_serial text not null default '';

create unique index if not exists idx_hlf_warranties_old_battery_serial_uniq
  on public.hlf_warranties (upper(old_battery_serial))
  where old_battery_serial <> '';

alter table public.hlf_delivery_receipts
  add column if not exists partner_line_user_id text not null default '';

alter table public.hlf_staff
  add column if not exists partner_company_name text not null default '';

create index if not exists idx_hlf_delivery_partner_uid on public.hlf_delivery_receipts(partner_line_user_id);

-- ============================================================
-- 2. 新增異常熔斷審核待辦表（折抵異常 / 舊電池重複綁定 / B2B低於成本 / 盲盤>3% / 進價>5%）
-- ============================================================

create table if not exists public.hlf_approval_requests (
  id uuid primary key default gen_random_uuid(),
  request_type text not null check (request_type in (
    'recycle_discount_anomaly',
    'recycle_duplicate_serial',
    'b2b_below_cost',
    'blind_count_variance',
    'purchase_cost_surge'
  )),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  summary text not null,
  reason text not null default '',
  payload jsonb not null default '{}'::jsonb,
  requested_by_line_id text not null default '',
  requested_by_name text not null default '',
  requested_by_role text not null default '',
  reviewed_by text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- 若表已存在且曾有舊版 check constraint，安全更新 constraint 以涵蓋 recycle_duplicate_serial
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.hlf_approval_requests'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%request_type%'
  loop
    execute format('alter table public.hlf_approval_requests drop constraint %I;', c_name);
  end loop;
  alter table public.hlf_approval_requests
    add constraint hlf_approval_requests_request_type_check
    check (request_type in (
      'recycle_discount_anomaly',
      'recycle_duplicate_serial',
      'b2b_below_cost',
      'blind_count_variance',
      'purchase_cost_surge'
    ));
end $$;

create index if not exists idx_hlf_approval_req_status on public.hlf_approval_requests(status, created_at desc);

-- ============================================================
-- 3. 全表強制啟用 ENABLE + FORCE ROW LEVEL SECURITY（封鎖前端匿名直連）
-- ============================================================

do $$
declare
  t text;
  tables text[] := array[
    'hlf_suppliers',
    'hlf_batteries',
    'hlf_inventory_logs',
    'hlf_warranties',
    'hlf_recycle_settlements',
    'hlf_staff',
    'hlf_settings',
    'hlf_delivery_receipts',
    'hlf_security_audit_logs',
    'hlf_approval_requests'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('alter table public.%I force row level security;', t);
    execute format('revoke all on public.%I from anon, authenticated, public;', t);
    execute format('grant all on public.%I to service_role;', t);
  end loop;
end $$;

-- 移除任何殘留的寬鬆 anon/authenticated 政策（僅限 hlf_* 資料表，確保零公開直連漏洞）
do $$
declare
  pol record;
begin
  for pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename like 'hlf_%'
  loop
    execute format('drop policy if exists %I on %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  end loop;
end $$;

-- ============================================================
-- 4. hlf_inventory_logs 不可竄改防線（Append-Only：禁止 UPDATE 與 DELETE）
-- ============================================================

create or replace function public.hlf_prevent_inventory_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'hlf_inventory_logs 為不可竄改稽核紀錄，嚴禁執行 % 操作', tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_hlf_inventory_logs_immutable on public.hlf_inventory_logs;
create trigger trg_hlf_inventory_logs_immutable
  before update or delete on public.hlf_inventory_logs
  for each row
  execute function public.hlf_prevent_inventory_log_mutation();

-- ============================================================
-- 5. 清除設定表內過期 Railway n8n 網址（保留 liffId / storeName / lineNotifyTargetId）
-- ============================================================

update public.hlf_settings
set value = value - 'n8nWebhookUrl',
    updated_at = now()
where key = 'store_config'
  and value ? 'n8nWebhookUrl';

-- ============================================================
-- 6. 銷貨單一資料庫交易 RPC（扣庫存 + 寫異動 + 舊電池防重複綁定 + 累加暫存 + 核發防偽電子保固卡）
-- ============================================================

drop function if exists public.hlf_execute_sale_tx(
  uuid, integer, integer, text, integer, integer, text, text, integer, text, text, text, text, boolean, text
);

create or replace function public.hlf_execute_sale_tx(
  p_battery_id uuid,
  p_qty integer,
  p_unit_price integer,
  p_recycle_type text,
  p_recycle_qty integer,
  p_recycle_discount integer,
  p_customer_name text,
  p_phone text,
  p_warranty_months integer,
  p_warranty_no text,
  p_operator_name text,
  p_operator_role text,
  p_operator_line_user_id text,
  p_privacy_notice_ack boolean default true,
  p_note text default '',
  p_old_battery_serial text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bat public.hlf_batteries%rowtype;
  v_new_stock integer;
  v_gross_amount integer;
  v_final_amount integer;
  v_profit integer;
  v_installed_at date := (now() at time zone 'Asia/Taipei')::date;
  v_expires_at date;
  v_log public.hlf_inventory_logs%rowtype;
  v_warranty public.hlf_warranties%rowtype;
  v_recycle_pending jsonb;
  v_cur_type_qty integer;
  v_cur_total integer;
  v_clean_serial text := upper(trim(coalesce(p_old_battery_serial, '')));
  v_final_warranty_no text;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception '出貨數量必須大於 0';
  end if;

  if p_recycle_qty is null or p_recycle_qty < 0 or p_recycle_qty > p_qty then
    raise exception '實際回收舊電池顆數不可小於 0 或超過本次出貨顆數';
  end if;

  if p_recycle_discount is null or p_recycle_discount < 0 then
    raise exception '舊電池折抵金額不可為負數';
  end if;

  if not coalesce(p_privacy_notice_ack, false) then
    raise exception '開立電子保固卡前須先確認台灣個資法告知聲明';
  end if;

  if v_clean_serial <> '' then
    if exists (
      select 1
      from public.hlf_warranties
      where upper(old_battery_serial) = v_clean_serial
    ) then
      raise exception 'DUPLICATE_OLD_BATTERY_SERIAL: 舊電池識別碼 % 已綁定過折抵，嚴禁重複折抵', v_clean_serial;
    end if;
  end if;

  -- 鎖定電池庫存列防止併發超賣
  select * into v_bat
  from public.hlf_batteries
  where id = p_battery_id and is_active = true
  for update;

  if not found then
    raise exception '找不到指定電池品項或已下架';
  end if;

  if v_bat.stock < p_qty then
    raise exception '庫存不足（目前庫存 % 顆，欲出貨 % 顆）', v_bat.stock, p_qty;
  end if;

  v_new_stock := v_bat.stock - p_qty;
  v_gross_amount := greatest(coalesce(p_unit_price, v_bat.price), 0) * p_qty;
  v_final_amount := greatest(v_gross_amount - p_recycle_discount, 0);
  v_profit := v_final_amount - (v_bat.cost * p_qty);
  v_expires_at := (v_installed_at + make_interval(months => greatest(coalesce(p_warranty_months, 12), 1)))::date;

  -- 後端核發唯一防偽保固單號（優先採用後端產生值）
  v_final_warranty_no := coalesce(
    nullif(trim(p_warranty_no), ''),
    'HLF-' || to_char(v_installed_at, 'YYYYMMDD') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6))
  );

  -- 1. 扣減庫存
  update public.hlf_batteries
  set stock = v_new_stock,
      updated_at = now()
  where id = v_bat.id
  returning * into v_bat;

  -- 2. 寫入不可竄改異動紀錄
  insert into public.hlf_inventory_logs (
    battery_id, model, brand, log_type, qty_change,
    unit_price, unit_cost, amount, profit, note,
    operator_name, operator_role
  ) values (
    v_bat.id, v_bat.model, v_bat.brand, 'sales', -p_qty,
    greatest(coalesce(p_unit_price, v_bat.price), 0), v_bat.cost,
    v_final_amount, v_profit, coalesce(p_note, ''),
    coalesce(nullif(p_operator_name, ''), '門市人員'),
    coalesce(nullif(p_operator_role, ''), 'technician')
  ) returning * into v_log;

  -- 3. 若有實際回收舊電池，原子更新 recycle_pending
  select value into v_recycle_pending
  from public.hlf_settings
  where key = 'recycle_pending'
  for update;

  if v_recycle_pending is null then
    v_recycle_pending := jsonb_build_object('car_std', 0, 'car_lg', 0, 'moto', 0, 'total', 0);
  end if;

  if p_recycle_qty > 0 and p_recycle_type in ('car_std', 'car_lg', 'moto') then
    v_cur_type_qty := coalesce((v_recycle_pending ->> p_recycle_type)::integer, 0) + p_recycle_qty;
    v_cur_total := coalesce((v_recycle_pending ->> 'total')::integer, 0) + p_recycle_qty;
    v_recycle_pending := jsonb_set(
      jsonb_set(v_recycle_pending, array[p_recycle_type], to_jsonb(v_cur_type_qty)),
      array['total'],
      to_jsonb(v_cur_total)
    );

    insert into public.hlf_settings (key, value, updated_at)
    values ('recycle_pending', v_recycle_pending, now())
    on conflict (key) do update
      set value = excluded.value,
          updated_at = now();
  end if;

  -- 4. 開立防偽電子保固卡（區分經手人與車主 LINE ID，留空給車主綁定）
  insert into public.hlf_warranties (
    warranty_no, battery_id, model, brand, batch,
    customer_name, phone, line_user_id,
    operator_line_user_id, customer_line_user_id,
    privacy_notice_ack, qty, warranty_months,
    installed_at, expires_at, final_amount,
    has_recycle, recycle_qty, recycle_discount, old_battery_serial, operator_name
  ) values (
    v_final_warranty_no, v_bat.id, v_bat.model, v_bat.brand, v_bat.batch,
    coalesce(nullif(trim(p_customer_name), ''), '現場車主'),
    coalesce(trim(p_phone), ''),
    '',
    coalesce(p_operator_line_user_id, ''),
    '',
    true, p_qty, greatest(coalesce(p_warranty_months, 12), 1),
    v_installed_at, v_expires_at, v_final_amount,
    (p_recycle_qty > 0), p_recycle_qty, p_recycle_discount, v_clean_serial,
    coalesce(nullif(p_operator_name, ''), '門市人員')
  ) returning * into v_warranty;

  return jsonb_build_object(
    'battery', to_jsonb(v_bat),
    'log', to_jsonb(v_log),
    'warranty', to_jsonb(v_warranty),
    'recycle_pending', v_recycle_pending,
    'low_stock_alert', (v_bat.stock <= v_bat.safety_stock)
  );
end;
$$;

revoke all on function public.hlf_execute_sale_tx(
  uuid, integer, integer, text, integer, integer, text, text, integer, text, text, text, text, boolean, text, text
) from public, anon, authenticated;

grant execute on function public.hlf_execute_sale_tx(
  uuid, integer, integer, text, integer, integer, text, text, integer, text, text, text, text, boolean, text, text
) to service_role;
