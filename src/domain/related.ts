import type { PayerAmount } from './payers'

/** 「只看與我有關」（SPEC 5.5）：自己付款、有分攤、退款是自己收的，或自己付出、收到的還款 */

interface ExpenseLike {
  payerPersonId: string
  payers?: PayerAmount[] | null
  splits: Record<string, number>
  refunds: { receivedByPersonId: string }[]
}

/** 帳款，或帳款的某一筆退款（refund 有值時只看那一筆是不是自己收的） */
export function isMyExpense(
  expense: ExpenseLike,
  me: string,
  refund?: { receivedByPersonId: string },
) {
  const paid = expense.payerPersonId === me || (expense.payers ?? []).some((p) => p.personId === me)
  if (paid || (expense.splits[me] ?? 0) > 0) return true
  return refund
    ? refund.receivedByPersonId === me
    : expense.refunds.some((r) => r.receivedByPersonId === me)
}

export function isMyRepayment(repayment: { fromPersonId: string; toPersonId: string }, me: string) {
  return repayment.fromPersonId === me || repayment.toPersonId === me
}
