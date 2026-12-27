import { supabase } from '../lib/supabase'
import { sync } from './sync'

/**
 * 家庭設定（SPEC 5.11）。家庭會影響其他人的結算，所以都需要連網，
 * 由伺服器檢查「一人一家庭」等規則，成功後馬上同步。
 */
async function call(fn: string, args: Record<string, unknown>) {
  if (!navigator.onLine) throw new Error('需要連上網路才能修改家庭設定')
  const { error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  await sync()
}

export type NewFamilyMember =
  { kind: 'existing'; personId: string } | { kind: 'virtual'; displayName: string }

export function createFamily(name: string) {
  return call('create_family', { p_family_id: crypto.randomUUID(), p_name: name.trim() })
}

export function renameFamily(familyId: string, name: string) {
  return call('rename_family', { p_family_id: familyId, p_name: name.trim() })
}

export function addFamilyMember(familyId: string, member: NewFamilyMember) {
  return call('add_family_member', {
    p_family_id: familyId,
    p_member:
      member.kind === 'existing'
        ? { kind: 'existing', person_id: member.personId }
        : {
            kind: 'virtual',
            person_id: crypto.randomUUID(),
            display_name: member.displayName.trim(),
          },
  })
}

/** 也用來退出家庭 */
export function removeFamilyMember(familyId: string, personId: string) {
  return call('remove_family_member', { p_family_id: familyId, p_person_id: personId })
}

export function setFamilyHead(familyId: string, personId: string) {
  return call('set_family_head', { p_family_id: familyId, p_person_id: personId })
}

/** 群組內的家庭模式；headPersonId 為 null 時使用家庭的戶長 */
export function setGroupFamily(
  groupId: string,
  familyId: string,
  enabled: boolean,
  headPersonId: string | null,
) {
  return call('set_group_family', {
    p_group_id: groupId,
    p_family_id: familyId,
    p_enabled: enabled,
    p_head_person_id: headPersonId,
  })
}
