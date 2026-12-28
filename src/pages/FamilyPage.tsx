import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../components/Icon'
import Avatar from '../components/Avatar'
import {
  addFamilyMember,
  createFamily,
  removeFamilyMember,
  renameFamily,
  setFamilyHead,
  type NewFamilyMember,
} from '../data/familyMutations'
import OfflineHint from '../components/OfflineHint'
import { useMyFamily, useMyPersonId, useOnline, type FamilyView } from '../data/hooks'
import { searchPeople, type PersonSearchResult } from '../data/search'
import { describeError } from '../lib/errors'

const normalize = (name: string) => name.trim().toLowerCase()

/** 設定 → 家庭（SPEC 5.11） */
export default function FamilyPage() {
  const navigate = useNavigate()
  const family = useMyFamily()
  const me = useMyPersonId()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const online = useOnline()
  // 家庭設定都需要連網（SPEC 8.2）
  const locked = busy || !online

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(describeError((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1>家庭</h1>
      </header>

      {error && <p className="notice error">{error}</p>}
      <OfflineHint show={!online} text="需要連上網路才能修改家庭設定" />

      {family === undefined || !me ? null : family === null ? (
        <CreateFamily busy={locked} onCreate={(name) => run(() => createFamily(name))} />
      ) : (
        <FamilyDetail family={family} me={me} busy={locked} run={run} />
      )}
    </section>
  )
}

function CreateFamily({ busy, onCreate }: { busy: boolean; onCreate: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <div className="card">
      <p>
        同一個家庭的人可以在群組裡合併結算：對外由戶長一起付款或收款，家庭內部再各自和戶長算清楚。
      </p>
      <p className="hint">一個人只能屬於一個家庭。建立的人預設是戶長。</p>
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
      <button className="button" disabled={busy || !name.trim()} onClick={() => onCreate(name)}>
        建立家庭
      </button>
    </div>
  )
}

function FamilyDetail({
  family,
  me,
  busy,
  run,
}: {
  family: FamilyView
  me: string
  busy: boolean
  run: (action: () => Promise<unknown>) => Promise<void>
}) {
  const rename = () => {
    const name = prompt('新的家庭名稱', family.name)?.trim()
    if (!name || name === family.name) return
    if (name.length > 30) return alert('家庭名稱最多 30 個字')
    run(() => renameFamily(family.id, name))
  }

  const remove = (personId: string, name: string) => {
    const leaving = personId === me
    const message = leaving
      ? `確定要退出「${family.name}」嗎？之後在群組裡就不會再和家人合併結算。`
      : `確定要把「${name}」移出家庭嗎？`
    if (confirm(message)) run(() => removeFamilyMember(family.id, personId))
  }

  return (
    <>
      <div className="card">
        <div className="row">
          <h2 className="grow">{family.name}</h2>
          <button className="link-button" disabled={busy} onClick={rename}>
            改名
          </button>
        </div>
        <ul className="list">
          {family.members.map((p) => {
            const isHead = p.id === family.headPersonId
            return (
              <li key={p.id} className="list-item">
                <Avatar name={p.displayName} url={p.avatarUrl} size={36} />
                <span className="grow">
                  {p.displayName}
                  {p.id === me && <span className="hint">（你）</span>}
                  {isHead && <span className="tag family">戶長</span>}
                  {!p.userId && <span className="tag">虛擬</span>}
                </span>
                {!isHead && (
                  <button
                    className="link-button"
                    disabled={busy}
                    onClick={() => run(() => setFamilyHead(family.id, p.id))}
                  >
                    設為戶長
                  </button>
                )}
                {p.id !== me && (
                  <button
                    className="link-button danger"
                    disabled={busy}
                    onClick={() => remove(p.id, p.displayName)}
                  >
                    移除
                  </button>
                )}
              </li>
            )
          })}
        </ul>
        <p className="hint">
          戶長代表家庭和其他人結算。各群組也可以另外指定戶長，在群組的「成員與設定」裡調整。
        </p>
      </div>

      <div className="card">
        <h2>加入成員</h2>
        <p className="hint">加入不需要對方同意。沒有帳號的家人（例如小孩）可以新增為虛擬成員。</p>
        <AddMember
          family={family}
          busy={busy}
          onAdd={(m) => run(() => addFamilyMember(family.id, m))}
        />
      </div>

      <button className="button danger secondary" disabled={busy} onClick={() => remove(me, '')}>
        退出家庭
      </button>
    </>
  )
}

function AddMember({
  family,
  busy,
  onAdd,
}: {
  family: FamilyView
  busy: boolean
  onAdd: (member: NewFamilyMember) => Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PersonSearchResult[]>([])

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      const r = await searchPeople(query)
      if (!cancelled) setResults(r.results)
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const memberIds = new Set(family.members.map((m) => m.id))
  const familyNames = new Set(family.members.map((m) => normalize(m.displayName)))
  const visible = results.filter((r) => !memberIds.has(r.id))
  const trimmed = query.trim()
  const canAddVirtual =
    trimmed.length > 0 &&
    trimmed.length <= 30 &&
    !familyNames.has(normalize(trimmed)) &&
    !visible.some((r) => normalize(r.displayName) === normalize(trimmed))

  const add = async (member: NewFamilyMember) => {
    await onAdd(member)
    setQuery('')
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
          {visible.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="search-result"
                disabled={busy || r.inFamily}
                onClick={() => add({ kind: 'existing', personId: r.id })}
              >
                <Avatar name={r.displayName} url={r.avatarUrl} size={32} />
                <span className="grow">{r.displayName}</span>
                {r.isVirtual && <span className="tag">虛擬</span>}
                {r.inFamily && <span className="hint">已屬於其他家庭</span>}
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
          {familyNames.has(normalize(trimmed)) && (
            <li className="hint">家庭裡已經有叫「{trimmed}」的成員</li>
          )}
        </ul>
      )}
    </div>
  )
}
