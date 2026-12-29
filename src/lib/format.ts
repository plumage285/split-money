const symbols = new Map<string, string>()

/** 幣別符號：台幣固定用 NT$，其他用最短的符號（¥、$、€、₩…），沒有符號就用代碼 */
export function currencySymbol(currency: string) {
  if (currency === 'TWD') return 'NT$'
  let symbol = symbols.get(currency)
  if (symbol === undefined) {
    try {
      symbol =
        new Intl.NumberFormat('zh-TW', {
          style: 'currency',
          currency,
          currencyDisplay: 'narrowSymbol',
        })
          .formatToParts(0)
          .find((p) => p.type === 'currency')?.value ?? currency
    } catch {
      symbol = currency
    }
    symbols.set(currency, symbol)
  }
  return symbol
}

const integer = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 })

/** 金額一律顯示整數（SPEC 6.1）：「NT$1,234」「¥3,000」 */
export function formatMoney(amount: number, currency: string) {
  const sign = amount < 0 ? '-' : ''
  return `${sign}${currencySymbol(currency)}${integer.format(Math.abs(amount))}`
}

/** 外幣金額加上幣別代碼和符號：「JPY ¥3,000」「USD $12.5」；符號就是代碼時只顯示一次 */
export function formatWithCode(amount: number, currency: string) {
  const symbol = currencySymbol(currency)
  const number = decimal.format(amount)
  return symbol === currency ? `${currency} ${number}` : `${currency} ${symbol}${number}`
}

/** 淨額：正數加上 + 號 */
export function formatSigned(amount: number, currency: string) {
  if (amount > 0) return `+${formatMoney(amount, currency)}`
  if (amount < 0) return `-${formatMoney(-amount, currency)}`
  return formatMoney(0, currency)
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 所有畫面上的日期都寫成 2026/12/28（SPEC 5.10） */
export function formatDate(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`
}

/** 日期加時間：2026/12/28 09:05 */
export function formatDateTime(iso: string) {
  const d = new Date(iso)
  return `${formatDate(iso)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** ISO 時間 ↔ datetime-local 輸入框的值（本地時區） */
export function toLocalInput(iso: string) {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function fromLocalInput(value: string) {
  return new Date(value).toISOString()
}

const originalFormat = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 })

/** 原幣金額，最多兩位小數，例如「¥1,320」「$12.5」 */
export const originalMoney = (n: number, currency: string) =>
  `${currencySymbol(currency)}${originalFormat.format(n)}`
