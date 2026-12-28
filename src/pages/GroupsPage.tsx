import { useState } from 'react'
import { Link } from 'react-router-dom'
import Icon, { GroupPatternMark } from '../components/Icon'
import SyncBadge from '../components/SyncBadge'
import type { GroupRow } from '../data/db'
import { useGroupMemberCounts, useMyGroupBalances, useMyGroups } from '../data/hooks'
import { formatMoney } from '../lib/format'
import { groupColor, groupPattern } from '../lib/groupTheme'

/** 群組列表（SPEC 5.2）：每個群組一張群組色的卡片 */
export default function GroupsPage() {
  const groups = useMyGroups()
  const [showArchived, setShowArchived] = useState(false)

  const active = groups?.filter((g) => !g.archivedAt) ?? []
  const archived = groups?.filter((g) => g.archivedAt) ?? []

  return (
    <section>
      <header className="page-header">
        <h1 className="grow">群組</h1>
        <SyncBadge />
        <Link className="round-button desktop-only" to="/groups/new" aria-label="建立群組">
          <Icon name="plus" stroke={2} />
        </Link>
      </header>

      {groups && groups.length === 0 && (
        <p className="empty">還沒有群組。建立一個群組，或請朋友傳邀請連結給你。</p>
      )}

      <GroupCards groups={active} />

      {archived.length > 0 && (
        <>
          <button className="section-toggle" onClick={() => setShowArchived(!showArchived)}>
            已封存（{archived.length}）
            <Icon name="chevd" size={16} stroke={2} />
          </button>
          {showArchived && <GroupCards groups={archived} />}
        </>
      )}

      {/* 手機上跟群組頁的新增帳款一樣放在右下角 */}
      <Link className="fab mobile-only" to="/groups/new" aria-label="建立群組">
        <Icon name="plus" size={26} stroke={2.2} />
      </Link>
    </section>
  )
}

function GroupCards({ groups }: { groups: GroupRow[] }) {
  const balances = useMyGroupBalances()
  const counts = useGroupMemberCounts()
  if (groups.length === 0) return null
  return (
    <ul className="group-cards">
      {groups.map((g) => {
        const b = balances?.get(g.id)
        // 金額還在計算時先留白，避免閃一下「還沒有帳款」
        const [label, value] = !b
          ? ['\u00a0', '\u00a0']
          : !b.hasRecords
            ? ['狀態', '還沒有帳款']
            : b.net === 0
              ? ['狀態', '已結清']
              : [b.net > 0 ? '你待收' : '你待付', formatMoney(Math.abs(b.net), g.currency)]
        return (
          <li key={g.id}>
            <Link
              className="group-card"
              to={`/groups/${g.id}`}
              style={{ background: groupColor(g.color).base }}
            >
              <GroupPatternMark icon={groupPattern(g.pattern).icon} size={96} />
              <span className="group-card-name">{g.name}</span>
              <span className="group-card-foot">
                <span>
                  <span className="group-card-label">{label}</span>
                  <span className="group-card-value">{value}</span>
                </span>
                <span className="group-card-side">
                  {b?.hasRecords && (
                    <>
                      <span className="group-card-label">你的花費</span>
                      <span className="group-card-spent">{formatMoney(b.spent, g.currency)}</span>
                    </>
                  )}
                  <span className="group-card-meta">
                    {counts?.get(g.id) ?? 0} 人・{g.currency}
                    {g.pending && '・待同步'}
                  </span>
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
