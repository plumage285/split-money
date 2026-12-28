import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { PersonRow } from '../data/db'
import type { ExpenseView } from '../data/hooks'
import type { Ledger } from '../domain/ledger'
import type { Transfer } from '../domain/settlement'
import { categoryTotals } from '../domain/categories'
import { CATEGORIES, categoryOf } from '../lib/categories'
import { formatMoney, formatSigned } from '../lib/format'
import Avatar from './Avatar'
import Icon from './Icon'

type Persons = Map<string, PersonRow>

/** 「A 付給 B 多少」卡片：「去付款」開啟已填好的還款表單；自己要付的用深色，其他的只有外框 */
export function TransferCard({
  groupId,
  transfer: t,
  persons,
  me,
  currency,
  readOnly,
  plain,
}: {
  groupId: string
  transfer: Transfer
  persons: Persons
  me: string | undefined
  currency: string
  readOnly?: boolean
  /** 白底（家庭內部用） */
  plain?: boolean
}) {
  const from = persons.get(t.fromId)
  const to = persons.get(t.toId)
  const fromName = t.fromId === me ? '你' : (from?.displayName ?? '?')
  const toName = t.toId === me ? '你' : (to?.displayName ?? '?')
  const iPay = t.fromId === me

  return (
    <li className={`transfer-card ${plain ? 'plain' : ''}`}>
      <span className="avatar-pair">
        <Avatar name={from?.displayName ?? '?'} url={from?.avatarUrl} size={26} />
        <Avatar name={to?.displayName ?? '?'} url={to?.avatarUrl} size={26} />
      </span>
      <span className="transfer-text">
        <span className="transfer-who">
          {fromName} 付給 {toName}
        </span>
        <span className="transfer-amount">{formatMoney(t.amount, currency)}</span>
      </span>
      {!readOnly && (
        <Link
          className={`button small ${iPay ? 'dark' : 'outline'}`}
          to={`/groups/${groupId}/repayments/new?from=${t.fromId}&to=${t.toId}&amount=${t.amount}`}
        >
          去付款
        </Link>
      )}
    </li>
  )
}

/** 每個人的待收 / 待付，用橫條表示多寡 */
export function PeopleStatus({
  ledger,
  persons,
  me,
  currency,
}: {
  ledger: Ledger
  persons: Persons
  me: string | undefined
  currency: string
}) {
  const rows = Object.entries(ledger.balances)
    .filter(([, net]) => net !== 0)
    .sort((a, b) => b[1] - a[1])
  if (rows.length === 0) return <p className="empty">大家都結清了。</p>
  const max = Math.max(...rows.map(([, net]) => Math.abs(net)))
  return (
    <ul className="people-status">
      {rows.map(([id, net]) => {
        const p = persons.get(id)
        const name = id === me ? '你' : (p?.displayName ?? '?')
        return (
          <li key={id}>
            <span className="people-row">
              <Avatar name={p?.displayName ?? '?'} url={p?.avatarUrl} size={28} />
              <span className="grow">{name}</span>
              <span className="people-state hint">{net > 0 ? '待收' : '待付'}</span>
              <span className={`amount ${net > 0 ? 'positive' : 'negative'}`}>
                {formatSigned(net, currency)}
              </span>
            </span>
            <span className="bar">
              <span
                className={net > 0 ? 'positive' : 'negative'}
                style={{ width: `${Math.max(3, (Math.abs(net) / max) * 100)}%` }}
              />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/** 花費分類的甜甜圈圖；可以切換整個群組或只看我的份額。點分類或色塊進入分類詳細（SPEC 5.5.4） */
export function CategoryBreakdown({
  groupId,
  expenses,
  me,
  currency,
  size = 220,
  compact,
}: {
  groupId: string
  expenses: ExpenseView[]
  me: string | undefined
  currency: string
  size?: number
  compact?: boolean
}) {
  const navigate = useNavigate()
  const [mineOnly, setMineOnly] = useState(false)
  const { rows: totals, total } = categoryTotals(
    expenses,
    me,
    mineOnly,
    CATEGORIES.map((c) => c.key),
  )
  const rows = totals.map((t) => ({ ...categoryOf(t.key), value: t.value, pct: t.pct }))
  const pcts = rows.map((r) => r.pct)
  const detailPath = (key: string) =>
    `/groups/${groupId}/categories/${key}${mineOnly ? '?mine=1' : ''}`

  const R = 70
  const C = 2 * Math.PI * R
  // 每一段的起點 = 前面各段長度的總和
  const lengths = rows.map((r) => (C * r.value) / total)
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0))

  return (
    <div className="breakdown">
      <div className="segmented" role="tablist">
        <button
          role="tab"
          aria-selected={!mineOnly}
          className={!mineOnly ? 'active' : ''}
          onClick={() => setMineOnly(false)}
        >
          整個群組
        </button>
        <button
          role="tab"
          aria-selected={mineOnly}
          className={mineOnly ? 'active' : ''}
          onClick={() => setMineOnly(true)}
        >
          只看我的
        </button>
      </div>
      {total === 0 ? (
        <p className="empty">{mineOnly ? '你還沒有分攤任何帳款。' : '還沒有帳款。'}</p>
      ) : (
        <>
          <svg
            className="donut"
            width={size}
            height={size}
            viewBox="0 0 200 200"
            role="img"
            aria-label={`花費分類圓餅圖，總共 ${formatMoney(total, currency)}`}
          >
            {rows.map((r, i) => {
              const length = lengths[i]
              const seg = rows.length > 1 ? Math.max(length - 2, 0.8) : C
              return (
                <circle
                  key={r.key}
                  cx="100"
                  cy="100"
                  r={R}
                  fill="none"
                  stroke={r.color}
                  strokeWidth="28"
                  strokeDasharray={`${seg} ${C - seg}`}
                  strokeDashoffset={-starts[i]}
                  transform="rotate(-90 100 100)"
                  className="donut-segment"
                  onClick={() => navigate(detailPath(r.key))}
                >
                  <title>
                    {r.label} {formatMoney(r.value, currency)}（{pcts[i]}%）
                  </title>
                </circle>
              )
            })}
            <text x="100" y="94" textAnchor="middle" className="donut-label">
              {mineOnly ? '我的花費' : '總花費'}
            </text>
            <text x="100" y="116" textAnchor="middle" className="donut-total">
              {formatMoney(total, currency)}
            </text>
          </svg>
          <ul className={`legend ${compact ? 'compact' : ''}`}>
            {rows.map((r, i) => (
              <li key={r.key}>
                <Link className="legend-link" to={detailPath(r.key)}>
                  <span className="legend-swatch" style={{ background: r.color }} />
                  <Icon name={r.icon} size={18} stroke={1.7} className="muted" />
                  <span className="grow">{r.label}</span>
                  <span className="hint legend-pct">{pcts[i]}%</span>
                  <span className="amount legend-amount">{formatMoney(r.value, currency)}</span>
                  <Icon name="chev" size={16} stroke={2} className="legend-chev" />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
