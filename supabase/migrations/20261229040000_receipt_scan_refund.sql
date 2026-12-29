-- 收據辨識失敗時退回次數（SPEC 11.1）
-- 扣次數時產生一張只用一次的票，退回時要帶這張票，只能退回剛剛扣的那一次。
-- 票只在 Edge Function 裡用，不會傳給前端。

create table public.receipt_scan_tickets (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.persons (id) on delete cascade,
  day date not null
);

alter table public.receipt_scan_tickets enable row level security;
revoke all on table public.receipt_scan_tickets from anon, authenticated;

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
  ticket uuid;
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

  -- 前一天以前的票已經用不到了
  delete from public.receipt_scan_tickets where day < today;
  insert into public.receipt_scan_tickets (person_id, day) values (me, today)
    returning id into ticket;

  return jsonb_build_object('allowed', true, 'remaining', max_scans - used, 'limit', max_scans,
    'items', settings->'receipt_items', 'ticket', ticket);
end
$$;

/** 退回一次：票要是自己今天的，用過就刪掉。回傳退回後剩幾次，票無效時回 null */
create function public.refund_receipt_scan(p_ticket uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  today date := (now() at time zone 'Asia/Taipei')::date;
  max_scans int := (public._receipt_settings()->>'receipt_daily_limit')::int;
  used int;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  delete from public.receipt_scan_tickets
    where id = p_ticket and person_id = me and day = today;
  if not found then
    return null;
  end if;
  update public.receipt_scans set count = greatest(count - 1, 0)
    where person_id = me and day = today
    returning count into used;
  return greatest(max_scans - coalesce(used, 0), 0);
end
$$;

revoke execute on function public.take_receipt_scan(int) from public, anon;
revoke execute on function public.refund_receipt_scan(uuid) from public, anon;
grant execute on function public.take_receipt_scan(int) to authenticated;
grant execute on function public.refund_receipt_scan(uuid) to authenticated;
