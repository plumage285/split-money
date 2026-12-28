import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import Icon from '../components/Icon'
import PersonSelect from '../components/PersonSelect'
import {
  adminCreateFamily,
  adminDeleteFamily,
  adminSetSetting,
  fetchAdminOverview,
  fetchAdminSettings,
  type AdminFamily,
  type AdminSettings,
  type AdminOverview,
  type AdminUser,
  type AdminVirtualPerson,
} from '../data/admin'
import {
  addFamilyMember,
  removeFamilyMember,
  renameFamily,
  setFamilyHead,
} from '../data/familyMutations'
import { useOnline, type MemberView } from '../data/hooks'
import { describeError } from '../lib/errors'
import { formatDate, formatMoney } from '../lib/format'
import { groupColor } from '../lib/groupTheme'

/** 管理後台（SPEC 3.4.1）：資料直接向伺服器讀取 */

function useOverview() {
  const online = useOnline()
  const [data, setData] = useState<AdminOverview | null>(null)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      setData(await fetchAdminOverview())
      setError(null)
    } catch (e) {
      setError(describeError((e as Error).message))
    }
  }, [])

  useEffect(() => {
    if (!online) return
    // reload 內的 setState 都在 await 之後
    // oxlint-disable-next-line react/set-state-in-effect
    reload()
  }, [online, reload])

  return { data, error, reload, online }
}

function Header({ title, back }: { title: string; back?: string }) {
  const navigate = useNavigate()
  return (
    <header className="page-header">
      <button
        className="back"
        onClick={() => (back ? navigate(back) : navigate(-1))}
        aria-label="返回"
      >
        <Icon name="back" size={24} />
      </button>
      <h1 className="grow">{title}</h1>
    </header>
  )
}

function Status({ online, error }: { online: boolean; error: string | null }) {
  if (!online) return <p className="notice">需要連上網路才能使用管理後台。</p>
  if (error) return <p className="notice error">{error}</p>
  return <p className="empty">讀取中…</p>
}

const matches = (text: string, query: string) =>
  text.toLowerCase().includes(query.trim().toLowerCase())

const lastSignIn = (iso: string | null) => (iso ? formatDate(iso) : '—')

type Tab = 'families' | 'groups' | 'users' | 'settings'

/** 後台首頁：家庭、群組、使用者、設定四個分頁 */
export default function AdminPage() {
  const { data, error, online } = useOverview()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab | null) ?? 'families'
  const [query, setQuery] = useState('')

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'families', label: '家庭', count: data?.families.length },
    { key: 'groups', label: '群組', count: data?.groups.length },
    { key: 'users', label: '使用者', count: data?.users.length },
    { key: 'settings', label: '設定' },
  ]

  return (
    <section className="narrow admin">
      <Header title="管理後台" back="/settings" />
      <div className="segmented" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={tab === t.key ? 'active' : ''}
            onClick={() => setParams({ tab: t.key }, { replace: true })}
          >
            {t.label}
            {t.count !== undefined && ` ${t.count}`}
          </button>
        ))}
      </div>
      {tab !== 'settings' && (
        <label className="admin-search">
          <Icon name="search" size={18} stroke={2} />
          <input placeholder="搜尋名稱" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}

      {tab === 'settings' ? (
        <SettingsTab online={online} />
      ) : !data ? (
        <Status online={online} error={error} />
      ) : tab === 'families' ? (
        <FamilyList data={data} query={query} />
      ) : tab === 'groups' ? (
        <GroupList data={data} query={query} />
      ) : (
        <UserList data={data} query={query} />
      )}
    </section>
  )
}

/** 設定分頁：收據辨識要不要讀明細、每人每天可以掃描幾次（SPEC 3.4.1、11.1） */
function SettingsTab({ online }: { online: boolean }) {
  const [settings, setSettings] = useState<AdminSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [limitText, setLimitText] = useState('')
  const [limitError, setLimitError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const s = await fetchAdminSettings()
      setSettings(s)
      setLimitText(String(s.receipt_daily_limit))
      setError(null)
    } catch (e) {
      setError(describeError((e as Error).message))
    }
  }, [])

  useEffect(() => {
    if (!online) return
    // load 內的 setState 都在 await 之後
    // oxlint-disable-next-line react/set-state-in-effect
    load()
  }, [online, load])

  if (!settings) return <Status online={online} error={error} />

  const save = async (
    key: 'receipt_items' | 'receipt_daily_limit',
    value: boolean | number,
    message: string,
  ) => {
    setSaved(null)
    try {
      await adminSetSetting(key, value)
      setSettings({ ...settings, [key]: value })
      setSaved(message)
      setError(null)
    } catch (e) {
      setError(describeError((e as Error).message))
    }
  }

  const saveLimit = () => {
    const n = Number(limitText)
    if (!/^\d+$/.test(limitText) || n < 1 || n > 100) {
      setLimitError('請輸入 1～100')
      return
    }
    setLimitError(null)
    if (n !== settings.receipt_daily_limit)
      void save('receipt_daily_limit', n, `已改成每人每天 ${n} 次`)
  }

  return (
    <div className="admin-settings">
      <h2 className="admin-settings-label">收據辨識</h2>
      <div className="admin-settings-card">
        <label className="admin-setting">
          <span className="grow">
            <span className="admin-setting-title">讀取明細</span>
            <span className="hint block">
              把每個品項和金額寫進備註，品名附中文翻譯。關掉後只讀總金額和店名。
            </span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={settings.receipt_items}
            disabled={!online}
            onChange={(e) =>
              void save(
                'receipt_items',
                e.target.checked,
                e.target.checked ? '已開啟讀取明細' : '已關閉讀取明細',
              )
            }
          />
        </label>
        <div className="admin-setting">
          <label className="grow" htmlFor="receipt-limit">
            <span className="admin-setting-title">每人每天次數</span>
            <span className="hint block">
              輸入 1～100。整個專案共用 Gemini 的免費額度，設太高可能被一兩個人用光。
            </span>
          </label>
          <span className="admin-setting-number">
            <input
              id="receipt-limit"
              inputMode="numeric"
              value={limitText}
              disabled={!online}
              aria-invalid={Boolean(limitError)}
              onChange={(e) => setLimitText(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
              onBlur={saveLimit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
            次
          </span>
        </div>
        {limitError && <p className="notice admin-setting-error">{limitError}</p>}
      </div>
      <p className="admin-settings-usage">
        <span>今天全部已掃描</span>
        <span>
          <strong>{settings.scans_today}</strong> 次・{settings.scanners_today} 人
        </span>
      </p>
      <p className="hint">改了馬上生效，不用重新部署。每人次數在台灣時間午夜重置。</p>
      {error && <p className="notice error">{error}</p>}
      {saved && !error && (
        <p className="admin-settings-saved" role="status">
          <Icon name="check" size={16} stroke={2.2} />
          {saved}
        </p>
      )}
    </div>
  )
}

function AvatarStack({ members }: { members: AdminFamily['members'] }) {
  return (
    <span className="avatar-stack">
      {members.slice(0, 3).map((m) => (
        <Avatar key={m.person_id} name={m.display_name} url={m.avatar_url} size={24} />
      ))}
    </span>
  )
}

function FamilyList({ data, query }: { data: AdminOverview; query: string }) {
  const families = data.families.filter(
    (f) => matches(f.name, query) || f.members.some((m) => matches(m.display_name, query)),
  )
  return (
    <>
      <Link className="button dashed" to="/settings/admin/families/new">
        ＋ 建立家庭
      </Link>
      {families.length === 0 ? (
        <p className="empty">{query ? '找不到符合的家庭。' : '還沒有任何家庭。'}</p>
      ) : (
        <ul className="admin-list">
          {families.map((f) => (
            <li key={f.id}>
              <Link className="admin-row" to={`/settings/admin/families/${f.id}`}>
                <AvatarStack members={f.members} />
                <span className="grow admin-main">
                  <strong>{f.name}</strong>
                  <span className="hint ellipsis">
                    {f.members
                      .map(
                        (m) =>
                          m.display_name + (m.person_id === f.head_person_id ? '（戶長）' : ''),
                      )
                      .join('、')}
                  </span>
                </span>
                <span className="hint">{f.members.length} 人</span>
                <Icon name="chev" size={18} stroke={2} className="muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        列出系統裡所有家庭。點一個家庭可以改名、加入或移除成員、換戶長、刪除家庭。
      </p>
    </>
  )
}

function GroupList({ data, query }: { data: AdminOverview; query: string }) {
  const groups = data.groups.filter(
    (g) => matches(g.name, query) || matches(g.creator ?? '', query),
  )
  return (
    <>
      {groups.length === 0 ? (
        <p className="empty">{query ? '找不到符合的群組。' : '還沒有任何群組。'}</p>
      ) : (
        <ul className="admin-list">
          {groups.map((g) => (
            <li key={g.id} className="admin-row">
              <span
                className="side-dot"
                style={{ background: groupColor(g.color ?? undefined).base }}
              />
              <span className="grow admin-main">
                <strong>
                  {g.name}
                  {g.archived_at && <span className="tag">已封存</span>}
                </strong>
                <span className="hint">
                  {g.creator ?? '—'} 建立・{g.member_count} 人・{g.expense_count} 筆帳款
                </span>
              </span>
              <span className="admin-side">
                <strong>{formatMoney(g.total, g.currency)}</strong>
                <span className="hint">總花費</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">列出系統裡所有群組，新的在上面。只能查看；總花費已扣掉退款。</p>
    </>
  )
}

function UserList({ data, query }: { data: AdminOverview; query: string }) {
  const familyName = new Map(data.families.map((f) => [f.id, f.name]))
  const users = data.users.filter((u) => matches(u.display_name, query))
  return (
    <>
      {users.length === 0 ? (
        <p className="empty">找不到符合的使用者。</p>
      ) : (
        <ul className="admin-list">
          {users.map((u) => (
            <li key={u.person_id} className="admin-row">
              <Avatar name={u.display_name} url={u.avatar_url} size={40} />
              <span className="grow admin-main">
                <strong>
                  {u.display_name}
                  {u.is_admin && <span className="tag admin">管理員</span>}
                  {u.family_id && <span className="tag family">{familyName.get(u.family_id)}</span>}
                </strong>
                <span className="hint">
                  {formatDate(u.created_at)} 註冊・最後登入 {lastSignIn(u.last_sign_in_at)}
                </span>
              </span>
              <span className="hint nowrap">{u.group_count} 個群組</span>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">列出所有用 LINE 註冊的人（虛擬成員不算），依註冊時間排序。</p>
    </>
  )
}

/** 執行一個後台操作，完成後重新讀取總覽 */
function useAction(reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
      return true
    } catch (e) {
      setError(describeError((e as Error).message))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

/** 虛擬成員在選單、搜尋結果中的說明：標出所在群組，同名時才分得出來 */
function virtualNote(v: AdminVirtualPerson) {
  return v.groups.length > 0 ? `虛擬・${v.groups.join('、')}` : '虛擬'
}

/**
 * 建立家庭：名稱 + 戶長（SPEC 3.4.1）。戶長可以是還沒有家庭的註冊使用者、
 * 群組裡已有的虛擬成員，或新增一位虛擬成員（全家都不用手機時）。
 */
export function AdminNewFamilyPage() {
  const navigate = useNavigate()
  const { data, error: loadError, reload, online } = useOverview()
  const { busy, error, run } = useAction(reload)
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'existing' | 'virtual'>('existing')
  const [head, setHead] = useState('')
  const [virtualName, setVirtualName] = useState('')

  if (!data) {
    return (
      <section className="narrow">
        <Header title="建立家庭" />
        <Status online={online} error={loadError} />
      </section>
    )
  }

  // 註冊使用者在前，虛擬成員在後；都只列還沒有家庭的人
  const candidates: MemberView[] = [
    ...data.users
      .filter((u) => !u.family_id)
      .map((u) => ({
        id: u.person_id,
        userId: u.person_id,
        displayName: u.display_name,
        avatarUrl: u.avatar_url,
        mergedInto: null,
        joinedAt: u.created_at,
        pending: false,
      })),
    ...data.virtual_persons
      .filter((v) => !v.family_id)
      .map((v) => ({
        id: v.person_id,
        userId: null,
        displayName: `${v.display_name}（${virtualNote(v)}）`,
        avatarUrl: null,
        mergedInto: null,
        joinedAt: '',
        pending: false,
      })),
  ]
  const headId = head || candidates[0]?.id || ''
  const trimmedVirtual = virtualName.trim()
  const ready =
    name.trim() &&
    (mode === 'existing'
      ? Boolean(headId)
      : trimmedVirtual.length > 0 && trimmedVirtual.length <= 30)

  const create = async () => {
    let id = ''
    const ok = await run(async () => {
      id = await adminCreateFamily(
        name,
        mode === 'existing'
          ? { kind: 'existing', personId: headId }
          : { kind: 'virtual', displayName: trimmedVirtual },
      )
    })
    if (ok) navigate(`/settings/admin/families/${id}`, { replace: true })
  }

  return (
    <section className="narrow">
      <Header title="建立家庭" />
      {error && <p className="notice error">{error}</p>}
      <label className="field">
        <span>家庭名稱</span>
        <input
          className="input"
          value={name}
          maxLength={30}
          placeholder="例如：王家"
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      <div className="field">
        <span>戶長</span>
        <div className="segmented" role="tablist">
          <button
            role="tab"
            aria-selected={mode === 'existing'}
            className={mode === 'existing' ? 'active' : ''}
            onClick={() => setMode('existing')}
          >
            選擇已有的人
          </button>
          <button
            role="tab"
            aria-selected={mode === 'virtual'}
            className={mode === 'virtual' ? 'active' : ''}
            onClick={() => setMode('virtual')}
          >
            新增虛擬成員
          </button>
        </div>
      </div>

      {mode === 'existing' ? (
        candidates.length === 0 ? (
          <p className="notice">所有人都已經有家庭了，可以改成新增虛擬成員。</p>
        ) : (
          <div>
            <PersonSelect
              label="選擇戶長"
              value={headId}
              onChange={setHead}
              members={candidates}
              me={undefined}
            />
            <p className="hint">
              可以選還沒有家庭的註冊使用者，或群組裡已有的虛擬成員（括號裡是所在群組）。
            </p>
          </div>
        )
      ) : (
        <label className="field">
          <span>虛擬成員的名字</span>
          <input
            className="input"
            value={virtualName}
            maxLength={30}
            placeholder="例如：阿公"
            onChange={(e) => setVirtualName(e.target.value)}
          />
          <span className="hint">全家都不用手機時，戶長也可以是虛擬成員，由其他人幫忙記帳。</span>
        </label>
      )}

      <p className="hint">戶長也是第一位成員，建立後再加入其他家人。</p>
      <button className="button primary" disabled={busy || !online || !ready} onClick={create}>
        建立家庭
      </button>
    </section>
  )
}

/** 家庭詳細：改名、成員、戶長、刪除 */
export function AdminFamilyPage() {
  const { familyId } = useParams()
  const navigate = useNavigate()
  const { data, error: loadError, reload, online } = useOverview()
  const { busy: running, error, run } = useAction(reload)
  const busy = running || !online
  const family = data?.families.find((f) => f.id === familyId)

  if (!data) {
    return (
      <section className="narrow">
        <Header title="家庭" back="/settings/admin" />
        <Status online={online} error={loadError} />
      </section>
    )
  }
  if (!family) {
    return (
      <section className="narrow">
        <Header title="家庭" back="/settings/admin" />
        <p className="empty">找不到這個家庭，可能已經被刪除。</p>
      </section>
    )
  }

  const rename = () => {
    const name = prompt('新的家庭名稱', family.name)?.trim()
    if (!name || name === family.name) return
    if (name.length > 30) return alert('家庭名稱最多 30 個字')
    run(() => renameFamily(family.id, name))
  }

  const remove = (personId: string, name: string) => {
    const last = family.members.length === 1
    const message = last
      ? `「${name}」是最後一位成員，移除後「${family.name}」會被刪除。確定嗎？`
      : `確定要把「${name}」移出「${family.name}」嗎？`
    if (confirm(message)) run(() => removeFamilyMember(family.id, personId))
  }

  const destroy = async () => {
    if (
      !confirm(
        `確定要刪除「${family.name}」嗎？不會刪掉任何帳款；有開家庭模式的群組會改回每個人各自結算。`,
      )
    )
      return
    if (await run(() => adminDeleteFamily(family.id))) {
      navigate('/settings/admin', { replace: true })
    }
  }

  return (
    <section className="narrow">
      <Header title={family.name} back="/settings/admin" />
      {error && <p className="notice error">{error}</p>}
      {!online && <p className="notice">需要連上網路才能修改家庭。</p>}

      <div className="card">
        <div className="row">
          <h2 className="grow">{family.name}</h2>
          <button className="link-button" disabled={busy} onClick={rename}>
            改名
          </button>
        </div>
        <ul className="list">
          {family.members.map((m) => {
            const isHead = m.person_id === family.head_person_id
            return (
              <li key={m.person_id} className="list-item">
                <Avatar name={m.display_name} url={m.avatar_url} size={36} />
                <span className="grow">
                  {m.display_name}
                  {isHead && <span className="tag family">戶長</span>}
                  {m.is_virtual && <span className="tag">虛擬</span>}
                </span>
                {!isHead && (
                  <button
                    className="link-button"
                    disabled={busy}
                    onClick={() => run(() => setFamilyHead(family.id, m.person_id))}
                  >
                    設為戶長
                  </button>
                )}
                <button
                  className="link-button danger"
                  disabled={busy}
                  onClick={() => remove(m.person_id, m.display_name)}
                >
                  移除
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="card">
        <h2>加入成員</h2>
        <AddMember
          family={family}
          users={data.users}
          virtuals={data.virtual_persons}
          families={data.families}
          busy={busy}
          onAdd={(m) => run(() => addFamilyMember(family.id, m))}
        />
      </div>
      <p className="hint">
        可以搜尋所有註冊使用者和虛擬成員，不限和你同群組的人。一人只能在一個家庭，已經有家庭的人要先從原本的家庭移除。移除戶長時，由下一位成員接任。
      </p>

      <button className="button danger" disabled={busy} onClick={destroy}>
        刪除這個家庭
      </button>
      <p className="hint">刪除家庭不會刪掉任何帳款；有開家庭模式的群組會改回每個人各自結算。</p>
    </section>
  )
}

/** 搜尋結果：註冊使用者和虛擬成員放在一起 */
interface Candidate {
  personId: string
  displayName: string
  avatarUrl: string | null
  familyId: string | null
  virtual: AdminVirtualPerson | null
}

function AddMember({
  family,
  users,
  virtuals,
  families,
  busy,
  onAdd,
}: {
  family: AdminFamily
  users: AdminUser[]
  virtuals: AdminVirtualPerson[]
  families: AdminFamily[]
  busy: boolean
  onAdd: (
    member: { kind: 'existing'; personId: string } | { kind: 'virtual'; displayName: string },
  ) => Promise<boolean>
}) {
  const [query, setQuery] = useState('')
  const trimmed = query.trim()
  const familyName = new Map(families.map((f) => [f.id, f.name]))
  const memberIds = new Set(family.members.map((m) => m.person_id))
  const candidates: Candidate[] = [
    ...users.map((u) => ({
      personId: u.person_id,
      displayName: u.display_name,
      avatarUrl: u.avatar_url,
      familyId: u.family_id,
      virtual: null,
    })),
    ...virtuals.map((v) => ({
      personId: v.person_id,
      displayName: v.display_name,
      avatarUrl: null,
      familyId: v.family_id,
      virtual: v,
    })),
  ]
  const results = trimmed
    ? candidates.filter((c) => !memberIds.has(c.personId) && matches(c.displayName, trimmed))
    : []
  const sameName = (name: string) => name.trim().toLowerCase() === trimmed.toLowerCase()
  // 虛擬成員可能同名（不同群組各有一位「阿公」），所以只擋家庭裡和註冊使用者的同名
  const canAddVirtual =
    trimmed.length > 0 &&
    trimmed.length <= 30 &&
    !family.members.some((m) => sameName(m.display_name)) &&
    !results.some((c) => !c.virtual && sameName(c.displayName))

  const add = async (
    member: { kind: 'existing'; personId: string } | { kind: 'virtual'; displayName: string },
  ) => {
    if (await onAdd(member)) setQuery('')
  }

  return (
    <div className="member-picker">
      <input
        className="input"
        placeholder="搜尋名字"
        value={query}
        disabled={busy}
        onChange={(e) => setQuery(e.target.value)}
      />
      {trimmed && (
        <ul className="search-results">
          {results.map((c) => (
            <li key={c.personId}>
              <button
                type="button"
                className="search-result"
                disabled={busy || Boolean(c.familyId)}
                onClick={() => add({ kind: 'existing', personId: c.personId })}
              >
                <Avatar name={c.displayName} url={c.avatarUrl} size={32} />
                <span className="grow admin-main">
                  <span>
                    {c.displayName}
                    {c.virtual && <span className="tag">虛擬</span>}
                  </span>
                  {c.virtual && c.virtual.groups.length > 0 && (
                    <span className="hint ellipsis">{c.virtual.groups.join('、')}</span>
                  )}
                </span>
                <span className="hint nowrap">
                  {c.familyId ? `已在${familyName.get(c.familyId) ?? '其他家庭'}` : '沒有家庭'}
                </span>
              </button>
            </li>
          ))}
          {canAddVirtual && (
            <li>
              <button
                type="button"
                className="search-result"
                disabled={busy}
                onClick={() => add({ kind: 'virtual', displayName: trimmed })}
              >
                <span
                  className="avatar placeholder add"
                  aria-hidden="true"
                  style={{ width: 32, height: 32 }}
                >
                  <Icon name="plus" size={16} stroke={2} />
                </span>
                <span className="grow">新增虛擬成員「{trimmed}」</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
