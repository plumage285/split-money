/**
 * 結算演算法（SPEC 第 6 章）。
 * 純函式、不依賴 UI 或後端，離線時也在手機上執行。
 * 所有金額都是結算幣別的整數。
 */

export type PersonId = string

export interface Expense {
  /** 每個人付了多少（多人付款時有好幾人，SPEC 5.6.2），總和必須等於 amount */
  paid: Record<PersonId, number>
  /** 結算幣別金額（整數） */
  amount: number
  /** 每位分攤成員的份額，總和必須等於 amount */
  splits: Record<PersonId, number>
}

export interface Repayment {
  fromId: PersonId
  toId: PersonId
  amount: number
}

export interface Family {
  id: string
  /** 家庭全部成員（可以有不在這個群組的人，會自動忽略） */
  memberIds: PersonId[]
  /** 這個群組的戶長：群組內有另外設定就用它，否則用全域戶長 */
  headId: PersonId
}

export interface Transfer {
  fromId: PersonId
  toId: PersonId
  amount: number
}

export interface Settlement {
  /** 單位之間的轉帳（家庭單位由戶長出面） */
  external: Transfer[]
  /** 家庭內部：非戶長成員和戶長之間的轉帳 */
  internal: Transfer[]
}

function assertInteger(value: number, label: string) {
  if (!Number.isInteger(value)) {
    throw new Error(`${label} 必須是整數：${value}`)
  }
}

/** 外幣換算成結算幣別，四捨五入到整數（SPEC 6.1） */
export function convertAmount(amountOriginal: number, exchangeRate: number): number {
  if (!(amountOriginal > 0) || !(exchangeRate > 0)) {
    throw new Error('金額和匯率都必須大於 0')
  }
  // 先修正浮點誤差（例如 1.005 * 100 = 100.49999...）再四捨五入
  return Math.round(Number((amountOriginal * exchangeRate).toFixed(6)))
}

/**
 * 最大餘數法分攤（SPEC 6.2）。
 * participantIds 依成員加入群組的順序排列；
 * 多出的 1 元優先給付款人（如果付款人有分攤），其餘依順序分配。
 */
export function splitEvenly(
  total: number,
  participantIds: PersonId[],
  payerId: PersonId,
): Record<PersonId, number> {
  assertInteger(total, '金額')
  if (total <= 0) throw new Error('金額必須大於 0')
  const unique = [...new Set(participantIds)]
  if (unique.length === 0) throw new Error('至少要有一位分攤成員')

  const base = Math.floor(total / unique.length)
  let remainder = total % unique.length

  const order = unique.includes(payerId)
    ? [payerId, ...unique.filter((id) => id !== payerId)]
    : unique

  const shares: Record<PersonId, number> = {}
  for (const id of order) {
    shares[id] = base + (remainder > 0 ? 1 : 0)
    if (remainder > 0) remainder -= 1
  }
  return shares
}

/**
 * 每位成員的淨額（SPEC 6.3）：正數待收、負數待付。
 * 淨額 = 付的帳款 − 該分攤的 + 付出的還款 − 收到的還款
 */
export function computeBalances(
  memberIds: PersonId[],
  expenses: Expense[],
  repayments: Repayment[],
): Record<PersonId, number> {
  const balances: Record<PersonId, number> = {}
  for (const id of memberIds) balances[id] = 0

  const add = (id: PersonId, delta: number) => {
    if (!(id in balances)) throw new Error(`成員不在群組中：${id}`)
    balances[id] += delta
  }

  for (const expense of expenses) {
    assertInteger(expense.amount, '帳款金額')
    const splitTotal = Object.values(expense.splits).reduce((sum, v) => sum + v, 0)
    if (splitTotal !== expense.amount) {
      throw new Error(`分攤總和 ${splitTotal} 不等於帳款金額 ${expense.amount}`)
    }
    const paidTotal = Object.values(expense.paid).reduce((sum, v) => sum + v, 0)
    if (paidTotal !== expense.amount) {
      throw new Error(`付款總和 ${paidTotal} 不等於帳款金額 ${expense.amount}`)
    }
    for (const [id, amount] of Object.entries(expense.paid)) {
      assertInteger(amount, '付款金額')
      add(id, amount)
    }
    for (const [id, share] of Object.entries(expense.splits)) {
      assertInteger(share, '分攤金額')
      add(id, -share)
    }
  }

  for (const repayment of repayments) {
    assertInteger(repayment.amount, '還款金額')
    add(repayment.fromId, repayment.amount)
    add(repayment.toId, -repayment.amount)
  }

  return balances
}

interface Unit {
  /** 出面轉帳的人：一般成員是自己，家庭單位是戶長 */
  representativeId: PersonId
  balance: number
  /** 用來決定同額時的順序（成員加入群組的順序） */
  order: number
}

/**
 * 算出結算建議（SPEC 6.4 ~ 6.6）。
 * memberIds 依加入群組的順序排列；families 只傳入「已開啟家庭模式」的家庭。
 */
export function settle(
  memberIds: PersonId[],
  balances: Record<PersonId, number>,
  families: Family[] = [],
): Settlement {
  const orderOf = new Map(memberIds.map((id, index) => [id, index]))
  const total = memberIds.reduce((sum, id) => sum + (balances[id] ?? 0), 0)
  if (total !== 0) throw new Error(`淨額總和必須是 0，目前是 ${total}`)

  const assigned = new Set<PersonId>()
  const units: Unit[] = []
  const internal: Transfer[] = []

  // 家庭合併
  for (const family of families) {
    const inGroup = memberIds.filter((id) => family.memberIds.includes(id))
    if (inGroup.length === 0) continue
    for (const id of inGroup) {
      if (assigned.has(id)) throw new Error(`成員同時屬於多個家庭：${id}`)
      assigned.add(id)
    }
    // 戶長不在這個群組時，改由家庭在群組中最早加入的成員代表
    const headId = inGroup.includes(family.headId) ? family.headId : inGroup[0]

    let familyBalance = 0
    for (const id of inGroup) {
      const balance = balances[id] ?? 0
      familyBalance += balance
      if (id === headId || balance === 0) continue
      internal.push(
        balance < 0
          ? { fromId: id, toId: headId, amount: -balance }
          : { fromId: headId, toId: id, amount: balance },
      )
    }
    units.push({ representativeId: headId, balance: familyBalance, order: orderOf.get(headId)! })
  }

  for (const id of memberIds) {
    if (assigned.has(id)) continue
    units.push({ representativeId: id, balance: balances[id] ?? 0, order: orderOf.get(id)! })
  }

  // 貪婪配對：欠最多的配應收最多的；同額時依加入順序
  const byAmountThenOrder = (a: Unit, b: Unit) =>
    Math.abs(b.balance) - Math.abs(a.balance) || a.order - b.order
  const creditors = units.filter((u) => u.balance > 0).map((u) => ({ ...u }))
  const debtors = units.filter((u) => u.balance < 0).map((u) => ({ ...u }))
  const external: Transfer[] = []

  while (creditors.length > 0 && debtors.length > 0) {
    creditors.sort(byAmountThenOrder)
    debtors.sort(byAmountThenOrder)
    const creditor = creditors[0]
    const debtor = debtors[0]
    const amount = Math.min(creditor.balance, -debtor.balance)

    external.push({ fromId: debtor.representativeId, toId: creditor.representativeId, amount })
    creditor.balance -= amount
    debtor.balance += amount
    if (creditor.balance === 0) creditors.shift()
    if (debtor.balance === 0) debtors.shift()
  }

  return { external, internal }
}

/** 所有人淨額都是 0 才算結清（SPEC 6.8） */
export function isSettled(balances: Record<PersonId, number>): boolean {
  return Object.values(balances).every((b) => b === 0)
}
