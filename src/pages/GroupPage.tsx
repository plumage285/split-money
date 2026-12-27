import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import OfflineHint from '../components/OfflineHint'
import SyncBadge from '../components/SyncBadge'
import type { PersonRow, RepaymentRow } from '../data/db'
import {
  useGroup,
  useGroupActivities,
  useGroupLedger,
  useGroupOutbox,
  useMyPersonId,
  useOnline,
  usePersonsMap,
  type ExpenseView,
} from '../data/hooks'
import { saveRepayment } from '../data/ledgerMutations'
import { archiveGroup, discardFailed, unarchiveGroup } from '../data/mutations'
import type { Transfer } from '../domain/settlement'
import { describeActivity } from '../lib/activityText'
import { categoryOf } from '../lib/categories'
import { describeError } from '../lib/errors'
import { formatDateTime, formatMoney, formatWithCode } from '../lib/format'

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
  const online = useOnline()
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

  // 每個結算單位都是 0 就算結清（SPEC 6.8），家庭內部沒有記錄還款也算
  const settled = ledger.settlement.external.length === 0

  const runOnline = async (action: () => Promise<void>) => {
    try {
      await action()
    } catch (e) {
      alert(describeError((e as Error).message))
    }
  }

  const archive = () => {
    if (!confirm(`封存「${group.name}」？封存後只能查看，需要時可以解除封存。`)) return
    runOnline(() => archiveGroup(group.id))
  }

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

      {archived && (
        <div className="notice row">
          <span className="grow">這個群組已封存，只能查看。</span>
          <button
            className="link-button"
            disabled={!online}
            onClick={() => runOnline(() => unarchiveGroup(group.id))}
          >
            解除封存
          </button>
        </div>
      )}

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
        {settled ? (
          <>
            <p className="hint">
              {hasRecords ? '大家都結清了 🎉' : '新增帳款後，這裡會算出誰該給誰多少錢。'}
            </p>
            {hasRecords && !archived && (
              <>
                <button className="button secondary" disabled={!online} onClick={archive}>
                  封存群組
                </button>
                <OfflineHint show={!online} text="需要連上網路才能封存" />
              </>
            )}
          </>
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
        {ledger.settlement.internal.length > 0 && (
          <>
            <h3 className="subheading">家庭內部</h3>
            <ul className="transfer-list">
              {ledger.settlement.internal.map((t, i) => (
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
          </>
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

  // 依月份分組，每組上方顯示「2026年12月」
  const months: { key: string; label: string; items: RecordItem[] }[] = []
  for (const item of items) {
    const d = new Date(item.at)
    const key = `${d.getFullYear()}-${d.getMonth()}`
    if (months.at(-1)?.key !== key) {
      months.push({ key, label: `${d.getFullYear()}年${d.getMonth() + 1}月`, items: [] })
    }
    months.at(-1)!.items.push(item)
  }

  return (
    <div className="records">
      {months.map((month) => (
        <div key={month.key} className="record-month">
          <h3 className="record-month-label">{month.label}</h3>
          <ul className="record-list">
            {month.items.map((item) =>
              item.kind === 'expense' ? (
                <ExpenseRecord
                  key={item.expense.id}
                  groupId={groupId}
                  expense={item.expense}
                  nameOf={nameOf}
                  me={me}
                  currency={currency}
                />
              ) : (
                <RepaymentRecord
                  key={item.repayment.id}
                  groupId={groupId}
                  repayment={item.repayment}
                  nameOf={nameOf}
                  me={me}
                  currency={currency}
                />
              ),
            )}
          </ul>
        </div>
      ))}
    </div>
  )
}

function RecordDate({ iso }: { iso: string }) {
  const d = new Date(iso)
  return (
    <span className="record-date">
      <span className="record-date-month">{d.getMonth() + 1}月</span>
      <span className="record-date-day">{d.getDate()}</span>
    </span>
  )
}

function ExpenseRecord({
  groupId,
  expense: e,
  nameOf,
  me,
  currency,
}: {
  groupId: string
  expense: ExpenseView
  nameOf: (id: string) => string
  me: string | undefined
  currency: string
}) {
  const involved = me !== undefined && (e.payerPersonId === me || e.splits[me] !== undefined)
  // 我在這筆帳款的借貸：正數是借出（別人欠我），負數是我欠別人
  const mine = me ? (e.payerPersonId === me ? e.amount : 0) - (e.splits[me] ?? 0) : 0
  const payer = e.payerPersonId === me ? '你' : nameOf(e.payerPersonId)

  return (
    <li>
      <Link className="record" to={`/groups/${groupId}/expenses/${e.id}`}>
        <RecordDate iso={e.occurredAt} />
        <span className="record-tile" aria-hidden="true">
          {categoryOf(e.category).icon}
        </span>
        <span className="record-main">
          <span className="record-title">{e.title}</span>
          <span className="record-sub">
            {payer} 付了{' '}
            {e.currency === currency
              ? formatMoney(e.amount, currency)
              : formatWithCode(e.amountOriginal, e.currency)}
            {e.pending && ' · 待同步'}
          </span>
        </span>
        <span className="record-side">
          {mine > 0 ? (
            <>
              <span className="record-side-label lent">你借出</span>
              <span className="record-side-amount lent">{formatMoney(mine, currency)}</span>
            </>
          ) : mine < 0 ? (
            <>
              <span className="record-side-label borrowed">你欠</span>
              <span className="record-side-amount borrowed">{formatMoney(-mine, currency)}</span>
            </>
          ) : (
            <span className="record-side-label muted">{involved ? '無借貸' : '不相關'}</span>
          )}
        </span>
      </Link>
    </li>
  )
}

function RepaymentRecord({
  groupId,
  repayment: r,
  nameOf,
  me,
  currency,
}: {
  groupId: string
  repayment: RepaymentRow
  nameOf: (id: string) => string
  me: string | undefined
  currency: string
}) {
  const from = r.fromPersonId === me ? '你' : nameOf(r.fromPersonId)
  const to = r.toPersonId === me ? '你' : nameOf(r.toPersonId)
  return (
    <li>
      <Link className="record repayment" to={`/groups/${groupId}/repayments/${r.id}`}>
        <RecordDate iso={r.occurredAt} />
        <span className="record-tile money" aria-hidden="true">
          💵
        </span>
        <span className="record-main">
          <span className="record-text">
            {from} 付給 {to} {formatMoney(r.amount, currency)}
          </span>
          {r.pending && <span className="record-sub">待同步</span>}
        </span>
      </Link>
    </li>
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
