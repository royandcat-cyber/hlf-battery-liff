-- 合力發電池 LINE LIFF 進銷存系統｜pg_cron 定時低庫存與補電巡檢排程
-- 002_pg_cron_low_stock_scheduler.sql

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 產生資料庫內部排程驗證密鑰（僅存於已鎖死 RLS 的 hlf_settings，前端與 anon 皆不可讀）
insert into public.hlf_settings (key, value, updated_at)
values (
  'cron_internal_token',
  jsonb_build_object('token', encode(gen_random_bytes(32), 'hex')),
  now()
)
on conflict (key) do nothing;

create or replace function public.hlf_trigger_daily_stock_cron()
returns void
language plpgsql
security definer
set search_path = public, net
as $$
declare
  v_token text;
begin
  select value ->> 'token' into v_token
  from public.hlf_settings
  where key = 'cron_internal_token';

  if v_token is null or v_token = '' then
    raise exception '缺少 cron_internal_token 設定，無法發起巡檢排程';
  end if;

  perform net.http_post(
    url := 'https://srewaplmqapyakbxqcvd.supabase.co/functions/v1/hlf-cron-scheduler',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_token
    ),
    body := jsonb_build_object('source', 'pg_cron', 'triggered_at', now())
  );
end;
$$;

revoke all on function public.hlf_trigger_daily_stock_cron() from public, anon, authenticated;
grant execute on function public.hlf_trigger_daily_stock_cron() to service_role;

-- 註冊每日台灣時間 09:00（UTC 01:00）定時巡檢任務（先移除同名舊排程避免重複）
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'hlf_daily_low_stock_alert'
  limit 1;

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'hlf_daily_low_stock_alert',
    '0 1 * * *',
    $cron$SELECT public.hlf_trigger_daily_stock_cron();$cron$
  );
end $$;
