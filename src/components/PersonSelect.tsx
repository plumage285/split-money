import type { MemberView } from '../data/hooks'
import Avatar from './Avatar'
import Icon from './Icon'

/** 選一位成員的下拉選單：頭貼 + 名字，點開用系統的選單（人多時比方塊好選） */
export default function PersonSelect({
  label,
  value,
  onChange,
  members,
  me,
}: {
  label: string
  value: string
  onChange: (id: string) => void
  members: MemberView[]
  me: string | undefined
}) {
  const current = members.find((m) => m.id === value)
  const name = (m: MemberView) => `${m.displayName}${m.id === me ? '（我）' : ''}`
  return (
    <label className="field">
      <span>{label}</span>
      <span className="person-select">
        <Avatar name={current?.displayName ?? '?'} url={current?.avatarUrl} size={32} />
        <span className="grow">{current ? name(current) : '請選擇'}</span>
        <Icon name="chevd" size={18} stroke={2} className="muted" />
        <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {name(m)}
            </option>
          ))}
        </select>
      </span>
    </label>
  )
}
