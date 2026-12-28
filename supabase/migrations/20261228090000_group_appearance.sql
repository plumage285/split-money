-- 群組外觀：顏色與背景圖案，群組成員都可以修改

alter table public.groups
  add column color text not null default 'orange'
    check (color in ('orange', 'yellow', 'pink', 'teal', 'green', 'blue', 'purple', 'sand')),
  add column pattern text not null default 'plane'
    check (pattern in ('none', 'plane', 'car', 'tent', 'cutlery', 'ticket'));

-- 既有群組分散到不同顏色，列表才不會全部同色
update public.groups
set color = (array['orange', 'yellow', 'pink', 'teal', 'green', 'blue', 'purple', 'sand'])
  [1 + abs(hashtext(id::text)) % 8];

drop function public.create_group(uuid, text, text, text, jsonb);

create function public.create_group(
  p_group_id uuid,
  p_name text,
  p_currency text,
  p_invite_token text,
  p_members jsonb,
  p_color text default null,
  p_pattern text default null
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

  insert into public.groups (id, name, currency, creator_person_id, invite_token, color, pattern)
  values (p_group_id, btrim(p_name), coalesce(p_currency, 'TWD'), me, p_invite_token,
          coalesce(p_color, 'orange'), coalesce(p_pattern, 'plane'));

  insert into public.group_members (group_id, person_id) values (p_group_id, me);
  perform public._log(p_group_id, 'group_created', p_group_id, jsonb_build_object('name', btrim(p_name)));

  perform public._add_members(p_group_id, p_members);
end
$$;

create function public.set_group_appearance(p_group_id uuid, p_color text, p_pattern text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_color text;
  old_pattern text;
begin
  perform public._assert_editable(p_group_id);
  select color, pattern into old_color, old_pattern from public.groups where id = p_group_id;
  if old_color = p_color and old_pattern = p_pattern then
    return;
  end if;
  begin
    update public.groups set color = p_color, pattern = p_pattern where id = p_group_id;
  exception when check_violation then
    raise exception 'invalid_appearance' using errcode = 'P0001';
  end;
  perform public._log(p_group_id, 'appearance_changed', p_group_id,
    public._diff(jsonb_build_object('color', old_color, 'pattern', old_pattern),
                 jsonb_build_object('color', p_color, 'pattern', p_pattern)));
end
$$;

revoke execute on function public.create_group(uuid, text, text, text, jsonb, text, text) from public, anon;
revoke execute on function public.set_group_appearance(uuid, text, text) from public, anon;
grant execute on function public.create_group(uuid, text, text, text, jsonb, text, text) to authenticated;
grant execute on function public.set_group_appearance(uuid, text, text) to authenticated;
