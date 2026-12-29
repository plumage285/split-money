import { cleanItems, type ExpenseItem, type SplitDetail } from '../domain/itemSplit'
import type { PayerAmount } from '../domain/payers'
import { db, type ExpenseRow, type RefundRow, type RepaymentRow } from './db'
import { getMyPersonId } from './mutations'
import { sync } from './sync'

/** 帳款與還款的寫入（SPEC 5.6、5.7）：先寫本機，離線也能操作 */

export interface ExpenseInput {
  id?: string
  groupId: string
  title: string
  category: string
  /** 原幣金額，可以有小數 */
  amountOriginal: number
  currency: string
  /** 1 單位原幣等於多少結算幣別，建立時鎖定（SPEC 7） */
  exchangeRate: number
  /** 結算幣別金額（整數） */
  amount: number
  payerPersonId: string
  /** 多人付款時至少兩人，payerPersonId 是付最多的人（SPEC 5.6.2） */
  payers?: PayerAmount[] | null
  occurredAt: string
  note: string
  splits: Record<string, number>
  /** 品項清單（SPEC 5.6.3） */
  items?: ExpenseItem[] | null
  /** 每人自訂金額 / 依品項分攤；均分時是 null */
  splitDetail?: SplitDetail | null
}

export async function saveExpense(input: ExpenseInput): Promise<string> {
  const me = await getMyPersonId()
  const id = input.id ?? crypto.randomUUID()
  const existing = await db.expenses.get(id)
  const now = new Date().toISOString()
  const splits = Object.entries(input.splits).filter(([, share]) => share > 0)
  const items = input.items && input.items.length > 0 ? cleanItems(input.items) : null
  const splitDetail =
    input.splitDetail?.mode === 'items' && !items ? null : (input.splitDetail ?? null)

  const row: ExpenseRow = {
    id,
    groupId: input.groupId,
    title: input.title.trim(),
    category: input.category,
    amountOriginal: input.amountOriginal,
    currency: input.currency,
    exchangeRate: input.exchangeRate,
    amount: input.amount,
    payerPersonId: input.payerPersonId,
    payers: input.payers && input.payers.length > 1 ? input.payers : null,
    occurredAt: input.occurredAt,
    note: input.note.trim() || null,
    items,
    splitDetail,
    createdBy: existing?.createdBy ?? me,
    createdAt: existing?.createdAt ?? now,
    deletedAt: null,
    pending: true,
  }

  await db.transaction('rw', db.expenses, db.expenseSplits, db.outbox, async () => {
    await db.expenses.put(row)
    await db.expenseSplits.where('expenseId').equals(id).delete()
    await db.expenseSplits.bulkPut(
      splits.map(([personId, share]) => ({ expenseId: id, personId, share })),
    )
    await db.outbox.add({
      op: 'upsert_expense',
      args: {
        p: {
          id,
          group_id: row.groupId,
          title: row.title,
          category: row.category,
          amount_original: row.amountOriginal,
          currency: row.currency,
          exchange_rate: row.exchangeRate,
          amount: row.amount,
          payer_person_id: row.payerPersonId,
          ...(row.payers
            ? {
                payers: row.payers.map((p) => ({
                  person_id: p.personId,
                  amount_original: p.amountOriginal,
                  amount: p.amount,
                })),
              }
            : {}),
          occurred_at: row.occurredAt,
          note: row.note,
          items,
          split_detail: splitDetail,
          splits: splits.map(([person_id, share]) => ({ person_id, share })),
        },
      },
      groupId: row.groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
  return id
}

export async function deleteExpense(id: string) {
  const expense = await db.expenses.get(id)
  if (!expense) return
  await db.transaction('rw', db.expenses, db.outbox, async () => {
    await db.expenses.update(id, { deletedAt: new Date().toISOString(), pending: true })
    await db.outbox.add({
      op: 'delete_expense',
      args: { p_id: id },
      groupId: expense.groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}

export interface RepaymentInput {
  id?: string
  groupId: string
  fromPersonId: string
  toPersonId: string
  amount: number
  occurredAt: string
}

export async function saveRepayment(input: RepaymentInput): Promise<string> {
  const me = await getMyPersonId()
  const id = input.id ?? crypto.randomUUID()
  const existing = await db.repayments.get(id)
  const row: RepaymentRow = {
    id,
    groupId: input.groupId,
    fromPersonId: input.fromPersonId,
    toPersonId: input.toPersonId,
    amount: input.amount,
    occurredAt: input.occurredAt,
    createdBy: existing?.createdBy ?? me,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    deletedAt: null,
    pending: true,
  }
  await db.transaction('rw', db.repayments, db.outbox, async () => {
    await db.repayments.put(row)
    await db.outbox.add({
      op: 'upsert_repayment',
      args: {
        p: {
          id,
          group_id: row.groupId,
          from_person_id: row.fromPersonId,
          to_person_id: row.toPersonId,
          amount: row.amount,
          occurred_at: row.occurredAt,
        },
      },
      groupId: row.groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
  return id
}

export async function deleteRepayment(id: string) {
  const repayment = await db.repayments.get(id)
  if (!repayment) return
  await db.transaction('rw', db.repayments, db.outbox, async () => {
    await db.repayments.update(id, { deletedAt: new Date().toISOString(), pending: true })
    await db.outbox.add({
      op: 'delete_repayment',
      args: { p_id: id },
      groupId: repayment.groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}

export interface RefundInput {
  id?: string
  groupId: string
  expenseId: string
  receivedByPersonId: string
  /** 帳款原幣金額 */
  amountOriginal: number
  /** 結算幣別金額（整數），用帳款鎖定的匯率換算 */
  amount: number
  occurredAt: string
  note: string
}

/** 新增或修改退款（SPEC 5.6.1） */
export async function saveRefund(input: RefundInput): Promise<string> {
  const me = await getMyPersonId()
  const id = input.id ?? crypto.randomUUID()
  const existing = await db.refunds.get(id)
  const row: RefundRow = {
    id,
    groupId: input.groupId,
    expenseId: input.expenseId,
    receivedByPersonId: input.receivedByPersonId,
    amountOriginal: input.amountOriginal,
    amount: input.amount,
    occurredAt: input.occurredAt,
    note: input.note.trim() || null,
    createdBy: existing?.createdBy ?? me,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    deletedAt: null,
    pending: true,
  }
  await db.transaction('rw', db.refunds, db.outbox, async () => {
    await db.refunds.put(row)
    await db.outbox.add({
      op: 'upsert_refund',
      args: {
        p: {
          id,
          expense_id: row.expenseId,
          received_by_person_id: row.receivedByPersonId,
          amount_original: row.amountOriginal,
          amount: row.amount,
          occurred_at: row.occurredAt,
          note: row.note,
        },
      },
      groupId: row.groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
  return id
}

export async function deleteRefund(id: string) {
  const refund = await db.refunds.get(id)
  if (!refund) return
  await db.transaction('rw', db.refunds, db.outbox, async () => {
    await db.refunds.update(id, { deletedAt: new Date().toISOString(), pending: true })
    await db.outbox.add({
      op: 'delete_refund',
      args: { p_id: id },
      groupId: refund.groupId,
      createdAt: Date.now(),
      status: 'pending',
    })
  })
  sync()
}
