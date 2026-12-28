-- 整個 app 的設定，由管理後台修改（SPEC 3.4.1、11.1）
-- receipt_items：收據辨識要不要讀明細；receipt_daily_limit：每人每天可以掃描幾次

create table public.app_settings (
  key text primary key check (key in ('receipt_items', 'receipt_daily_limit')),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

alter table public.app_settings enable row level security;
-- 沒有 policy，也不給權限：只能透過下面的函式讀寫
revoke all on table public.app_settings from anon, authenticated;

insert into public.app_settings (key, value) values
  ('receipt_items', 'true'),
  ('receipt_daily_limit', '50');

create function public._receipt_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'receipt_items', coalesce((select (value)::text::boolean from public.app_settings where key = 'receipt_items'), true),
    'receipt_daily_limit', coalesce((select (value)::text::int from public.app_settings where key = 'receipt_daily_limit'), 50)
  )
$$;
revoke execute on function public._receipt_settings() from public, anon, authenticated;

/** 管理後台「設定」分頁：目前的設定，加上今天全部掃描的次數和人數 */
create function public.admin_get_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Taipei')::date;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = 'P0001';
  end if;
  return public._receipt_settings() || jsonb_build_object(
    'scans_today', coalesce((select sum(count) from public.receipt_scans where day = today), 0),
    'scanners_today', (select count(*) from public.receipt_scans where day = today and count > 0)
  );
end
$$;

create function public.admin_set_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = 'P0001';
  end if;
  if p_key = 'receipt_items' then
    if jsonb_typeof(p_value) <> 'boolean' then
      raise exception 'invalid_value' using errcode = 'P0001';
    end if;
  elsif p_key = 'receipt_daily_limit' then
    if jsonb_typeof(p_value) <> 'number' or (p_value)::text !~ '^\d+$'
       or (p_value)::text::int not between 1 and 100 then
      raise exception 'invalid_value' using errcode = 'P0001';
    end if;
  else
    raise exception 'invalid_key' using errcode = 'P0001';
  end if;

  insert into public.app_settings (key, value, updated_at, updated_by)
  values (p_key, p_value, now(), auth.uid())
  on conflict (key) do update
    set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end
$$;

/**
 * 掃描前先扣一次，上限照管理後台的設定。回傳 { allowed, remaining, limit, items }。
 * p_limit 是舊版 Edge Function 傳的值，現在不用了，只為了相容保留。
 */
create or replace function public.take_receipt_scan(p_limit int default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  today date := (now() at time zone 'Asia/Taipei')::date;
  settings jsonb := public._receipt_settings();
  max_scans int := (settings->>'receipt_daily_limit')::int;
  used int;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;

  insert into public.receipt_scans (person_id, day, count)
  values (me, today, 1)
  on conflict (person_id, day) do update
    set count = public.receipt_scans.count + 1
    where public.receipt_scans.count < max_scans
  returning count into used;

  if used is null then
    return jsonb_build_object('allowed', false, 'remaining', 0, 'limit', max_scans,
      'items', settings->'receipt_items');
  end if;
  return jsonb_build_object('allowed', true, 'remaining', max_scans - used, 'limit', max_scans,
    'items', settings->'receipt_items');
end
$$;

revoke execute on function public.admin_get_settings() from public, anon;
revoke execute on function public.admin_set_setting(text, jsonb) from public, anon;
grant execute on function public.admin_get_settings() to authenticated;
grant execute on function public.admin_set_setting(text, jsonb) to authenticated;
