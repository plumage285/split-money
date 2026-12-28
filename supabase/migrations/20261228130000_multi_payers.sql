-- 多人付款（SPEC 5.6.2）：一筆帳款由好幾個人一起付。
-- 單人付款不寫這張表，只用 expenses.payer_person_id；多人付款時每個付款人一列，
-- payer_person_id 存付最多的人（給只看這個欄位的地方用）。
-- amount 在寫入時就算好，加總等於 expenses.amount；amount_original 加總等於 expenses.amount_original。

create table public.expense_payers (
  expense_id uuid not null references public.expenses (id) on delete cascade,
  person_id uuid not null references public.persons (id),
  amount_original numeric(14, 2) not null check (amount_original > 0),
  amount int not null check (amount > 0),
  primary key (expense_id, person_id)
);

create index expense_payers_person_idx on public.expense_payers (person_id);

alter table public.expense_payers enable row level security;
create policy "members read expense payers" on public.expense_payers for select to authenticated
  using (exists (
    select 1 from public.expenses e where e.id = expense_id and public.is_group_member(e.group_id)
  ));
grant select on public.expense_payers to authenticated;

-- 每筆帳款每個人付了多少：多人付款用 expense_payers，否則整筆算在 payer_person_id
create function public._expense_paid(p_group_id uuid)
returns table (person_id uuid, amount bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select x.person_id, x.amount::bigint
  from public.expense_payers x
  join public.expenses e on e.id = x.expense_id
  where e.group_id = p_group_id and e.deleted_at is null
  union all
  select e.payer_person_id, e.amount::bigint
  from public.expenses e
  where e.group_id = p_group_id and e.deleted_at is null
    and not exists (select 1 from public.expense_payers x where x.expense_id = e.id)
$$;

create or replace function public._member_balance(p_group_id uuid, p_person_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(x.amount) from public._expense_paid(p_group_id) x
      where x.person_id = p_person_id), 0)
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

create or replace function public._group_settled(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select person_id from public.group_members where group_id = p_group_id
    union
    select x.person_id from public._expense_paid(p_group_id) x
    union
    select s.person_id from public.expense_splits s
      join public.expenses e on e.id = s.expense_id
      where e.group_id = p_group_id and e.deleted_at is null
    union
    select from_person_id from public.repayments where group_id = p_group_id and deleted_at is null
    union
    select to_person_id from public.repayments where group_id = p_group_id and deleted_at is null
  ),
  units as (
    select
      coalesce(
        (select fm.family_id::text
         from public.family_members fm
         join public.group_family_settings gfs
           on gfs.family_id = fm.family_id and gfs.group_id = p_group_id and gfs.enabled
         where fm.person_id = people.person_id),
        people.person_id::text
      ) as unit,
      public._member_balance(p_group_id, people.person_id) as balance
    from people
  )
  select not exists (select 1 from units group by unit having sum(balance) <> 0)
$$;

create or replace function public._expense_snapshot(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', e.title,
    'category', e.category,
    'amount', e.amount,
    'amount_original', e.amount_original,
    'currency', e.currency,
    'payer', public.person_name(e.payer_person_id),
    'occurred_at', e.occurred_at,
    'note', e.note,
    -- 多人付款才有，單人付款是空陣列
    'payers', (
      select coalesce(jsonb_agg(jsonb_build_object('name', public.person_name(x.person_id), 'amount', x.amount)
        order by x.amount desc, public.person_name(x.person_id)), '[]'::jsonb)
      from public.expense_payers x where x.expense_id = e.id
    ),
    'splits', (
      select coalesce(jsonb_agg(jsonb_build_object('name', public.person_name(s.person_id), 'share', s.share)
        order by public.person_name(s.person_id)), '[]'::jsonb)
      from public.expense_splits s where s.expense_id = e.id
    )
  )
  from public.expenses e where e.id = p_id
$$;

-- 新增或修改帳款；多人付款時多帶 payers: [{person_id, amount_original, amount}]（至少兩人）
create or replace function public.upsert_expense(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  eid uuid := (p->>'id')::uuid;
  gid uuid := (p->>'group_id')::uuid;
  total int := (p->>'amount')::int;
  payer uuid := public.resolve_person((p->>'payer_person_id')::uuid);
  existing public.expenses;
  old_snap jsonb;
  new_snap jsonb;
  split_sum bigint;
  payer_count int := coalesce(jsonb_array_length(p->'payers'), 0);
  payer_sum bigint;
  payer_original_sum numeric;
begin
  perform public._assert_editable(gid);

  select * into existing from public.expenses where id = eid;
  if existing.id is not null and existing.group_id <> gid then
    raise exception 'conflict' using errcode = 'P0001';
  end if;
  if existing.deleted_at is not null then
    raise exception 'deleted' using errcode = 'P0001';
  end if;

  if total is null or total <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if payer is null or not public._is_active_member(gid, payer) then
    raise exception 'invalid_person' using errcode = 'P0001';
  end if;

  -- 多人付款（SPEC 5.6.2）：每人金額都大於 0、都是群組成員、不重複，加總等於帳款金額
  if payer_count = 1 then
    raise exception 'invalid_payers' using errcode = 'P0001';
  end if;
  if payer_count > 1 then
    select sum((x->>'amount')::int), sum((x->>'amount_original')::numeric)
    into payer_sum, payer_original_sum
    from jsonb_array_elements(p->'payers') x;
    if payer_sum is distinct from total::bigint
      or payer_original_sum is distinct from (p->>'amount_original')::numeric then
      raise exception 'invalid_payers' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p->'payers') x
      where (x->>'amount')::int <= 0 or (x->>'amount_original')::numeric <= 0
        or not public._is_active_member(gid, public.resolve_person((x->>'person_id')::uuid))
    ) or (
      select count(distinct public.resolve_person((x->>'person_id')::uuid))
      from jsonb_array_elements(p->'payers') x
    ) <> payer_count or not exists (
      select 1 from jsonb_array_elements(p->'payers') x
      where public.resolve_person((x->>'person_id')::uuid) = payer
    ) then
      raise exception 'invalid_payers' using errcode = 'P0001';
    end if;
  end if;

  select sum((x->>'share')::int) into split_sum from jsonb_array_elements(p->'splits') x;
  if split_sum is distinct from total then
    raise exception 'invalid_splits' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p->'splits') x
    where (x->>'share')::int < 0
      or not public._is_active_member(gid, public.resolve_person((x->>'person_id')::uuid))
  ) then
    raise exception 'invalid_person' using errcode = 'P0001';
  end if;

  if existing.id is null then
    insert into public.expenses (
      id, group_id, title, category, amount_original, currency, exchange_rate, amount,
      payer_person_id, occurred_at, note, created_by
    ) values (
      eid, gid, btrim(p->>'title'), coalesce(p->>'category', 'other'),
      (p->>'amount_original')::numeric, p->>'currency', coalesce((p->>'exchange_rate')::numeric, 1), total,
      payer, (p->>'occurred_at')::timestamptz, nullif(btrim(coalesce(p->>'note', '')), ''),
      public.my_person_id()
    );
  else
    old_snap := public._expense_snapshot(eid);
    update public.expenses set
      title = btrim(p->>'title'),
      category = coalesce(p->>'category', 'other'),
      amount_original = (p->>'amount_original')::numeric,
      currency = p->>'currency',
      exchange_rate = coalesce((p->>'exchange_rate')::numeric, 1),
      amount = total,
      payer_person_id = payer,
      occurred_at = (p->>'occurred_at')::timestamptz,
      note = nullif(btrim(coalesce(p->>'note', '')), '')
    where id = eid;
    delete from public.expense_splits where expense_id = eid;
    delete from public.expense_payers where expense_id = eid;
  end if;

  insert into public.expense_payers (expense_id, person_id, amount_original, amount)
  select eid, public.resolve_person((x->>'person_id')::uuid),
    (x->>'amount_original')::numeric, (x->>'amount')::int
  from jsonb_array_elements(case when payer_count > 1 then p->'payers' else '[]'::jsonb end) x;

  -- 同一人出現兩次（例如虛擬成員已被認領）就合併
  insert into public.expense_splits (expense_id, person_id, share)
  select eid, public.resolve_person((x->>'person_id')::uuid), sum((x->>'share')::int)
  from jsonb_array_elements(p->'splits') x
  group by 2;

  new_snap := public._expense_snapshot(eid);
  if existing.id is null then
    perform public._log(gid, 'expense_created', eid, new_snap);
  elsif old_snap is distinct from new_snap then
    perform public._log(gid, 'expense_updated', eid,
      jsonb_build_object('title', new_snap->'title', 'changes', public._diff(old_snap, new_snap)));
  end if;
end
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
      or exists (select 1 from public.expense_splits s where s.expense_id = e.id and s.person_id = p_from)
      or exists (select 1 from public.expense_payers x where x.expense_id = e.id and x.person_id = p_from));

  -- 多人付款：兩人都有付的帳款，金額合併到接手的人
  update public.expense_payers t
  set amount = t.amount + f.amount, amount_original = t.amount_original + f.amount_original
  from public.expense_payers f
  join public.expenses e on e.id = f.expense_id
  where f.person_id = p_from
    and t.person_id = p_to
    and t.expense_id = f.expense_id
    and (p_group_id is null or e.group_id = p_group_id);

  delete from public.expense_payers f
  using public.expenses e
  where e.id = f.expense_id
    and f.person_id = p_from
    and (p_group_id is null or e.group_id = p_group_id)
    and exists (
      select 1 from public.expense_payers t where t.expense_id = f.expense_id and t.person_id = p_to
    );

  update public.expense_payers x
  set person_id = p_to
  from public.expenses e
  where e.id = x.expense_id
    and x.person_id = p_from
    and (p_group_id is null or e.group_id = p_group_id);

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

create or replace function public.remove_group_member(p_group_id uuid, p_person_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid := public.resolve_person(p_person_id);
  target_user uuid;
  target_name text;
  replacement uuid;
  has_records boolean;
begin
  perform public._assert_editable(p_group_id);
  if not exists (
    select 1 from public.groups where id = p_group_id and creator_person_id = public.my_person_id()
  ) and not public.is_admin() then
    raise exception 'not_creator' using errcode = 'P0001';
  end if;
  if not public._is_active_member(p_group_id, target) then
    return; -- 重送
  end if;
  if exists (select 1 from public.groups where id = p_group_id and creator_person_id = target) then
    raise exception 'cannot_remove_creator' using errcode = 'P0001';
  end if;
  if public._member_balance(p_group_id, target) <> 0 then
    raise exception 'member_unsettled' using errcode = 'P0001';
  end if;

  select user_id into target_user from public.persons where id = target;
  target_name := public.person_name(target);

  update public.group_family_settings set head_person_id = null
  where group_id = p_group_id and head_person_id = target;

  if target_user is not null then
    insert into public.persons (display_name, created_by)
    values (target_name, auth.uid())
    returning id into replacement;
    perform public._reassign_records(target, replacement, p_group_id);
    update public.group_members set person_id = replacement
    where group_id = p_group_id and person_id = target;
  else
    select exists (select 1 from public.expenses where group_id = p_group_id and payer_person_id = target)
      or exists (select 1 from public.expense_payers x join public.expenses e on e.id = x.expense_id
                 where e.group_id = p_group_id and x.person_id = target)
      or exists (select 1 from public.expense_splits s join public.expenses e on e.id = s.expense_id
                 where e.group_id = p_group_id and s.person_id = target)
      or exists (select 1 from public.repayments where group_id = p_group_id
                 and target in (from_person_id, to_person_id))
    into has_records;
    if has_records then
      update public.group_members set left_at = now()
      where group_id = p_group_id and person_id = target;
    else
      delete from public.group_members where group_id = p_group_id and person_id = target;
    end if;
  end if;

  update public.groups set updated_at = now() where id = p_group_id;
  perform public._log(p_group_id, 'member_removed', target, jsonb_build_object('name', target_name));
end
$$;

-- 同步多人付款：回傳我所在群組中有變動的帳款的全部付款人（和 sync_pull 用同一個時間點）
create function public.sync_pull_expense_payers(p_since timestamptz default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb)
  from public.expense_payers x
  join public.expenses e on e.id = x.expense_id
  where e.group_id in (
      select group_id from public.group_members
      where person_id = public.my_person_id() and left_at is null
    )
    and e.updated_at > coalesce(p_since, '-infinity'::timestamptz)
$$;

revoke execute on function public._expense_paid(uuid) from public, anon, authenticated;
revoke execute on function public._member_balance(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._group_settled(uuid) from public, anon, authenticated;
revoke execute on function public._expense_snapshot(uuid) from public, anon, authenticated;
revoke execute on function public._reassign_records(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.upsert_expense(jsonb) from public, anon;
revoke execute on function public.remove_group_member(uuid, uuid) from public, anon;
revoke execute on function public.sync_pull_expense_payers(timestamptz) from public, anon;
grant execute on function public.upsert_expense(jsonb) to authenticated;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;
grant execute on function public.sync_pull_expense_payers(timestamptz) to authenticated;
