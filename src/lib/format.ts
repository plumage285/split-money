const formatters = new Map<string, Intl.NumberFormat>()

/** 金額一律顯示整數（SPEC 6.1） */
export function formatMoney(amount: number, currency: string) {
  let f = formatters.get(currency)
  if (!f) {
    try {
      f = new Intl.NumberFormat('zh-TW', {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol',
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      })
    } catch {
      f = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 })
    }
    formatters.set(currency, f)
  }
  return f.format(amount)
}

const originalFormatters = new Map<string, Intl.NumberFormat>()

/** 原幣金額：可能有小數（例如 12.5 美元），最多顯示 2 位 */
export function formatOriginal(amount: number, currency: string) {
  let f = originalFormatters.get(currency)
  if (!f) {
    try {
      f = new Intl.NumberFormat('zh-TW', {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol',
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })
    } catch {
      f = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 })
    }
    originalFormatters.set(currency, f)
  }
  return f.format(amount)
}

/** 淨額：正數加上 + 號 */
export function formatSigned(amount: number, currency: string) {
  if (amount > 0) return `+${formatMoney(amount, currency)}`
  if (amount < 0) return `-${formatMoney(-amount, currency)}`
  return formatMoney(0, currency)
}

export function formatDate(iso: string) {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export function formatDateTime(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${time}`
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
