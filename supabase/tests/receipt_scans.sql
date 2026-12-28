-- 收據辨識次數測試（SPEC 11.1）
-- 全部在一個交易中執行，最後 rollback。最後輸出 all_tests_passed 代表全部通過。

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-a@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-b@test.invalid');

insert into public.profiles (id, display_name) values
  ('00000000-0000-4000-8000-0000000000a1', '測試甲'),
  ('00000000-0000-4000-8000-0000000000b1', '測試乙');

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

-- 甲：上限 3 次，第 4 次被拒絕，而且不會多記
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000a1", "role": "authenticated"}';
do $$
declare r jsonb;
begin
  r := public.take_receipt_scan(3);
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 2, '第 1 次應剩 2 次：' || r::text;
  perform public.take_receipt_scan(3);
  r := public.take_receipt_scan(3);
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 0, '第 3 次應剩 0 次：' || r::text;
  r := public.take_receipt_scan(3);
  assert not (r->>'allowed')::boolean, '第 4 次應被拒絕：' || r::text;

  begin
    perform public.take_receipt_scan(0);
    assert false, '上限 0 應該被拒絕';
  exception when others then
    assert sqlerrm = 'invalid_limit', '上限錯誤碼不對：' || sqlerrm;
  end;

  -- 使用者不能直接讀寫次數表
  begin
    perform count(*) from public.receipt_scans;
    assert false, '不應該能直接讀次數表';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 乙的次數另外算
set local request.jwt.claims = '{"sub": "00000000-0000-4000-8000-0000000000b1", "role": "authenticated"}';
do $$
declare r jsonb;
begin
  r := public.take_receipt_scan(3);
  assert (r->>'allowed')::boolean and (r->>'remaining')::int = 2, '乙應該從 3 次開始：' || r::text;
end $$;

reset role;
do $$
begin
  assert (select count from public.receipt_scans where person_id = '00000000-0000-4000-8000-0000000000a2') = 3,
    '甲被拒絕的那次不應該記進去';
end $$;

select 'all_tests_passed' as result;
rollback;
