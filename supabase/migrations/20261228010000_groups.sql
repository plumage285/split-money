-- 階段 3：群組、成員、邀請與認領（SPEC 5.2 ~ 5.4、9、10）
--
-- 寫入一律透過 RPC 函式（security definer），函式內自行檢查權限；
-- 前端對資料表只有讀取權限，能讀到哪些列由 RLS 決定。
-- 所有 RPC 都可以安全地重複呼叫（冪等），因為離線佇列可能重送。

-- ---------- 共用：updated_at ----------

create function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

alter table public.profiles add column updated_at timestamptz not null default now();
alter table public.persons
  add column updated_at timestamptz not null default now(),
  -- 虛擬成員被認領後，指向認領者的 person
  add column merged_into uuid references public.persons (id);

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger persons_touch before update on public.persons
  for each row execute function public.touch_updated_at();

-- ---------- 資料表 ----------

create table public.groups (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 1 and 50),
  currency text not null default 'TWD' check (currency ~ '^[A-Z]{3}$'),
  creator_person_id uuid not null references public.persons (id),
  invite_token text not null unique check (char_length(invite_token) >= 16),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  person_id uuid not null references public.persons (id),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (group_id, person_id)
);

create index group_members_person_idx on public.group_members (person_id);

create trigger groups_touch before update on public.groups
  for each row execute function public.touch_updated_at();
create trigger group_members_touch before update on public.group_members
  for each row execute function public.touch_updated_at();

-- ---------- 權限輔助函式 ----------

create function public.my_person_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.persons where user_id = auth.uid()
$$;

create function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members
    where group_id = p_group_id
      and person_id = public.my_person_id()
      and left_at is null
  )
$$;

-- 虛擬成員被認領後，一律改用認領者
create function public.resolve_person(p_person_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(merged_into, id) from public.persons where id = p_person_id
$$;

-- 成員在群組中顯示的名稱：真實使用者用 profile 名稱，虛擬成員用自己的名稱
create function public.person_name(p_person_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pr.display_name, p.display_name)
  from public.persons p
  left join public.profiles pr on pr.id = p.user_id
  where p.id = p_person_id
$$;

-- RLS policy 會呼叫這些函式，登入的使用者需要執行權限
revoke execute on function public.my_person_id() from public, anon;
revoke execute on function public.is_group_member(uuid) from public, anon;
revoke execute on function public.resolve_person(uuid) from public, anon;
revoke execute on function public.person_name(uuid) from public, anon;
grant execute on function public.my_person_id() to authenticated;
grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.resolve_person(uuid) to authenticated;
grant execute on function public.person_name(uuid) to authenticated;

-- ---------- RLS ----------

alter table public.groups enable row level security;
alter table public.group_members enable row level security;

drop policy "users read own person" on public.persons;

create policy "members read their groups"
  on public.groups for select to authenticated
  using (public.is_group_member(id));

create policy "members read group members"
  on public.group_members for select to authenticated
  using (public.is_group_member(group_id));

-- 看得到：自己、自己建立的虛擬成員、和自己同群組的人
create policy "read visible persons"
  on public.persons for select to authenticated
  using (
    user_id = auth.uid()
    or created_by = auth.uid()
    or exists (
      select 1 from public.group_members gm
      where gm.person_id = persons.id and public.is_group_member(gm.group_id)
    )
  );

revoke all on public.groups, public.group_members from anon, authenticated;
grant select on public.groups, public.group_members to authenticated;

-- ---------- 內部函式（不開放給前端直接呼叫） ----------

-- 加入成員；p_members 格式：
--   [{"kind": "existing", "person_id": "..."}, {"kind": "virtual", "person_id": "...", "display_name": "小明"}]
create function public._add_members(p_group_id uuid, p_members jsonb)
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

    -- 已經是成員就跳過（冪等）
    if exists (
      select 1 from public.group_members
      where group_id = p_group_id and person_id = pid and left_at is null
    ) then
      continue;
    end if;

    -- 同一個群組內不能重名（SPEC 5.12）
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
  end loop;
end
$$;

-- 把虛擬成員合併到認領者身上（SPEC 5.4）
-- 之後的階段新增帳款、還款等資料表時，也要在這裡把紀錄轉到認領者
create function public._merge_person(p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 認領者已經在的群組：移除虛擬成員的成員資格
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

revoke execute on function public._add_members(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public._merge_person(uuid, uuid) from public, anon, authenticated;

-- ---------- RPC ----------

create function public.create_group(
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
      return; -- 重送：已經建立過
    end if;
    raise exception 'conflict' using errcode = 'P0001';
  end if;

  insert into public.groups (id, name, currency, creator_person_id, invite_token)
  values (p_group_id, btrim(p_name), coalesce(p_currency, 'TWD'), me, p_invite_token);

  insert into public.group_members (group_id, person_id) values (p_group_id, me);

  perform public._add_members(p_group_id, p_members);
end
$$;

create function public.add_group_members(p_group_id uuid, p_members jsonb)
returns void
language plpgsql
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
  perform public._add_members(p_group_id, p_members);
end
$$;

create function public.regenerate_invite(p_group_id uuid, p_invite_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_group_member(p_group_id) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  update public.groups set invite_token = p_invite_token where id = p_group_id;
end
$$;

-- 搜尋可加入群組的人（SPEC 5.3）：已註冊使用者 + 曾同群組的虛擬成員
-- 排序：曾經同群組優先（同家庭的排序在階段 6 加入）
create function public.search_people(p_query text)
returns table (
  person_id uuid,
  display_name text,
  avatar_url text,
  is_virtual boolean,
  shared_group boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with
    me as (select public.my_person_id() as id),
    pattern as (
      select '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%' as p
    ),
    co as (
      select distinct gm2.person_id
      from public.group_members gm1
      join public.group_members gm2 on gm2.group_id = gm1.group_id
      where gm1.person_id = (select id from me)
    ),
    candidates as (
      select p.id, pr.display_name, pr.avatar_url, false as is_virtual
      from public.persons p
      join public.profiles pr on pr.id = p.user_id
      union all
      select p.id, p.display_name, null, true
      from public.persons p
      where p.user_id is null and p.merged_into is null and p.id in (select person_id from co)
    )
  select c.id, c.display_name, c.avatar_url, c.is_virtual, c.id in (select person_id from co)
  from candidates c
  where char_length(btrim(p_query)) > 0
    and c.id <> (select id from me)
    and c.display_name ilike (select p from pattern)
  order by 5 desc, c.is_virtual, c.display_name
  limit 20
$$;

-- 用邀請連結查看群組（需登入）
create function public.get_invite(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.groups;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  select * into g from public.groups where invite_token = p_token;
  if g.id is null then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'group_id', g.id,
    'name', g.name,
    'archived', g.archived_at is not null,
    'already_member', public.is_group_member(g.id),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id', p.id,
        'display_name', coalesce(pr.display_name, p.display_name),
        'avatar_url', pr.avatar_url,
        'is_virtual', p.user_id is null
      ) order by gm.joined_at), '[]'::jsonb)
      from public.group_members gm
      join public.persons p on p.id = gm.person_id
      left join public.profiles pr on pr.id = p.user_id
      where gm.group_id = g.id and gm.left_at is null
    )
  );
end
$$;

-- 用邀請連結加入群組；p_claim_person_id 有值時認領該虛擬成員（SPEC 5.4）
create function public.join_group(p_token text, p_claim_person_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := public.my_person_id();
  g public.groups;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;
  select * into g from public.groups where invite_token = p_token;
  if g.id is null then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;
  if public.is_group_member(g.id) then
    return g.id; -- 重送：已經加入
  end if;
  if g.archived_at is not null then
    raise exception 'archived' using errcode = 'P0001';
  end if;

  if p_claim_person_id is null then
    perform public._add_members(g.id, jsonb_build_array(jsonb_build_object('kind', 'existing', 'person_id', me)));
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
    perform public._merge_person(p_claim_person_id, me);
  end if;

  return g.id;
end
$$;

-- 增量同步（SPEC 8.3）：回傳 p_since 之後有變動的資料
-- p_since 為 null 時回傳全部。group_ids 是目前參與中的群組，前端據此移除已離開的群組。
create function public.sync_pull(p_since timestamptz default null)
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
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(group_id), '{}') into my_groups
  from public.group_members where person_id = me and left_at is null;

  select coalesce(jsonb_agg(to_jsonb(gm)), '[]'::jsonb) into member_rows
  from public.group_members gm
  where gm.group_id = any (my_groups) and gm.updated_at > since;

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
        )
        and (
          greatest(p.updated_at, pr.updated_at) > since
          -- 這次同步新出現的成員，即使 person 本身沒變動也要回傳
          or p.id in (select (r->>'person_id')::uuid from jsonb_array_elements(member_rows) r)
        )
    )
  );
end
$$;

revoke execute on function public.create_group(uuid, text, text, text, jsonb) from public, anon;
revoke execute on function public.add_group_members(uuid, jsonb) from public, anon;
revoke execute on function public.regenerate_invite(uuid, text) from public, anon;
revoke execute on function public.search_people(text) from public, anon;
revoke execute on function public.get_invite(text) from public, anon;
revoke execute on function public.join_group(text, uuid) from public, anon;
revoke execute on function public.sync_pull(timestamptz) from public, anon;
grant execute on function public.create_group(uuid, text, text, text, jsonb) to authenticated;
grant execute on function public.add_group_members(uuid, jsonb) to authenticated;
grant execute on function public.regenerate_invite(uuid, text) to authenticated;
grant execute on function public.search_people(text) to authenticated;
grant execute on function public.get_invite(text) to authenticated;
grant execute on function public.join_group(text, uuid) to authenticated;
grant execute on function public.sync_pull(timestamptz) to authenticated;

-- ---------- 即時同步 ----------
-- 有變動時通知前端重新拉取（實際讀取仍受 RLS 限制）
alter publication supabase_realtime add table public.groups, public.group_members;
