-- 收據辨識的每人每天次數（SPEC 11.1）
-- 只記次數，不存照片也不存辨識結果。

create table public.receipt_scans (
  person_id uuid not null references public.persons (id) on delete cascade,
  day date not null,
  count int not null default 0 check (count >= 0),
  primary key (person_id, day)
);

alter table public.receipt_scans enable row level security;
-- 沒有任何 policy，也不給 anon、authenticated 權限：只能透過下面的函式改
revoke all on table public.receipt_scans from anon, authenticated;

/**
 * 掃描前先扣一次。回傳 { allowed, remaining, limit }；
 * 用完時 allowed = false，不會再加次數。日期以台灣時間計算。
 */
create function public.take_receipt_scan(p_limit int default 8)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  today date := (now() at time zone 'Asia/Taipei')::date;
  used int;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'invalid_limit' using errcode = 'P0001';
  end if;

  insert into public.receipt_scans (person_id, day, count)
  values (me, today, 1)
  on conflict (person_id, day) do update
    set count = public.receipt_scans.count + 1
    where public.receipt_scans.count < p_limit
  returning count into used;

  if used is null then
    return jsonb_build_object('allowed', false, 'remaining', 0, 'limit', p_limit);
  end if;
  return jsonb_build_object('allowed', true, 'remaining', p_limit - used, 'limit', p_limit);
end
$$;

revoke execute on function public.take_receipt_scan(int) from public, anon;
grant execute on function public.take_receipt_scan(int) to authenticated;
