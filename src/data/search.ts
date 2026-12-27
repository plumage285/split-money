import { supabase } from '../lib/supabase'
import { db, getMeta } from './db'

export interface PersonSearchResult {
  id: string
  userId: string | null
  displayName: string
  avatarUrl: string | null
  isVirtual: boolean
  sharedGroup: boolean
  /** 和我同一個家庭 */
  sameFamily: boolean
  /** 已經屬於某個家庭（加入家庭時不能選） */
  inFamily: boolean
}

interface ServerResult {
  person_id: string
  display_name: string
  avatar_url: string | null
  is_virtual: boolean
  shared_group: boolean
  same_family: boolean
  in_family: boolean
}

/**
 * 搜尋可以加入群組的人（SPEC 5.3）
 * 線上：搜尋所有已註冊使用者和曾同群組的虛擬成員
 * 離線：只能搜尋本機快取中、曾經同群組的人
 */
export async function searchPeople(query: string): Promise<{
  results: PersonSearchResult[]
  offline: boolean
}> {
  const q = query.trim()
  if (!q) return { results: [], offline: !navigator.onLine }

  if (navigator.onLine) {
    const { data, error } = await supabase.rpc('search_people', { p_query: q })
    if (!error) {
      return {
        offline: false,
        results: (data as ServerResult[]).map((r) => ({
          id: r.person_id,
          // 搜尋結果不含真實的 user id，只需要區分是否為虛擬成員；同步後會換成正確的值
          userId: r.is_virtual ? null : 'registered',
          displayName: r.display_name,
          avatarUrl: r.avatar_url,
          isVirtual: r.is_virtual,
          sharedGroup: r.shared_group,
          sameFamily: r.same_family,
          inFamily: r.in_family,
        })),
      }
    }
  }

  const me = await getMeta<string>('me')
  const familyIds = new Set((await db.familyMembers.toArray()).map((m) => m.personId))
  const myFamily = (
    await db.familyMembers
      .where('personId')
      .equals(me ?? '')
      .first()
  )?.familyId
  const sameFamilyIds = new Set(
    myFamily
      ? (await db.familyMembers.where('familyId').equals(myFamily).toArray()).map((m) => m.personId)
      : [],
  )
  const lower = q.toLowerCase()
  const persons = await db.persons
    .filter((p) => p.id !== me && !p.mergedInto && p.displayName.toLowerCase().includes(lower))
    .limit(20)
    .toArray()
  return {
    offline: true,
    results: persons
      .map((p) => ({
        id: p.id,
        userId: p.userId,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
        isVirtual: !p.userId,
        sharedGroup: true,
        sameFamily: sameFamilyIds.has(p.id),
        inFamily: familyIds.has(p.id),
      }))
      // 同家庭排前面（SPEC 5.3）
      .sort((a, b) => Number(b.sameFamily) - Number(a.sameFamily)),
  }
}
