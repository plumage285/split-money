import { supabase } from '../lib/supabase'
import { sync } from './sync'

/** 管理後台（SPEC 3.4）：資料直接向伺服器讀取，不存在本機，需要連網 */

export interface AdminFamilyMember {
  person_id: string
  display_name: string
  avatar_url: string | null
  is_virtual: boolean
}

export interface AdminFamily {
  id: string
  name: string
  head_person_id: string
  created_at: string
  members: AdminFamilyMember[]
}

export interface AdminGroup {
  id: string
  name: string
  currency: string
  color: string | null
  archived_at: string | null
  created_at: string
  creator: string | null
  member_count: number
  expense_count: number
  total: number
}

export interface AdminUser {
  person_id: string
  display_name: string
  avatar_url: string | null
  is_admin: boolean
  created_at: string
  last_sign_in_at: string | null
  family_id: string | null
  group_count: number
}

export interface AdminOverview {
  families: AdminFamily[]
  groups: AdminGroup[]
  users: AdminUser[]
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (!navigator.onLine) throw new Error('需要連上網路才能使用管理後台')
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}

/** 目前登入的人是不是管理員；離線或出錯時當作不是 */
export async function checkIsAdmin(): Promise<boolean> {
  try {
    return await rpc<boolean>('is_admin')
  } catch {
    return false
  }
}

export function fetchAdminOverview() {
  return rpc<AdminOverview>('admin_overview')
}

/** 幫別人建立家庭，headPersonId 是戶長 */
export async function adminCreateFamily(name: string, headPersonId: string) {
  const id = crypto.randomUUID()
  await rpc('admin_create_family', {
    p_family_id: id,
    p_name: name.trim(),
    p_head_person_id: headPersonId,
  })
  await sync()
  return id
}

export async function adminDeleteFamily(familyId: string) {
  await rpc('admin_delete_family', { p_family_id: familyId })
  await sync()
}
