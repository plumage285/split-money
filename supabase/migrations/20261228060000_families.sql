-- 階段 6：家庭（SPEC 4、5.11、6.4 ~ 6.6）
-- 家庭是全域的，一人只能在一個家庭；每個群組再決定要不要以家庭為單位結算。

-- ---------- 資料表 ----------

create table public.families (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 1 and 30),
  head_person_id uuid not null references public.persons (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.family_members (
  family_id uuid not null references public.families (id) on delete cascade,
  -- unique：一人只能在一個家庭
  person_id uuid not null unique references public.persons (id),
  added_at timestamptz not null default now(),
  primary key (family_id, person_id)
);

-- 群組內的家庭模式；head_person_id 為 null 時使用家庭的戶長
create table public.group_family_settings (
  group_id uuid not null references public.groups (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  enabled boolean not null default false,
  head_person_id uuid references public.persons (id),
  updated_at timestamptz not null default now(),
  primary key (group_id, family_id)
);

create trigger families_touch before update on public.families
  for each row execute function public.touch_updated_at();
create trigger group_family_settings_touch before update on public.group_family_settings
  for each row execute function public.touch_updated_at();

-- ---------- 權限輔助函式 ----------

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

create function public.my_family_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select family_id from public.family_members where person_id = public.my_person_id()
$$;

create function public.family_of(p_person_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select family_id from public.family_members where person_id = p_person_id
$$;

-- 看得到某個家庭：自己是成員，或家庭裡有人和自己同群組
create function public.can_see_family(p_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.my_family_id() = p_family_id
    or exists (
      select 1
      from public.family_members fm
      join public.group_members gm on gm.person_id = fm.person_id and gm.left_at is null
      where fm.family_id = p_family_id and public.is_group_member(gm.group_id)
    )
$$;

revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.my_family_id() from public, anon;
revoke execute on function public.family_of(uuid) from public, anon;
revoke execute on function public.can_see_family(uuid) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.my_family_id() to authenticated;
grant execute on function public.family_of(uuid) to authenticated;
grant execute on function public.can_see_family(uuid) to authenticated;

-- ---------- RLS ----------

alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.group_family_settings enable row level security;

create policy "read visible families" on public.families for select to authenticated
  using (public.can_see_family(id));
create policy "read visible family members" on public.family_members for select to authenticated
  using (public.can_see_family(family_id));
create policy "members read group family settings" on public.group_family_settings for select to authenticated
  using (public.is_group_member(group_id));

grant select on public.families, public.family_members, public.group_family_settings to authenticated;

-- 家庭裡的人也要看得到（例如還沒加入任何群組的虛擬成員小孩）
drop policy "read visible persons" on public.persons;
create policy "read visible persons"
  on public.persons for select to authenticated
  using (
    user_id = auth.uid()
    or created_by = auth.uid()
    or exists (
      select 1 from public.group_members gm
      where gm.person_id = persons.id and public.is_group_member(gm.group_id)
    )
    or public.family_of(id) = public.my_family_id()
  );

-- ---------- 內部工具 ----------

create function public._assert_family_editor(p_family_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.families where id = p_family_id) then
    raise exception 'family_not_found' using errcode = 'P0001';
  end if;
  if public.my_family_id() is distinct from p_family_id and not public.is_admin() then
    raise exception 'not_family_member' using errcode = 'P0001';
  end if;
end
$$;

revoke execute on function public._assert_family_editor(uuid) from public, anon, authenticated;

-- 讓有這個家庭成員的群組都重新同步（家庭變動會影響結算）
create function public._touch_family_groups(p_family_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.groups g set updated_at = now()
  where exists (
    select 1 from public.group_members gm
    join public.family_members fm on fm.person_id = gm.person_id
    where gm.group_id = g.id and fm.family_id = p_family_id
  )
$$;

revoke execute on function public._touch_family_groups(uuid) from public, anon, authenticated;

-- ---------- 家庭 RPC（SPEC 5.11） ----------

create function public.create_family(p_family_id uuid, p_name text)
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
  if public.my_family_id() = p_family_id then
    return; -- 重送
  end if;
  if public.my_family_id() is not null then
    raise exception 'already_in_family' using errcode = 'P0001';
  end if;
  if char_length(btrim(p_name)) not between 1 and 30 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  insert into public.families (id, name, head_person_id) values (p_family_id, btrim(p_name), me);
  insert into public.family_members (family_id, person_id) values (p_family_id, me);
end
$$;

create function public.rename_family(p_family_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._assert_family_editor(p_family_id);
  if char_length(btrim(p_name)) not between 1 and 30 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  update public.families set name = btrim(p_name) where id = p_family_id;
end
$$;

-- p_member：{"kind": "existing", "person_id": "..."} 或 {"kind": "virtual", "person_id": "...", "display_name": "..."}
-- 加入不需要對方確認（SPEC 5.11）
create function public.add_family_member(p_family_id uuid, p_member jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pid uuid;
  pname text;
  current_family uuid;
begin
  perform public._assert_family_editor(p_family_id);

  if p_member->>'kind' = 'virtual' then
    pid := (p_member->>'person_id')::uuid;
    pname := btrim(p_member->>'display_name');
    if pname is null or char_length(pname) not between 1 and 30 then
      raise exception 'invalid_name' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.family_members fm
      where fm.family_id = p_family_id
        and lower(btrim(public.person_name(fm.person_id))) = lower(pname)
        and fm.person_id <> pid
    ) then
      raise exception 'duplicate_name' using errcode = 'P0001';
    end if;
    insert into public.persons (id, display_name, created_by)
    values (pid, pname, auth.uid())
    on conflict (id) do nothing;
  else
    pid := public.resolve_person((p_member->>'person_id')::uuid);
    if pid is null then
      raise exception 'person_not_found' using errcode = 'P0001';
    end if;
  end if;

  current_family := public.family_of(pid);
  if current_family = p_family_id then
    return; -- 重送
  end if;
  if current_family is not null then
    raise exception 'already_in_family' using errcode = 'P0001';
  end if;

  insert into public.family_members (family_id, person_id) values (p_family_id, pid);
  perform public._touch_family_groups(p_family_id);
end
$$;

-- 移除成員，也用來退出家庭；移除戶長時改由下一位成員擔任，沒有成員就刪除家庭
create function public.remove_family_member(p_family_id uuid, p_person_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_head uuid;
begin
  perform public._assert_family_editor(p_family_id);
  if public.family_of(p_person_id) is distinct from p_family_id then
    return; -- 重送
  end if;

  perform public._touch_family_groups(p_family_id);
  delete from public.family_members where family_id = p_family_id and person_id = p_person_id;
  update public.group_family_settings set head_person_id = null
  where family_id = p_family_id and head_person_id = p_person_id;

  if exists (select 1 from public.families where id = p_family_id and head_person_id = p_person_id) then
    -- 優先讓真實使用者當戶長
    select fm.person_id into next_head
    from public.family_members fm
    join public.persons p on p.id = fm.person_id
    where fm.family_id = p_family_id
    order by (p.user_id is null), fm.added_at
    limit 1;

    if next_head is null then
      delete from public.families where id = p_family_id;
    else
      update public.families set head_person_id = next_head where id = p_family_id;
    end if;
  end if;
end
$$;

create function public.set_family_head(p_family_id uuid, p_person_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._assert_family_editor(p_family_id);
  if public.family_of(p_person_id) is distinct from p_family_id then
    raise exception 'not_family_member' using errcode = 'P0001';
  end if;
  update public.families set head_person_id = p_person_id where id = p_family_id;
  perform public._touch_family_groups(p_family_id);
end
$$;

-- 群組內的家庭模式（SPEC 5.9：只有該家庭的成員或 admin 可以改）
create function public.set_group_family(
  p_group_id uuid,
  p_family_id uuid,
  p_enabled boolean,
  p_head_person_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row public.group_family_settings;
  family_name text;
begin
  perform public._assert_editable(p_group_id);
  perform public._assert_family_editor(p_family_id);

  if p_head_person_id is not null and (
    public.family_of(p_head_person_id) is distinct from p_family_id
    or not public._is_active_member(p_group_id, p_head_person_id)
  ) then
    raise exception 'invalid_head' using errcode = 'P0001';
  end if;

  select * into old_row from public.group_family_settings
  where group_id = p_group_id and family_id = p_family_id;
  select name into family_name from public.families where id = p_family_id;

  insert into public.group_family_settings (group_id, family_id, enabled, head_person_id)
  values (p_group_id, p_family_id, p_enabled, p_head_person_id)
  on conflict (group_id, family_id) do update
    set enabled = excluded.enabled, head_person_id = excluded.head_person_id;

  update public.groups set updated_at = now() where id = p_group_id;

  if coalesce(old_row.enabled, false) <> p_enabled then
    perform public._log(p_group_id, case when p_enabled then 'family_mode_on' else 'family_mode_off' end,
      p_family_id, jsonb_build_object('family', family_name));
  end if;
  if p_enabled and old_row.head_person_id is distinct from p_head_person_id then
    perform public._log(p_group_id, 'family_head_changed', p_family_id, jsonb_build_object(
      'family', family_name,
      'head', public.person_name(coalesce(p_head_person_id,
        (select head_person_id from public.families where id = p_family_id)))
    ));
  end if;
end
$$;

revoke execute on function public.create_family(uuid, text) from public, anon;
revoke execute on function public.rename_family(uuid, text) from public, anon;
revoke execute on function public.add_family_member(uuid, jsonb) from public, anon;
revoke execute on function public.remove_family_member(uuid, uuid) from public, anon;
revoke execute on function public.set_family_head(uuid, uuid) from public, anon;
revoke execute on function public.set_group_family(uuid, uuid, boolean, uuid) from public, anon;
grant execute on function public.create_family(uuid, text) to authenticated;
grant execute on function public.rename_family(uuid, text) to authenticated;
grant execute on function public.add_family_member(uuid, jsonb) to authenticated;
grant execute on function public.remove_family_member(uuid, uuid) to authenticated;
grant execute on function public.set_family_head(uuid, uuid) to authenticated;
grant execute on function public.set_group_family(uuid, uuid, boolean, uuid) to authenticated;

-- ---------- 既有函式：配合家庭調整 ----------

-- 認領：虛擬成員在家庭中時，認領者接替他在家庭中的位置（SPEC 5.4）
create or replace function public._merge_person(p_from uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  from_family uuid := public.family_of(p_from);
  to_family uuid := public.family_of(p_to);
begin
  if from_family is not null and to_family is not null and from_family <> to_family then
    raise exception 'claimant_in_other_family' using errcode = 'P0001';
  end if;

  perform public._reassign_records(p_from, p_to, null);

  delete from public.group_members a
  where a.person_id = p_from
    and exists (
      select 1 from public.group_members b
      where b.group_id = a.group_id and b.person_id = p_to
    );
  update public.group_members set person_id = p_to where person_id = p_from;
  update public.groups set creator_person_id = p_to where creator_person_id = p_from;

  if from_family is not null then
    if to_family is null then
      update public.family_members set person_id = p_to where person_id = p_from;
    else
      delete from public.family_members where person_id = p_from;
    end if;
    update public.families set head_person_id = p_to where head_person_id = p_from;
    perform public._touch_family_groups(from_family);
  end if;
  update public.group_family_settings set head_person_id = p_to where head_person_id = p_from;

  update public.persons set merged_into = p_to where id = p_from;
end
$$;

-- 退出群組：這個群組的家庭戶長設定如果是自己就清掉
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
  update public.group_family_settings set head_person_id = null
  where group_id = p_group_id and head_person_id = me;

  perform public._log(p_group_id, 'member_left', me, jsonb_build_object('name', public.person_name(me)));
end
$$;

-- 搜尋：同家庭 > 曾經同群組 > 其他（SPEC 5.3）；in_family 表示已經屬於某個家庭
drop function public.search_people(text);
create function public.search_people(p_query text)
returns table (
  person_id uuid,
  display_name text,
  avatar_url text,
  is_virtual boolean,
  shared_group boolean,
  same_family boolean,
  in_family boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with
    me as (select public.my_person_id() as id, public.my_family_id() as family_id),
    pattern as (
      select '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%' as p
    ),
    co as (
      select distinct gm2.person_id
      from public.group_members gm1
      join public.group_members gm2 on gm2.group_id = gm1.group_id
      where gm1.person_id = (select id from me)
    ),
    my_family as (
      select person_id from public.family_members where family_id = (select family_id from me)
    ),
    candidates as (
      select p.id, pr.display_name, pr.avatar_url, false as is_virtual
      from public.persons p
      join public.profiles pr on pr.id = p.user_id
      union all
      select p.id, p.display_name, null, true
      from public.persons p
      where p.user_id is null and p.merged_into is null
        and (p.id in (select person_id from co) or p.id in (select person_id from my_family))
    )
  select
    c.id,
    c.display_name,
    c.avatar_url,
    c.is_virtual,
    c.id in (select person_id from co),
    c.id in (select person_id from my_family),
    public.family_of(c.id) is not null
  from candidates c
  where char_length(btrim(p_query)) > 0
    and c.id <> (select id from me)
    and c.display_name ilike (select p from pattern)
  order by 6 desc, 5 desc, c.is_virtual, c.display_name
  limit 20
$$;

revoke execute on function public.search_people(text) from public, anon;
grant execute on function public.search_people(text) to authenticated;

-- 同步：家庭資料量小，每次完整回傳（也就不需要處理刪除）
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
  my_family uuid := public.my_family_id();
  visible_families uuid[];
  member_rows jsonb;
  activity_rows jsonb;
begin
  if me is null then
    raise exception 'not_signed_in' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(group_id), '{}') into my_groups
  from public.group_members where person_id = me and left_at is null;

  select coalesce(array_agg(distinct fm.family_id), '{}') into visible_families
  from public.family_members fm
  where fm.family_id = my_family
    or fm.person_id in (
      select gm.person_id from public.group_members gm
      where gm.group_id = any (my_groups) and gm.left_at is null
    );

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
    'families', (
      select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb)
      from public.families f where f.id = any (visible_families)
    ),
    'family_members', (
      select coalesce(jsonb_agg(to_jsonb(fm)), '[]'::jsonb)
      from public.family_members fm where fm.family_id = any (visible_families)
    ),
    'group_family_settings', (
      select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
      from public.group_family_settings s where s.group_id = any (my_groups)
    ),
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
      where
        -- 自己家庭的成員每次都回傳（不一定在任何群組中）
        p.id in (select fm.person_id from public.family_members fm where fm.family_id = my_family)
        or (
          (
            p.id = me
            or p.id in (select gm.person_id from public.group_members gm where gm.group_id = any (my_groups))
            or p.id in (select a.actor_person_id from public.activities a where a.group_id = any (my_groups))
          )
          and (
            greatest(p.updated_at, pr.updated_at) > since
            or p.id in (select (r->>'person_id')::uuid from jsonb_array_elements(member_rows) r)
            or p.id in (select (r->>'actor_person_id')::uuid from jsonb_array_elements(activity_rows) r)
          )
        )
    )
  );
end
$$;
