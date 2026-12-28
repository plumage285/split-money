import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Icon, { GroupPatternMark } from '../components/Icon'
import { groupColor, groupPattern } from '../lib/groupTheme'
import Avatar from '../components/Avatar'
import { sync } from '../data/sync'
import { supabase } from '../lib/supabase'

interface InviteMember {
  person_id: string
  display_name: string
  avatar_url: string | null
  is_virtual: boolean
}

interface Invite {
  group_id: string
  name: string
  color?: string
  pattern?: string
  archived: boolean
  already_member: boolean
  members: InviteMember[]
}

const errorText: Record<string, string> = {
  invalid_invite: '邀請連結無效，可能已經重新產生過了。請向朋友要新的連結。',
  archived: '這個群組已經封存，無法加入。',
  invalid_claim: '這位成員已經被認領了，請重新選擇。',
}

/** 用邀請連結加入群組，可以認領虛擬成員（SPEC 5.4） */
export default function JoinPage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const [invite, setInvite] = useState<Invite | null>(null)
  const [error, setError] = useState<string | null>(() =>
    navigator.onLine ? null : '需要連上網路才能加入群組。',
  )
  const [choice, setChoice] = useState<string | 'new' | null>(null)
  const [joining, setJoining] = useState(false)

  useEffect(() => {
    if (!navigator.onLine) return
    supabase.rpc('get_invite', { p_token: token }).then(async ({ data, error }) => {
      if (error) {
        setError(errorText[error.message] ?? '無法讀取邀請，請稍後再試。')
        return
      }
      const result = data as Invite
      if (result.already_member) {
        await sync()
        navigate(`/groups/${result.group_id}`, { replace: true })
        return
      }
      setInvite(result)
    })
  }, [token, navigate])

  const join = async () => {
    if (!invite || !choice) return
    setJoining(true)
    setError(null)
    const { error } = await supabase.rpc('join_group', {
      p_token: token,
      p_claim_person_id: choice === 'new' ? null : choice,
    })
    if (error) {
      setError(errorText[error.message] ?? '加入失敗，請稍後再試。')
      setJoining(false)
      return
    }
    await sync()
    navigate(`/groups/${invite.group_id}`, { replace: true })
  }

  if (error && !invite) {
    return (
      <section>
        <h1>群組邀請</h1>
        <p className="notice">{error}</p>
        <button className="button secondary" onClick={() => navigate('/groups')}>
          回到群組列表
        </button>
      </section>
    )
  }

  if (!invite) return <p className="empty">讀取邀請中…</p>

  const virtualMembers = invite.members.filter((m) => m.is_virtual)

  return (
    <section className="narrow">
      <div className="join-block" style={{ background: groupColor(invite.color).base }}>
        <GroupPatternMark icon={groupPattern(invite.pattern).icon} size={120} />
        <span className="join-sub">你收到一個群組邀請</span>
        <h1>{invite.name}</h1>
        <span className="join-sub">{invite.members.length} 位成員</span>
      </div>
      {!invite.archived && virtualMembers.length > 0 && (
        <h2 className="section-title">你是哪一位？</h2>
      )}

      {invite.archived ? (
        <p className="notice">{errorText.archived}</p>
      ) : (
        <>
          <p className="hint">
            {virtualMembers.length > 0
              ? '朋友可能已經幫你建立了虛擬成員，選擇你自己，之前記在你名下的帳就會接到你身上。'
              : '確認後就會加入這個群組。'}
          </p>

          <ul className="choice-list">
            {virtualMembers.map((m) => (
              <li key={m.person_id}>
                <button
                  className={`choice ${choice === m.person_id ? 'selected' : ''}`}
                  onClick={() => setChoice(m.person_id)}
                >
                  <Avatar name={m.display_name} size={36} />
                  <span className="grow">我是「{m.display_name}」</span>
                  <span className="tag">虛擬</span>
                </button>
              </li>
            ))}
            <li>
              <button
                className={`choice ${choice === 'new' ? 'selected' : ''}`}
                onClick={() => setChoice('new')}
              >
                <span
                  className="avatar placeholder add"
                  aria-hidden="true"
                  style={{ width: 36, height: 36 }}
                >
                  <Icon name="plus" size={18} stroke={2} />
                </span>
                <span className="grow">
                  {virtualMembers.length > 0 ? '名單上沒有我，以新成員加入' : '加入群組'}
                </span>
              </button>
            </li>
          </ul>

          {error && <p className="notice">{error}</p>}

          <button className="button primary" disabled={!choice || joining} onClick={join}>
            {joining ? '加入中…' : '確認加入'}
          </button>
        </>
      )}

      <div className="card">
        <h2>目前成員</h2>
        <ul className="member-list">
          {invite.members.map((m) => (
            <li key={m.person_id} className="member">
              <Avatar name={m.display_name} url={m.avatar_url} size={32} />
              <span className="grow">{m.display_name}</span>
              {m.is_virtual && <span className="tag">虛擬</span>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
