import { payerIds, payerNames } from '../domain/payers'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Icon, { GroupPatternMark } from '../components/Icon'
import PersonSelect from '../components/PersonSelect'
import type { GroupRow, RefundRow } from '../data/db'
import {
  useExpense,
  useGroup,
  useGroupMembers,
  useMyPersonId,
  useRefund,
  type ExpenseView,
  type MemberView,
} from '../data/hooks'
import { deleteRefund, saveRefund } from '../data/ledgerMutations'
import { netSplits } from '../domain/refunds'
import { convertAmount } from '../domain/settlement'
import { categoryOf } from '../lib/categories'
import { currencySymbol, formatMoney, fromLocalInput, toLocalInput } from '../lib/format'
import { groupPattern, groupStyle } from '../lib/groupTheme'

/** 記錄 / 編輯退款（SPEC 5.6.1） */
export default function RefundFormPage() {
  const { groupId, expenseId, refundId } = useParams()
  const group = useGroup(groupId)
  const members = useGroupMembers(groupId)
  const me = useMyPersonId()
  const refund = useRefund(refundId)
  const expense = useExpense(expenseId ?? refund?.expenseId)

  if (!group || !members || !me) return null
  if (refundId && refund === undefined) return null
  if (refundId && !refund) return <p className="empty">找不到這筆退款。</p>
  if (expense === undefined) return null
  if (!expense || expense.deletedAt) return <p className="empty">找不到這筆帳款。</p>

  return (
    <RefundForm group={group} members={members} me={me} expense={expense} refund={refund ?? null} />
  )
}

function RefundForm({
  group,
  members,
  me,
  expense,
  refund,
}: {
  group: GroupRow
  members: MemberView[]
  me: string
  expense: ExpenseView
  refund: RefundRow | null
}) {
  const navigate = useNavigate()
  const readOnly = Boolean(group.archivedAt)
  const currency = expense.currency
  const foreign = currency !== group.currency
  const name = (id: string) =>
    id === me ? '你' : (members.find((m) => m.id === id)?.displayName ?? '已離開的成員')

  // 其他退款已經退掉的部分；這筆最多可以退剩下的
  const others = expense.refunds.filter((r) => r.id !== refund?.id)
  const leftOriginal = round2(
    expense.amountOriginal - others.reduce((s, r) => s + r.amountOriginal, 0),
  )
  const leftAmount = expense.amount - others.reduce((s, r) => s + r.amount, 0)

  const [amountText, setAmountText] = useState(refund ? String(refund.amountOriginal) : '')
  // 預設退給當初付錢的人；那個人離開群組時改成自己
  const [receiver, setReceiver] = useState(() => {
    const initial = refund?.receivedByPersonId ?? expense.payerPersonId
    return members.some((m) => m.id === initial) ? initial : me
  })
  const [occurredAt, setOccurredAt] = useState(() =>
    toLocalInput(refund?.occurredAt ?? new Date().toISOString()),
  )
  const [note, setNote] = useState(refund?.note ?? '')

  const original = Number(amountText)
  const tooMuch = original > leftOriginal
  // 用帳款鎖定的匯率換算；退完剩下的全部時直接用剩下的金額，避免四捨五入留下 1 元
  const amount =
    original > 0 && !tooMuch
      ? original === leftOriginal
        ? leftAmount
        : Math.min(convertAmount(original, expense.exchangeRate), leftAmount)
      : 0
  const canSave = !readOnly && amount > 0

  const save = async () => {
    await saveRefund({
      id: refund?.id,
      groupId: group.id,
      expenseId: expense.id,
      receivedByPersonId: receiver,
      amountOriginal: original,
      amount,
      occurredAt: fromLocalInput(occurredAt),
      note,
    })
    navigate(-1)
  }

  const remove = async () => {
    if (!refund || !confirm('確定要刪除這筆退款嗎？')) return
    await deleteRefund(refund.id)
    navigate(-1)
  }

  const sharers = Object.entries(expense.splits).filter(([, s]) => s > 0)
  const category = categoryOf(expense.category)

  return (
    <section className="narrow" style={groupStyle(group.color)}>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">{refund ? '編輯退款' : '記錄退款'}</h1>
      </header>

      {readOnly && <p className="notice">群組已封存，只能查看。</p>}

      <div className="refund-context">
        <span
          className="record-icon"
          style={{
            color: category.color,
            background: `color-mix(in srgb, ${category.color} 13%, white)`,
          }}
        >
          <Icon name={category.icon} size={20} stroke={1.7} />
        </span>
        <span className="grow">
          <strong>{expense.title}</strong>
          <span className="hint block">
            {payerNames(payerIds(expense), name)} 付了 {formatMoney(expense.amount, group.currency)}
            ・{sharers.length} 人分攤
          </span>
        </span>
      </div>

      <fieldset disabled={readOnly} className="plain">
        <div className="amount-block">
          <GroupPatternMark icon={groupPattern(group.pattern).icon} />
          <span className="amount-block-head">退款金額（{currency}）</span>
          <label className="amount-block-input">
            <span>{currencySymbol(currency)}</span>
            <input
              inputMode="decimal"
              value={amountText}
              placeholder="0"
              aria-label="退款金額"
              onChange={(e) => setAmountText(sanitizeAmount(e.target.value))}
            />
          </label>
          <span className="amount-block-sub">
            最多可退 {formatOriginal(leftOriginal, currency)}・
            <button
              type="button"
              className="link-button inherit"
              onClick={() => setAmountText(String(leftOriginal))}
            >
              全額退款
            </button>
            {foreign && amount > 0 && <>・換算 {formatMoney(amount, group.currency)}</>}
          </span>
        </div>
        {tooMuch && (
          <p className="notice">退款不能超過 {formatOriginal(leftOriginal, currency)}。</p>
        )}

        <div>
          <PersonSelect
            label="誰收到退款"
            value={receiver}
            onChange={setReceiver}
            members={members}
            me={me}
          />
          <p className="hint">預設是當初付錢的人；退到別人帳戶時可以改</p>
        </div>

        <label className="field">
          <span>日期</span>
          <input
            className="input"
            type="datetime-local"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
          />
        </label>

        <label className="field">
          <span>備註</span>
          <input
            className="input"
            maxLength={500}
            placeholder="選填，例如：行程取消"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </fieldset>

      {amount > 0 && (
        <RefundPreview
          expense={expense}
          others={others.reduce((s, r) => s + r.amount, 0)}
          amount={amount}
          receiver={receiver}
          me={me}
          name={name}
          currency={group.currency}
        />
      )}

      {!readOnly && (
        <>
          <button className="button primary" disabled={!canSave} onClick={save}>
            {refund ? '儲存' : '記錄退款'}
          </button>
          {refund && (
            <button className="button danger" onClick={remove}>
              刪除這筆退款
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** 「記錄後會這樣算」：份額變多少、錢在誰手上 */
function RefundPreview({
  expense,
  others,
  amount,
  receiver,
  me,
  name,
  currency,
}: {
  expense: ExpenseView
  others: number
  amount: number
  receiver: string
  me: string
  name: (id: string) => string
  currency: string
}) {
  const before = netSplits(others, expense.amount, expense.splits)
  const after = netSplits(others + amount, expense.amount, expense.splits)
  const ids = Object.keys(expense.splits).filter((id) => expense.splits[id] > 0)
  const same = ids.every((id) => Math.abs(before[id] - before[ids[0]]) <= 1)
  const shareLine = same ? (
    <>
      每個人的份額 {formatMoney(before[ids[0]], currency)} →{' '}
      <strong>{formatMoney(after[ids[0]], currency)}</strong>
    </>
  ) : ids.includes(me) ? (
    <>
      你的份額 {formatMoney(before[me], currency)} →{' '}
      <strong>{formatMoney(after[me], currency)}</strong>
    </>
  ) : null
  const payers = payerIds(expense)
  return (
    <div className="refund-preview">
      <strong>記錄後會這樣算</strong>
      {shareLine && <span>{shareLine}</span>}
      <span>
        {payers.includes(receiver)
          ? `${name(receiver)}手上多了 ${formatMoney(amount, currency)}，要依份額退還給分攤的人`
          : `${name(receiver)}手上多了 ${formatMoney(amount, currency)}，要還給先付錢的${payerNames(payers, name)}`}
      </span>
      <span>統計的總花費會扣掉 {formatMoney(amount, currency)}</span>
    </div>
  )
}

function round2(n: number) {
  return Math.round(n * 100) / 100
}

/** 原幣金額：台幣顯示整數，外幣最多 2 位小數 */
function formatOriginal(amount: number, currency: string) {
  const number = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 }).format(amount)
  return `${currencySymbol(currency)}${number}`
}

/** 只保留數字和一個小數點，最多 2 位小數 */
function sanitizeAmount(value: string) {
  const cleaned = value.replace(/[^\d.]/g, '')
  const [int, ...rest] = cleaned.split('.')
  if (rest.length === 0) return int
  return `${int}.${rest.join('').slice(0, 2)}`
}
