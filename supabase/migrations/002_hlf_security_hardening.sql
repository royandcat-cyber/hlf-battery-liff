-- 合力發電池 LINE LIFF 進銷存系統｜純資安止血升級遷移檔
-- 002_hlf_security_hardening.sql
-- 嚴格遵守零破壞原則：絕不清除或刪除任何既有業務資料，僅執行 RLS 強制鎖死與不可竄改保護

-- ============================================================
-- 1. 全部 8 張業務表 + 2 張稽核/審核表強制開啟 ENABLE + FORCE ROW LEVEL SECURITY
--    並封鎖 anon / authenticated / public 任何直接讀寫權限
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

-- ============================================================
-- 2. hlf_inventory_logs 與 hlf_security_audit_logs 雙表 Append-Only 保護
--    資料庫層級只准新增，嚴禁 UPDATE 與 DELETE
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

revoke all on function public.hlf_prevent_inventory_log_mutation() from public, anon, authenticated;
grant execute on function public.hlf_prevent_inventory_log_mutation() to service_role;

create or replace function public.hlf_prevent_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'hlf_security_audit_logs 為不可竄改資安稽核紀錄，嚴禁執行 % 操作', tg_op
    using errcode = '42501';
end;
$$;

revoke all on function public.hlf_prevent_audit_log_mutation() from public, anon, authenticated;
grant execute on function public.hlf_prevent_audit_log_mutation() to service_role;

do $$
begin
  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    where c.relname = 'hlf_inventory_logs'
      and t.tgname = 'trg_hlf_inventory_logs_immutable'
      and not t.tgisinternal
  ) then
    create trigger trg_hlf_inventory_logs_immutable
      before update or delete on public.hlf_inventory_logs
      for each row
      execute function public.hlf_prevent_inventory_log_mutation();
  end if;

  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    where c.relname = 'hlf_security_audit_logs'
      and t.tgname = 'trg_hlf_security_audit_logs_immutable'
      and not t.tgisinternal
  ) then
    create trigger trg_hlf_security_audit_logs_immutable
      before update or delete on public.hlf_security_audit_logs
      for each row
      execute function public.hlf_prevent_audit_log_mutation();
  end if;

  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    where c.relname = 'hlf_inventory_logs'
      and t.tgname = 'trg_hlf_inventory_logs_immutable_stmt'
      and not t.tgisinternal
  ) then
    create trigger trg_hlf_inventory_logs_immutable_stmt
      before update or delete on public.hlf_inventory_logs
      for each statement
      execute function public.hlf_prevent_inventory_log_mutation();
  end if;

  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    where c.relname = 'hlf_security_audit_logs'
      and t.tgname = 'trg_hlf_security_audit_logs_immutable_stmt'
      and not t.tgisinternal
  ) then
    create trigger trg_hlf_security_audit_logs_immutable_stmt
      before update or delete on public.hlf_security_audit_logs
      for each statement
      execute function public.hlf_prevent_audit_log_mutation();
  end if;
end $$;
