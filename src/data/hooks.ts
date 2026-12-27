import { useLiveQuery } from 'dexie-react-hooks'
import { useSyncExternalStore } from 'react'
import { db, getMeta, type GroupRow, type PersonRow } from './db'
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
  return useLiveQuery(() => (groupId ? db.groups.get(groupId) : undefined), [groupId])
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
    const active = rows.filter((r) => !r.leftAt).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    const persons = await db.persons.bulkGet(active.map((r) => r.personId))
    return active.flatMap((r, i) => {
      const p = persons[i]
      return p ? [{ ...p, joinedAt: r.joinedAt, pending: Boolean(r.pending || p.pending) }] : []
    })
  }, [groupId])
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
