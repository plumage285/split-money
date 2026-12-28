import { useLiveQuery } from 'dexie-react-hooks'
import { useSyncExternalStore } from 'react'
import { buildLedger } from '../domain/ledger'
import type { Family } from '../domain/settlement'
import {
  db,
  getMeta,
  type ActivityRow,
  type ExpenseRow,
  type FamilyRow,
  type GroupRow,
  type PersonRow,
  type RefundRow,
} from './db'
import { getSyncStatus, subscribeSyncStatus } from './sync'

export function useSyncStatus() {
  return useSyncExternalStore(subscribeSyncStatus, getSyncStatus)
}

export function useMyPersonId() {
  return useLiveQuery(() => getMeta<string>('me'))
}

/** 我參與中的群組 */
export function useMyGroups(): GroupRow[] | undefined {
  return useLiveQuery(async () => {
    const me = await getMeta<string>('me')
    if (!me) return []
    const memberships = await db.groupMembers.where('personId').equals(me).toArray()
    const ids = memberships.filter((m) => !m.leftAt).map((m) => m.groupId)
    const groups = (await db.groups.bulkGet(ids)).filter(Boolean) as GroupRow[]
    return groups.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  })
}

export function useGroup(groupId: string | undefined) {
  // 載入中是 undefined，本機沒有這個群組是 null
  return useLiveQuery(
    async () => (groupId ? ((await db.groups.get(groupId)) ?? null) : null),
    [groupId],
  )
}

export interface MemberView extends PersonRow {
  joinedAt: string
  pending: boolean
}

/** 群組目前的成員，依加入順序 */
export function useGroupMembers(groupId: string | undefined): MemberView[] | undefined {
  return useLiveQuery(async () => {
    if (!groupId) return []
    const rows = await db.groupMembers.where('groupId').equals(groupId).toArray()
    const active = rows
      .filter((r) => !r.leftAt)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    const persons = await db.persons.bulkGet(active.map((r) => r.personId))
    return active.flatMap((r, i) => {
      const p = persons[i]
      return p ? [{ ...p, joinedAt: r.joinedAt, pending: Boolean(r.pending || p.pending) }] : []
    })
  }, [groupId])
}

/** 每個群組目前的人數，給群組卡片用 */
export function useGroupMemberCounts(): Map<string, number> | undefined {
  return useLiveQuery(async () => {
    const counts = new Map<string, number>()
    for (const m of await db.groupMembers.toArray()) {
      if (!m.leftAt) counts.set(m.groupId, (counts.get(m.groupId) ?? 0) + 1)
    }
    return counts
  })
}

/** 這個群組還有沒同步的操作 */
export function useGroupOutbox(groupId: string | undefined) {
  return useLiveQuery(
    () => (groupId ? db.outbox.where('groupId').equals(groupId).toArray() : []),
    [groupId],
  )
}

export function usePendingCount() {
  return useLiveQuery(() => db.outbox.where('status').equals('pending').count())
}

export function useFailedOutbox() {
  return useLiveQuery(() => db.outbox.where('status').equals('failed').toArray())
}

/** 所有本機的成員資料，用 id 查名稱和大頭貼 */
export function usePersonsMap(): Map<string, PersonRow> | undefined {
  return useLiveQuery(async () => {
    const persons = await db.persons.toArray()
    return new Map(persons.map((p) => [p.id, p]))
  })
}

export interface ExpenseView extends ExpenseRow {
  splits: Record<string, number>
  /** 這筆帳款的退款（不含已刪除），依時間排序（SPEC 5.6.1） */
  refunds: RefundRow[]
  /** 已退的總額（結算幣別） */
  refunded: number
}

async function loadRefunds(expenseIds: string[]) {
  const rows = (await db.refunds.where('expenseId').anyOf(expenseIds).toArray())
    .filter((r) => !r.deletedAt)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
  const byExpense = new Map<string, RefundRow[]>()
  for (const r of rows) byExpense.set(r.expenseId, [...(byExpense.get(r.expenseId) ?? []), r])
  return { rows, byExpense }
}

const refundTotal = (rows: RefundRow[]) => rows.reduce((sum, r) => sum + r.amount, 0)

/** 這個群組中開啟家庭模式的家庭，給結算用（SPEC 6.4） */
async function loadGroupFamilies(groupId: string): Promise<Family[]> {
  const settings = await db.groupFamilySettings.where('groupId').equals(groupId).toArray()
  const result: Family[] = []
  for (const s of settings.filter((s) => s.enabled)) {
    const family = await db.families.get(s.familyId)
    if (!family) continue
    const members = await db.familyMembers.where('familyId').equals(s.familyId).toArray()
    result.push({
      id: family.id,
      memberIds: members.map((m) => m.personId),
      headId: s.headPersonId ?? family.headPersonId,
    })
  }
  return result
}

async function loadGroupLedger(groupId: string, memberIds: string[]) {
  const expenses = (await db.expenses.where('groupId').equals(groupId).toArray()).filter(
    (e) => !e.deletedAt,
  )
  const splits = await db.expenseSplits
    .where('expenseId')
    .anyOf(expenses.map((e) => e.id))
    .toArray()
  const byExpense = new Map<string, Record<string, number>>()
  for (const s of splits) {
    const m = byExpense.get(s.expenseId) ?? {}
    m[s.personId] = s.share
    byExpense.set(s.expenseId, m)
  }
  const refunds = await loadRefunds(expenses.map((e) => e.id))
  const views: ExpenseView[] = expenses.map((e) => {
    const list = refunds.byExpense.get(e.id) ?? []
    return { ...e, splits: byExpense.get(e.id) ?? {}, refunds: list, refunded: refundTotal(list) }
  })
  const repayments = (await db.repayments.where('groupId').equals(groupId).toArray()).filter(
    (r) => !r.deletedAt,
  )
  return {
    expenses: views,
    repayments,
    refunds: refunds.rows,
    ledger: buildLedger(memberIds, views, repayments, await loadGroupFamilies(groupId)),
  }
}

async function activeMemberIds(groupId: string) {
  const rows = await db.groupMembers.where('groupId').equals(groupId).toArray()
  return rows
    .filter((r) => !r.leftAt)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    .map((r) => r.personId)
}

/** 報表的每人欄位順序（SPEC 5.5.2）：依加入群組的順序，已退出或被移除的人也列出來 */
export function useGroupMemberOrder(groupId: string | undefined): string[] | undefined {
  return useLiveQuery(async () => {
    if (!groupId) return []
    const rows = await db.groupMembers.where('groupId').equals(groupId).toArray()
    return rows.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)).map((r) => r.personId)
  }, [groupId])
}

/** 群組的帳款、還款與結算（SPEC 5.5） */
export function useGroupLedger(groupId: string | undefined) {
  return useLiveQuery(async () => {
    if (!groupId) return undefined
    return loadGroupLedger(groupId, await activeMemberIds(groupId))
  }, [groupId])
}

/** 每個群組中我的淨額，給群組列表用（SPEC 5.2） */
/** 群組列表每張卡片的數字：我的淨額，和我的花費（分攤合計，已扣退款） */
export function useMyGroupBalances():
  Map<string, { net: number; spent: number; hasRecords: boolean }> | undefined {
  return useLiveQuery(async () => {
    const me = await getMeta<string>('me')
    const result = new Map<string, { net: number; spent: number; hasRecords: boolean }>()
    if (!me) return result
    for (const g of await db.groups.toArray()) {
      const { expenses, repayments, ledger } = await loadGroupLedger(
        g.id,
        await activeMemberIds(g.id),
      )
      result.set(g.id, {
        net: ledger.balances[me] ?? 0,
        spent: ledger.share[me] ?? 0,
        hasRecords: expenses.length + repayments.length > 0,
      })
    }
    return result
  })
}

export function useGroupActivities(groupId: string | undefined): ActivityRow[] | undefined {
  return useLiveQuery(async () => {
    if (!groupId) return []
    const rows = await db.activities.where('groupId').equals(groupId).toArray()
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [groupId])
}

export function useExpense(expenseId: string | undefined) {
  return useLiveQuery(async () => {
    if (!expenseId) return undefined
    const expense = await db.expenses.get(expenseId)
    if (!expense) return null
    const splits = await db.expenseSplits.where('expenseId').equals(expenseId).toArray()
    const refunds = (await loadRefunds([expenseId])).rows
    return {
      ...expense,
      splits: Object.fromEntries(splits.map((s) => [s.personId, s.share])),
      refunds,
      refunded: refundTotal(refunds),
    } as ExpenseView
  }, [expenseId])
}

export function useRepayment(repaymentId: string | undefined) {
  return useLiveQuery(
    async () => (repaymentId ? ((await db.repayments.get(repaymentId)) ?? null) : undefined),
    [repaymentId],
  )
}

export function useRefund(refundId: string | undefined) {
  return useLiveQuery(
    async () => (refundId ? ((await db.refunds.get(refundId)) ?? null) : undefined),
    [refundId],
  )
}

export interface FamilyView extends FamilyRow {
  members: PersonRow[]
}

async function loadFamily(familyId: string): Promise<FamilyView | null> {
  const family = await db.families.get(familyId)
  if (!family) return null
  const rows = (await db.familyMembers.where('familyId').equals(familyId).toArray()).sort((a, b) =>
    a.addedAt.localeCompare(b.addedAt),
  )
  const persons = await db.persons.bulkGet(rows.map((r) => r.personId))
  return { ...family, members: persons.filter((p): p is PersonRow => Boolean(p)) }
}

/** 我的家庭；沒有家庭時是 null（SPEC 5.11） */
export function useMyFamily(): FamilyView | null | undefined {
  return useLiveQuery(async () => {
    const me = await getMeta<string>('me')
    const row = me ? await db.familyMembers.where('personId').equals(me).first() : undefined
    return row ? loadFamily(row.familyId) : null
  })
}

export interface GroupFamilyView {
  family: FamilyView
  /** 在這個群組中的家庭成員 */
  inGroup: PersonRow[]
  enabled: boolean
  /** 群組內另外設定的戶長；null 代表用家庭的戶長 */
  headOverride: string | null
  /** 實際的代表人 */
  effectiveHeadId: string
}

/** 群組中有成員的家庭，以及各自的家庭模式設定（SPEC 5.9） */
export function useGroupFamilies(groupId: string | undefined): GroupFamilyView[] | undefined {
  return useLiveQuery(async () => {
    if (!groupId) return []
    const memberIds = new Set(await activeMemberIds(groupId))
    const familyIds = new Set(
      (await db.familyMembers.toArray())
        .filter((m) => memberIds.has(m.personId))
        .map((m) => m.familyId),
    )
    const result: GroupFamilyView[] = []
    for (const familyId of familyIds) {
      const family = await loadFamily(familyId)
      if (!family) continue
      const setting = await db.groupFamilySettings.get([groupId, familyId])
      const inGroup = family.members.filter((m) => memberIds.has(m.id))
      const preferred = setting?.headPersonId ?? family.headPersonId
      result.push({
        family,
        inGroup,
        enabled: setting?.enabled ?? false,
        headOverride: setting?.headPersonId ?? null,
        effectiveHeadId: inGroup.some((m) => m.id === preferred) ? preferred : inGroup[0].id,
      })
    }
    return result.sort((a, b) => a.family.name.localeCompare(b.family.name))
  }, [groupId])
}

export interface FriendView extends PersonRow {
  commonGroupCount: number
  sameFamily: boolean
}

/** 朋友：曾經和我在同一個群組出現過的人（SPEC 5.10） */
export function useFriends(): FriendView[] | undefined {
  return useLiveQuery(async () => {
    const me = await getMeta<string>('me')
    const groupIds = new Set((await db.groups.toArray()).map((g) => g.id))
    const counts = new Map<string, number>()
    for (const m of await db.groupMembers.toArray()) {
      if (m.personId === me || !groupIds.has(m.groupId)) continue
      counts.set(m.personId, (counts.get(m.personId) ?? 0) + 1)
    }
    const myFamily = me
      ? (await db.familyMembers.where('personId').equals(me).first())?.familyId
      : undefined
    const family = new Set(
      myFamily
        ? (await db.familyMembers.where('familyId').equals(myFamily).toArray()).map(
            (m) => m.personId,
          )
        : [],
    )
    const persons = await db.persons.bulkGet([...counts.keys()])
    return persons
      .filter((p): p is PersonRow => Boolean(p && !p.mergedInto))
      .map((p) => ({ ...p, commonGroupCount: counts.get(p.id) ?? 0, sameFamily: family.has(p.id) }))
      .sort(
        (a, b) =>
          Number(b.sameFamily) - Number(a.sameFamily) ||
          a.displayName.localeCompare(b.displayName, 'zh-TW'),
      )
  })
}

/** 朋友詳細頁：對方、共同群組、對方的家庭（SPEC 5.10） */
export function useFriend(personId: string | undefined) {
  return useLiveQuery(async () => {
    if (!personId) return null
    const person = await db.persons.get(personId)
    if (!person) return null
    const memberships = await db.groupMembers.where('personId').equals(personId).toArray()
    const groups = (await db.groups.bulkGet(memberships.map((m) => m.groupId)))
      .filter((g): g is GroupRow => Boolean(g))
      .sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)))
    const familyRow = await db.familyMembers.where('personId').equals(personId).first()
    const family = familyRow ? await loadFamily(familyRow.familyId) : null
    return { person, groups, family }
  }, [personId])
}

/** 我自己的成員資料（名稱、大頭貼），離線也能顯示 */
export function useMe(): PersonRow | null | undefined {
  return useLiveQuery(async () => {
    const me = await getMeta<string>('me')
    return me ? ((await db.persons.get(me)) ?? null) : null
  })
}

/** 目前是否連網；只能在線上做的操作離線時要停用（SPEC 8.2） */
export function useOnline() {
  return useSyncStatus().online
}
