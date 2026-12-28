import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import AppearancePicker from '../components/AppearancePicker'
import Icon from '../components/Icon'
import type { GroupRow } from '../data/db'
import { useGroup } from '../data/hooks'
import { setGroupAppearance } from '../data/mutations'

/** 群組顏色與背景圖案；群組裡的每個人都可以改 */
export default function AppearancePage() {
  const { groupId } = useParams()
  const group = useGroup(groupId)
  if (!group) return null
  return <AppearanceForm group={group} />
}

function AppearanceForm({ group }: { group: GroupRow }) {
  const navigate = useNavigate()
  const [color, setColor] = useState(group.color ?? 'orange')
  const [pattern, setPattern] = useState(group.pattern ?? 'plane')
  const readOnly = Boolean(group.archivedAt)

  const save = async () => {
    await setGroupAppearance(group.id, color, pattern)
    navigate(-1)
  }

  return (
    <section className="narrow">
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">顏色與背景圖案</h1>
      </header>
      {readOnly && <p className="notice">群組已封存，只能查看。</p>}
      <fieldset disabled={readOnly} className="plain">
        <AppearancePicker
          name={group.name}
          color={color}
          pattern={pattern}
          onChange={(c, p) => {
            setColor(c)
            setPattern(p)
          }}
        />
      </fieldset>
      <p className="hint">群組裡的每個人都可以修改，改了之後所有人看到的都會一起變。</p>
      {!readOnly && (
        <button className="button primary" onClick={save}>
          儲存
        </button>
      )}
    </section>
  )
}
