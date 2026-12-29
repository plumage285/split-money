import type { ExpenseItem, SplitDetail } from '../domain/itemSplit'
import type { PayerAmount } from '../domain/payers'
import Dexie, { type EntityTable, type Table } from 'dexie'

/**
 * 手機本地資料庫（SPEC 8）。
 * 畫面一律從這裡讀資料；寫入先存在這裡並放進待同步佇列（outbox），再由 sync.ts 上傳。
 * pending: true 代表這筆資料是本機建立、還沒同步到伺服器。
 */

export interface PersonRow {
  id: string
  userId: string | null
  displayName: string
  avatarUrl: string | null
  mergedInto: string | null
  pending?: boolean
}

export interface GroupRow {
  id: string
  name: string
  currency: string
  creatorPersonId: string
  inviteToken: string
  archivedAt: string | null
  createdAt: string
  /** 群組顏色與背景圖案（lib/groupTheme.ts） */
  color?: string
  pattern?: string
  pending?: boolean
}

export interface GroupMemberRow {
  groupId: string
  personId: string
  joinedAt: string
  leftAt: string | null
  pending?: boolean
}

export interface ExpenseRow {
  id: string
  groupId: string
  title: string
  category: string
  amountOriginal: number
  currency: string
  exchangeRate: number
  /** 結算幣別金額（整數） */
  amount: number
  payerPersonId: string
  /** 多人付款時每個付款人付多少（SPEC 5.6.2）；單人付款時沒有 */
  payers?: PayerAmount[] | null
  /** 品項清單（SPEC 5.6.3）；沒有品項時沒有 */
  items?: ExpenseItem[] | null
  /** 每人自訂金額 / 依品項分攤的設定；均分時沒有 */
  splitDetail?: SplitDetail | null
  occurredAt: string
  note: string | null
  createdBy: string | null
  createdAt: string
  deletedAt: string | null
  pending?: boolean
}

export interface ExpenseSplitRow {
  expenseId: string
  personId: string
  share: number
}

export interface RepaymentRow {
  id: string
  groupId: string
  fromPersonId: string
  toPersonId: string
  amount: number
  occurredAt: string
  createdBy: string | null
  createdAt: string
  deletedAt: string | null
  pending?: boolean
}

/** 帳款的退款（SPEC 5.6.1） */
export interface RefundRow {
  id: string
  groupId: string
  expenseId: string
  receivedByPersonId: string
  /** 帳款原幣金額 */
  amountOriginal: number
  /** 結算幣別金額（整數） */
  amount: number
  occurredAt: string
  note: string | null
  createdBy: string | null
  createdAt: string
  deletedAt: string | null
  pending?: boolean
}

export interface ActivityRow {
  id: string
  groupId: string
  actorPersonId: string | null
  action: string
  targetId: string | null
  diff: Record<string, unknown>
  createdAt: string
}

export interface FamilyRow {
  id: string
  name: string
  headPersonId: string
}

export interface FamilyMemberRow {
  familyId: string
  personId: string
  addedAt: string
}

export interface GroupFamilySettingRow {
  groupId: string
  familyId: string
  enabled: boolean
  /** null 代表使用家庭的戶長 */
  headPersonId: string | null
}

export type OutboxOp =
  | 'create_group'
  | 'add_group_members'
  | 'regenerate_invite'
  | 'rename_group'
  | 'set_group_appearance'
  | 'upsert_expense'
  | 'delete_expense'
  | 'upsert_repayment'
  | 'delete_repayment'
  | 'upsert_refund'
  | 'delete_refund'

export interface OutboxItem {
  id?: number
  op: OutboxOp
  args: Record<string, unknown>
  /** 這筆操作屬於哪個群組，用來顯示「連線後才能使用」 */
  groupId?: string
  createdAt: number
  status: 'pending' | 'failed'
  error?: string
}

export interface MetaRow {
  key: string
  value: unknown
}

export const db = new Dexie('split-money') as Dexie & {
  persons: EntityTable<PersonRow, 'id'>
  groups: EntityTable<GroupRow, 'id'>
  groupMembers: Table<GroupMemberRow, [string, string]>
  outbox: EntityTable<OutboxItem, 'id'>
  meta: EntityTable<MetaRow, 'key'>
  expenses: EntityTable<ExpenseRow, 'id'>
  expenseSplits: Table<ExpenseSplitRow, [string, string]>
  repayments: EntityTable<RepaymentRow, 'id'>
  refunds: EntityTable<RefundRow, 'id'>
  activities: EntityTable<ActivityRow, 'id'>
  families: EntityTable<FamilyRow, 'id'>
  familyMembers: Table<FamilyMemberRow, [string, string]>
  groupFamilySettings: Table<GroupFamilySettingRow, [string, string]>
}

db.version(1).stores({
  persons: 'id, userId',
  groups: 'id',
  groupMembers: '[groupId+personId], groupId, personId',
  outbox: '++id, status, groupId',
  meta: 'key',
})

db.version(2).stores({
  expenses: 'id, groupId',
  expenseSplits: '[expenseId+personId], expenseId',
  repayments: 'id, groupId',
  activities: 'id, groupId',
})

db.version(3).stores({
  families: 'id',
  familyMembers: '[familyId+personId], familyId, personId',
  groupFamilySettings: '[groupId+familyId], groupId',
})

db.version(4).stores({
  refunds: 'id, groupId, expenseId',
})

/** 帳款、還款、動態這幾張表，刪除群組時要一起清掉 */
export const ledgerTables = () => [
  db.expenses,
  db.expenseSplits,
  db.repayments,
  db.refunds,
  db.activities,
]

/** 刪除本機中某個群組的所有資料（需在包含這些表的交易中呼叫） */
export async function deleteGroupData(groupId: string) {
  const expenseIds = await db.expenses.where('groupId').equals(groupId).primaryKeys()
  await db.expenseSplits.where('expenseId').anyOf(expenseIds).delete()
  await db.expenses.where('groupId').equals(groupId).delete()
  await db.repayments.where('groupId').equals(groupId).delete()
  await db.refunds.where('groupId').equals(groupId).delete()
  await db.activities.where('groupId').equals(groupId).delete()
  await db.groupMembers.where('groupId').equals(groupId).delete()
  await db.groupFamilySettings.where('groupId').equals(groupId).delete()
  await db.groups.delete(groupId)
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value })
}

/** 登出時清空本機資料 */
export async function clearLocalData() {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
}
