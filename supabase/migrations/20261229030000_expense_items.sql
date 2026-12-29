-- 品項清單與分攤方式（SPEC 5.6.3）
-- 1. expenses 加上 items（品項清單）和 split_detail（每人自訂金額 / 依品項分攤的設定）
--    兩個欄位只用來顯示和在編輯時還原畫面，結算一律看 expense_splits
-- 2. upsert_expense 檢查並存下這兩個欄位
-- 3. 成員退出、被移除或虛擬成員被認領時，這兩個欄位裡的 person_id 也一起換掉

alter table public.expenses
  add column items jsonb,
  add column split_detail jsonb;

-- 新增或修改帳款；多人付款時多帶 payers: [{person_id, amount_original, amount}]（至少兩人）
-- 另外可以帶 items（品項清單）和 split_detail（分攤方式），只用來顯示和還原畫面（SPEC 5.6.3）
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
  v_items jsonb := nullif(p->'items', 'null'::jsonb);
  detail jsonb := nullif(p->'split_detail', 'null'::jsonb);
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

  -- 品項清單：最多 40 項，品名 1～60 字，金額大於 0，分給的人都是群組成員
  if v_items is not null then
    if jsonb_typeof(v_items) <> 'array' then
      raise exception 'invalid_items' using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_items) > 40 then
      raise exception 'invalid_items' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_items) x
      where case
        when jsonb_typeof(x) <> 'object' then true
        when char_length(btrim(coalesce(x->>'name', ''))) not between 1 and 60 then true
        when char_length(coalesce(x->>'translation', '')) > 60 then true
        when coalesce(jsonb_typeof(x->'amount'), '') <> 'number' then true
        when (x->>'amount')::numeric <= 0 then true
        else coalesce(jsonb_typeof(x->'people'), 'null') not in ('array', 'null')
      end
    ) or exists (
      select 1 from jsonb_array_elements(v_items) x,
        jsonb_array_elements_text(case when jsonb_typeof(x) = 'object' and jsonb_typeof(x->'people') = 'array'
          then x->'people' else '[]'::jsonb end) pid
      where not public._is_active_member(gid, public.resolve_person(pid::uuid))
    ) then
      raise exception 'invalid_items' using errcode = 'P0001';
    end if;
    if jsonb_array_length(v_items) = 0 then
      v_items := null;
    end if;
  end if;

  -- 分攤方式：每人自訂金額或依品項分攤；裡面的人都要是群組成員
  if detail is not null then
    if jsonb_typeof(detail) <> 'object' then
      raise exception 'invalid_split_detail' using errcode = 'P0001';
    end if;
    if detail->>'mode' = 'custom' then
      if coalesce(jsonb_typeof(detail->'amounts'), '') <> 'object' then
        raise exception 'invalid_split_detail' using errcode = 'P0001';
      end if;
      if exists (
        select 1 from jsonb_each(detail->'amounts') a
        where case
          when jsonb_typeof(a.value) <> 'number' then true
          when (a.value::text)::numeric <= 0 then true
          else not public._is_active_member(gid, public.resolve_person(a.key::uuid))
        end
      ) then
        raise exception 'invalid_split_detail' using errcode = 'P0001';
      end if;
    elsif detail->>'mode' = 'items' then
      if v_items is null or coalesce(jsonb_typeof(detail->'shared'), '') <> 'array'
        or coalesce(detail->>'diff', '') not in ('proportional', 'shared') then
        raise exception 'invalid_split_detail' using errcode = 'P0001';
      end if;
      if exists (
        select 1 from jsonb_array_elements_text(detail->'shared') pid
        where not public._is_active_member(gid, public.resolve_person(pid::uuid))
      ) then
        raise exception 'invalid_split_detail' using errcode = 'P0001';
      end if;
    else
      raise exception 'invalid_split_detail' using errcode = 'P0001';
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
      payer_person_id, occurred_at, note, created_by, items, split_detail
    ) values (
      eid, gid, btrim(p->>'title'), coalesce(p->>'category', 'other'),
      (p->>'amount_original')::numeric, p->>'currency', coalesce((p->>'exchange_rate')::numeric, 1), total,
      payer, (p->>'occurred_at')::timestamptz, nullif(btrim(coalesce(p->>'note', '')), ''),
      public.my_person_id(), v_items, detail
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
      note = nullif(btrim(coalesce(p->>'note', '')), ''),
      items = v_items,
      split_detail = detail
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

-- 原本的轉移邏輯改名，外面包一層再處理 items、split_detail 裡的 person_id
alter function public._reassign_records(uuid, uuid, uuid) rename to _reassign_ledger;

create function public._reassign_records(p_from uuid, p_to uuid, p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._reassign_ledger(p_from, p_to, p_group_id);

  -- person_id 是 UUID，直接換字串不會誤換到別的內容
  update public.expenses
  set items = replace(items::text, p_from::text, p_to::text)::jsonb,
    split_detail = replace(split_detail::text, p_from::text, p_to::text)::jsonb,
    updated_at = now()
  where (p_group_id is null or group_id = p_group_id)
    and (items::text like '%' || p_from::text || '%'
      or split_detail::text like '%' || p_from::text || '%');
end
$$;

revoke execute on function public._reassign_ledger(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public._reassign_records(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.upsert_expense(jsonb) from public, anon;
grant execute on function public.upsert_expense(jsonb) to authenticated;
