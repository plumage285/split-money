import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import MemberPicker from '../components/MemberPicker'
import SyncBadge from '../components/SyncBadge'
import { useGroup, useGroupMembers, useGroupOutbox, useMyPersonId } from '../data/hooks'
import {
  addGroupMembers,
  deleteGroup,
  discardFailed,
  leaveGroup,
  regenerateInvite,
  renameGroup,
  type NewMember,
} from '../data/mutations'
import { inviteUrl } from '../lib/invite'

const errorText: Record<string, string> = {
  duplicate_name: '群組中已經有同名的成員',
  archived: '群組已封存',
  not_a_member: '你已經不是這個群組的成員',
  not_creator: '只有建立群組的人可以刪除群組',
  creator_cannot_leave: '建立群組的人不能退出，只能刪除群組',
  invalid_name: '群組名稱需要 1 到 50 個字',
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

      <GroupSettings
        groupId={group.id}
        name={group.name}
        archived={Boolean(group.archivedAt)}
        isCreator={group.creatorPersonId === me}
        onRemoved={() => navigate('/groups', { replace: true })}
      />
    </section>
  )
}

function GroupSettings({
  groupId,
  name,
  archived,
  isCreator,
  onRemoved,
}: {
  groupId: string
  name: string
  archived: boolean
  isCreator: boolean
  onRemoved: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const saveName = async () => {
    await renameGroup(groupId, draft)
    setEditing(false)
  }

  const remove = async () => {
    const message = isCreator
      ? `確定要刪除「${name}」嗎？所有成員的紀錄都會一起刪除，無法復原。`
      : `確定要退出「${name}」嗎？`
    if (!confirm(message)) return
    setBusy(true)
    setError(null)
    try {
      if (isCreator) await deleteGroup(groupId)
      else await leaveGroup(groupId)
      onRemoved()
    } catch (err) {
      const code = err instanceof Error ? err.message : String(err)
      setError(errorText[code] ?? code)
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h2>群組設定</h2>
      {!archived &&
        (editing ? (
          <div className="field">
            <input
              className="input"
              value={draft}
              maxLength={50}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
            />
            <div className="row">
              <button
                className="button secondary"
                onClick={() => {
                  setDraft(name)
                  setEditing(false)
                }}
              >
                取消
              </button>
              <button
                className="button primary"
                disabled={!draft.trim() || draft.trim() === name}
                onClick={saveName}
              >
                儲存
              </button>
            </div>
          </div>
        ) : (
          <button
            className="button secondary"
            onClick={() => {
              setDraft(name)
              setEditing(true)
            }}
          >
            修改群組名稱
          </button>
        ))}
      <button className="button danger" disabled={busy} onClick={remove}>
        {isCreator ? '刪除群組' : '退出群組'}
      </button>
      <p className="hint">
        {isCreator ? '只有建立群組的人可以刪除群組。' : '退出後，你在這個群組的紀錄會保留在一位同名的虛擬成員名下。'}
      </p>
      {error && <p className="notice">{error}</p>}
    </div>
  )
}
