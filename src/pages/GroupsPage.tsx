import { useState } from 'react'
import { Link } from 'react-router-dom'
import SyncBadge from '../components/SyncBadge'
import type { GroupRow } from '../data/db'
import { useMyGroupBalances, useMyGroups } from '../data/hooks'
import { formatSigned } from '../lib/format'

/** 群組列表（SPEC 5.2） */
export default function GroupsPage() {
  const groups = useMyGroups()
  const [showArchived, setShowArchived] = useState(false)

  const active = groups?.filter((g) => !g.archivedAt) ?? []
  const archived = groups?.filter((g) => g.archivedAt) ?? []

  return (
    <section>
      <header className="page-header">
        <h1>群組</h1>
        <SyncBadge />
        <Link className="button small" to="/groups/new">
          ＋ 建立群組
        </Link>
      </header>

      {groups && groups.length === 0 && (
        <p className="empty">還沒有群組。建立一個群組，或請朋友傳邀請連結給你。</p>
      )}

      <GroupList groups={active} />

      {archived.length > 0 && (
        <>
          <button className="section-toggle" onClick={() => setShowArchived(!showArchived)}>
            已封存（{archived.length}）{showArchived ? '▲' : '▼'}
          </button>
          {showArchived && <GroupList groups={archived} />}
        </>
      )}
    </section>
  )
}

function GroupList({ groups }: { groups: GroupRow[] }) {
  const balances = useMyGroupBalances()
  if (groups.length === 0) return null
  return (
    <ul className="list">
      {groups.map((g) => (
        <li key={g.id}>
          <Link className="list-item" to={`/groups/${g.id}`}>
            <span className="grow">
              <span className="list-title">{g.name}</span>
              {g.pending && <span className="hint"> ・待同步</span>}
            </span>
            <GroupBalance balance={balances?.get(g.id)} currency={g.currency} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** 群組名稱右側：我在這個群組的待收 / 待付（SPEC 5.2） */
function GroupBalance({
  balance,
  currency,
}: {
  balance: { net: number; hasRecords: boolean } | undefined
  currency: string
}) {
  if (!balance || !balance.hasRecords) return <span className="amount muted">—</span>
  if (balance.net === 0) return <span className="hint">已結清</span>
  return (
    <span className="align-right">
      <span className="hint block">{balance.net > 0 ? '待收' : '待付'}</span>
      <span className={`amount ${balance.net > 0 ? 'positive' : 'negative'}`}>
        {formatSigned(balance.net, currency)}
      </span>
    </span>
  )
}
