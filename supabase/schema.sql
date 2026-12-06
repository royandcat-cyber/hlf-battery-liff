-- 合力發電池 LINE LIFF 進銷存系統完整資料庫結構 (Supabase / Postgres 17)
-- 獨立命名空間：hlf_*

create table if not exists public.hlf_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  contact_name text not null default '',
  phone text not null default '',
  note text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.hlf_batteries (
  id uuid primary key default gen_random_uuid(),
  sku_code text not null unique,
  barcode text unique,
  model text not null,
  brand text not null,
  category text not null check (category in ('日規汽車', '歐規汽車', '機車電池', '貨車/商用', '其他')),
  supplier_id uuid references public.hlf_suppliers(id) on delete set null,
  stock integer not null default 0 check (stock >= 0),
  safety_stock integer not null default 5 check (safety_stock >= 0),
  price integer not null default 0 check (price >= 0),
  cost integer not null default 0 check (cost >= 0),
  batch text not null default '',
  age_days integer not null default 0 check (age_days >= 0),
  needs_charge boolean not null default false,
  last_recharged_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_hlf_batteries_category on public.hlf_batteries(category) where is_active = true;
create index if not exists idx_hlf_batteries_supplier on public.hlf_batteries(supplier_id);
create index if not exists idx_hlf_batteries_low_stock on public.hlf_batteries(stock, safety_stock) where is_active = true;

create table if not exists public.hlf_inventory_logs (
  id uuid primary key default gen_random_uuid(),
  battery_id uuid references public.hlf_batteries(id) on delete set null,
  model text not null,
  brand text not null default '',
  log_type text not null check (log_type in ('sales', 'purchase', 'adjust', 'recycle', 'recycle_settlement')),
  qty_change integer not null,
  unit_price integer not null default 0,
  unit_cost integer not null default 0,
  amount integer not null default 0,
  profit integer not null default 0,
  note text not null default '',
  operator_name text not null default '王技師',
  operator_role text not null default 'technician',
  created_at timestamptz not null default now()
);

create index if not exists idx_hlf_logs_created_at on public.hlf_inventory_logs(created_at desc);
create index if not exists idx_hlf_logs_type on public.hlf_inventory_logs(log_type);
create index if not exists idx_hlf_logs_battery on public.hlf_inventory_logs(battery_id);

create table if not exists public.hlf_warranties (
  id uuid primary key default gen_random_uuid(),
  warranty_no text not null unique,
  battery_id uuid references public.hlf_batteries(id) on delete set null,
  model text not null,
  brand text not null,
  batch text not null default '',
  customer_name text not null,
  phone text not null default '',
  line_user_id text not null default '',
  qty integer not null default 1 check (qty > 0),
  warranty_months integer not null default 12 check (warranty_months > 0),
  installed_at date not null default current_date,
  expires_at date not null,
  final_amount integer not null default 0,
  has_recycle boolean not null default false,
  recycle_discount integer not null default 0,
  operator_name text not null default '王技師',
  created_at timestamptz not null default now()
);

create index if not exists idx_hlf_warranties_created_at on public.hlf_warranties(created_at desc);
create index if not exists idx_hlf_warranties_customer on public.hlf_warranties(customer_name);

create table if not exists public.hlf_recycle_settlements (
  id uuid primary key default gen_random_uuid(),
  vendor_name text not null,
  qty_car_std integer not null default 0 check (qty_car_std >= 0),
  qty_car_lg integer not null default 0 check (qty_car_lg >= 0),
  qty_moto integer not null default 0 check (qty_moto >= 0),
  total_qty integer not null check (total_qty > 0),
  revenue_amount integer not null default 0 check (revenue_amount >= 0),
  note text not null default '',
  operator_name text not null default '陳店長',
  settled_at timestamptz not null default now()
);

create index if not exists idx_hlf_recycle_settled_at on public.hlf_recycle_settlements(settled_at desc);

create table if not exists public.hlf_staff (
  id uuid primary key default gen_random_uuid(),
  line_user_id text unique,
  display_name text not null,
  line_display_name text not null default '',
  picture_url text not null default '',
  role text not null default 'technician' check (role in ('ceo', 'manager', 'technician', 'partner')),
  title text not null default '門市技師',
  status text not null default 'approved' check (status in ('approved', 'pending', 'rejected')),
  applied_note text not null default '',
  reviewed_by text not null default '',
  reviewed_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_hlf_staff_status on public.hlf_staff(status) where is_active = true;

create table if not exists public.hlf_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.hlf_delivery_receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_no text not null unique,
  customer_name text not null,
  contact_name text not null default '',
  phone text not null default '',
  delivery_address text not null default '',
  tax_id text not null default '',
  payment_method text not null default '月結掛帳' check (payment_method in ('月結掛帳', '貨到收現', '匯款轉帳', '支票')),
  items jsonb not null default '[]'::jsonb,
  total_qty integer not null default 0 check (total_qty > 0),
  total_amount integer not null default 0 check (total_amount >= 0),
  total_profit integer not null default 0,
  checklist jsonb not null default '{}'::jsonb,
  signature_data text not null,
  photo_data text not null default '',
  signed_by text not null default '',
  note text not null default '',
  operator_name text not null default '',
  operator_role text not null default 'technician',
  signed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_hlf_delivery_signed_at on public.hlf_delivery_receipts(signed_at desc);
create index if not exists idx_hlf_delivery_customer on public.hlf_delivery_receipts(customer_name);
create index if not exists idx_hlf_delivery_payment on public.hlf_delivery_receipts(payment_method);

-- 資安與權限審核異常稽核紀錄（僅限後端 service_role 讀寫）
create table if not exists public.hlf_security_audit_logs (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  actor_line_user_id text not null default '',
  actor_name text not null default '',
  target_line_user_id text not null default '',
  target_name text not null default '',
  requested_action text not null default '',
  requested_role text not null default '',
  result text not null check (result in ('allowed', 'blocked', 'error')),
  reason text not null default '',
  raw_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_hlf_sec_audit_created_at on public.hlf_security_audit_logs(created_at desc);
create index if not exists idx_hlf_sec_audit_event_type on public.hlf_security_audit_logs(event_type);
create index if not exists idx_hlf_sec_audit_actor on public.hlf_security_audit_logs(actor_line_user_id);

alter table public.hlf_security_audit_logs enable row level security;
alter table public.hlf_security_audit_logs force row level security;
revoke all on public.hlf_security_audit_logs from anon, authenticated, public;
grant all on public.hlf_security_audit_logs to service_role;

-- 補充：全表強制 RLS、hlf_inventory_logs 不可竄改防線、個資合規欄位、舊電池防重複綁定與單一交易 RPC
-- 完整遷移腳本請見 supabase/migrations/001_security_rls_and_transactions.sql 與 002_pg_cron_low_stock_scheduler.sql
