import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import Avatar from '../components/Avatar'
import PersonSelect from '../components/PersonSelect'
import {
  useExpense,
  useGroup,
  useGroupMembers,
  useMyPersonId,
  type ExpenseView,
  type MemberView,
} from '../data/hooks'
import { deleteExpense, saveExpense } from '../data/ledgerMutations'
import { convertAmount, splitEvenly } from '../domain/settlement'
import { rateBetween, useRates } from '../data/rates'
import type { GroupRow } from '../data/db'
import { CATEGORIES } from '../lib/categories'
import { groupPattern, groupStyle } from '../lib/groupTheme'
import { GroupPatternMark } from '../components/Icon'
import { CURRENCIES } from '../lib/currencies'
import { currencySymbol, formatMoney, fromLocalInput, toLocalInput } from '../lib/format'

/** 新增 / 編輯帳款（SPEC 5.6） */
export default function ExpenseFormPage() {
  const { groupId, expenseId } = useParams()
  const group = useGroup(groupId)
  const members = useGroupMembers(groupId)
  const me = useMyPersonId()
  const expense = useExpense(expenseId)

  if (!group || !members || !me || (expenseId && expense === undefined)) return null
  if (expenseId && !expense) return <p className="empty">找不到這筆帳款。</p>

  // 資料都載入後才建立表單，初始值才會正確
  return <ExpenseForm group={group} members={members} me={me} expense={expense ?? null} />
}

function ExpenseForm({
  group,
  members,
  me,
  expense,
}: {
  group: GroupRow
  members: MemberView[]
  me: string
  expense: ExpenseView | null
}) {
  const navigate = useNavigate()
  const readOnly = Boolean(group.archivedAt)
  const memberIds = members.map((m) => m.id)

  const [title, setTitle] = useState(expense?.title ?? '')
  const rates = useRates()
  const [currency, setCurrency] = useState(expense?.currency ?? group.currency)
  const [amountText, setAmountText] = useState(expense ? String(expense.amountOriginal) : '')
  const [rateText, setRateText] = useState(expense ? String(expense.exchangeRate) : '1')
  const [category, setCategory] = useState(expense?.category ?? 'other')
  const [payer, setPayer] = useState(expense?.payerPersonId ?? me)
  // 預設全員均分（SPEC 5.6）
  const [participants, setParticipants] = useState<string[]>(
    expense ? Object.keys(expense.splits) : memberIds,
  )
  const [occurredAt, setOccurredAt] = useState(() =>
    toLocalInput(expense?.occurredAt ?? new Date().toISOString()),
  )
  const [note, setNote] = useState(expense?.note ?? '')
  const [saving, setSaving] = useState(false)

  const foreign = currency !== group.currency
  const suggestedRate = rateBetween(rates, currency, group.currency)
  const original = Number(amountText)
  const rate = foreign ? Number(rateText) : 1
  const validInput = original > 0 && original < 1e12 && rate > 0
  // 外幣換算成結算幣別，四捨五入到整數（SPEC 6.1）
  const amount = validInput ? convertAmount(original, rate) : 0
  const validAmount = amount > 0

  const changeCurrency = (next: string) => {
    setCurrency(next)
    const r = rateBetween(rates, next, group.currency)
    setRateText(next === group.currency ? '1' : r ? String(r) : '')
  }
  // 依加入群組的順序分攤，餘數優先給付款人（SPEC 6.2）
  const ordered = memberIds.filter((id) => participants.includes(id))
  const splits = validAmount && ordered.length > 0 ? splitEvenly(amount, ordered, payer) : {}

  // 已經退了的錢不能比帳款金額多（SPEC 5.6.1）
  const refunded = expense?.refunded ?? 0
  const belowRefunded = validAmount && amount < refunded
  const canSave =
    !readOnly && title.trim() && validAmount && !belowRefunded && ordered.length > 0 && !saving

  const toggle = (id: string) =>
    setParticipants((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const save = async () => {
    setSaving(true)
    await saveExpense({
      id: expense?.id,
      groupId: group.id,
      title,
      category,
      amountOriginal: original,
      currency,
      exchangeRate: rate,
      amount,
      payerPersonId: payer,
      occurredAt: fromLocalInput(occurredAt),
      note,
      splits,
    })
    navigate(`/groups/${group.id}`, { replace: true })
  }

  const remove = async () => {
    if (!expense || !confirm(`確定要刪除「${expense.title}」嗎？`)) return
    await deleteExpense(expense.id)
    navigate(`/groups/${group.id}`, { replace: true })
  }

  return (
    <section className="narrow" style={groupStyle(group.color)}>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">{expense ? '編輯帳款' : '新增帳款'}</h1>
      </header>

      {readOnly && <p className="notice">群組已封存，只能查看。</p>}

      <fieldset disabled={readOnly} className="plain">
        <div className="amount-block">
          <GroupPatternMark icon={groupPattern(group.pattern).icon} />
          <div className="amount-block-head">
            <select
              className="currency-pill"
              value={currency}
              aria-label="幣別"
              onChange={(e) => changeCurrency(e.target.value)}
            >
              {currencyOptions(group.currency, currency).map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
            <span>金額</span>
          </div>
          <label className="amount-block-input">
            <span>{currencySymbol(currency)}</span>
            <input
              inputMode="decimal"
              value={amountText}
              placeholder="0"
              aria-label="金額"
              onChange={(e) => setAmountText(sanitizeAmount(e.target.value))}
            />
          </label>
          {foreign && validAmount && (
            <span className="amount-block-sub">
              1 {currency} = {rate} {group.currency}・換算 {formatMoney(amount, group.currency)}
            </span>
          )}
          {refunded > 0 && (
            <span className="amount-block-sub">原本付的金額不用改，退款另外記在下方</span>
          )}
        </div>
        {belowRefunded && (
          <p className="notice">
            已經退了 {formatMoney(refunded, group.currency)}，金額不能比這個少。
          </p>
        )}
        {foreign && (
          <div className="rate-box">
            <label className="rate-row">
              <span>1 {currency} =</span>
              <input
                className="input rate-input"
                inputMode="decimal"
                value={rateText}
                aria-label="匯率"
                onChange={(e) => setRateText(e.target.value.replace(/[^\d.]/g, ''))}
              />
              <span>{group.currency}</span>
            </label>
            {suggestedRate ? (
              <p className="hint">
                {rates?.date} 的匯率是 {suggestedRate}
                {Number(rateText) !== suggestedRate && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setRateText(String(suggestedRate))}
                    >
                      使用這個匯率
                    </button>
                  </>
                )}
                <br />
                可以改成信用卡帳單上的實際匯率。匯率資料來源：ExchangeRate-API
              </p>
            ) : (
              <p className="hint">目前沒有 {currency} 的匯率資料，請手動輸入。</p>
            )}
          </div>
        )}
        <label className="field">
          <span>標題</span>
          <input
            className="input"
            value={title}
            maxLength={100}
            placeholder="例如：晚餐"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <div className="field">
          <span>分類</span>
          <div className="category-grid">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={category === c.key}
                className={`category-option ${category === c.key ? 'selected' : ''}`}
                onClick={() => setCategory(c.key)}
              >
                <Icon name={c.icon} size={20} stroke={1.7} />
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <PersonSelect
          label="誰付的錢"
          value={payer}
          onChange={setPayer}
          members={members}
          me={me}
        />

        <div className="field">
          <span className="field-row">
            分攤的人
            <button
              type="button"
              className="link-button"
              onClick={() =>
                setParticipants(participants.length === memberIds.length ? [] : memberIds)
              }
            >
              {participants.length === memberIds.length ? '全部取消' : '全選'}
            </button>
          </span>
          <p className="hint">付款人不一定要分攤，例如幫朋友代墊時，只勾選實際使用的人。</p>
          <ul className="split-list">
            {members.map((m) => {
              const checked = participants.includes(m.id)
              return (
                <li key={m.id}>
                  <label className={`split-row ${checked ? 'checked' : ''}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(m.id)} />
                    <Avatar name={m.displayName} url={m.avatarUrl} size={28} />
                    <span className="grow">{m.displayName}</span>
                    <span className="amount">
                      {checked && splits[m.id] !== undefined
                        ? formatMoney(splits[m.id], group.currency)
                        : ''}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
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
          <textarea
            className="input"
            rows={3}
            maxLength={500}
            placeholder="選填，例如：含 10% 服務費"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </fieldset>

      {expense && <RefundSection group={group} expense={expense} members={members} me={me} />}

      {!readOnly && (
        <>
          <button className="button primary" disabled={!canSave} onClick={save}>
            儲存
          </button>
          {expense && (
            <button className="button danger" onClick={remove}>
              刪除這筆帳款
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** 編輯帳款下方的退款區塊：退款列表和「記錄退款」（SPEC 5.6.1） */
function RefundSection({
  group,
  expense,
  members,
  me,
}: {
  group: GroupRow
  expense: ExpenseView
  members: MemberView[]
  me: string
}) {
  const readOnly = Boolean(group.archivedAt)
  if (readOnly && expense.refunds.length === 0) return null
  const full = expense.refunded >= expense.amount
  const name = (id: string) =>
    id === me ? '你' : (members.find((m) => m.id === id)?.displayName ?? '已離開的成員')
  return (
    <div className="refund-section">
      <div className="refund-head">
        <h2>退款</h2>
        {expense.refunds.length > 0 && (
          <span className="hint">
            已退 {formatMoney(expense.refunded, group.currency)} /{' '}
            {formatMoney(expense.amount, group.currency)}
          </span>
        )}
      </div>
      {expense.refunds.length > 0 && (
        <ul className="refund-list">
          {expense.refunds.map((r) => (
            <li key={r.id}>
              <Link className="refund-row" to={`/groups/${group.id}/refunds/${r.id}`}>
                <span className="refund-icon">
                  <Icon name="undo" size={16} stroke={2} />
                </span>
                <span className="grow">
                  <strong>{name(r.receivedByPersonId)}</strong> 收到退款
                  <span className="hint block">
                    {new Date(r.occurredAt).toLocaleDateString('zh-TW', {
                      month: 'long',
                      day: 'numeric',
                    })}
                    {r.note ? `・${r.note}` : ''}
                  </span>
                </span>
                <strong className="amount">{formatMoney(r.amount, group.currency)}</strong>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!readOnly &&
        (full ? (
          <span className="button dashed" aria-disabled="true">
            ＋ 記錄退款
          </span>
        ) : (
          <Link
            className="button dashed"
            to={`/groups/${group.id}/expenses/${expense.id}/refunds/new`}
          >
            ＋ 記錄退款
          </Link>
        ))}
      {!readOnly && (
        <p className="hint">
          {full
            ? '已經全額退完了。點退款那一列可以修改或刪除。'
            : '店家把錢退回來時記在這裡，不用刪掉帳款；可以分好幾次退。'}
        </p>
      )}
    </div>
  )
}

/** 只保留數字和一個小數點，最多 2 位小數 */
function sanitizeAmount(value: string) {
  const cleaned = value.replace(/[^\d.]/g, '')
  const [int, ...rest] = cleaned.split('.')
  if (rest.length === 0) return int
  return `${int}.${rest.join('').slice(0, 2)}`
}

/** 結算幣別排第一，其次是目前選的，再來是常用幣別 */
function currencyOptions(groupCurrency: string, current: string) {
  return [...new Set([groupCurrency, current, ...CURRENCIES.map((c) => c.code)])]
}
