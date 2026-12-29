import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { refreshRates } from './rates'
import type { ExpenseItem, SplitDetail } from '../domain/itemSplit'
import {
  db,
  deleteGroupData,
  getMeta,
  setMeta,
  type ActivityRow,
  type ExpenseRow,
  type ExpenseSplitRow,
  type GroupMemberRow,
  type GroupRow,
  type PersonRow,
  type RefundRow,
  type RepaymentRow,
} from './db'

/**
 * 同步引擎（SPEC 8.3）
 * - push：依序上傳待同步佇列；網路錯誤就停下等下次，伺服器拒絕就標記失敗
 * - pull：向伺服器拉取上次同步後的變動
 * 觸發時機：登入後、恢復網路、app 回到前景、即時通知、每分鐘一次
 */

// 拉取時往前多抓幾秒，避免和同時進行中的寫入錯過（重複寫入本機是安全的）
const PULL_OVERLAP_MS = 5000

interface ServerPerson {
  id: string
  user_id: string | null
  display_name: string
  avatar_url: string | null
  merged_into: string | null
}

interface ServerGroup {
  id: string
  name: string
  currency: string
  creator_person_id: string
  invite_token: string
  archived_at: string | null
  created_at: string
  color?: string
  pattern?: string
}

interface ServerGroupMember {
  group_id: string
  person_id: string
  joined_at: string
  left_at: string | null
}

interface ServerExpense {
  id: string
  group_id: string
  title: string
  category: string
  amount_original: number | string
  currency: string
  exchange_rate: number | string
  amount: number
  payer_person_id: string
  occurred_at: string
  note: string | null
  items?: ExpenseItem[] | null
  split_detail?: SplitDetail | null
  created_by: string | null
  created_at: string
  deleted_at: string | null
}

interface ServerPayer {
  expense_id: string
  person_id: string
  amount_original: number | string
  amount: number
}

interface ServerSplit {
  expense_id: string
  person_id: string
  share: number
}

interface ServerRepayment {
  id: string
  group_id: string
  from_person_id: string
  to_person_id: string
  amount: number
  occurred_at: string
  created_by: string | null
  created_at: string
  deleted_at: string | null
}

interface ServerRefund {
  id: string
  group_id: string
  expense_id: string
  received_by_person_id: string
  amount_original: number | string
  amount: number
  occurred_at: string
  note: string | null
  created_by: string | null
  created_at: string
  deleted_at: string | null
}

interface ServerActivity {
  id: string
  group_id: string
  actor_person_id: string | null
  action: string
  target_id: string | null
  diff: Record<string, unknown>
  created_at: string
}

interface ServerFamily {
  id: string
  name: string
  head_person_id: string
}

interface ServerFamilyMember {
  family_id: string
  person_id: string
  added_at: string
}

interface ServerGroupFamilySetting {
  group_id: string
  family_id: string
  enabled: boolean
  head_person_id: string | null
}

interface PullResult {
  server_time: string
  me: string
  group_ids: string[]
  groups: ServerGroup[]
  group_members: ServerGroupMember[]
  persons: ServerPerson[]
  expenses?: ServerExpense[]
  expense_splits?: ServerSplit[]
  repayments?: ServerRepayment[]
  activities?: ServerActivity[]
  families?: ServerFamily[]
  family_members?: ServerFamilyMember[]
  group_family_settings?: ServerGroupFamilySetting[]
}

const toPerson = (p: ServerPerson): PersonRow => ({
  id: p.id,
  userId: p.user_id,
  displayName: p.display_name,
  avatarUrl: p.avatar_url,
  mergedInto: p.merged_into,
})

const toGroup = (g: ServerGroup): GroupRow => ({
  id: g.id,
  name: g.name,
  currency: g.currency,
  creatorPersonId: g.creator_person_id,
  inviteToken: g.invite_token,
  archivedAt: g.archived_at,
  createdAt: g.created_at,
  color: g.color,
  pattern: g.pattern,
})

const toMember = (m: ServerGroupMember): GroupMemberRow => ({
  groupId: m.group_id,
  personId: m.person_id,
  joinedAt: m.joined_at,
  leftAt: m.left_at,
})

const toExpense = (e: ServerExpense): ExpenseRow => ({
  id: e.id,
  groupId: e.group_id,
  title: e.title,
  category: e.category,
  amountOriginal: Number(e.amount_original),
  currency: e.currency,
  exchangeRate: Number(e.exchange_rate),
  amount: e.amount,
  payerPersonId: e.payer_person_id,
  occurredAt: e.occurred_at,
  note: e.note,
  items: e.items ?? null,
  splitDetail: e.split_detail ?? null,
  createdBy: e.created_by,
  createdAt: e.created_at,
  deletedAt: e.deleted_at,
})

const toSplit = (s: ServerSplit): ExpenseSplitRow => ({
  expenseId: s.expense_id,
  personId: s.person_id,
  share: s.share,
})

const toRepayment = (r: ServerRepayment): RepaymentRow => ({
  id: r.id,
  groupId: r.group_id,
  fromPersonId: r.from_person_id,
  toPersonId: r.to_person_id,
  amount: r.amount,
  occurredAt: r.occurred_at,
  createdBy: r.created_by,
  createdAt: r.created_at,
  deletedAt: r.deleted_at,
})

const toRefund = (r: ServerRefund): RefundRow => ({
  id: r.id,
  groupId: r.group_id,
  expenseId: r.expense_id,
  receivedByPersonId: r.received_by_person_id,
  amountOriginal: Number(r.amount_original),
  amount: r.amount,
  occurredAt: r.occurred_at,
  note: r.note,
  createdBy: r.created_by,
  createdAt: r.created_at,
  deletedAt: r.deleted_at,
})

const toActivity = (a: ServerActivity): ActivityRow => ({
  id: a.id,
  groupId: a.group_id,
  actorPersonId: a.actor_person_id,
  action: a.action,
  targetId: a.target_id,
  diff: a.diff,
  createdAt: a.created_at,
})

/** 待同步佇列中正在修改的帳款、還款 id：拉取時不覆蓋本機較新的內容 */
async function pendingTargetIds(): Promise<Set<string>> {
  const items = await db.outbox.where('status').equals('pending').toArray()
  const ids = new Set<string>()
  for (const item of items) {
    const p = item.args.p as { id?: string } | undefined
    if (p?.id) ids.add(p.id)
    if (typeof item.args.p_id === 'string') ids.add(item.args.p_id)
  }
  return ids
}

/**
 * 之後重試的錯誤：沒有錯誤碼（網路問題）、登入憑證過期（PGRST3xx，離線很久後常見）、
 * 資料庫暫時忙碌或連線問題。其他有錯誤碼的代表伺服器拒絕這筆資料。
 */
export function isTransient(error: { code?: string; message?: string }) {
  const code = error.code ?? ''
  if (!code) return true
  return (
    code.startsWith('PGRST3') ||
    code.startsWith('08') ||
    code.startsWith('53') ||
    ['40001', '40P01', '57014', '57P01'].includes(code)
  )
}

// ---------- 狀態（給畫面顯示） ----------

export interface SyncStatus {
  online: boolean
  syncing: boolean
  lastError: string | null
}

let status: SyncStatus = { online: navigator.onLine, syncing: false, lastError: null }
const listeners = new Set<() => void>()

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch }
  listeners.forEach((l) => l())
}

export function getSyncStatus() {
  return status
}

export function subscribeSyncStatus(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// ---------- push / pull ----------

async function push(): Promise<boolean> {
  // 離線很久後登入憑證可能過期，先更新再上傳，避免整批被拒絕
  await supabase.auth.getSession()
  const items = await db.outbox.where('status').equals('pending').sortBy('id')
  for (const item of items) {
    const { error } = await supabase.rpc(item.op, item.args)
    if (error) {
      if (isTransient(error)) return false
      await db.outbox.update(item.id!, { status: 'failed', error: error.message })
      continue
    }
    await db.outbox.delete(item.id!)
  }
  return true
}

async function pull(full = false): Promise<void> {
  const cursor = full ? undefined : await getMeta<string>('cursor')
  const since = cursor ? new Date(new Date(cursor).getTime() - PULL_OVERLAP_MS).toISOString() : null

  const { data, error } = await supabase.rpc('sync_pull', { p_since: since })
  if (error) throw error
  const result = data as PullResult
  const refunds = await supabase.rpc('sync_pull_refunds', { p_since: since })
  if (refunds.error) throw refunds.error
  const payers = await supabase.rpc('sync_pull_expense_payers', { p_since: since })
  if (payers.error) throw payers.error
  // 多人付款（SPEC 5.6.2）：伺服器回傳有變動的帳款的全部付款人
  const payersByExpense = new Map<string, ExpenseRow['payers']>()
  for (const x of Array.isArray(payers.data) ? (payers.data as ServerPayer[]) : []) {
    const list = payersByExpense.get(x.expense_id) ?? []
    list.push({
      personId: x.person_id,
      amountOriginal: Number(x.amount_original),
      amount: x.amount,
    })
    payersByExpense.set(x.expense_id, list)
  }

  const knownGroupIds = (await getMeta<string[]>('groupIds')) ?? []
  const hasNewGroup = result.group_ids.some((id) => !knownGroupIds.includes(id))

  await db.transaction('rw', db.tables, async () => {
    await db.persons.bulkPut(result.persons.map(toPerson))
    await db.groups.bulkPut(result.groups.map(toGroup))
    // 成員名單是完整的：沒有待上傳操作的群組直接整批取代，才能移除已經離開的成員
    const pendingMemberGroups = new Set(
      (await db.outbox.toArray()).map((o) => o.groupId).filter(Boolean) as string[],
    )
    const replaceable = result.group_ids.filter((id) => !pendingMemberGroups.has(id))
    await db.groupMembers.where('groupId').anyOf(replaceable).delete()
    await db.groupMembers.bulkPut(result.group_members.map(toMember))

    const skip = await pendingTargetIds()
    const expenses = (result.expenses ?? []).filter((e) => !skip.has(e.id))
    const expenseIds = new Set(expenses.map((e) => e.id))
    await db.expenses.bulkPut(
      expenses.map((e) => ({ ...toExpense(e), payers: payersByExpense.get(e.id) ?? null })),
    )
    // 分攤整批取代：伺服器回傳的就是這筆帳款目前全部的分攤
    await db.expenseSplits
      .where('expenseId')
      .anyOf([...expenseIds])
      .delete()
    await db.expenseSplits.bulkPut(
      (result.expense_splits ?? []).filter((s) => expenseIds.has(s.expense_id)).map(toSplit),
    )
    await db.repayments.bulkPut(
      (result.repayments ?? []).filter((r) => !skip.has(r.id)).map(toRepayment),
    )
    await db.refunds.bulkPut(
      (Array.isArray(refunds.data) ? (refunds.data as ServerRefund[]) : [])
        .filter((r) => !skip.has(r.id))
        .map(toRefund),
    )
    await db.activities.bulkPut((result.activities ?? []).map(toActivity))

    // 家庭資料每次完整回傳，直接整批取代
    await Promise.all([
      db.families.clear(),
      db.familyMembers.clear(),
      db.groupFamilySettings.clear(),
    ])
    await db.families.bulkPut(
      (result.families ?? []).map((f) => ({
        id: f.id,
        name: f.name,
        headPersonId: f.head_person_id,
      })),
    )
    await db.familyMembers.bulkPut(
      (result.family_members ?? []).map((m) => ({
        familyId: m.family_id,
        personId: m.person_id,
        addedAt: m.added_at,
      })),
    )
    await db.groupFamilySettings.bulkPut(
      (result.group_family_settings ?? []).map((g) => ({
        groupId: g.group_id,
        familyId: g.family_id,
        enabled: g.enabled,
        headPersonId: g.head_person_id,
      })),
    )

    // 移除已經不在的群組（被移除、自行退出）；還沒同步的本機群組保留
    const pendingGroupIds = new Set(
      (await db.outbox.toArray()).map((o) => o.groupId).filter(Boolean) as string[],
    )
    const stale = (await db.groups.toArray()).filter(
      (g) => !result.group_ids.includes(g.id) && !pendingGroupIds.has(g.id),
    )
    for (const g of stale) await deleteGroupData(g.id)

    await setMeta('me', result.me)
    await setMeta('groupIds', result.group_ids)
    await setMeta('cursor', result.server_time)
  })

  // 新加入的群組：裡面舊的資料不會出現在增量結果中，重新完整拉一次
  if (hasNewGroup && !full) await pull(true)
}

let running: Promise<void> | null = null
let needFullPull = false

/** 重新下載全部資料，用在放棄同步失敗的操作之後，把本機改回伺服器的版本 */
export function resync(): Promise<void> {
  needFullPull = true
  return sync()
}
let again = false

/** 執行一次同步；同步進行中又被呼叫時，結束後會再跑一次 */
export function sync(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      if (!navigator.onLine) {
        setStatus({ online: false })
        return
      }
      setStatus({ online: true, syncing: true })
      try {
        const pushed = await push()
        const full = needFullPull
        needFullPull = false
        await pull(full)
        await refreshRates().catch(() => {})
        setStatus({ lastError: pushed ? null : '部分資料尚未上傳' })
      } catch (err) {
        setStatus({ lastError: err instanceof Error ? err.message : String(err) })
      }
    } while (again)
  })().finally(() => {
    running = null
    setStatus({ syncing: false })
  })
  return running
}

// ---------- 啟動 / 停止 ----------

let channel: RealtimeChannel | null = null
let timer: ReturnType<typeof setInterval> | null = null
let debounce: ReturnType<typeof setTimeout> | null = null

const onOnline = () => {
  setStatus({ online: true })
  sync()
}
const onOffline = () => setStatus({ online: false })
const onVisible = () => {
  if (document.visibilityState === 'visible') sync()
}
const scheduleSync = () => {
  if (debounce) clearTimeout(debounce)
  debounce = setTimeout(sync, 500)
}

export function startSync() {
  stopSync()
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)
  timer = setInterval(sync, 60 * 1000)
  channel = supabase
    .channel('sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'groups' }, scheduleSync)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'group_members' }, scheduleSync)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, scheduleSync)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'repayments' }, scheduleSync)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'expense_refunds' },
      scheduleSync,
    )
    .subscribe()
  sync()
}

export function stopSync() {
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  document.removeEventListener('visibilitychange', onVisible)
  if (timer) clearInterval(timer)
  if (debounce) clearTimeout(debounce)
  if (channel) supabase.removeChannel(channel)
  timer = null
  channel = null
}
