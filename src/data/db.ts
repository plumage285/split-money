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
  pending?: boolean
}

export interface GroupMemberRow {
  groupId: string
  personId: string
  joinedAt: string
  leftAt: string | null
  pending?: boolean
}

export type OutboxOp = 'create_group' | 'add_group_members' | 'regenerate_invite' | 'rename_group'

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
}

db.version(1).stores({
  persons: 'id, userId',
  groups: 'id',
  groupMembers: '[groupId+personId], groupId, personId',
  outbox: '++id, status, groupId',
  meta: 'key',
})

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value })
}

/** 登出時清空本機資料 */
export async function clearLocalData() {
  await db.transaction('rw', db.persons, db.groups, db.groupMembers, db.outbox, db.meta, async () => {
    await Promise.all([
      db.persons.clear(),
      db.groups.clear(),
      db.groupMembers.clear(),
      db.outbox.clear(),
      db.meta.clear(),
    ])
  })
}
