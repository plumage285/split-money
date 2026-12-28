-- 退款（SPEC 5.6.1）：店家把錢退給某個人，記在原本的帳款上。
-- 退款依原本的分攤比例扣回每個人的份額；收到退款的人手上多了這筆錢。
-- 扣回的份額不另外儲存，伺服器和手機用同一個算法即時計算，帳款修改後也會一致。

create table public.expense_refunds (
  id uuid primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  expense_id uuid not null references public.expenses (id) on delete cascade,
  received_by_person_id uuid not null references public.persons (id),
  -- 帳款原幣的金額；amount 是換算成結算幣別的整數
  amount_original numeric(14, 2) not null check (amount_original > 0),
  amount int not null check (amount > 0),
  occurred_at timestamptz not null,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references public.persons (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index expense_refunds_group_idx on public.expense_refunds (group_id, updated_at);
create index expense_refunds_expense_idx on public.expense_refunds (expense_id);

create trigger expense_refunds_touch before update on public.expense_refunds
  for each row execute function public.touch_updated_at();

alter table public.expense_refunds enable row level security;
create policy "members read refunds" on public.expense_refunds for select to authenticated
  using (public.is_group_member(group_id));
grant select on public.expense_refunds to authenticated;

alter publication supabase_realtime add table public.expense_refunds;

-- 帳款的退款總額（不含已刪除的退款）
create function public._refunded(p_expense_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0) from public.expense_refunds
  where expense_id = p_expense_id and deleted_at is null
$$;

-- 帳款金額不能改到比已退的金額還少
create function public._check_refund_total()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deleted_at is null and new.amount < public._refunded(new.id) then
    raise exception 'refund_exceeds' using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger expenses_refund_total before update of amount on public.expenses
  for each row execute function public._check_refund_total();

-- 每個人從退款扣回的份額。
-- 每筆帳款：退款總額依分攤比例分配，先取整數，剩下的 1 元依餘數大到小、再依 person_id 分給前面的人
-- （和 src/domain/refunds.ts 的 allocateRefund 相同）
create function public._refund_shares(p_group_id uuid)
returns table (person_id uuid, amount bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with refunded as (
    select r.expense_id, sum(r.amount)::bigint as total
    from public.expense_refunds r
    join public.expenses e on e.id = r.expense_id
    where r.group_id = p_group_id and r.deleted_at is null and e.deleted_at is null
    group by r.expense_id
  ),
  parts as (
    select s.expense_id, s.person_id, f.total,
      (f.total * s.share) / e.amount as base,
      (f.total * s.share) % e.amount as rem
    from refunded f
    join public.expenses e on e.id = f.expense_id
    join public.expense_splits s on s.expense_id = f.expense_id and s.share > 0
  ),
  ranked as (
    select *,
      row_number() over (partition by expense_id order by rem desc, person_id) as rn,
      total - sum(base) over (partition by expense_id) as leftover
    from parts
  )
  select person_id, sum(base + case when rn <= leftover then 1 else 0 end)::bigint
  from ranked group by person_id
$$;

-- 淨額（SPEC 6.3）加上退款：份額扣回的部分加回來，收到退款的人減掉
create or replace function public._member_balance(p_group_id uuid, p_person_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(amount) from public.expenses
      where group_id = p_group_id and payer_person_id = p_person_id and deleted_at is null), 0)
    - coalesce((select sum(s.share) from public.expense_splits s
      join public.expenses e on e.id = s.expense_id
      where e.group_id = p_group_id and e.deleted_at is null and s.person_id = p_person_id), 0)
    + coalesce((select sum(amount) from public.repayments
      where group_id = p_group_id and from_person_id = p_person_id and deleted_at is null), 0)
    - coalesce((select sum(amount) from public.repayments
      where group_id = p_group_id and to_person_id = p_person_id and deleted_at is null), 0)
    + coalesce((select sum(x.amount) from public._refund_shares(p_group_id) x
      where x.person_id = p_person_id), 0)
    - coalesce((select sum(r.amount) from public.expense_refunds r
      join public.expenses e on e.id = r.expense_id
      where r.group_id = p_group_id and r.deleted_at is null and e.deleted_at is null
        and r.received_by_person_id = p_person_id), 0)
$$;

create or replace function public._reassign_records(p_from uuid, p_to uuid, p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 先更新受影響帳款的 updated_at，讓其他裝置同步到新的分攤
  update public.expenses e
  set updated_at = now()
  where (p_group_id is null or e.group_id = p_group_id)
    and (e.payer_person_id = p_from
      or exists (select 1 from public.expense_splits s where s.expense_id = e.id and s.person_id = p_from));

  -- 同一筆帳款兩人都有分攤：份額合併到接手的人
  update public.expense_splits t
  set share = t.share + f.share
  from public.expense_splits f
  join public.expenses e on e.id = f.expense_id
  where f.person_id = p_from
    and t.person_id = p_to
    and t.expense_id = f.expense_id
    and (p_group_id is null or e.group_id = p_group_id);

  delete from public.expense_splits f
  using public.expenses e
  where e.id = f.expense_id
    and f.person_id = p_from
    and (p_group_id is null or e.group_id = p_group_id)
    and exists (
      select 1 from public.expense_splits t where t.expense_id = f.expense_id and t.person_id = p_to
    );

  update public.expense_splits s
  set person_id = p_to
  from public.expenses e
  where e.id = s.expense_id
    and s.person_id = p_from
    and (p_group_id is null or e.group_id = p_group_id);

  update public.expenses
  set payer_person_id = p_to
  where payer_person_id = p_from and (p_group_id is null or group_id = p_group_id);

  -- 合併後變成自己付給自己的還款：作廢
  update public.repayments
  set deleted_at = now()
  where deleted_at is null
    and (p_group_id is null or group_id = p_group_id)
    and ((from_person_id = p_from and to_person_id = p_to) or (from_person_id = p_to and to_person_id = p_from));

  update public.repayments
  set from_person_id = p_to
  where from_person_id = p_from and (p_group_id is null or group_id = p_group_id);

  update public.repayments
  set to_person_id = p_to
  where to_person_id = p_from and (p_group_id is null or group_id = p_group_id);

  -- 收到退款的人也一起轉過去
  update public.expense_refunds
  set received_by_person_id = p_to
  where received_by_person_id = p_from and (p_group_id is null or group_id = p_group_id);
end
$$;

create function public._refund_snapshot(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', e.title,
    'to', public.person_name(r.received_by_person_id),
    'amount', r.amount,
    'amount_original', r.amount_original,
    'currency', e.currency,
    'occurred_at', r.occurred_at,
    'note', r.note
  )
  from public.expense_refunds r join public.expenses e on e.id = r.expense_id
  where r.id = p_id
$$;

-- 新增或修改退款：{id, expense_id, received_by_person_id, amount_original, amount, occurred_at, note}
create function public.upsert_refund(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rid uuid := (p->>'id')::uuid;
  e public.expenses;
  existing public.expense_refunds;
  receiver uuid := public.resolve_person((p->>'received_by_person_id')::uuid);
  total int := (p->>'amount')::int;
  others bigint;
  old_snap jsonb;
  new_snap jsonb;
begin
  select * into e from public.expenses where id = (p->>'expense_id')::uuid;
  if e.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public._assert_editable(e.group_id);
  if e.deleted_at is not null then
    raise exception 'deleted' using errcode = 'P0001';
  end if;

  select * into existing from public.expense_refunds where id = rid;
  if existing.id is not null and existing.expense_id <> e.id then
    raise exception 'conflict' using errcode = 'P0001';
  end if;
  if existing.deleted_at is not null then
    raise exception 'deleted' using errcode = 'P0001';
  end if;

  if total is null or total <= 0 or coalesce((p->>'amount_original')::numeric, 0) <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if receiver is null or not public._is_active_member(e.group_id, receiver) then
    raise exception 'invalid_person' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount), 0) into others from public.expense_refunds
  where expense_id = e.id and deleted_at is null and id <> rid;
  if others + total > e.amount then
    raise exception 'refund_exceeds' using errcode = 'P0001';
  end if;

  if existing.id is null then
    insert into public.expense_refunds (
      id, group_id, expense_id, received_by_person_id, amount_original, amount, occurred_at, note, created_by
    ) values (
      rid, e.group_id, e.id, receiver, (p->>'amount_original')::numeric, total,
      (p->>'occurred_at')::timestamptz, nullif(btrim(coalesce(p->>'note', '')), ''), public.my_person_id()
    );
    perform public._log(e.group_id, 'refund_created', rid, public._refund_snapshot(rid));
  else
    old_snap := public._refund_snapshot(rid);
    update public.expense_refunds set
      received_by_person_id = receiver,
      amount_original = (p->>'amount_original')::numeric,
      amount = total,
      occurred_at = (p->>'occurred_at')::timestamptz,
      note = nullif(btrim(coalesce(p->>'note', '')), '')
    where id = rid;
    new_snap := public._refund_snapshot(rid);
    if old_snap is distinct from new_snap then
      perform public._log(e.group_id, 'refund_updated', rid,
        jsonb_build_object('summary', new_snap, 'changes', public._diff(old_snap, new_snap)));
    end if;
  end if;
end
$$;

create function public.delete_refund(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.expense_refunds;
begin
  select * into r from public.expense_refunds where id = p_id;
  if r.id is null or r.deleted_at is not null then
    return; -- 重送：已經刪除
  end if;
  perform public._assert_editable(r.group_id);
  update public.expense_refunds set deleted_at = now() where id = p_id;
  perform public._log(r.group_id, 'refund_deleted', p_id, public._refund_snapshot(p_id));
end
$$;

-- 同步退款：和 sync_pull 用同一個時間點，回傳我所在群組中有變動的退款
create function public.sync_pull_refunds(p_since timestamptz default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
  from public.expense_refunds r
  where r.group_id in (
      select group_id from public.group_members
      where person_id = public.my_person_id() and left_at is null
    )
    and r.updated_at > coalesce(p_since, '-infinity'::timestamptz)
$$;

revoke execute on function public._refunded(uuid) from public, anon, authenticated;
revoke execute on function public._refund_shares(uuid) from public, anon, authenticated;
revoke execute on function public._refund_snapshot(uuid) from public, anon, authenticated;
revoke execute on function public._member_balance(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._reassign_records(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.upsert_refund(jsonb) from public, anon;
revoke execute on function public.delete_refund(uuid) from public, anon;
revoke execute on function public.sync_pull_refunds(timestamptz) from public, anon;
grant execute on function public.upsert_refund(jsonb) to authenticated;
grant execute on function public.delete_refund(uuid) to authenticated;
grant execute on function public.sync_pull_refunds(timestamptz) to authenticated;
