import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import SyncBadge from '../components/SyncBadge'
import type { PersonRow, RepaymentRow } from '../data/db'
import {
  useGroup,
  useGroupActivities,
  useGroupLedger,
  useGroupOutbox,
  useMyPersonId,
  usePersonsMap,
  type ExpenseView,
} from '../data/hooks'
import { saveRepayment } from '../data/ledgerMutations'
import { discardFailed } from '../data/mutations'
import type { Transfer } from '../domain/settlement'
import { describeActivity } from '../lib/activityText'
import { categoryOf } from '../lib/categories'
import { describeError } from '../lib/errors'
import { formatDate, formatDateTime, formatMoney, formatSigned } from '../lib/format'

type Tab = 'records' | 'activities'

/** 群組頁（SPEC 5.5）：摘要、結算建議、紀錄與動態 */
export default function GroupPage() {
  const { groupId } = useParams()
  const navigate = useNavigate()
  const group = useGroup(groupId)
  const data = useGroupLedger(groupId)
  const outbox = useGroupOutbox(groupId)
  const persons = usePersonsMap()
  const me = useMyPersonId()
  const [tab, setTab] = useState<Tab>('records')

  if (group === undefined || !data || !persons) return null
  if (!group) {
    return (
      <section>
        <p className="empty">找不到這個群組。</p>
        <Link to="/groups">回到群組列表</Link>
      </section>
    )
  }

  const { ledger, expenses, repayments } = data
  const currency = group.currency
  const archived = Boolean(group.archivedAt)
  const nameOf = (id: string) => persons.get(id)?.displayName ?? '（未知）'
  const failed = outbox?.filter((o) => o.status === 'failed') ?? []
  const hasRecords = expenses.length + repayments.length > 0

  const myPaid = me ? (ledger.paid[me] ?? 0) : 0
  const myShare = me ? (ledger.share[me] ?? 0) : 0
  const myNet = me ? (ledger.balances[me] ?? 0) : 0

  const markPaid = async (t: Transfer) => {
    if (
      !confirm(
        `確認 ${nameOf(t.fromId)} 已經付給 ${nameOf(t.toId)} ${formatMoney(t.amount, currency)}？`,
      )
    ) {
      return
    }
    await saveRepayment({
      groupId: group.id,
      fromPersonId: t.fromId,
      toPersonId: t.toId,
      amount: t.amount,
      occurredAt: new Date().toISOString(),
    })
  }

  return (
    <section>
      <header className="page-header">
        <button className="back" onClick={() => navigate('/groups')} aria-label="返回">
          ‹
        </button>
        <h1 className="grow">{group.name}</h1>
        <SyncBadge />
        <Link className="icon-button" to={`/groups/${group.id}/settings`} aria-label="成員與設定">
          ⚙️
        </Link>
      </header>

      {archived && <p className="notice">這個群組已封存，只能查看。</p>}

      {failed.map((f) => (
        <div key={f.id} className="alert">
          <span className="grow">同步失敗：{describeError(f.error)}</span>
          <button className="link-button" onClick={() => discardFailed(f.id!)}>
            放棄這筆變更
          </button>
        </div>
      ))}

      <div className="card summary">
        <div className="summary-total">
          <span className="hint">群組總花費</span>
          <span className="summary-amount">{formatMoney(ledger.total, currency)}</span>
        </div>
        <div className="summary-grid">
          <div>
            <span className="hint">我付了</span>
            <span className="amount">{formatMoney(myPaid, currency)}</span>
          </div>
          <div>
            <span className="hint">我的花費</span>
            <span className="amount">{formatMoney(myShare, currency)}</span>
          </div>
          <div>
            <span className="hint">{myNet > 0 ? '待收' : myNet < 0 ? '待付' : '狀態'}</span>
            <span className={`amount ${myNet > 0 ? 'positive' : myNet < 0 ? 'negative' : ''}`}>
              {myNet === 0 ? '已結清' : formatMoney(Math.abs(myNet), currency)}
            </span>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>結算建議</h2>
        {ledger.settlement.external.length === 0 ? (
          <p className="hint">
            {hasRecords ? '大家都結清了 🎉' : '新增帳款後，這裡會算出誰該給誰多少錢。'}
          </p>
        ) : (
          <ul className="transfer-list">
            {ledger.settlement.external.map((t, i) => (
              <TransferRow
                key={i}
                transfer={t}
                persons={persons}
                me={me}
                currency={currency}
                onMarkPaid={archived ? undefined : () => markPaid(t)}
              />
            ))}
          </ul>
        )}
        {!archived && (
          <Link className="link-button" to={`/groups/${group.id}/repayments/new`}>
            手動記錄還款
          </Link>
        )}
      </div>

      <div className="tabs">
        <button className={tab === 'records' ? 'active' : ''} onClick={() => setTab('records')}>
          紀錄
        </button>
        <button
          className={tab === 'activities' ? 'active' : ''}
          onClick={() => setTab('activities')}
        >
          動態
        </button>
      </div>

      {tab === 'records' ? (
        <Records
          groupId={group.id}
          expenses={expenses}
          repayments={repayments}
          nameOf={nameOf}
          me={me}
          currency={currency}
        />
      ) : (
        <Activities groupId={group.id} nameOf={nameOf} currency={currency} />
      )}

      {!archived && (
        <Link className="fab" to={`/groups/${group.id}/expenses/new`}>
          ＋ 新增帳款
        </Link>
      )}
    </section>
  )
}

function TransferRow({
  transfer,
  persons,
  me,
  currency,
  onMarkPaid,
}: {
  transfer: Transfer
  persons: Map<string, PersonRow>
  me: string | undefined
  currency: string
  onMarkPaid?: () => void
}) {
  const from = persons.get(transfer.fromId)
  const to = persons.get(transfer.toId)
  const involvesMe = transfer.fromId === me || transfer.toId === me
  return (
    <li className={`transfer ${involvesMe ? 'mine' : ''}`}>
      <Avatar name={from?.displayName ?? '?'} url={from?.avatarUrl} size={28} />
      <span className="transfer-names">
        {from?.displayName ?? '?'} <span className="muted">→</span> {to?.displayName ?? '?'}
      </span>
      <span className="amount grow align-right">{formatMoney(transfer.amount, currency)}</span>
      {onMarkPaid && (
        <button className="button small secondary" onClick={onMarkPaid}>
          標記已付款
        </button>
      )}
    </li>
  )
}

type RecordItem =
  | { kind: 'expense'; at: string; created: string; expense: ExpenseView }
  | { kind: 'repayment'; at: string; created: string; repayment: RepaymentRow }

function Records({
  groupId,
  expenses,
  repayments,
  nameOf,
  me,
  currency,
}: {
  groupId: string
  expenses: ExpenseView[]
  repayments: RepaymentRow[]
  nameOf: (id: string) => string
  me: string | undefined
  currency: string
}) {
  // 帳款和還款依時間排序，越新越上面（SPEC 5.5）
  const items: RecordItem[] = [
    ...expenses.map((e) => ({
      kind: 'expense' as const,
      at: e.occurredAt,
      created: e.createdAt,
      expense: e,
    })),
    ...repayments.map((r) => ({
      kind: 'repayment' as const,
      at: r.occurredAt,
      created: r.createdAt,
      repayment: r,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at) || b.created.localeCompare(a.created))

  if (items.length === 0) return <p className="empty">還沒有任何紀錄，按右下角新增第一筆帳款。</p>

  return (
    <ul className="list records">
      {items.map((item) => {
        if (item.kind === 'expense') {
          const e = item.expense
          const mine = me ? (e.payerPersonId === me ? e.amount : 0) - (e.splits[me] ?? 0) : 0
          return (
            <li key={e.id}>
              <Link className="list-item" to={`/groups/${groupId}/expenses/${e.id}`}>
                <span className="record-icon" aria-hidden="true">
                  {categoryOf(e.category).icon}
                </span>
                <span className="grow">
                  <span className="list-title">{e.title}</span>
                  <span className="hint block">
                    {nameOf(e.payerPersonId)} 付了 · {Object.keys(e.splits).length} 人分攤 ·{' '}
                    {formatDate(e.occurredAt)}
                    {e.pending && ' · 待同步'}
                  </span>
                </span>
                <span className="align-right">
                  <span className="amount block">{formatMoney(e.amount, currency)}</span>
                  {mine !== 0 && (
                    <span className={`hint block ${mine > 0 ? 'positive' : 'negative'}`}>
                      {formatSigned(mine, currency)}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          )
        }
        const r = item.repayment
        return (
          <li key={r.id}>
            <Link className="list-item repayment" to={`/groups/${groupId}/repayments/${r.id}`}>
              <span className="record-icon" aria-hidden="true">
                💸
              </span>
              <span className="grow">
                <span className="list-title">
                  {nameOf(r.fromPersonId)} → {nameOf(r.toPersonId)}
                </span>
                <span className="hint block">
                  還款 · {formatDate(r.occurredAt)}
                  {r.pending && ' · 待同步'}
                </span>
              </span>
              <span className="amount">{formatMoney(r.amount, currency)}</span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function Activities({
  groupId,
  nameOf,
  currency,
}: {
  groupId: string
  nameOf: (id: string) => string
  currency: string
}) {
  const activities = useGroupActivities(groupId)
  if (!activities) return null
  if (activities.length === 0)
    return <p className="empty">還沒有動態。離線時的變更會在同步後出現。</p>

  return (
    <ul className="list activities">
      {activities.map((a) => {
        const text = describeActivity(
          a,
          a.actorPersonId ? nameOf(a.actorPersonId) : '某人',
          currency,
        )
        return (
          <li key={a.id} className="activity">
            <span className="block">{text.summary}</span>
            {text.details.map((line, i) => (
              <span key={i} className="hint block">
                {line}
              </span>
            ))}
            <span className="hint block">{formatDateTime(a.createdAt)}</span>
          </li>
        )
      })}
    </ul>
  )
}
