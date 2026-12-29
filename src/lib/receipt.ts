import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../config'
import { MAX_ITEM_NAME, MAX_ITEMS, type ExpenseItem } from '../domain/itemSplit'
import { supabase } from './supabase'

/** 收據上的一個品項；amount 是那一行的小計 */
export interface ReceiptItem {
  name: string
  translation: string | null
  quantity: number
  amount: number
}

/** 收據辨識（SPEC 11.1）：實付總額、幣別、店名，以及管理後台開啟時的明細 */
export interface ReceiptResult {
  total: number
  currency: string | null
  merchant: string | null
  items: ReceiptItem[]
  remaining: number | null
}

export type ReceiptError =
  | 'offline'
  | 'limit_reached'
  | 'quota_day'
  | 'quota_minute'
  | 'busy'
  | 'unreadable'
  | 'not_signed_in'
  | 'failed'

export class ReceiptScanError extends Error {
  readonly code: ReceiptError
  readonly limit?: number
  constructor(code: ReceiptError, limit?: number) {
    super(code)
    this.code = code
    this.limit = limit
  }
}

/** 照片長邊縮到這個大小再送出 */
const MAX_EDGE = 1600

/** 在手機上把照片縮小成 JPEG，回傳 base64（不含 data: 開頭） */
export async function shrinkPhoto(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', 0.8),
  )
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

export async function scanReceipt(file: Blob, signal?: AbortSignal): Promise<ReceiptResult> {
  if (!navigator.onLine) throw new ReceiptScanError('offline')
  const image = await shrinkPhoto(file)
  const { data: session } = await supabase.auth.getSession()
  const token = session.session?.access_token
  if (!token) throw new ReceiptScanError('not_signed_in')

  let res: Response
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/scan-receipt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ image, mime: 'image/jpeg' }),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ReceiptScanError(navigator.onLine ? 'failed' : 'offline')
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof data.total !== 'number') {
    const code = data.error
    const known: ReceiptError[] = [
      'limit_reached',
      'quota_day',
      'quota_minute',
      'busy',
      'unreadable',
      'not_signed_in',
    ]
    throw new ReceiptScanError(
      known.includes(code as ReceiptError) ? (code as ReceiptError) : 'failed',
      typeof data.limit === 'number' ? data.limit : undefined,
    )
  }
  return {
    total: data.total,
    currency: typeof data.currency === 'string' ? data.currency : null,
    merchant: typeof data.merchant === 'string' ? data.merchant : null,
    items: Array.isArray(data.items) ? (data.items as ReceiptItem[]) : [],
    remaining: typeof data.remaining === 'number' ? data.remaining : null,
  }
}

/**
 * 收據的明細轉成帳款的品項清單（SPEC 11.1「讀取明細」、5.6.3）：
 * 數量大於 1 時寫在品名後面「×N」，金額是那一行的小計，預設大家分。
 */
export function receiptItems(items: ReceiptItem[]): ExpenseItem[] {
  return items
    .filter((i) => i.amount > 0)
    .slice(0, MAX_ITEMS)
    .map((i) => ({
      name: (i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name).slice(0, MAX_ITEM_NAME),
      translation: i.translation ? i.translation.slice(0, MAX_ITEM_NAME) : null,
      amount: Math.round(i.amount * 100) / 100,
      people: null,
    }))
}

/** 每人次數在台灣時間午夜重置；換成這台裝置的時間，例如「明天 00:00 後可以再掃描」 */
export function resetHint(now = new Date()) {
  const taipei = new Date(now.getTime() + 8 * 3600_000)
  const next = new Date(
    Date.UTC(taipei.getUTCFullYear(), taipei.getUTCMonth(), taipei.getUTCDate() + 1) - 8 * 3600_000,
  )
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  const day =
    next.toDateString() === now.toDateString()
      ? '今天'
      : next.toDateString() === tomorrow.toDateString()
        ? '明天'
        : `${next.getMonth() + 1}/${next.getDate()}`
  const time = `${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`
  return `${day} ${time} 後可以再掃描`
}

/** 提示訊息（SPEC 11.1 的表格） */
export function receiptErrorMessage(error: ReceiptScanError): {
  kind: 'info' | 'error'
  text: string
  sub?: string
} {
  switch (error.code) {
    case 'offline':
      return { kind: 'info', text: '沒有網路時不能掃描收據，可以先手動輸入' }
    case 'quota_minute':
      return { kind: 'info', text: '現在掃描的人比較多，稍等一下再試' }
    case 'busy':
      return { kind: 'info', text: '掃描服務暫時忙碌，請稍後再試' }
    case 'limit_reached':
      return {
        kind: 'error',
        text: `今天的收據掃描次數用完了（每人每天 ${error.limit ?? 8} 次），請手動輸入`,
        sub: resetHint(),
      }
    case 'quota_day':
      return {
        kind: 'error',
        text: '今天的收據掃描次數用完了，請手動輸入',
        sub: '台灣時間下午 4 點後可以再掃描',
      }
    case 'unreadable':
      return { kind: 'error', text: '這張收據讀不到總金額，請手動輸入，或換一張清楚一點的照片' }
    case 'not_signed_in':
      return { kind: 'error', text: '登入已過期，請重新登入後再掃描' }
    default:
      return { kind: 'error', text: '收據掃描失敗了，請手動輸入，或稍後再試' }
  }
}
