import { supabase } from '../lib/supabase'
import { db, deleteGroupData, getMeta, type PersonRow } from './db'
import { sync, resync } from './sync'

/**
 * 本機優先的寫入：先寫進本地資料庫、放進待同步佇列，再觸發同步。
 * 離線時一樣可以操作，恢復網路後自動上傳（SPEC 8）。
 */

export type NewMember =
  | { kind: 'existing'; person: Pick<PersonRow, 'id' | 'userId' | 'displayName' | 'avatarUrl'> }
  | { kind: 'virtual'; displayName: string }

function randomToken() {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export async function getMyPersonId(): Promise<string> {
  const me = await getMeta<string>('me')
  if (!me) throw new Error('尚未完成第一次同步，請連上網路後再試')
  return me
}

/** 把要加入的成員寫進本機，回傳送給伺服器的格式 */
async function stageMembers(groupId: string, members: NewMember[]) {
  const now = new Date().toISOString()
  const payload: Record<string, unknown>[] = []
  for (const m of members) {
    if (m.kind === 'virtual') {
      const id = crypto.randomUUID()
      await db.persons.put({
        id,
        userId: null,
        displayName: m.displayName.trim(),
        avatarUrl: null,
        mergedInto: null,
        pending: true,
      })
      await db.groupMembers.put({
        groupId,
        personId: id,
        joinedAt: now,
        leftAt: null,
        pending: true,
      })
      payload.push({ kind: 'virtual', person_id: id, display_name: m.displayName.trim() })
    } else {
      // 搜尋結果中的人可能還不在本機，先存起來才能顯示
      if (!(await db.persons.get(m.person.id))) {
        await db.persons.put({ ...m.person, mergedInto: null })
      }
      await db.groupMembers.put({
        groupId,
        personId: m.person.id,
        joinedAt: now,
        leftAt: null,
        pending: true,
      })
      payload.push({ kind: 'existing', person_id: m.person.id })
    }
  }
  return payload
}

export async function createGroup(input: {
  name: string
  currency: string
  members: NewMember[]
  color?: string
  pattern?: string
}): Promise<string> {
  const me = await getMyPersonId()
  const groupId = crypto.randomUUID()
  const inviteToken = randomToken()
  const now = new Date().toISOString()

  await db.transaction('rw', db.groups, db.groupMembers, db.persons, db.outbox, async () => {
    await db.groups.put({
      id: groupId,
      name: input.name.trim(),
      currency: input.currency,
      creatorPersonId: me,
      inviteToken,
      archivedAt: null,
      createdAt: now,
      color: input.color ?? 'orange',
      pattern: input.pattern ?? 'plane',
      pending: true,
    })
    await db.groupMembers.put({ groupId, personId: me, joinedAt: now, leftAt: null, pending: true })
    const members = await stageMembers(groupId, input.members)
    await db.outbox.add({
      op: 'create_group',
      args: {
        p_group_id: groupId,
        p_name: input.name.trim(),
        p_currency: input.currency,
        p_invite_token: inviteToken,
        p_members: members,
        p_color: input.color ?? 'orange',
        p_pattern: input.pattern ?? 'plane',
      },
      groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })

  sync()
  return groupId
}

export async function addGroupMembers(groupId: string, members: NewMember[]) {
  if (members.length === 0) return
  await db.transaction('rw', db.groupMembers, db.persons, db.outbox, async () => {
    const payload = await stageMembers(groupId, members)
    await db.outbox.add({
      op: 'add_group_members',
      args: { p_group_id: groupId, p_members: payload },
      groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}

/** 重新產生邀請連結，舊連結隨即失效（SPEC 5.3） */
export async function regenerateInvite(groupId: string) {
  const token = randomToken()
  await db.transaction('rw', db.groups, db.outbox, async () => {
    await db.groups.update(groupId, { inviteToken: token })
    await db.outbox.add({
      op: 'regenerate_invite',
      args: { p_group_id: groupId, p_invite_token: token },
      groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}

/** 改群組名稱，離線也可以（SPEC 5.9） */
export async function renameGroup(groupId: string, name: string) {
  const trimmed = name.trim()
  await db.transaction('rw', db.groups, db.outbox, async () => {
    await db.groups.update(groupId, { name: trimmed })
    await db.outbox.add({
      op: 'rename_group',
      args: { p_group_id: groupId, p_name: trimmed },
      groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}

/** 改群組顏色與背景圖案，群組成員都可以改，離線也可以 */
export async function setGroupAppearance(groupId: string, color: string, pattern: string) {
  await db.transaction('rw', db.groups, db.outbox, async () => {
    await db.groups.update(groupId, { color, pattern })
    await db.outbox.add({
      op: 'set_group_appearance',
      args: { p_group_id: groupId, p_color: color, p_pattern: pattern },
      groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}

async function removeGroupLocally(groupId: string) {
  await db.transaction('rw', db.tables, async () => {
    await deleteGroupData(groupId)
    await db.outbox.where('groupId').equals(groupId).delete()
  })
}

/** 刪除和退出需要伺服器確認，只能在線上進行 */
async function callOnline(fn: string, args: Record<string, unknown>) {
  if (!navigator.onLine) throw new Error('需要連上網路才能進行這個操作')
  const { error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
}

/** 刪除群組：只有建立者可以（SPEC 5.9） */
export async function deleteGroup(groupId: string) {
  const neverSynced = (await db.outbox.where('groupId').equals(groupId).toArray()).some(
    (o) => o.op === 'create_group',
  )
  // 還沒上傳過的群組，伺服器上沒有資料，直接刪掉本機的就好
  if (!neverSynced) await callOnline('delete_group', { p_group_id: groupId })
  await removeGroupLocally(groupId)
  sync()
}

/** 退出群組：建立者不能退出（SPEC 5.9） */
export async function leaveGroup(groupId: string) {
  await callOnline('leave_group', { p_group_id: groupId })
  await removeGroupLocally(groupId)
  sync()
}

/**
 * 放棄同步失敗的操作：把本機的修改撤掉，再重新下載伺服器的版本。
 * 新增的資料會消失，修改或刪除的資料會回到伺服器上的樣子。
 */
export async function discardFailed(id: number) {
  const item = await db.outbox.get(id)
  if (!item) return
  await db.transaction('rw', db.tables, async () => {
    await db.outbox.delete(id)
    const p = item.args.p as { id?: string } | undefined
    const targetId = p?.id ?? (item.args.p_id as string | undefined)
    if (item.op === 'create_group' && item.groupId) {
      await deleteGroupData(item.groupId)
      await db.outbox.where('groupId').equals(item.groupId).delete()
    } else if ((item.op === 'upsert_expense' || item.op === 'delete_expense') && targetId) {
      await db.expenseSplits.where('expenseId').equals(targetId).delete()
      await db.expenses.delete(targetId)
    } else if ((item.op === 'upsert_repayment' || item.op === 'delete_repayment') && targetId) {
      await db.repayments.delete(targetId)
    }
  })
  await resync()
}

/** 封存：所有結算單位都結清才可以（SPEC 5.10、6.8） */
export async function archiveGroup(groupId: string) {
  await callOnline('archive_group', { p_group_id: groupId })
  await sync()
}

/** 解除封存：用來救誤觸，沒有限制 */
export async function unarchiveGroup(groupId: string) {
  await callOnline('unarchive_group', { p_group_id: groupId })
  await sync()
}

/** 建立者移除淨額為 0 的成員（SPEC 5.9） */
export async function removeGroupMember(groupId: string, personId: string) {
  await callOnline('remove_group_member', { p_group_id: groupId, p_person_id: personId })
  await sync()
}
