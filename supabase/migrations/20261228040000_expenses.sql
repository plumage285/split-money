-- 階段 4：帳款、還款、動態（SPEC 5.5 ~ 5.8、6、9）
--
-- 金額一律是結算幣別的整數。amount_original / currency / exchange_rate 先保留欄位，
-- 階段 5 加入外幣後使用；目前一律等於結算幣別、匯率 1。

-- ---------- 資料表 ----------

create table public.expenses (
  id uuid primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  category text not null default 'other'
    check (category in ('food', 'transport', 'lodging', 'entertainment', 'shopping', 'other')),
  amount_original numeric(14, 2) not null check (amount_original > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  exchange_rate numeric(18, 8) not null default 1 check (exchange_rate > 0),
  amount int not null check (amount > 0),
  payer_person_id uuid not null references public.persons (id),
  occurred_at timestamptz not null,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references public.persons (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.expense_splits (
  expense_id uuid not null references public.expenses (id) on delete cascade,
  person_id uuid not null references public.persons (id),
  share int not null check (share >= 0),
  primary key (expense_id, person_id)
);

create table public.repayments (
  id uuid primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  from_person_id uuid not null references public.persons (id),
  to_person_id uuid not null references public.persons (id),
  amount int not null check (amount > 0),
  occurred_at timestamptz not null,
  created_by uuid references public.persons (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (from_person_id <> to_person_id)
);

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  actor_person_id uuid references public.persons (id),
  action text not null,
  target_id uuid,
  diff jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index expenses_group_idx on public.expenses (group_id, updated_at);
create index expense_splits_person_idx on public.expense_splits (person_id);
create index repayments_group_idx on public.repayments (group_id, updated_at);
create index activities_group_idx on public.activities (group_id, created_at);

create trigger expenses_touch before update on public.expenses
  for each row execute function public.touch_updated_at();
create trigger repayments_touch before update on public.repayments
  for each row execute function public.touch_updated_at();

-- ---------- RLS（只開放讀取，寫入透過 RPC） ----------

alter table public.expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.repayments enable row level security;
alter table public.activities enable row level security;

create policy "members read expenses" on public.expenses for select to authenticated
  using (public.is_group_member(group_id));
create policy "members read expense splits" on public.expense_splits for select to authenticated
  using (exists (
    select 1 from public.expenses e where e.id = expense_id and public.is_group_member(e.group_id)
  ));
create policy "members read repayments" on public.repayments for select to authenticated
  using (public.is_group_member(group_id));
create policy "members read activities" on public.activities for select to authenticated
  using (public.is_group_member(group_id));

grant select on public.expenses, public.expense_splits, public.repayments, public.activities to authenticated;

-- ---------- 內部工具 ----------

create function public._log(p_group_id uuid, p_action text, p_target_id uuid, p_diff jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activities (group_id, actor_person_id, action, target_id, diff)
  values (p_group_id, public.my_person_id(), p_action, p_target_id, coalesce(p_diff, '{}'::jsonb))
$$;

-- 兩份快照的差異：{"欄位": {"old": 舊值, "new": 新值}}
create function public._diff(p_old jsonb, p_new jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_object('old', p_old -> k, 'new', p_new -> k)), '{}'::jsonb)
  from (select jsonb_object_keys(p_old || p_new) as k) keys
  where (p_old -> k) is distinct from (p_new -> k)
$$;

-- 動態用的帳款快照：成員用名稱，刪除或改名後仍看得懂
create function public._expense_snapshot(p_id uuid)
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
    'splits', (
      select coalesce(jsonb_agg(jsonb_build_object('name', public.person_name(s.person_id), 'share', s.share)
        order by public.person_name(s.person_id)), '[]'::jsonb)
      from public.expense_splits s where s.expense_id = e.id
    )
  )
  from public.expenses e where e.id = p_id
$$;

create function public._repayment_snapshot(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'from', public.person_name(r.from_person_id),
    'to', public.person_name(r.to_person_id),
    'amount', r.amount,
    'occurred_at', r.occurred_at
  )
  from public.repayments r where r.id = p_id
$$;

-- 成員在群組中的淨額（SPEC 6.3）：正數待收、負數待付
create function public._member_balance(p_group_id uuid, p_person_id uuid)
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
$$;

create function public._is_active_member(p_group_id uuid, p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members
    where group_id = p_group_id and person_id = p_person_id and left_at is null
  )
$$;

create function public._assert_editable(p_group_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_group_member(p_group_id) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.groups where id = p_group_id and archived_at is not null) then
    raise exception 'archived' using errcode = 'P0001';
  end if;
end
$$;

-- 把某人在某些群組中的帳款、分攤、還款轉給另一人
-- p_group_id 為 null 代表所有群組（認領虛擬成員時）
create function public._reassign_records(p_from uuid, p_to uuid, p_group_id uuid)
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
end
$$;

revoke execute on function public._log(uuid, text, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public._diff(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public._expense_snapshot(uuid) from public, anon, authenticated;
revoke execute on function public._repayment_snapshot(uuid) from public, anon, authenticated;
revoke execute on function public._member_balance(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._is_active_member(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._assert_editable(uuid) from public, anon, authenticated;
revoke execute on function public._reassign_records(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------- 帳款 ----------

-- 新增或修改帳款（冪等：重送相同內容不會產生動態）
-- p 格式：{id, group_id, title, category, amount_original, currency, exchange_rate, amount,
--          payer_person_id, occurred_at, note, splits: [{person_id, share}]}
create function public.upsert_expense(p jsonb)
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
  end if;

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

create function public.delete_expense(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.expenses;
begin
  select * into e from public.expenses where id = p_id;
  if e.id is null or e.deleted_at is not null then
    return; -- 重送：已經刪除
  end if;
  perform public._assert_editable(e.group_id);
  update public.expenses set deleted_at = now() where id = p_id;
  perform public._log(e.group_id, 'expense_deleted', p_id, public._expense_snapshot(p_id));
end
$$;

-- ---------- 還款 ----------

-- p 格式：{id, group_id, from_person_id, to_person_id, amount, occurred_at}
create function public.upsert_repayment(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rid uuid := (p->>'id')::uuid;
  gid uuid := (p->>'group_id')::uuid;
  from_id uuid := public.resolve_person((p->>'from_person_id')::uuid);
  to_id uuid := public.resolve_person((p->>'to_person_id')::uuid);
  total int := (p->>'amount')::int;
  existing public.repayments;
  old_snap jsonb;
  new_snap jsonb;
begin
  perform public._assert_editable(gid);

  select * into existing from public.repayments where id = rid;
  if existing.id is not null and existing.group_id <> gid then
    raise exception 'conflict' using errcode = 'P0001';
  end if;
  if existing.deleted_at is not null then
    raise exception 'deleted' using errcode = 'P0001';
  end if;
  if total is null or total <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if from_id is null or to_id is null or from_id = to_id
    or not public._is_active_member(gid, from_id) or not public._is_active_member(gid, to_id) then
    raise exception 'invalid_person' using errcode = 'P0001';
  end if;

  if existing.id is null then
    insert into public.repayments (id, group_id, from_person_id, to_person_id, amount, occurred_at, created_by)
    values (rid, gid, from_id, to_id, total, (p->>'occurred_at')::timestamptz, public.my_person_id());
    perform public._log(gid, 'repayment_created', rid, public._repayment_snapshot(rid));
  else
    old_snap := public._repayment_snapshot(rid);
    update public.repayments set
      from_person_id = from_id,
      to_person_id = to_id,
      amount = total,
      occurred_at = (p->>'occurred_at')::timestamptz
    where id = rid;
    new_snap := public._repayment_snapshot(rid);
    if old_snap is distinct from new_snap then
      perform public._log(gid, 'repayment_updated', rid,
        jsonb_build_object('summary', new_snap, 'changes', public._diff(old_snap, new_snap)));
    end if;
  end if;
end
$$;

create function public.delete_repayment(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.repayments;
begin
  select * into r from public.repayments where id = p_id;
  if r.id is null or r.deleted_at is not null then
    return;
  end if;
  perform public._assert_editable(r.group_id);
  update public.repayments set deleted_at = now() where id = p_id;
  perform public._log(r.group_id, 'repayment_deleted', p_id, public._repayment_snapshot(p_id));
end
$$;

revoke execute on function public.upsert_expense(jsonb) from public, anon;
revoke execute on function public.delete_expense(uuid) from public, anon;
revoke execute on function public.upsert_repayment(jsonb) from public, anon;
revoke execute on function public.delete_repayment(uuid) from public, anon;
grant execute on function public.upsert_expense(jsonb) to authenticated;
grant execute on function public.delete_expense(uuid) to authenticated;
grant execute on function public.upsert_repayment(jsonb) to authenticated;
grant execute on function public.delete_repayment(uuid) to authenticated;

-- ---------- 既有函式：加上動態紀錄與帳款處理 ----------

create or replace function public._add_members(p_group_id uuid, p_members jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m jsonb;
  pid uuid;
  pname text;
begin
  for m in select * from jsonb_array_elements(coalesce(p_members, '[]'::jsonb)) loop
    if m->>'kind' = 'virtual' then
      pid := (m->>'person_id')::uuid;
      pname := btrim(m->>'display_name');
      if pname is null or char_length(pname) not between 1 and 30 then
        raise exception 'invalid_name' using errcode = 'P0001';
      end if;
      insert into public.persons (id, display_name, created_by)
      values (pid, pname, auth.uid())
      on conflict (id) do nothing;
    else
      pid := public.resolve_person((m->>'person_id')::uuid);
      if pid is null then
        raise exception 'person_not_found' using errcode = 'P0001';
      end if;
    end if;

    if public._is_active_member(p_group_id, pid) then
      continue;
    end if;

    if exists (
      select 1 from public.group_members gm
      where gm.group_id = p_group_id
        and gm.left_at is null
        and lower(btrim(public.person_name(gm.person_id))) = lower(btrim(public.person_name(pid)))
    ) then
      raise exception 'duplicate_name' using errcode = 'P0001';
    end if;

    insert into public.group_members (group_id, person_id)
    values (p_group_id, pid)
    on conflict (group_id, person_id) do update set left_at = null, joined_at = now();

    if pid <> public.my_person_id() then
      perform public._log(p_group_id, 'member_added', pid,
        jsonb_build_object('name', public.person_name(pid), 'virtual', m->>'kind' = 'virtual'));
    end if;
  end loop;
end
$$;

create or replace function public._merge_person(p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._reassign_records(p_from, p_to, null);

  delete from public.group_members a
  where a.person_id = p_from
    and exists (
      select 1 from public.group_members b
      where b.group_id = a.group_id and b.person_id = p_to
    );

  update public.group_members set person_id = p_to where person_id = p_from;
  update public.groups set creator_person_id = p_to where creator_person_id = p_from;
  update public.persons set merged_into = p_to where id = p_from;
end
$$;

create or replace function public.create_group(
  p_group_id uuid,
  p_name text,
  p_currency text,
  p_invite_token text,
  p_members jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.groups where id = p_group_id) then
    if public.is_group_member(p_group_id) then
      return;
    end if;
    raise exception 'conflict' using errcode = 'P0001';
  end if;

  insert into public.groups (id, name, currency, creator_person_id, invite_token)
  values (p_group_id, btrim(p_name), coalesce(p_currency, 'TWD'), me, p_invite_token);

  insert into public.group_members (group_id, person_id) values (p_group_id, me);
  perform public._log(p_group_id, 'group_created', p_group_id, jsonb_build_object('name', btrim(p_name)));

  perform public._add_members(p_group_id, p_members);
end
$$;

create or replace function public.rename_group(p_group_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_name text;
begin
  perform public._assert_editable(p_group_id);
  if char_length(btrim(p_name)) not between 1 and 50 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  select name into old_name from public.groups where id = p_group_id;
  if old_name = btrim(p_name) then
    return;
  end if;
  update public.groups set name = btrim(p_name) where id = p_group_id;
  perform public._log(p_group_id, 'group_renamed', p_group_id,
    jsonb_build_object('old', old_name, 'new', btrim(p_name)));
end
$$;

create or replace function public.regenerate_invite(p_group_id uuid, p_invite_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_group_member(p_group_id) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  update public.groups set invite_token = p_invite_token
  where id = p_group_id and invite_token <> p_invite_token;
  if found then
    perform public._log(p_group_id, 'invite_regenerated', p_group_id, '{}'::jsonb);
  end if;
end
$$;

create or replace function public.join_group(p_token text, p_claim_person_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  g public.groups;
  virtual_name text;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  select * into g from public.groups where invite_token = p_token;
  if g.id is null then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;
  if public.is_group_member(g.id) then
    return g.id;
  end if;
  if g.archived_at is not null then
    raise exception 'archived' using errcode = 'P0001';
  end if;

  if p_claim_person_id is null then
    perform public._add_members(g.id, jsonb_build_array(jsonb_build_object('kind', 'existing', 'person_id', me)));
    perform public._log(g.id, 'member_joined', me, jsonb_build_object('name', public.person_name(me)));
  else
    if not exists (
      select 1
      from public.persons p
      join public.group_members gm on gm.person_id = p.id
      where p.id = p_claim_person_id
        and p.user_id is null
        and p.merged_into is null
        and gm.group_id = g.id
        and gm.left_at is null
    ) then
      raise exception 'invalid_claim' using errcode = 'P0001';
    end if;
    virtual_name := public.person_name(p_claim_person_id);
    perform public._merge_person(p_claim_person_id, me);
    perform public._log(g.id, 'member_claimed', me,
      jsonb_build_object('virtual_name', virtual_name, 'name', public.person_name(me)));
  end if;

  return g.id;
end
$$;

-- 退出：淨額必須為 0，紀錄轉給同名的虛擬成員（SPEC 5.9）
create or replace function public.leave_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  replacement uuid;
begin
  if not public.is_group_member(p_group_id) then
    return;
  end if;
  if exists (select 1 from public.groups where id = p_group_id and creator_person_id = me) then
    raise exception 'creator_cannot_leave' using errcode = 'P0001';
  end if;
  if public._member_balance(p_group_id, me) <> 0 then
    raise exception 'unsettled' using errcode = 'P0001';
  end if;

  insert into public.persons (display_name, created_by)
  values (public.person_name(me), auth.uid())
  returning id into replacement;

  perform public._reassign_records(me, replacement, p_group_id);
  update public.group_members set person_id = replacement
  where group_id = p_group_id and person_id = me;

  perform public._log(p_group_id, 'member_left', me, jsonb_build_object('name', public.person_name(me)));
end
$$;

-- 同步：加入帳款、分攤、還款、動態
create or replace function public.sync_pull(p_since timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  since timestamptz := coalesce(p_since, '-infinity'::timestamptz);
  my_groups uuid[];
  member_rows jsonb;
  activity_rows jsonb;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(group_id), '{}') into my_groups
  from public.group_members where person_id = me and left_at is null;

  select coalesce(jsonb_agg(to_jsonb(gm)), '[]'::jsonb) into member_rows
  from public.group_members gm
  where gm.group_id = any (my_groups) and gm.updated_at > since;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at), '[]'::jsonb) into activity_rows
  from public.activities a
  where a.group_id = any (my_groups) and a.created_at > since;

  return jsonb_build_object(
    'server_time', now(),
    'me', me,
    'group_ids', to_jsonb(my_groups),
    'groups', (
      select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
      from public.groups g
      where g.id = any (my_groups) and g.updated_at > since
    ),
    'group_members', member_rows,
    'expenses', (
      select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb)
      from public.expenses e
      where e.group_id = any (my_groups) and e.updated_at > since
    ),
    'expense_splits', (
      select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
      from public.expense_splits s
      join public.expenses e on e.id = s.expense_id
      where e.group_id = any (my_groups) and e.updated_at > since
    ),
    'repayments', (
      select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
      from public.repayments r
      where r.group_id = any (my_groups) and r.updated_at > since
    ),
    'activities', activity_rows,
    'persons', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'user_id', p.user_id,
        'display_name', coalesce(pr.display_name, p.display_name),
        'avatar_url', pr.avatar_url,
        'merged_into', p.merged_into
      )), '[]'::jsonb)
      from public.persons p
      left join public.profiles pr on pr.id = p.user_id
      where (
          p.id = me
          or p.id in (select gm.person_id from public.group_members gm where gm.group_id = any (my_groups))
          -- 已退出的成員仍會出現在動態中
          or p.id in (select a.actor_person_id from public.activities a where a.group_id = any (my_groups))
        )
        and (
          greatest(p.updated_at, pr.updated_at) > since
          or p.id in (select (r->>'person_id')::uuid from jsonb_array_elements(member_rows) r)
          or p.id in (select (r->>'actor_person_id')::uuid from jsonb_array_elements(activity_rows) r)
        )
    )
  );
end
$$;

-- ---------- 即時同步 ----------
alter publication supabase_realtime add table public.expenses, public.repayments, public.activities;
