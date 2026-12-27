import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { GroupRow, RepaymentRow } from '../data/db'
import {
  useGroup,
  useGroupMembers,
  useMyPersonId,
  useRepayment,
  type MemberView,
} from '../data/hooks'
import { deleteRepayment, saveRepayment } from '../data/ledgerMutations'
import { fromLocalInput, toLocalInput } from '../lib/format'

/** 新增 / 編輯還款（SPEC 5.7） */
export default function RepaymentFormPage() {
  const { groupId, repaymentId } = useParams()
  const group = useGroup(groupId)
  const members = useGroupMembers(groupId)
  const me = useMyPersonId()
  const repayment = useRepayment(repaymentId)

  if (!group || !members || !me || (repaymentId && repayment === undefined)) return null
  if (repaymentId && !repayment) return <p className="empty">找不到這筆還款。</p>

  return <RepaymentForm group={group} members={members} me={me} repayment={repayment ?? null} />
}

function RepaymentForm({
  group,
  members,
  me,
  repayment,
}: {
  group: GroupRow
  members: MemberView[]
  me: string
  repayment: RepaymentRow | null
}) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const readOnly = Boolean(group.archivedAt)
  const other = members.find((m) => m.id !== me)?.id ?? me

  const [from, setFrom] = useState(repayment?.fromPersonId ?? params.get('from') ?? me)
  const [to, setTo] = useState(repayment?.toPersonId ?? params.get('to') ?? other)
  const [amountText, setAmountText] = useState(
    repayment ? String(repayment.amount) : (params.get('amount') ?? ''),
  )
  const [occurredAt, setOccurredAt] = useState(() =>
    toLocalInput(repayment?.occurredAt ?? new Date().toISOString()),
  )

  const amount = Number(amountText)
  const canSave = !readOnly && Number.isInteger(amount) && amount > 0 && from !== to

  const save = async () => {
    await saveRepayment({
      id: repayment?.id,
      groupId: group.id,
      fromPersonId: from,
      toPersonId: to,
      amount,
      occurredAt: fromLocalInput(occurredAt),
    })
    navigate(`/groups/${group.id}`, { replace: true })
  }

  const remove = async () => {
    if (!repayment || !confirm('確定要刪除這筆還款嗎？')) return
    await deleteRepayment(repayment.id)
    navigate(`/groups/${group.id}`, { replace: true })
  }

  const memberOptions = members.map((m) => (
    <option key={m.id} value={m.id}>
      {m.displayName}
      {m.id === me ? '（我）' : ''}
    </option>
  ))

  return (
    <section>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          ‹
        </button>
        <h1>{repayment ? '編輯還款' : '記錄還款'}</h1>
      </header>

      {readOnly && <p className="notice">群組已封存，只能查看。</p>}

      <fieldset disabled={readOnly} className="plain">
        <label className="field">
          <span>誰付錢</span>
          <select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
            {memberOptions}
          </select>
        </label>

        <label className="field">
          <span>付給誰</span>
          <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
            {memberOptions}
          </select>
        </label>
        {from === to && <p className="notice">付款人和收款人不能是同一個人。</p>}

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

        <label className="field">
          <span>日期時間</span>
          <input
            className="input"
            type="datetime-local"
            value={occurredAt}
            onChange={(e) => setOccurredAt(e.target.value)}
          />
        </label>
      </fieldset>

      {!readOnly && (
        <>
          <button className="button primary" disabled={!canSave} onClick={save}>
            儲存
          </button>
          {repayment && (
            <button className="button danger" onClick={remove}>
              刪除這筆還款
            </button>
          )}
        </>
      )}
    </section>
  )
}
