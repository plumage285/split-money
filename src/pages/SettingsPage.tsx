import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { clearLocalData } from '../data/db'
import { stopSync } from '../data/sync'
import { supabase } from '../lib/supabase'

interface Profile {
  display_name: string
  avatar_url: string | null
}

async function signOut() {
  if (!confirm('確定要登出嗎？尚未同步的資料會遺失。')) return
  stopSync()
  await supabase.auth.signOut()
  await clearLocalData()
}

export default function SettingsPage() {
  const { session } = useAuth()
  const [profile, setProfile] = useState<Profile | null>(null)

  useEffect(() => {
    if (!session) return
    supabase
      .from('profiles')
      .select('display_name, avatar_url')
      .eq('id', session.user.id)
      .single()
      .then(({ data }) => setProfile(data))
  }, [session])

  return (
    <section>
      <h1>設定</h1>
      {profile && (
        <div className="profile">
          {profile.avatar_url ? (
            <img className="avatar" src={profile.avatar_url} alt="" />
          ) : (
            <div className="avatar placeholder" aria-hidden="true">
              {profile.display_name.slice(0, 1)}
            </div>
          )}
          <span className="profile-name">{profile.display_name}</span>
        </div>
      )}
      <ul className="list card">
        <li>
          <Link className="list-item" to="/settings/family">
            <span className="grow">家庭</span>
            <span className="muted">›</span>
          </Link>
        </li>
      </ul>
      <p className="empty">修改大頭貼和顯示名稱會在之後的版本加入。</p>
      <button className="button secondary" onClick={signOut}>
        登出
      </button>
    </section>
  )
}
