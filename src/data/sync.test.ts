import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 模擬伺服器：每個 RPC 由測試自行決定回應
const rpc = vi.fn()
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}))

const { db, setMeta, clearLocalData } = await import('./db')
const { isTransient, sync } = await import('./sync')
const { createGroup, addGroupMembers, discardFailed } = await import('./mutations')
const { saveExpense } = await import('./ledgerMutations')

const ME = 'me-person-id'
const FRIEND = 'friend-person-id'

function pullResult(overrides: Record<string, unknown> = {}) {
  return {
    server_time: '2027-01-01T00:00:00Z',
    me: ME,
    group_ids: [],
    groups: [],
    group_members: [],
    persons: [],
    ...overrides,
  }
}

function setOnline(online: boolean) {
  Object.defineProperty(globalThis.navigator, 'onLine', { value: online, configurable: true })
}

beforeEach(async () => {
  rpc.mockReset()
  await clearLocalData()
  await setMeta('me', ME)
  setOnline(true)
})

describe('離線建立群組', () => {
  it('寫進本機並放進待同步佇列', async () => {
    setOnline(false)
    const groupId = await createGroup({
      name: ' 東京行 ',
      currency: 'JPY',
      members: [{ kind: 'virtual', displayName: '小明' }],
    })

    const group = await db.groups.get(groupId)
    expect(group).toMatchObject({
      name: '東京行',
      currency: 'JPY',
      creatorPersonId: ME,
      pending: true,
    })

    const members = await db.groupMembers.where('groupId').equals(groupId).toArray()
    expect(members).toHaveLength(2)

    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ op: 'create_group', groupId, status: 'pending' })
    expect(outbox[0].args.p_members).toEqual([
      expect.objectContaining({ kind: 'virtual', display_name: '小明' }),
    ])

    // 離線時不會呼叫伺服器
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('上傳', () => {
  it('成功後從佇列移除，並用伺服器資料取代本機資料', async () => {
    setOnline(false)
    const groupId = await createGroup({ name: '聚餐', currency: 'TWD', members: [] })
    setOnline(true)

    rpc.mockImplementation(async (fn: string) => {
      if (fn === 'create_group') return { data: null, error: null }
      return {
        data: pullResult({
          group_ids: [groupId],
          groups: [
            {
              id: groupId,
              name: '聚餐',
              currency: 'TWD',
              creator_person_id: ME,
              invite_token: 'token',
              archived_at: null,
              created_at: '2027-01-01T00:00:00Z',
            },
          ],
        }),
        error: null,
      }
    })

    await sync()

    expect(rpc).toHaveBeenCalledWith(
      'create_group',
      expect.objectContaining({ p_group_id: groupId }),
    )
    expect(await db.outbox.count()).toBe(0)
    expect((await db.groups.get(groupId))?.pending).toBeUndefined()
  })

  it('網路錯誤時保留在佇列，下次再試', async () => {
    setOnline(false)
    await createGroup({ name: '聚餐', currency: 'TWD', members: [] })
    setOnline(true)

    rpc.mockImplementation(async (fn: string) => {
      if (fn === 'create_group') return { data: null, error: { message: 'Failed to fetch' } }
      return { data: pullResult(), error: null }
    })
    await sync()

    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect(outbox[0].status).toBe('pending')
  })

  it('伺服器拒絕時標記失敗，並繼續處理後面的操作', async () => {
    setOnline(false)
    const g1 = await createGroup({ name: 'A', currency: 'TWD', members: [] })
    const g2 = await createGroup({ name: 'B', currency: 'TWD', members: [] })
    setOnline(true)

    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'create_group' && args.p_group_id === g1) {
        return { data: null, error: { code: 'P0001', message: 'duplicate_name' } }
      }
      if (fn === 'create_group') return { data: null, error: null }
      return { data: pullResult({ group_ids: [g2] }), error: null }
    })
    await sync()

    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ groupId: g1, status: 'failed', error: 'duplicate_name' })
    // 失敗的群組還在佇列中，同步時不會被當成已離開的群組刪掉
    expect(await db.groups.get(g1)).toBeDefined()
  })
})

describe('拉取', () => {
  it('移除已經不在的群組和它的成員', async () => {
    await db.groups.put({
      id: 'old',
      name: '舊群組',
      currency: 'TWD',
      creatorPersonId: ME,
      inviteToken: 't',
      archivedAt: null,
      createdAt: '2026-01-01T00:00:00Z',
    })
    await db.groupMembers.put({
      groupId: 'old',
      personId: ME,
      joinedAt: '2026-01-01',
      leftAt: null,
    })
    await setMeta('groupIds', ['old'])

    rpc.mockResolvedValue({ data: pullResult({ group_ids: [] }), error: null })
    await sync()

    expect(await db.groups.get('old')).toBeUndefined()
    expect(await db.groupMembers.where('groupId').equals('old').count()).toBe(0)
  })

  it('出現新的群組時，重新完整拉取一次', async () => {
    await setMeta('cursor', '2026-12-01T00:00:00Z')
    await setMeta('groupIds', [])

    rpc.mockResolvedValue({ data: pullResult({ group_ids: ['new-group'] }), error: null })
    await sync()

    const pulls = rpc.mock.calls.filter(([fn]) => fn === 'sync_pull')
    expect(pulls).toHaveLength(2)
    expect(pulls[0][1].p_since).not.toBeNull()
    expect(pulls[1][1].p_since).toBeNull()
  })

  it('增量拉取時往前多抓幾秒', async () => {
    await setMeta('cursor', '2027-01-01T00:00:10.000Z')
    rpc.mockResolvedValue({ data: pullResult(), error: null })
    await sync()
    expect(rpc).toHaveBeenCalledWith('sync_pull', { p_since: '2027-01-01T00:00:05.000Z' })
  })
})

describe('新增成員', () => {
  it('搜尋到的人先存進本機，讓畫面能立即顯示', async () => {
    setOnline(false)
    const groupId = await createGroup({ name: '聚餐', currency: 'TWD', members: [] })
    await addGroupMembers(groupId, [
      {
        kind: 'existing',
        person: { id: FRIEND, userId: 'u', displayName: '阿華', avatarUrl: null },
      },
    ])

    expect(await db.persons.get(FRIEND)).toMatchObject({ displayName: '阿華' })
    const ops = (await db.outbox.toArray()).map((o) => o.op)
    expect(ops).toEqual(['create_group', 'add_group_members'])
  })
})

describe('帳款同步', () => {
  const serverExpense = (title: string) => ({
    id: 'e1',
    group_id: 'g1',
    title,
    category: 'food',
    amount_original: '100.00',
    currency: 'TWD',
    exchange_rate: '1.00000000',
    amount: 100,
    payer_person_id: ME,
    occurred_at: '2027-01-01T00:00:00Z',
    note: null,
    created_by: ME,
    created_at: '2027-01-01T00:00:00Z',
    deleted_at: null,
  })

  it('拉取時整批取代分攤，並把數字欄位轉成數字', async () => {
    await db.expenseSplits.bulkPut([
      { expenseId: 'e1', personId: ME, share: 50 },
      { expenseId: 'e1', personId: FRIEND, share: 50 },
    ])
    rpc.mockResolvedValue({
      data: pullResult({
        group_ids: ['g1'],
        expenses: [serverExpense('晚餐')],
        expense_splits: [{ expense_id: 'e1', person_id: ME, share: 100 }],
      }),
      error: null,
    })
    await sync()

    expect(await db.expenses.get('e1')).toMatchObject({ amountOriginal: 100, exchangeRate: 1 })
    expect(await db.expenseSplits.where('expenseId').equals('e1').toArray()).toEqual([
      { expenseId: 'e1', personId: ME, share: 100 },
    ])
  })

  it('拉取退款，並把原幣金額轉成數字', async () => {
    rpc.mockImplementation(async (fn: string) =>
      fn === 'sync_pull_refunds'
        ? {
            data: [
              {
                id: 'r1',
                group_id: 'g1',
                expense_id: 'e1',
                received_by_person_id: ME,
                amount_original: '40.00',
                amount: 40,
                occurred_at: '2027-01-02T00:00:00Z',
                note: null,
                created_by: ME,
                created_at: '2027-01-02T00:00:00Z',
                deleted_at: null,
              },
            ],
            error: null,
          }
        : {
            data: pullResult({ group_ids: ['g1'], expenses: [serverExpense('晚餐')] }),
            error: null,
          },
    )
    await sync()

    expect(await db.refunds.get('r1')).toMatchObject({
      expenseId: 'e1',
      receivedByPersonId: ME,
      amountOriginal: 40,
      amount: 40,
    })
  })

  it('本機還沒上傳的修改不會被伺服器的舊資料覆蓋', async () => {
    setOnline(false)
    await saveExpense({
      id: 'e1',
      groupId: 'g1',
      title: '本機改過的標題',
      category: 'food',
      amountOriginal: 100,
      currency: 'TWD',
      exchangeRate: 1,
      amount: 100,
      payerPersonId: ME,
      occurredAt: '2027-01-01T00:00:00Z',
      note: '',
      splits: { [ME]: 100 },
    })
    setOnline(true)

    rpc.mockImplementation(async (fn: string) => {
      if (fn === 'upsert_expense') return { data: null, error: { message: 'Failed to fetch' } }
      return {
        data: pullResult({ group_ids: ['g1'], expenses: [serverExpense('伺服器的舊標題')] }),
        error: null,
      }
    })
    await sync()

    expect((await db.expenses.get('e1'))?.title).toBe('本機改過的標題')
  })
})

describe('錯誤分類', () => {
  it('網路問題、登入憑證過期、資料庫忙碌都之後重試', () => {
    expect(isTransient({ message: 'Failed to fetch' })).toBe(true)
    expect(isTransient({ code: 'PGRST301', message: 'JWT expired' })).toBe(true)
    expect(isTransient({ code: '57014' })).toBe(true)
  })

  it('伺服器拒絕的資料不重試', () => {
    expect(isTransient({ code: 'P0001', message: 'archived' })).toBe(false)
    expect(isTransient({ code: '42501' })).toBe(false)
  })
})

describe('放棄同步失敗的操作', () => {
  it('新增的帳款從本機移除，並重新完整下載', async () => {
    await saveExpense({
      groupId: 'g1',
      title: '晚餐',
      category: 'food',
      amountOriginal: 100,
      currency: 'TWD',
      exchangeRate: 1,
      amount: 100,
      payerPersonId: ME,
      occurredAt: '2027-01-01T00:00:00Z',
      note: '',
      splits: { [ME]: 100 },
    })
    const [item] = await db.outbox.toArray()
    await db.outbox.update(item.id!, { status: 'failed', error: 'archived' })
    await setMeta('cursor', '2027-01-01T00:00:00Z')

    rpc.mockResolvedValue({ data: pullResult(), error: null })
    await discardFailed(item.id!)

    expect(await db.expenses.count()).toBe(0)
    expect(await db.expenseSplits.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
    // 完整下載：since 是 null
    expect(rpc).toHaveBeenCalledWith('sync_pull', { p_since: null })
  })

  it('離線建立但被拒絕的群組整個移除', async () => {
    setOnline(false)
    const groupId = await createGroup({ name: '聚餐', currency: 'TWD', members: [] })
    setOnline(true)
    const [item] = await db.outbox.toArray()
    await db.outbox.update(item.id!, { status: 'failed', error: 'x' })

    rpc.mockResolvedValue({ data: pullResult(), error: null })
    await discardFailed(item.id!)

    expect(await db.groups.get(groupId)).toBeUndefined()
    expect(await db.groupMembers.where('groupId').equals(groupId).count()).toBe(0)
  })
})
