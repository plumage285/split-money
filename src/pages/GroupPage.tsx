import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CategoryBreakdown, PeopleStatus, TransferCard } from '../components/GroupWidgets'
import Icon, { GroupPatternMark } from '../components/Icon'
import Avatar from '../components/Avatar'
import OfflineHint from '../components/OfflineHint'
import GroupReport from '../components/GroupReport'
import SyncBadge from '../components/SyncBadge'
import type { RefundRow, RepaymentRow } from '../data/db'
import {
  useGroup,
  useGroupActivities,
  useGroupLedger,
  useSyncStatus,
  useGroupMemberCounts,
  useGroupMemberOrder,
  useGroupOutbox,
  useMyPersonId,
  useOnline,
  usePersonsMap,
  type ExpenseView,
} from '../data/hooks'
import { archiveGroup, discardFailed, unarchiveGroup } from '../data/mutations'
import { describeActivity } from '../lib/activityText'
import { categoryOf } from '../lib/categories'
import { describeError } from '../lib/errors'
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatSigned,
  formatWithCode,
} from '../lib/format'
import { paidBy, payerIds, payerNames } from '../domain/payers'
import { netSplits } from '../domain/refunds'
import { buildReport } from '../domain/report'
import { isMyExpense, isMyRepayment } from '../domain/related'
import { groupPattern, groupStyle } from '../lib/groupTheme'

type Tab = 'records' | 'activities' | 'stats' | 'report'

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
  const syncStatus = useSyncStatus()
  const memberCount = useGroupMemberCounts()?.get(groupId ?? '') ?? 0
  const memberOrder = useGroupMemberOrder(groupId)
  const [tab, setTab] = useState<Tab>('records')
  const [exporting, setExporting] = useState(false)

  if (group === undefined || !data || !persons || !memberOrder) return null
  if (!group) {
    if (syncStatus.syncing) return <p className="empty">讀取群組中…</p>
    return (
      <section>
        <p className="empty">找不到這個群組。</p>
        <Link to="/groups">回到群組列表</Link>
      </section>
    )
  }

  const { ledger, expenses, repayments, refunds } = data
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
  // 家庭之間結清了，但家庭內部還有人要付給戶長：一樣要能看到欠多少
  const familyDebts = ledger.settlement.internal.length

  // 報表和匯出（SPEC 5.5.2、5.5.3）；畫面上自己顯示「你」，Excel 裡用真正的名字
  const report = buildReport(memberOrder, expenses, repayments, currency)
  const shortName = (id: string) => (id === me ? '你' : nameOf(id))
  const exportExcel = async () => {
    setExporting(true)
    try {
      const { downloadWorkbook } = await import('../lib/exportExcel')
      await downloadWorkbook({
        groupName: group.name,
        currency,
        report,
        settlement: ledger.settlement,
        balances: ledger.balances,
        nameOf,
        exportedBy: me ? nameOf(me) : '',
      })
    } catch (e) {
      alert(`匯出失敗：${(e as Error).message}`)
    } finally {
      setExporting(false)
    }
  }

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

  const all = [...ledger.settlement.external, ...ledger.settlement.internal]
  const mine = all.filter((t) => t.fromId === me || t.toId === me)
  const [headLabel, headAmount] = !hasRecords
    ? ['還沒有帳款', formatMoney(0, currency)]
    : myNet > 0
      ? ['你目前待收', formatMoney(myNet, currency)]
      : myNet < 0
        ? ['你目前待付', formatMoney(-myNet, currency)]
        : ['你已經結清', formatMoney(0, currency)]

  const settlementSection = (
    <section className="stack">
      <h2>與你有關的結算</h2>
      {mine.length > 0 ? (
        <ul className="transfer-cards">
          {mine.map((t, i) => (
            <TransferCard
              key={i}
              groupId={group.id}
              transfer={t}
              persons={persons}
              me={me}
              currency={currency}
              readOnly={archived}
            />
          ))}
        </ul>
      ) : (
        <p className="empty">
          {!hasRecords
            ? '新增帳款後，這裡會算出你該付給誰、誰該付給你。'
            : settled
              ? familyDebts > 0
                ? `家庭之間都結清了，家庭內部還有 ${familyDebts} 筆要轉。`
                : '大家都結清了。'
              : '你沒有需要付或收的錢。'}
        </p>
      )}
      {(!settled || familyDebts > 0) && (
        <Link className="button secondary" to={`/groups/${group.id}/settlements`}>
          查看所有人的結算 <Icon name="chev" size={16} stroke={2} />
        </Link>
      )}
      {settled && hasRecords && !archived && (
        <>
          <button className="button secondary" disabled={!online} onClick={archive}>
            封存群組
          </button>
          <OfflineHint show={!online} text="需要連上網路才能封存" />
        </>
      )}
      {!archived && (
        <Link className="link-button" to={`/groups/${group.id}/repayments/new`}>
          手動記錄還款
        </Link>
      )}
    </section>
  )

  return (
    <section className="group-page" style={groupStyle(group.color)}>
      <header className="page-header">
        <button className="back" onClick={() => navigate('/groups')} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">{group.name}</h1>
        <SyncBadge />
        <Link
          className="icon-button mobile-only"
          to={`/groups/${group.id}/settings`}
          aria-label="成員與設定"
        >
          <Icon name="more" />
        </Link>
        {hasRecords && (
          <button
            className="button small outline desktop-only"
            disabled={exporting}
            onClick={exportExcel}
          >
            <Icon name="download" size={18} stroke={1.8} />
            {exporting ? '匯出中…' : '匯出 Excel'}
          </button>
        )}
        <Link className="button small outline desktop-only" to={`/groups/${group.id}/settings`}>
          <Icon name="users" size={18} stroke={1.8} />
          成員與設定
        </Link>
        {!archived && (
          <Link className="button small dark desktop-only" to={`/groups/${group.id}/expenses/new`}>
            <Icon name="plus" size={18} stroke={2.2} />
            新增帳款
          </Link>
        )}
      </header>

      {archived && (
        <div className="notice-bar">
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

      <div className={`group-layout ${tab === 'report' ? 'report-mode' : ''}`}>
        <div className="group-main">
          <div className="group-top">
            <div className="group-block">
              <GroupPatternMark icon={groupPattern(group.pattern).icon} />
              <span className="group-block-label">{headLabel}</span>
              <span className="group-block-amount">{headAmount}</span>
              <span className="group-block-sub">總花費 {formatMoney(ledger.total, currency)}</span>
            </div>
            <div className="paid-strip">
              <span>
                <span className="paid-label">我付了</span>
                <span className="paid-value positive">{formatSigned(myPaid, currency)}</span>
              </span>
              <span className="paid-divider" />
              <span>
                <span className="paid-label">我的花費</span>
                <span className="paid-value negative">{formatSigned(-myShare, currency)}</span>
              </span>
            </div>
          </div>

          <div className="mobile-only">{settlementSection}</div>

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
            {/* 電腦版右側已經有花費分類，不需要統計分頁 */}
            <button
              className={`mobile-only ${tab === 'stats' ? 'active' : ''}`}
              onClick={() => setTab('stats')}
            >
              統計
            </button>
            <button className={tab === 'report' ? 'active' : ''} onClick={() => setTab('report')}>
              報表
            </button>
          </div>

          {tab === 'activities' ? (
            <Activities groupId={group.id} nameOf={nameOf} currency={currency} />
          ) : tab === 'report' ? (
            <GroupReport
              groupId={group.id}
              report={report}
              currency={currency}
              nameOf={shortName}
              onExport={exportExcel}
              exporting={exporting}
            />
          ) : (
            <>
              {tab === 'stats' && (
                <div className="card mobile-only">
                  <CategoryBreakdown
                    groupId={group.id}
                    expenses={expenses}
                    me={me}
                    currency={currency}
                  />
                  <p className="hint">外幣帳款以記帳時鎖定的匯率換算成 {currency}。</p>
                </div>
              )}
              {/* 視窗從手機寬度拉到電腦寬度時，統計分頁改顯示紀錄 */}
              <div className={tab === 'stats' ? 'desktop-only' : undefined}>
                <Records
                  groupId={group.id}
                  expenses={expenses}
                  repayments={repayments}
                  refunds={refunds}
                  nameOf={nameOf}
                  me={me}
                  currency={currency}
                  memberCount={memberCount}
                />
              </div>
            </>
          )}
        </div>

        <aside className="group-side desktop-only">
          {settlementSection}
          {hasRecords && (
            <div className="card">
              <h2>花費分類</h2>
              <CategoryBreakdown
                groupId={group.id}
                expenses={expenses}
                me={me}
                currency={currency}
                size={180}
              />
            </div>
          )}
          {(!settled || familyDebts > 0) && (
            <div className="card">
              <h2>每個人的狀況</h2>
              <PeopleStatus ledger={ledger} persons={persons} me={me} currency={currency} />
            </div>
          )}
        </aside>
      </div>

      {!archived && (
        <Link
          className="fab mobile-only"
          to={`/groups/${group.id}/expenses/new`}
          aria-label="新增帳款"
        >
          <Icon name="plus" size={26} stroke={2.2} />
        </Link>
      )}
    </section>
  )
}

type RecordItem =
  | { kind: 'expense'; at: string; created: string; expense: ExpenseView }
  | { kind: 'repayment'; at: string; created: string; repayment: RepaymentRow }
  | { kind: 'refund'; at: string; created: string; refund: RefundRow; expense: ExpenseView }

type RecordView = 'all' | 'related' | 'mine'

const RECORD_VIEWS: { key: RecordView; label: string; hint: string }[] = [
  { key: 'all', label: '全部紀錄', hint: '每筆顯示你借出或欠多少' },
  { key: 'related', label: '與我有關', hint: '只列出你有付錢、分攤或收付款的紀錄' },
  { key: 'mine', label: '我的分攤', hint: '只列出你有分攤的帳款，顯示你分攤多少' },
]

/** 紀錄的顯示方式，依群組記在這台裝置上（SPEC 5.5） */
function useRecordView(groupId: string) {
  const key = `records-view:${groupId}`
  const [value, setValue] = useState<RecordView>(() => {
    try {
      const saved = localStorage.getItem(key)
      if (saved === 'related' || saved === 'mine') return saved
      // 舊版的「只看與我有關」開關
      return localStorage.getItem(`records-mine-only:${groupId}`) === '1' ? 'related' : 'all'
    } catch {
      return 'all'
    }
  })
  const set = (next: RecordView) => {
    setValue(next)
    try {
      localStorage.removeItem(`records-mine-only:${groupId}`)
      if (next === 'all') localStorage.removeItem(key)
      else localStorage.setItem(key, next)
    } catch {
      // 無痕模式等存不了的情況，只在這次有效
    }
  }
  return [value, set] as const
}

/** 顯示方式的按鈕：寫目前的方式，點下去展開三個選項 */
function RecordViewMenu({
  value,
  onChange,
}: {
  value: RecordView
  onChange: (v: RecordView) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
        setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  const current = RECORD_VIEWS.find((v) => v.key === value)!
  return (
    <div className="view-menu" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`mine-toggle ${value !== 'all' ? 'on' : ''}`}
        onClick={() => setOpen(!open)}
      >
        <Icon name="filter" size={16} />
        {current.label}
        <Icon name="chevd" size={14} stroke={2} />
      </button>
      {open && (
        <div role="menu" className="view-menu-list">
          {RECORD_VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              role="menuitemradio"
              aria-checked={v.key === value}
              className={`view-menu-item ${v.key === value ? 'selected' : ''}`}
              onClick={() => {
                onChange(v.key)
                setOpen(false)
              }}
            >
              <span className="grow">
                <span className="view-menu-label">{v.label}</span>
                <span className="hint block">{v.hint}</span>
              </span>
              {v.key === value && <Icon name="check" size={18} stroke={2.2} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 我在這筆帳款分攤多少（已扣掉退款） */
function myShare(e: ExpenseView, me: string) {
  const net = e.refunded > 0 ? netSplits(e.refunded, e.amount, e.splits) : e.splits
  return net[me] ?? 0
}

function Records({
  groupId,
  expenses,
  repayments,
  refunds,
  nameOf,
  me,
  currency,
  memberCount,
}: {
  groupId: string
  expenses: ExpenseView[]
  repayments: RepaymentRow[]
  refunds: RefundRow[]
  nameOf: (id: string) => string
  me: string | undefined
  currency: string
  memberCount: number
}) {
  // 帳款、還款和退款依時間排序，越新越上面（SPEC 5.5）
  const byId = new Map(expenses.map((e) => [e.id, e]))
  const items: RecordItem[] = [
    ...refunds.flatMap((r) => {
      const expense = byId.get(r.expenseId)
      return expense
        ? [{ kind: 'refund' as const, at: r.occurredAt, created: r.createdAt, refund: r, expense }]
        : []
    }),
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

  const [view, setView] = useRecordView(groupId)

  if (items.length === 0) return <p className="empty">還沒有任何紀錄，按右下角新增第一筆帳款。</p>

  const related = (item: RecordItem) =>
    !me ||
    (item.kind === 'repayment'
      ? isMyRepayment(item.repayment, me)
      : isMyExpense(item.expense, me, item.kind === 'refund' ? item.refund : undefined))
  // 我的分攤：只列出自己有分攤的帳款，不列還款和退款（SPEC 5.5）
  const shown =
    view === 'related'
      ? items.filter(related)
      : view === 'mine'
        ? items.filter(
            (item) => item.kind === 'expense' && me && (item.expense.splits[me] ?? 0) > 0,
          )
        : items
  const mineTotal =
    view === 'mine' && me
      ? shown.reduce(
          (sum, item) => sum + (item.kind === 'expense' ? myShare(item.expense, me) : 0),
          0,
        )
      : 0

  const toggle = <RecordViewMenu value={view} onChange={setView} />

  if (shown.length === 0) {
    return (
      <div className="records">
        <div className="record-month-head">
          <span className="grow" />
          {toggle}
        </div>
        <p className="empty">
          {view === 'mine' ? '你在這個群組沒有分攤的帳款。' : '沒有和你有關的紀錄。'}
        </p>
      </div>
    )
  }

  // 依月份分組，每組上方顯示「2026年12月」
  const months: { key: string; label: string; items: RecordItem[] }[] = []
  for (const item of shown) {
    const d = new Date(item.at)
    const key = `${d.getFullYear()}-${d.getMonth()}`
    if (months.at(-1)?.key !== key) {
      months.push({ key, label: `${d.getFullYear()}年${d.getMonth() + 1}月`, items: [] })
    }
    months.at(-1)!.items.push(item)
  }

  return (
    <div className="records">
      {months.map((month, i) => (
        <div key={month.key} className="record-month">
          {i === 0 ? (
            <div className="record-month-head">
              <h3 className="record-month-label grow">{month.label}</h3>
              {toggle}
            </div>
          ) : (
            <h3 className="record-month-label">{month.label}</h3>
          )}
          {i === 0 && view === 'mine' && (
            <p className="mine-summary">
              <span>你分攤的帳款 {shown.length} 筆</span>
              <span>
                合計 <strong>{formatMoney(mineTotal, currency)}</strong>
              </span>
            </p>
          )}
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
                  memberCount={memberCount}
                  showShare={view === 'mine'}
                />
              ) : item.kind === 'refund' ? (
                <RefundRecord
                  key={item.refund.id}
                  groupId={groupId}
                  refund={item.refund}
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

function ExpenseRecord({
  groupId,
  expense: e,
  nameOf,
  me,
  currency,
  memberCount,
  showShare = false,
}: {
  groupId: string
  expense: ExpenseView
  nameOf: (id: string) => string
  me: string | undefined
  currency: string
  memberCount: number
  /** 「我的分攤」：右邊寫我分攤多少，不寫借貸 */
  showShare?: boolean
}) {
  const paid = paidBy(e)
  const involved = me !== undefined && (paid[me] !== undefined || e.splits[me] !== undefined)
  // 我在這筆帳款的借貸（已扣掉退款）：正數是借出（別人欠我），負數是我欠別人
  const net = e.refunded > 0 ? netSplits(e.refunded, e.amount, e.splits) : e.splits
  const receivedByMe = e.refunds
    .filter((r) => r.receivedByPersonId === me)
    .reduce((sum, r) => sum + r.amount, 0)
  const mine = me ? (paid[me] ?? 0) - receivedByMe - (net[me] ?? 0) : 0
  const fullyRefunded = e.refunded > 0 && e.refunded >= e.amount
  // 多人付款：「你、阿凱」或「小明等 3 人」（SPEC 5.6.2）
  const payer = payerNames(payerIds(e), (id) => (id === me ? '你' : nameOf(id)))
  // 不是全部成員一起分攤時，列出分攤的人（自己排第一個）
  const sharers = Object.entries(e.splits)
    .filter(([, share]) => share > 0)
    .map(([id]) => id)
    .sort((a, b) => Number(b === me) - Number(a === me))
  const partial = sharers.length < memberCount

  return (
    <li>
      <Link className="record" to={`/groups/${groupId}/expenses/${e.id}`}>
        <span
          className="record-tile"
          style={{
            color: categoryOf(e.category).color,
            background: `color-mix(in srgb, ${categoryOf(e.category).color} 13%, white)`,
          }}
        >
          <Icon name={categoryOf(e.category).icon} size={20} stroke={1.7} />
        </span>
        <span className="record-main">
          <span className="record-title-row">
            <span className="record-title">{e.title}</span>
            {e.refunded > 0 && (
              <span className="tag refund">
                {fullyRefunded ? '已全額退款' : `已退 ${formatMoney(e.refunded, currency)}`}
              </span>
            )}
          </span>
          <span className="record-sub">
            {payer} 付了{' '}
            {e.refunded > 0 ? (
              <>
                <s>
                  {e.currency === currency
                    ? formatMoney(e.amount, currency)
                    : formatWithCode(e.amountOriginal, e.currency)}
                </s>{' '}
                → {formatMoney(e.amount - e.refunded, currency)}
              </>
            ) : e.currency === currency ? (
              formatMoney(e.amount, currency)
            ) : (
              formatWithCode(e.amountOriginal, e.currency)
            )}
            {e.pending && ' · 待同步'}
          </span>
          {partial && (
            <span className="record-sharers">
              分攤：{sharers.map((id) => (id === me ? '你' : nameOf(id))).join('、')}
            </span>
          )}
        </span>
        <span className="record-side">
          <span className="record-date">{formatDate(e.occurredAt)}</span>
          {showShare && me ? (
            <>
              <span className="record-side-label muted">你分攤</span>
              <span className="record-side-amount">{formatMoney(net[me] ?? 0, currency)}</span>
            </>
          ) : mine > 0 ? (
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

/** 退款：「店家退了 NT$4,000 給 小明・富士山一日遊・12月5日」（SPEC 5.6.1） */
function RefundRecord({
  groupId,
  refund: r,
  expense,
  nameOf,
  me,
  currency,
}: {
  groupId: string
  refund: RefundRow
  expense: ExpenseView
  nameOf: (id: string) => string
  me: string | undefined
  currency: string
}) {
  const to = r.receivedByPersonId === me ? '你' : nameOf(r.receivedByPersonId)
  return (
    <li>
      <Link className="repayment-line" to={`/groups/${groupId}/refunds/${r.id}`}>
        <span className="refund-icon small" aria-hidden="true">
          <Icon name="undo" size={12} stroke={2.4} />
        </span>
        <span>
          店家退了 <strong className="amount">{formatMoney(r.amount, currency)}</strong> 給{' '}
          <strong>{to}</strong>
        </span>
        <span className="hint">
          ・{expense.title}・{formatDate(r.occurredAt)}
          {r.pending && '・待同步'}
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
      <Link className="repayment-line" to={`/groups/${groupId}/repayments/${r.id}`}>
        <svg className="coin" width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8.6" />
          <text x="10" y="14" textAnchor="middle">
            $
          </text>
        </svg>
        <span>
          <strong>{from}</strong> 給了 <strong>{to}</strong>{' '}
          <strong className="amount">{formatMoney(r.amount, currency)}</strong>
        </span>
        <span className="hint">
          ・{formatDate(r.occurredAt)}
          {r.pending && '・待同步'}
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
  const persons = usePersonsMap()
  if (!activities) return null
  if (activities.length === 0)
    return <p className="empty">還沒有動態。離線時的變更會在同步後出現。</p>

  return (
    <ul className="activities">
      {activities.map((a) => {
        const text = describeActivity(
          a,
          a.actorPersonId ? nameOf(a.actorPersonId) : '某人',
          currency,
        )
        const actor = a.actorPersonId ? persons?.get(a.actorPersonId) : undefined
        return (
          <li key={a.id} className="activity">
            <Avatar name={actor?.displayName ?? '?'} url={actor?.avatarUrl} size={36} />
            <span className="grow">
              <span className="block">{text.summary}</span>
              {text.details.map((line, i) => (
                <span key={i} className="hint block">
                  {line}
                </span>
              ))}
              <span className="hint block">{formatDateTime(a.createdAt)}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
