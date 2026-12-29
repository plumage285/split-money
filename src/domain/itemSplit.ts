import { allocatePayers } from './payers'

/**
 * 分攤方式與品項清單（SPEC 5.6.3）。
 * 金額都是帳款的原幣金額，可以有小數；最後才換算成結算幣別的整數。
 */

export interface ExpenseItem {
  /** 收據上的名稱，數量寫在後面，例如「ビール ×6」 */
  name: string
  /** 中文名稱；原文已經是中文時是 null */
  translation: string | null
  /** 這一項的小計（原幣） */
  amount: number
  /** 分給誰；null 是大家分。只有依品項分攤時才用來算分攤 */
  people: string[] | null
}

export type DiffMode = 'proportional' | 'shared'

export type SplitDetail =
  | { mode: 'custom'; amounts: Record<string, number> }
  | { mode: 'items'; shared: string[]; diff: DiffMode }

export const MAX_ITEMS = 40
export const MAX_ITEM_NAME = 60

/** 原幣金額可以有兩位小數，加減時先取到小數第二位，避免浮點誤差 */
export const round2 = (n: number) => Math.round(n * 100) / 100

export const itemsTotal = (items: ExpenseItem[]) =>
  round2(items.reduce((sum, item) => sum + item.amount, 0))

/** 總金額減掉品項加總；正的是稅、服務費或沒列出來的，負的是折扣 */
export const itemsDiff = (items: ExpenseItem[], total: number) => round2(total - itemsTotal(items))

export interface PersonItemShare {
  /** 分給他一個人或幾個人的品項 */
  own: number
  /** 大家分的品項 */
  shared: number
  /** 分到的差額 */
  diff: number
  total: number
}

export type ItemSplitResult =
  | { ok: true; people: Record<string, PersonItemShare> }
  | { ok: false; reason: 'no_items' | 'bad_amount' | 'no_shared' | 'empty' }

/**
 * 依品項算每個人的原幣金額：
 * - 指定給人的品項由那些人均分，沒指定的（大家分）由 shared 均分
 * - 差額依比例（每個人品項金額的比例）或由 shared 均分；差額是負的一律依比例
 * members 是目前還在群組的人，順序決定結果裡的順序；不在名單裡的人會被略過
 */
export function splitByItems(
  items: ExpenseItem[],
  total: number,
  shared: string[],
  diffMode: DiffMode,
  members: string[],
): ItemSplitResult {
  if (items.length === 0) return { ok: false, reason: 'no_items' }
  if (items.some((i) => !(i.amount > 0))) return { ok: false, reason: 'bad_amount' }
  const valid = new Set(members)
  const sharedPeople = members.filter((id) => shared.includes(id))
  const people: Record<string, PersonItemShare> = {}
  const add = (id: string, key: 'own' | 'shared' | 'diff', value: number) => {
    people[id] ??= { own: 0, shared: 0, diff: 0, total: 0 }
    people[id][key] += value
  }

  for (const item of items) {
    const assigned = item.people ? [...new Set(item.people)].filter((id) => valid.has(id)) : []
    const targets = assigned.length > 0 ? assigned : sharedPeople
    if (targets.length === 0) return { ok: false, reason: 'no_shared' }
    const key = assigned.length > 0 ? 'own' : 'shared'
    for (const id of targets) add(id, key, item.amount / targets.length)
  }

  const diff = itemsDiff(items, total)
  if (diff !== 0) {
    const sum = itemsTotal(items)
    if (diffMode === 'shared' && diff > 0) {
      if (sharedPeople.length === 0) return { ok: false, reason: 'no_shared' }
      for (const id of sharedPeople) add(id, 'diff', diff / sharedPeople.length)
    } else {
      for (const [id, p] of Object.entries(people))
        add(id, 'diff', (diff * (p.own + p.shared)) / sum)
    }
  }

  const ordered: Record<string, PersonItemShare> = {}
  for (const id of members) {
    const p = people[id]
    if (!p) continue
    p.total = p.own + p.shared + p.diff
    if (p.total > 1e-9) ordered[id] = p
  }
  if (Object.keys(ordered).length === 0) return { ok: false, reason: 'empty' }
  return { ok: true, people: ordered }
}

/**
 * 每個人的原幣金額換算成結算幣別的整數份額（SPEC 6.2 最大餘數法）：
 * 依比例分 amount，剩下的 1 元依小數大到小，一樣大時依成員順序。加總剛好等於 amount。
 */
export function sharesFromOriginal(
  amount: number,
  originals: Record<string, number>,
  order: string[],
): Record<string, number> {
  const rows = order
    .filter((id) => (originals[id] ?? 0) > 0)
    .map((id) => ({ personId: id, amountOriginal: originals[id] }))
  const result: Record<string, number> = {}
  if (rows.length === 0) return result
  for (const p of allocatePayers(amount, rows, order))
    if (p.amount > 0) result[p.personId] = p.amount
  return result
}

/** 每人自訂金額：加起來要等於總金額；回傳差多少（正的是還差，負的是多了） */
export function customRemaining(amounts: Record<string, number>, total: number) {
  return round2(total - Object.values(amounts).reduce((s, n) => s + (n > 0 ? n : 0), 0))
}

/** 存檔前整理品項：去掉空白、限制長度和數量 */
export function cleanItems(items: ExpenseItem[]): ExpenseItem[] {
  return items.slice(0, MAX_ITEMS).map((i) => ({
    name: i.name.trim().slice(0, MAX_ITEM_NAME) || '品項',
    translation: i.translation?.trim().slice(0, MAX_ITEM_NAME) || null,
    amount: round2(i.amount),
    people: i.people && i.people.length > 0 ? [...new Set(i.people)] : null,
  }))
}
