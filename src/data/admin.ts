import { useEffect, useState } from 'react'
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

/** 虛擬成員（沒有用手機的人）；groups 是所在群組的名稱 */
export interface AdminVirtualPerson {
  person_id: string
  display_name: string
  family_id: string | null
  groups: string[]
}

export interface AdminOverview {
  families: AdminFamily[]
  groups: AdminGroup[]
  users: AdminUser[]
  virtual_persons: AdminVirtualPerson[]
}

/** 戶長：已有的人（註冊使用者或虛擬成員），或新增一位虛擬成員 */
export type AdminFamilyHead =
  { kind: 'existing'; personId: string } | { kind: 'virtual'; displayName: string }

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

/** 目前登入的人是不是管理員；離線時一律當作不是（後台和越權操作都要連網） */
export function useIsAdmin(online: boolean) {
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    if (!online) return
    let cancelled = false
    checkIsAdmin().then((v) => {
      if (!cancelled) setIsAdmin(v)
    })
    return () => {
      cancelled = true
    }
  }, [online])
  return online && isAdmin
}

export function fetchAdminOverview() {
  return rpc<AdminOverview>('admin_overview')
}

/** 管理後台「設定」分頁（SPEC 3.4.1）：收據辨識的設定和今天的用量 */
export interface AdminSettings {
  receipt_items: boolean
  receipt_daily_limit: number
  scans_today: number
  scanners_today: number
}

export function fetchAdminSettings() {
  return rpc<AdminSettings>('admin_get_settings')
}

export async function adminSetSetting(
  key: 'receipt_items' | 'receipt_daily_limit',
  value: boolean | number,
) {
  await rpc('admin_set_setting', { p_key: key, p_value: value })
}

/** 幫別人建立家庭；戶長也是第一位成員，可以是虛擬成員（全家都不用手機時） */
export async function adminCreateFamily(name: string, head: AdminFamilyHead) {
  const id = crypto.randomUUID()
  await rpc('admin_create_family', {
    p_family_id: id,
    p_name: name.trim(),
    p_head:
      head.kind === 'existing'
        ? { kind: 'existing', person_id: head.personId }
        : {
            kind: 'virtual',
            person_id: crypto.randomUUID(),
            display_name: head.displayName.trim(),
          },
  })
  await sync()
  return id
}

export async function adminDeleteFamily(familyId: string) {
  await rpc('admin_delete_family', { p_family_id: familyId })
  await sync()
}
