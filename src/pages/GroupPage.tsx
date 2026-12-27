import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import MemberPicker from '../components/MemberPicker'
import SyncBadge from '../components/SyncBadge'
import { useGroup, useGroupMembers, useGroupOutbox, useMyPersonId } from '../data/hooks'
import { addGroupMembers, discardFailed, regenerateInvite, type NewMember } from '../data/mutations'
import { inviteUrl } from '../lib/invite'

const errorText: Record<string, string> = {
  duplicate_name: '群組中已經有同名的成員',
  archived: '群組已封存',
  not_a_member: '你已經不是這個群組的成員',
}

/** 群組頁（階段 3：成員與邀請；帳款在階段 4 加入） */
export default function GroupPage() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const group = useGroup(groupId)
  const members = useGroupMembers(groupId)
  const outbox = useGroupOutbox(groupId)
  const me = useMyPersonId()
  const [adding, setAdding] = useState(false)
  const [newMembers, setNewMembers] = useState<NewMember[]>([])
  const [copied, setCopied] = useState(false)

  if (group === undefined && members === undefined) return null
  if (!group) {
    return (
      <section>
        <p className="empty">找不到這個群組。</p>
        <Link to="/groups">回到群組列表</Link>
      </section>
    )
  }

  // 群組本身還沒上傳到伺服器時，邀請連結還不能用（SPEC 5.3）
  const notSynced = outbox?.some((o) => o.op === 'create_group') ?? false
  const inviteNotSynced = outbox?.some((o) => o.op === 'regenerate_invite') ?? false
  const failed = outbox?.filter((o) => o.status === 'failed') ?? []

  const share = async () => {
    const url = inviteUrl(group.inviteToken)
    if (navigator.share) {
      try {
        await navigator.share({ title: `加入「${group.name}」`, url })
        return
      } catch {
        // 使用者取消分享，改用複製
      }
    }
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const confirmAdd = async () => {
    await addGroupMembers(group.id, newMembers)
    setNewMembers([])
    setAdding(false)
  }

  return (
    <section>
      <header className="page-header">
        <button className="back" onClick={() => navigate('/groups')} aria-label="返回">
          ‹
        </button>
        <h1 className="grow">{group.name}</h1>
        <SyncBadge />
      </header>

      {failed.map((f) => (
        <div key={f.id} className="alert">
          <span className="grow">同步失敗：{errorText[f.error ?? ''] ?? f.error}</span>
          <button className="link-button" onClick={() => discardFailed(f.id!)}>
            放棄這筆變更
          </button>
        </div>
      ))}

      <div className="card">
        <h2>邀請朋友</h2>
        <p className="hint">把連結傳到 LINE 群組，朋友點開後可以認領自己的虛擬成員。</p>
        <button className="button primary" disabled={notSynced || inviteNotSynced} onClick={share}>
          {copied ? '已複製連結' : '分享邀請連結'}
        </button>
        {(notSynced || inviteNotSynced) && <p className="hint">連線後才能使用</p>}
        {!notSynced && (
          <button
            className="link-button"
            onClick={() => {
              if (confirm('重新產生後，舊的邀請連結會失效。確定嗎？')) regenerateInvite(group.id)
            }}
          >
            重新產生連結
          </button>
        )}
      </div>

      <div className="card">
        <h2>成員（{members?.length ?? 0}）</h2>
        <ul className="member-list">
          {members?.map((m) => (
            <li key={m.id} className="member">
              <Avatar name={m.displayName} url={m.avatarUrl} size={36} />
              <span className="grow">
                {m.displayName}
                {m.id === me && <span className="hint">（我）</span>}
              </span>
              {!m.userId && <span className="tag">虛擬</span>}
              {m.pending && <span className="hint">待同步</span>}
            </li>
          ))}
        </ul>

        {!group.archivedAt &&
          (adding ? (
            <>
              <MemberPicker
                value={newMembers}
                onChange={setNewMembers}
                takenNames={members?.map((m) => m.displayName) ?? []}
                excludeIds={members?.map((m) => m.id) ?? []}
              />
              <div className="row">
                <button
                  className="button secondary"
                  onClick={() => {
                    setAdding(false)
                    setNewMembers([])
                  }}
                >
                  取消
                </button>
                <button className="button primary" disabled={newMembers.length === 0} onClick={confirmAdd}>
                  加入 {newMembers.length > 0 ? newMembers.length : ''} 位
                </button>
              </div>
            </>
          ) : (
            <button className="button secondary" onClick={() => setAdding(true)}>
              ＋ 新增成員
            </button>
          ))}
      </div>

      <p className="empty">記帳功能即將推出。</p>
    </section>
  )
}
