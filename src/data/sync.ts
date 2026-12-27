import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { db, getMeta, setMeta, type GroupMemberRow, type GroupRow, type PersonRow } from './db'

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
}

interface ServerGroupMember {
  group_id: string
  person_id: string
  joined_at: string
  left_at: string | null
}

interface PullResult {
  server_time: string
  me: string
  group_ids: string[]
  groups: ServerGroup[]
  group_members: ServerGroupMember[]
  persons: ServerPerson[]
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
})

const toMember = (m: ServerGroupMember): GroupMemberRow => ({
  groupId: m.group_id,
  personId: m.person_id,
  joinedAt: m.joined_at,
  leftAt: m.left_at,
})

/** 沒有錯誤碼的錯誤視為網路問題，之後重試；有錯誤碼代表伺服器拒絕 */
function isTransient(error: { code?: string; message?: string }) {
  return !error.code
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

  const knownGroupIds = (await getMeta<string[]>('groupIds')) ?? []
  const hasNewGroup = result.group_ids.some((id) => !knownGroupIds.includes(id))

  await db.transaction('rw', db.persons, db.groups, db.groupMembers, db.meta, db.outbox, async () => {
    await db.persons.bulkPut(result.persons.map(toPerson))
    await db.groups.bulkPut(result.groups.map(toGroup))
    await db.groupMembers.bulkPut(result.group_members.map(toMember))

    // 移除已經不在的群組（被移除、自行退出）；還沒同步的本機群組保留
    const pendingGroupIds = new Set(
      (await db.outbox.toArray()).map((o) => o.groupId).filter(Boolean) as string[],
    )
    const stale = (await db.groups.toArray()).filter(
      (g) => !result.group_ids.includes(g.id) && !pendingGroupIds.has(g.id),
    )
    for (const g of stale) {
      await db.groups.delete(g.id)
      await db.groupMembers.where('groupId').equals(g.id).delete()
    }

    await setMeta('me', result.me)
    await setMeta('groupIds', result.group_ids)
    await setMeta('cursor', result.server_time)
  })

  // 新加入的群組：裡面舊的資料不會出現在增量結果中，重新完整拉一次
  if (hasNewGroup && !full) await pull(true)
}

let running: Promise<void> | null = null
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
        await pull()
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
