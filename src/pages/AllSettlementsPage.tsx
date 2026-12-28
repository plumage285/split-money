import { useNavigate, useParams } from 'react-router-dom'
import { PeopleStatus, TransferCard } from '../components/GroupWidgets'
import Icon from '../components/Icon'
import {
  useGroup,
  useGroupFamilies,
  useGroupLedger,
  useMyPersonId,
  usePersonsMap,
} from '../data/hooks'
import { groupStyle } from '../lib/groupTheme'

/** 所有人的結算：建議的轉帳、家庭內部、每個人的待收待付 */
export default function AllSettlementsPage() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const group = useGroup(groupId)
  const data = useGroupLedger(groupId)
  const persons = usePersonsMap()
  const families = useGroupFamilies(groupId)
  const me = useMyPersonId()
  if (!group || !data || !persons) return null

  const { ledger } = data
  const archived = Boolean(group.archivedAt)
  const familyNames = (families ?? []).filter((f) => f.enabled).map((f) => f.family.name)

  return (
    <section className="narrow" style={groupStyle(group.color)}>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">所有人的結算</h1>
      </header>

      <section className="stack">
        <h2>建議的轉帳</h2>
        {ledger.settlement.external.length === 0 ? (
          <p className="empty">大家都結清了。</p>
        ) : (
          <ul className="transfer-cards">
            {ledger.settlement.external.map((t, i) => (
              <TransferCard
                key={i}
                groupId={group.id}
                transfer={t}
                persons={persons}
                me={me}
                currency={group.currency}
                readOnly={archived}
                alwaysPay
              />
            ))}
          </ul>
        )}
      </section>

      {ledger.settlement.internal.length > 0 && (
        <section className="stack">
          <div className="section-head">
            <h2>家庭內部</h2>
            {familyNames.map((n) => (
              <span key={n} className="tag">
                {n}・家庭模式
              </span>
            ))}
          </div>
          <ul className="transfer-cards">
            {ledger.settlement.internal.map((t, i) => (
              <TransferCard
                key={i}
                groupId={group.id}
                transfer={t}
                persons={persons}
                me={me}
                currency={group.currency}
                readOnly={archived}
                alwaysPay
                plain
              />
            ))}
          </ul>
        </section>
      )}

      <section className="stack">
        <h2>每個人的狀況</h2>
        <div className="card">
          <PeopleStatus ledger={ledger} persons={persons} me={me} currency={group.currency} />
        </div>
      </section>
    </section>
  )
}
