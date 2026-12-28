import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import Avatar from '../components/Avatar'
import MemberPicker from '../components/MemberPicker'
import OfflineHint from '../components/OfflineHint'
import SyncBadge from '../components/SyncBadge'
import { useIsAdmin } from '../data/admin'
import { setGroupFamily } from '../data/familyMutations'
import {
  useGroup,
  useGroupFamilies,
  useGroupLedger,
  useGroupMembers,
  useGroupOutbox,
  useMyPersonId,
  useOnline,
  type GroupFamilyView,
} from '../data/hooks'
import {
  addGroupMembers,
  deleteGroup,
  discardFailed,
  leaveGroup,
  regenerateInvite,
  removeGroupMember,
  renameGroup,
  type NewMember,
} from '../data/mutations'
import { describeError, errorText } from '../lib/errors'
import { inviteUrl } from '../lib/invite'
import { groupColor, groupPattern, groupStyle } from '../lib/groupTheme'

/** 群組的成員、邀請與設定 */
export default function GroupSettingsPage() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const group = useGroup(groupId)
  const members = useGroupMembers(groupId)
  const outbox = useGroupOutbox(groupId)
  const ledger = useGroupLedger(groupId)?.ledger
  const me = useMyPersonId()
  const online = useOnline()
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

  const isCreator = group.creatorPersonId === me
  const remove = async (personId: string, name: string) => {
    if (!confirm(`把 ${name} 移出群組？原本的紀錄會保留。`)) return
    try {
      await removeGroupMember(group.id, personId)
    } catch (e) {
      alert(describeError((e as Error).message))
    }
  }

  const confirmAdd = async () => {
    await addGroupMembers(group.id, newMembers)
    setNewMembers([])
    setAdding(false)
  }

  return (
    <section className="narrow" style={groupStyle(group.color)}>
      <header className="page-header">
        <button className="back" onClick={() => navigate(`/groups/${group.id}`)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">成員與設定</h1>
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

      <div className="invite-card">
        <span className="grow">
          <strong className="block">邀請朋友加入</strong>
          <span className="invite-sub">
            {notSynced || inviteNotSynced
              ? '連線後才能使用'
              : '傳到 LINE 群組，朋友點開就能認領自己'}
          </span>
        </span>
        <button
          className="button small dark"
          disabled={notSynced || inviteNotSynced}
          onClick={share}
        >
          <Icon name="share" size={18} stroke={2} />
          {copied ? '已複製' : '分享'}
        </button>
      </div>
      <div className="invite-extra">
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

      <h2 className="section-title">群組外觀</h2>
      <Link className="card link-card" to={`/groups/${group.id}/settings/appearance`}>
        <Icon name="palette" size={20} stroke={1.7} />
        <span className="grow">顏色與背景圖案</span>
        <span className="hint">{groupPattern(group.pattern).label}</span>
        <span className="swatch-dot" style={{ background: groupColor(group.color).base }} />
        <Icon name="chev" size={18} stroke={2} className="muted" />
      </Link>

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
              {m.id === group.creatorPersonId && <span className="tag">建立者</span>}
              {m.pending && <span className="hint">待同步</span>}
              {isCreator && m.id !== me && !m.pending && !group.archivedAt && (
                <button
                  className="link-button danger"
                  disabled={!online || (ledger?.balances[m.id] ?? 0) !== 0}
                  title={(ledger?.balances[m.id] ?? 0) !== 0 ? '結清後才能移除' : undefined}
                  onClick={() => remove(m.id, m.displayName)}
                >
                  移除
                </button>
              )}
            </li>
          ))}
        </ul>
        {isCreator && !group.archivedAt && (
          <p className="hint">還有待收或待付金額的成員，要結清後才能移除。</p>
        )}
        <OfflineHint
          show={isCreator && !group.archivedAt && !online}
          text="需要連上網路才能移除成員"
        />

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
                <button
                  className="button primary"
                  disabled={newMembers.length === 0}
                  onClick={confirmAdd}
                >
                  加入 {newMembers.length > 0 ? newMembers.length : ''} 位
                </button>
              </div>
            </>
          ) : (
            <button className="button secondary" onClick={() => setAdding(true)}>
              <Icon name="plus" size={18} stroke={2} />
              新增成員
            </button>
          ))}
      </div>

      <FamilyModes groupId={group.id} me={me} archived={Boolean(group.archivedAt)} />

      <GroupSettings
        groupId={group.id}
        name={group.name}
        archived={Boolean(group.archivedAt)}
        isCreator={isCreator}
        localOnly={notSynced}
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
  localOnly,
  onRemoved,
}: {
  groupId: string
  name: string
  archived: boolean
  isCreator: boolean
  /** 群組還沒上傳過，刪除不需要連網 */
  localOnly: boolean
  onRemoved: () => void
}) {
  const online = useOnline()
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
      <button className="button danger" disabled={busy || (!online && !localOnly)} onClick={remove}>
        {isCreator ? '刪除群組' : '退出群組'}
      </button>
      <OfflineHint show={!online && !localOnly} />
      <p className="hint">
        {isCreator
          ? '只有建立群組的人可以刪除群組。'
          : '帳款結清後才能退出。退出後，你在這個群組的紀錄會保留在一位同名的虛擬成員名下。'}
      </p>
      {error && <p className="notice">{error}</p>}
    </div>
  )
}

/** 群組內的家庭模式（SPEC 5.9、6.4）：該家庭的成員和系統管理員可以修改 */
function FamilyModes({
  groupId,
  me,
  archived,
}: {
  groupId: string
  me: string | undefined
  archived: boolean
}) {
  const families = useGroupFamilies(groupId)
  const online = useOnline()
  const isAdmin = useIsAdmin(online)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!families) return null

  const update = async (f: GroupFamilyView, enabled: boolean, head: string | null) => {
    setBusy(true)
    setError(null)
    try {
      await setGroupFamily(groupId, f.family.id, enabled, head)
    } catch (e) {
      setError(describeError((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h2>家庭模式</h2>
      <p className="hint">
        開啟後，這個家庭在群組裡合併成一個單位結算，由戶長代表付款或收款，家庭內部再和戶長算清楚。
      </p>
      {error && <p className="notice error">{error}</p>}
      {families.length === 0 && (
        <p className="hint">
          群組裡還沒有人設定家庭，可以到 <Link to="/settings/family">設定 → 家庭</Link> 建立。
        </p>
      )}
      <ul className="family-mode-list">
        {families.map((f) => {
          const mine = f.family.members.some((m) => m.id === me)
          const editable = (mine || isAdmin) && !archived && !busy && online
          const headName = f.inGroup.find((m) => m.id === f.effectiveHeadId)?.displayName
          const globalHead = f.family.members.find((m) => m.id === f.family.headPersonId)
          const globalHeadInGroup = f.inGroup.some((m) => m.id === f.family.headPersonId)
          return (
            <li key={f.family.id} className="family-mode">
              <label className="family-mode-head">
                <span className="grow">
                  <strong>{f.family.name}</strong>
                  <span className="hint block">
                    {f.inGroup.map((m) => m.displayName).join('、')}
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="switch"
                  checked={f.enabled}
                  disabled={!editable}
                  onChange={(e) => update(f, e.target.checked, f.headOverride)}
                />
              </label>
              {f.enabled &&
                (editable && f.inGroup.length > 1 ? (
                  <label className="field">
                    <span>這個群組的戶長</span>
                    <select
                      className="input"
                      value={f.headOverride ?? ''}
                      onChange={(e) => update(f, true, e.target.value || null)}
                    >
                      <option value="">
                        {globalHeadInGroup
                          ? `跟家庭設定相同（${globalHead?.displayName}）`
                          : `跟家庭設定相同（${globalHead?.displayName} 不在群組，由 ${headName} 代表）`}
                      </option>
                      {f.inGroup.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p className="hint">戶長：{headName}</p>
                ))}
              {!mine && !isAdmin && <p className="hint">只有這個家庭的成員可以修改。</p>}
              <OfflineHint show={mine && !archived && !online} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
