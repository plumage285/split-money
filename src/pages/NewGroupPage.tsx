import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AppearancePicker from '../components/AppearancePicker'
import Icon from '../components/Icon'
import MemberPicker from '../components/MemberPicker'
import { CURRENCIES } from '../lib/currencies'
import { useMyPersonId } from '../data/hooks'
import { createGroup, type NewMember } from '../data/mutations'

/** 建立群組（SPEC 5.3），離線也可以建立 */
export default function NewGroupPage() {
  const navigate = useNavigate()
  const me = useMyPersonId()
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState('TWD')
  const [members, setMembers] = useState<NewMember[]>([])
  const [color, setColor] = useState('orange')
  const [pattern, setPattern] = useState('plane')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    setSaving(true)
    setError(null)
    try {
      const id = await createGroup({ name, currency, members, color, pattern })
      navigate(`/groups/${id}`, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <section className="narrow">
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">建立群組</h1>
      </header>

      <label className="field">
        <span>群組名稱</span>
        <input
          className="input"
          value={name}
          maxLength={50}
          placeholder="例如：2027 東京五天四夜"
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      <AppearancePicker
        name={name}
        color={color}
        pattern={pattern}
        onChange={(c, p) => {
          setColor(c)
          setPattern(p)
        }}
      />

      <label className="field">
        <span>結算幣別</span>
        <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} {c.name}
            </option>
          ))}
        </select>
      </label>

      <div className="field">
        <span>成員</span>
        <p className="hint">
          你會自動加入。搜不到的朋友可以先新增成虛擬成員，之後再用邀請連結認領。
        </p>
        <MemberPicker
          value={members}
          onChange={setMembers}
          takenNames={[]}
          excludeIds={me ? [me] : []}
        />
      </div>

      {error && <p className="notice">{error}</p>}

      <button className="button primary" disabled={!name.trim() || saving || !me} onClick={submit}>
        建立群組
      </button>
    </section>
  )
}
