-- 管理後台（SPEC 3.4.1）：全部都是虛擬成員的家庭也能建立
-- 例如一家人都不用手機，由其他人幫忙記帳；戶長可以是已有的虛擬成員或新增一位

create or replace function public.admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._assert_admin();
  return jsonb_build_object(
    'families', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id,
        'name', f.name,
        'head_person_id', f.head_person_id,
        'created_at', f.created_at,
        'members', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'person_id', p.id,
            'display_name', public.person_name(p.id),
            'avatar_url', pr.avatar_url,
            'is_virtual', p.user_id is null
          ) order by fm.added_at), '[]'::jsonb)
          from public.family_members fm
          join public.persons p on p.id = fm.person_id
          left join public.profiles pr on pr.id = p.user_id
          where fm.family_id = f.id
        )
      ) order by f.created_at), '[]'::jsonb)
      from public.families f
    ),
    'groups', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', g.id,
        'name', g.name,
        'currency', g.currency,
        'color', g.color,
        'archived_at', g.archived_at,
        'created_at', g.created_at,
        'creator', public.person_name(g.creator_person_id),
        'member_count', (select count(*) from public.group_members gm
          where gm.group_id = g.id and gm.left_at is null),
        'expense_count', (select count(*) from public.expenses e
          where e.group_id = g.id and e.deleted_at is null),
        'total', (select coalesce(sum(e.amount), 0) from public.expenses e
          where e.group_id = g.id and e.deleted_at is null)
          - (select coalesce(sum(r.amount), 0) from public.expense_refunds r
            join public.expenses e on e.id = r.expense_id
            where r.group_id = g.id and r.deleted_at is null and e.deleted_at is null)
      ) order by g.created_at desc), '[]'::jsonb)
      from public.groups g
    ),
    'users', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id', p.id,
        'display_name', pr.display_name,
        'avatar_url', pr.avatar_url,
        'is_admin', pr.is_admin,
        'created_at', pr.created_at,
        'last_sign_in_at', u.last_sign_in_at,
        'family_id', public.family_of(p.id),
        'group_count', (select count(*) from public.group_members gm
          where gm.person_id = p.id and gm.left_at is null)
      ) order by pr.created_at), '[]'::jsonb)
      from public.profiles pr
      join auth.users u on u.id = pr.id
      join public.persons p on p.user_id = pr.id and p.merged_into is null
    ),
    -- 虛擬成員（沒有用手機的人），列出所在群組，同名時才分得出來
    'virtual_persons', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id', p.id,
        'display_name', p.display_name,
        'family_id', public.family_of(p.id),
        'groups', (select coalesce(jsonb_agg(g.name order by g.created_at), '[]'::jsonb)
          from public.group_members gm join public.groups g on g.id = gm.group_id
          where gm.person_id = p.id and gm.left_at is null)
      ) order by p.display_name), '[]'::jsonb)
      from public.persons p
      where p.user_id is null and p.merged_into is null
    )
  );
end
$$;

drop function public.admin_create_family(uuid, text, uuid);

-- p_head：{"kind": "existing", "person_id": "..."} 或 {"kind": "virtual", "person_id": "...", "display_name": "..."}
-- 戶長也是第一位成員
create function public.admin_create_family(p_family_id uuid, p_name text, p_head jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  head uuid;
  head_name text;
begin
  perform public._assert_admin();
  if exists (select 1 from public.families where id = p_family_id) then
    return; -- 重送
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 30 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;

  if p_head->>'kind' = 'virtual' then
    head := (p_head->>'person_id')::uuid;
    head_name := btrim(p_head->>'display_name');
    if head is null or head_name is null or char_length(head_name) not between 1 and 30 then
      raise exception 'invalid_name' using errcode = 'P0001';
    end if;
    insert into public.persons (id, display_name, created_by)
    values (head, head_name, auth.uid())
    on conflict (id) do nothing;
  else
    head := public.resolve_person((p_head->>'person_id')::uuid);
  end if;

  if head is null or not exists (select 1 from public.persons where id = head) then
    raise exception 'person_not_found' using errcode = 'P0001';
  end if;
  if public.family_of(head) is not null then
    raise exception 'already_in_family' using errcode = 'P0001';
  end if;
  insert into public.families (id, name, head_person_id) values (p_family_id, btrim(p_name), head);
  insert into public.family_members (family_id, person_id) values (p_family_id, head);
  perform public._touch_family_groups(p_family_id);
end
$$;

revoke execute on function public.admin_create_family(uuid, text, jsonb) from public, anon;
grant execute on function public.admin_create_family(uuid, text, jsonb) to authenticated;
