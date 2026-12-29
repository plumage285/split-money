-- 收據辨識次數測試（SPEC 11.1）
-- 全部在一個交易中執行，最後 rollback。最後輸出 all_tests_passed 代表全部通過。

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@test.invalid');

insert into public.profiles (id, display_name, is_admin) values
  ('00000000-0000-4000-8000-0000000000a1', '測試甲', false),
  ('00000000-0000-4000-8000-0000000000b1', '測試乙', true);

-- 測試時把每人每天的上限設成 3（交易最後會還原）
update public.app_settings set value = '3' where key = 'receipt_daily_limit';

insert into public.persons (id, user_id, created_by) values
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b1');

set local role authenticated;

-- 沒登入不能掃描
set local request.jwt.claims = '{"role": "authenticated"}';
do $$
begin
  begin
    perform public.take_receipt_scan(3);
    assert false, '沒登入應該不能掃描';
  exception when others then
    assert sqlerrm = 'not_signed_in', '沒登入的錯誤碼不對：' || sqlerrm;
  end;
end $$;

-- 甲：上限 3 次，第 4 次被拒絕，而且不會多記；舊版傳的 p_limit 不影響上限
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
do $$
declare r jsonb;
begin
  r := public.take_receipt_scan();
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 2 and (r->>'limit')::int = 3,
    '第 1 次應剩 2 次：' || r::text;
  assert (r->>'items')::boolean, '預設要讀明細：' || r::text;
  perform public.take_receipt_scan(100);
  r := public.take_receipt_scan();
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 0, '第 3 次應剩 0 次：' || r::text;
  r := public.take_receipt_scan();
  assert not (r->>'allowed')::boolean, '第 4 次應被拒絕：' || r::text;

  -- 不是 admin 不能看或改設定
  begin
    perform public.admin_get_settings();
    assert false, '非 admin 不應該能讀設定';
  exception when others then
    assert sqlerrm = 'not_admin', '錯誤碼不對：' || sqlerrm;
  end;
  begin
    perform public.admin_set_setting('receipt_items', 'false');
    assert false, '非 admin 不應該能改設定';
  exception when others then
    assert sqlerrm = 'not_admin', '錯誤碼不對：' || sqlerrm;
  end;

  -- 使用者不能直接讀寫次數表
  begin
    perform count(*) from public.receipt_scans;
    assert false, '不應該能直接讀次數表';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 乙（admin）：次數另外算；可以讀和改設定，改了馬上生效
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
declare r jsonb;
begin
  r := public.take_receipt_scan();
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 2, '乙應該從 3 次開始：' || r::text;

  r := public.admin_get_settings();
  assert (r->>'receipt_daily_limit')::int = 3 and (r->>'receipt_items')::boolean, '設定不對：' || r::text;
  assert (r->>'scans_today')::int >= 4 and (r->>'scanners_today')::int >= 2, '今天的統計不對：' || r::text;

  perform public.admin_set_setting('receipt_items', 'false');
  perform public.admin_set_setting('receipt_daily_limit', '10');
  r := public.take_receipt_scan();
  assert not (r->>'items')::boolean and (r->>'limit')::int = 10 and (r->>'remaining')::int = 8,
    '改了設定應該馬上生效：' || r::text;

  begin
    perform public.admin_set_setting('receipt_daily_limit', '0');
    assert false, '上限 0 應該被拒絕';
  exception when others then
    assert sqlerrm = 'invalid_value', '錯誤碼不對：' || sqlerrm;
  end;
  begin
    perform public.admin_set_setting('receipt_daily_limit', '2.5');
    assert false, '小數應該被拒絕';
  exception when others then
    assert sqlerrm = 'invalid_value', '錯誤碼不對：' || sqlerrm;
  end;
  begin
    perform public.admin_set_setting('receipt_items', '"yes"');
    assert false, '開關只能是 true / false';
  exception when others then
    assert sqlerrm = 'invalid_value', '錯誤碼不對：' || sqlerrm;
  end;
  begin
    perform public.admin_set_setting('something_else', 'true');
    assert false, '不認得的設定應該被拒絕';
  exception when others then
    assert sqlerrm = 'invalid_key', '錯誤碼不對：' || sqlerrm;
  end;
  begin
    perform count(*) from public.app_settings;
    assert false, '不應該能直接讀設定表';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 失敗時退回：只能用自己剛拿到的票，而且只能用一次
-- 上限改回 3，甲已經用完
reset role;
update public.app_settings set value = '3' where key = 'receipt_daily_limit';
set local role authenticated;
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
create temp table a_ticket on commit drop as select null::uuid as id;
grant all on a_ticket to authenticated;
do $$
declare r jsonb;
begin
  -- 甲的次數已經用完：拿不到票
  r := public.take_receipt_scan();
  assert not (r->>'allowed')::boolean and r->'ticket' is null, '用完時不應該有票：' || r::text;
end $$;

set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
declare
  r jsonb;
  left_after int;
begin
  -- 乙已經用了 2 次
  r := public.take_receipt_scan();
  assert (r->>'remaining')::int = 0 and r->>'ticket' is not null, '應該拿到票：' || r::text;
  left_after := public.refund_receipt_scan((r->>'ticket')::uuid);
  assert left_after = 1, '退回後應該剩 1 次：' || coalesce(left_after::text, 'null');
  assert public.refund_receipt_scan((r->>'ticket')::uuid) is null, '同一張票不能用兩次';
  assert public.refund_receipt_scan(gen_random_uuid()) is null, '不存在的票不能退';
  r := public.take_receipt_scan();
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 0, '退回的那次要能再用：' || r::text;
  update a_ticket set id = (r->>'ticket')::uuid;
  begin
    perform count(*) from public.receipt_scan_tickets;
    assert false, '不應該能直接讀票';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 別人的票不能用
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
do $$
begin
  assert public.refund_receipt_scan((select id from a_ticket)) is null, '不能用別人的票';
end $$;

reset role;
do $$
begin
  assert (select count from public.receipt_scans where person_id = '00000000-0000-4000-8000-0000000000a2') = 3,
    '甲被拒絕的那次不應該記進去';
end $$;

select 'all_tests_passed' as result;
rollback;
