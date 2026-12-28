import { useEffect, useState } from 'react'
import Icon from './Icon'
import type { NewMember } from '../data/mutations'
import { searchPeople, type PersonSearchResult } from '../data/search'
import Avatar from './Avatar'

const normalize = (name: string) => name.trim().toLowerCase()

/**
 * 選擇要加入群組的成員（SPEC 5.3）
 * 搜尋已註冊使用者或曾同群組的人；搜不到可以新增虛擬成員。
 * takenNames：群組裡已經有的名稱，用來避免重名（SPEC 5.12）
 */
export default function MemberPicker({
  value,
  onChange,
  takenNames,
  excludeIds,
}: {
  value: NewMember[]
  onChange: (members: NewMember[]) => void
  takenNames: string[]
  excludeIds: string[]
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PersonSearchResult[]>([])
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      const r = await searchPeople(query)
      if (!cancelled) {
        setResults(r.results)
        setOffline(r.offline)
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const selectedIds = value.flatMap((m) => (m.kind === 'existing' ? [m.person.id] : []))
  const usedNames = new Set(
    [
      ...takenNames,
      ...value.map((m) => (m.kind === 'existing' ? m.person.displayName : m.displayName)),
    ].map(normalize),
  )

  const visible = results.filter((r) => !selectedIds.includes(r.id) && !excludeIds.includes(r.id))
  const trimmed = query.trim()
  const canAddVirtual =
    trimmed.length > 0 &&
    trimmed.length <= 30 &&
    !usedNames.has(normalize(trimmed)) &&
    !visible.some((r) => normalize(r.displayName) === normalize(trimmed))

  const add = (m: NewMember) => {
    onChange([...value, m])
    setQuery('')
  }

  return (
    <div className="member-picker">
      {value.length > 0 && (
        <ul className="chips">
          {value.map((m, i) => {
            const name = m.kind === 'existing' ? m.person.displayName : m.displayName
            return (
              <li key={i} className="chip">
                <Avatar
                  name={name}
                  url={m.kind === 'existing' ? m.person.avatarUrl : null}
                  size={24}
                />
                <span>{name}</span>
                {m.kind === 'virtual' && <span className="tag">虛擬</span>}
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`移除 ${name}`}
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <input
        className="input"
        placeholder="搜尋名字"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {offline && <p className="hint">離線中，只能搜尋曾經同群組的朋友</p>}

      {trimmed && (
        <ul className="search-results">
          {visible.map((r) => {
            const taken = usedNames.has(normalize(r.displayName))
            return (
              <li key={r.id}>
                <button
                  type="button"
                  className="search-result"
                  disabled={taken}
                  onClick={() =>
                    add({
                      kind: 'existing',
                      person: {
                        id: r.id,
                        userId: r.userId,
                        displayName: r.displayName,
                        avatarUrl: r.avatarUrl,
                      },
                    })
                  }
                >
                  <Avatar name={r.displayName} url={r.avatarUrl} size={32} />
                  <span className="grow">{r.displayName}</span>
                  {r.isVirtual && <span className="tag">虛擬</span>}
                  {r.sameFamily ? (
                    <span className="tag family">同家庭</span>
                  ) : (
                    r.sharedGroup && !r.isVirtual && <span className="tag">曾同群組</span>
                  )}
                  {taken && <span className="hint">名稱已在群組中</span>}
                </button>
              </li>
            )
          })}
          {canAddVirtual && (
            <li>
              <button
                type="button"
                className="search-result"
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
          {!canAddVirtual && visible.length === 0 && usedNames.has(normalize(trimmed)) && (
            <li className="hint">「{trimmed}」已經在群組中</li>
          )}
        </ul>
      )}
    </div>
  )
}
