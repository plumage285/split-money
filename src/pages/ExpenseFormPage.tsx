import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import {
  useExpense,
  useGroup,
  useGroupMembers,
  useMyPersonId,
  type ExpenseView,
  type MemberView,
} from '../data/hooks'
import { deleteExpense, saveExpense } from '../data/ledgerMutations'
import { splitEvenly } from '../domain/settlement'
import type { GroupRow } from '../data/db'
import { CATEGORIES } from '../lib/categories'
import { formatMoney, fromLocalInput, toLocalInput } from '../lib/format'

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
  const [amountText, setAmountText] = useState(expense ? String(expense.amount) : '')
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

  const amount = Number(amountText)
  const validAmount = Number.isInteger(amount) && amount > 0
  // 依加入群組的順序分攤，餘數優先給付款人（SPEC 6.2）
  const ordered = memberIds.filter((id) => participants.includes(id))
  const splits = validAmount && ordered.length > 0 ? splitEvenly(amount, ordered, payer) : {}

  const canSave = !readOnly && title.trim() && validAmount && ordered.length > 0 && !saving

  const toggle = (id: string) =>
    setParticipants((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const save = async () => {
    setSaving(true)
    await saveExpense({
      id: expense?.id,
      groupId: group.id,
      title,
      category,
      amount,
      currency: group.currency,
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
    <section>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          ‹
        </button>
        <h1>{expense ? '編輯帳款' : '新增帳款'}</h1>
      </header>

      {readOnly && <p className="notice">群組已封存，只能查看。</p>}

      <fieldset disabled={readOnly} className="plain">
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

        <label className="field">
          <span>金額（{group.currency}）</span>
          <input
            className="input amount-input"
            inputMode="numeric"
            value={amountText}
            placeholder="0"
            onChange={(e) => setAmountText(e.target.value.replace(/\D/g, ''))}
          />
        </label>

        <div className="field">
          <span>分類</span>
          <div className="category-chips">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`category-chip ${category === c.key ? 'selected' : ''}`}
                onClick={() => setCategory(c.key)}
              >
                <span aria-hidden="true">{c.icon}</span> {c.label}
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span>付款人</span>
          <select className="input" value={payer} onChange={(e) => setPayer(e.target.value)}>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
                {m.id === me ? '（我）' : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span className="field-row">
            分攤成員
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
          <span>日期時間</span>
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
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </fieldset>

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
