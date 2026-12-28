-- 邀請頁也用群組的顏色
create or replace function public.get_invite(p_token text)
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
    'color', g.color,
    'pattern', g.pattern,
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
