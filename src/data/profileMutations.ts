import { supabase } from '../lib/supabase'
import { sync } from './sync'

/** 修改顯示名稱和大頭貼（SPEC 5.11、5.12）：需要連網，由伺服器檢查名稱是否重複 */
export async function updateProfile(displayName: string, avatarUrl: string | null) {
  if (!navigator.onLine) throw new Error('需要連上網路才能修改個人資料')
  const { error } = await supabase.rpc('update_profile', {
    p_display_name: displayName.trim(),
    p_avatar_url: avatarUrl,
  })
  if (error) throw new Error(error.message)
  await sync()
}

const BUCKET = 'avatars'

/** 上傳新的大頭貼並套用；舊的大頭貼如果是自己上傳的就刪掉 */
export async function uploadAvatar(blob: Blob, displayName: string, oldUrl: string | null) {
  if (!navigator.onLine) throw new Error('需要連上網路才能修改大頭貼')
  const { data: auth } = await supabase.auth.getUser()
  const uid = auth.user?.id
  if (!uid) throw new Error('not_signed_in')

  const path = `${uid}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) throw new Error(error.message)
  const url = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl

  await updateProfile(displayName, url)

  const marker = `/object/public/${BUCKET}/`
  if (oldUrl?.includes(marker)) {
    await supabase.storage.from(BUCKET).remove([oldUrl.split(marker)[1]])
  }
}
