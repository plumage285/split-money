import { supabase } from '../lib/supabase'
import { db, getMeta } from './db'

export interface PersonSearchResult {
  id: string
  userId: string | null
  displayName: string
  avatarUrl: string | null
  isVirtual: boolean
  sharedGroup: boolean
}

interface ServerResult {
  person_id: string
  display_name: string
  avatar_url: string | null
  is_virtual: boolean
  shared_group: boolean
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
        })),
      }
    }
  }

  const me = await getMeta<string>('me')
  const lower = q.toLowerCase()
  const persons = await db.persons
    .filter((p) => p.id !== me && !p.mergedInto && p.displayName.toLowerCase().includes(lower))
    .limit(20)
    .toArray()
  return {
    offline: true,
    results: persons.map((p) => ({
      id: p.id,
      userId: p.userId,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      isVirtual: !p.userId,
      sharedGroup: true,
    })),
  }
}
