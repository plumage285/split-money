import type { Settlement } from '../domain/settlement'
import type { Report, ReportRow } from '../domain/report'
import { categoryOf } from './categories'

/**
 * 匯出 Excel（SPEC 5.5.3）：在裝置上產生 .xlsx，不經過伺服器。
 * 「記帳」工作表沿用使用者原本的格式並保留公式，改了數字會自動重算。
 */

export interface ExportInput {
  groupName: string
  currency: string
  report: Report
  settlement: Settlement
  /** 每個人的淨額（和 app 相同的整數） */
  balances: Record<string, number>
  nameOf: (personId: string) => string
  exportedBy: string
  now?: Date
}

/** 欄位編號轉成字母：1 → A、27 → AA */
export function columnLetter(n: number): string {
  let s = ''
  while (n > 0) {
    const m = (n - 1) % 26
    s = String.fromCharCode(65 + m) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 檔名：群組名稱_YYYYMMDD.xlsx；去掉檔名不能用的字元 */
export function exportFileName(groupName: string, now = new Date()) {
  const safe = groupName.replace(/[\\/:*?"<>|]/g, '').trim() || '群組'
  return `${safe}_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.xlsx`
}

const KIND_LABEL = { expense: '帳款', refund: '退款', repayment: '還款' } as const
const MULTI_PAYER = '多人付款'

function rowTitle(row: ReportRow, nameOf: (id: string) => string) {
  if (row.kind === 'repayment') return `${nameOf(row.payerId)} 給 ${nameOf(row.toId!)}`
  if (row.kind === 'refund') return `${row.title}・退款`
  return row.title ?? ''
}

/** 當地日期（不含時間），Excel 會當成日期 */
function localDate(iso: string) {
  const d = new Date(iso)
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
}

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9EAD3' } } as const
const SUMMARY_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCFE2F3' } } as const
const CHECK_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } } as const
const MONEY = '#,##0;-#,##0'
const MONEY_DEC = '#,##0.##;-#,##0.##'

/** 產生 xlsx 檔的內容；套件只在需要時才載入 */
export async function buildWorkbook(input: ExportInput): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const { report, nameOf, currency } = input
  const now = input.now ?? new Date()
  const wb = new ExcelJS.Workbook()
  wb.created = now

  // ---------- 記帳 ----------
  const ws = wb.addWorksheet('記帳', { views: [{ state: 'frozen', ySplit: 2 }] })
  const people = report.personIds
  const first = 3
  const last = first + report.rows.length - 1
  // 公式的範圍多留 200 列，在 Excel 裡往下新增紀錄也會算進去
  const end = Math.max(last, first) + 200
  const COL = { date: 1, title: 2, kind: 3, category: 4, original: 5, rate: 6, amount: 7, payer: 8 }
  const personCol = (i: number) => 9 + i
  const avgCol = 9 + people.length
  const sumCol = avgCol + 2 // 中間空一欄
  const L = columnLetter
  const amountL = L(COL.amount)
  const payerL = L(COL.payer)
  const avgL = L(avgCol)
  const firstPersonL = L(personCol(0))
  const lastPersonL = L(personCol(people.length - 1))

  ws.getCell(1, COL.amount).value = '①填寫金額'
  ws.getCell(1, COL.payer).value = '②選付款人'
  ws.getCell(1, personCol(0)).value = '③勾選分攤的人（TRUE）'
  ws.getRow(1).font = { color: { argb: 'FF66696C' } }

  const headers = [
    '日期',
    '項目',
    '類型',
    '分類',
    '原幣金額',
    '匯率',
    `金額（${currency}）`,
    '支付人',
    ...people.map(nameOf),
    '每人平均',
  ]
  headers.forEach((h, i) => {
    const c = ws.getCell(2, i + 1)
    c.value = h
    c.font = { bold: true }
    c.fill = HEADER_FILL
  })

  const multi: { row: ReportRow; personId: string; amount: number }[] = []
  report.rows.forEach((row, i) => {
    const r = first + i
    ws.getCell(r, COL.date).value = localDate(row.occurredAt)
    ws.getCell(r, COL.date).numFmt = 'yyyy/mm/dd'
    ws.getCell(r, COL.title).value = rowTitle(row, nameOf)
    ws.getCell(r, COL.kind).value = KIND_LABEL[row.kind]
    ws.getCell(r, COL.category).value = row.category ? categoryOf(row.category).label : ''
    if (row.original) {
      ws.getCell(r, COL.original).value =
        `${row.original.currency} ${row.original.amount.toLocaleString('en-US')}`
      ws.getCell(r, COL.rate).value = row.exchangeRate
    }
    ws.getCell(r, COL.amount).value = row.amount
    ws.getCell(r, COL.amount).numFmt = MONEY
    // 多人付款：支付人寫「多人付款」，每個人付多少列在「多人付款」工作表（SPEC 5.6.2）
    if (row.payerIds.length > 1) {
      ws.getCell(r, COL.payer).value = MULTI_PAYER
      for (const id of row.payerIds) multi.push({ row, personId: id, amount: row.paidBy[id] })
    } else {
      ws.getCell(r, COL.payer).value = nameOf(row.payerId)
    }
    people.forEach((id, k) => {
      ws.getCell(r, personCol(k)).value = id in row.shares
      ws.getCell(r, personCol(k)).alignment = { horizontal: 'center' }
    })
  })
  for (let r = first; r <= end; r++) {
    ws.getCell(r, avgCol).value = {
      formula: `IF(${amountL}${r}="","",IFERROR(${amountL}${r}/COUNTIF(${firstPersonL}${r}:${lastPersonL}${r},TRUE),""))`,
    }
    ws.getCell(r, avgCol).numFmt = MONEY_DEC
    ws.getCell(r, COL.payer).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`$${firstPersonL}$2:$${lastPersonL}$2`],
    }
  }

  const multiEnd = 3 + multi.length + 200

  // 右邊的每人合計，全部用公式
  const sumHeaders = ['支付人', '代墊', '應付', '應收 / 應付', '合計']
  sumHeaders.forEach((h, i) => {
    const c = ws.getCell(2, sumCol + i)
    c.value = h
    c.font = { bold: true, color: { argb: 'FF0B5394' } }
    c.fill = SUMMARY_FILL
  })
  const S = (i: number) => L(sumCol + i)
  people.forEach((_, k) => {
    const r = first + k
    const personL = L(personCol(k))
    ws.getCell(r, sumCol).value = { formula: `${personL}$2` }
    ws.getCell(r, sumCol + 1).value = {
      formula:
        `SUMIF($${payerL}$${first}:$${payerL}$${end},${S(0)}${r},$${amountL}$${first}:$${amountL}$${end})` +
        `+SUMIF('${MULTI_PAYER}'!$C$3:$C$${multiEnd},${S(0)}${r},'${MULTI_PAYER}'!$D$3:$D$${multiEnd})`,
    }
    ws.getCell(r, sumCol + 2).value = {
      formula: `SUMIF(${personL}$${first}:${personL}$${end},TRUE,$${avgL}$${first}:$${avgL}$${end})`,
    }
    ws.getCell(r, sumCol + 3).value = { formula: `IF(${S(1)}${r}-${S(2)}${r}<0,"應付","應收")` }
    ws.getCell(r, sumCol + 4).value = { formula: `${S(1)}${r}-${S(2)}${r}` }
    for (const i of [1, 2, 4]) ws.getCell(r, sumCol + i).numFmt = MONEY_DEC
  })
  const lastSum = first + people.length - 1
  const checkRow = lastSum + 2
  ws.getCell(checkRow, sumCol).value = '檢核列'
  ws.getCell(checkRow, sumCol + 1).value = { formula: `SUM(${S(1)}${first}:${S(1)}${lastSum})` }
  ws.getCell(checkRow, sumCol + 2).value = { formula: `SUM(${S(2)}${first}:${S(2)}${lastSum})` }
  ws.getCell(checkRow, sumCol + 3).value = {
    formula: `IF(AND(ABS(${S(1)}${checkRow}-${S(2)}${checkRow})<0.01,ABS(${S(4)}${checkRow})<0.01,ABS(${S(1)}${checkRow}-SUM($${amountL}$${first}:$${amountL}$${end}))<0.01),"對得起來","對不起來")`,
  }
  ws.getCell(checkRow, sumCol + 4).value = { formula: `SUM(${S(4)}${first}:${S(4)}${lastSum})` }
  for (let i = 0; i < 5; i++) {
    const c = ws.getCell(checkRow, sumCol + i)
    c.fill = CHECK_FILL
    c.font = { bold: true }
    if (i !== 0 && i !== 3) c.numFmt = MONEY_DEC
  }
  ws.getCell(checkRow + 1, sumCol).value =
    '代墊總和＝應付總和＝金額總和、合計加起來是 0 時顯示「對得起來」'
  ws.getCell(checkRow + 1, sumCol).font = { color: { argb: 'FF66696C' } }

  const widths: Record<number, number> = {
    [COL.date]: 11,
    [COL.title]: 22,
    [COL.kind]: 6,
    [COL.category]: 6,
    [COL.original]: 14,
    [COL.rate]: 8,
    [COL.amount]: 11,
    [COL.payer]: 8,
    [avgCol]: 10,
    [avgCol + 1]: 3,
    [sumCol]: 8,
    [sumCol + 1]: 11,
    [sumCol + 2]: 11,
    [sumCol + 3]: 10,
    [sumCol + 4]: 11,
  }
  people.forEach((_, k) => (widths[personCol(k)] = 7))
  for (const [col, w] of Object.entries(widths)) ws.getColumn(Number(col)).width = w

  // ---------- 多人付款 ----------
  // 一筆帳款由好幾個人一起付時，每個付款人一列；記帳表的代墊會把這裡的金額加進去
  const ms = wb.addWorksheet(MULTI_PAYER, { views: [{ state: 'frozen', ySplit: 2 }] })
  ms.getCell(1, 1).value =
    '一筆帳款由好幾個人一起付時，每個付款人一列；記帳表的「代墊」會加上這裡的金額'
  ms.getCell(1, 1).font = { color: { argb: 'FF66696C' } }
  const multiHeaders = ['日期', '項目', '付款人', `金額（${currency}）`]
  multiHeaders.forEach((h, i) => {
    const c = ms.getCell(2, i + 1)
    c.value = h
    c.font = { bold: true }
    c.fill = HEADER_FILL
  })
  multi.forEach((m, i) => {
    const r = 3 + i
    ms.getCell(r, 1).value = localDate(m.row.occurredAt)
    ms.getCell(r, 1).numFmt = 'yyyy/mm/dd'
    ms.getCell(r, 2).value = rowTitle(m.row, nameOf)
    ms.getCell(r, 3).value = nameOf(m.personId)
    ms.getCell(r, 4).value = m.amount
    ms.getCell(r, 4).numFmt = MONEY
  })
  for (let r = 3; r <= multiEnd; r++) {
    ms.getCell(r, 3).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`'記帳'!$${firstPersonL}$2:$${lastPersonL}$2`],
    }
  }
  const multiWidths = [11, 22, 8, 11]
  multiWidths.forEach((w, i) => (ms.getColumn(i + 1).width = w))

  // ---------- 結算建議 ----------
  const ss = wb.addWorksheet('結算建議')
  ss.addRow(['建議的轉帳（匯出當下 app 算出的數字）'])
  ss.getRow(1).font = { bold: true }
  ss.addRow(['付款人', '收款人', `金額（${currency}）`, '說明'])
  ss.getRow(2).font = { bold: true }
  ss.getRow(2).fill = HEADER_FILL
  const transfers = [
    ...input.settlement.external.map((t) => ({ ...t, note: '' })),
    ...input.settlement.internal.map((t) => ({ ...t, note: '家庭內部' })),
  ]
  if (transfers.length === 0) ss.addRow(['大家都結清了'])
  for (const t of transfers) {
    const row = ss.addRow([nameOf(t.fromId), nameOf(t.toId), t.amount, t.note])
    row.getCell(3).numFmt = MONEY
  }
  ss.addRow([])
  const netHead = ss.addRow(['每個人的淨額', `金額（${currency}）`, '狀態'])
  netHead.font = { bold: true }
  netHead.fill = HEADER_FILL
  for (const id of people) {
    const v = input.balances[id] ?? 0
    const row = ss.addRow([nameOf(id), v, v > 0 ? '待收' : v < 0 ? '待付' : '已結清'])
    row.getCell(2).numFmt = MONEY
  }
  ss.getColumn(1).width = 14
  ss.getColumn(2).width = 14
  ss.getColumn(3).width = 14
  ss.getColumn(4).width = 12

  // ---------- 說明 ----------
  const hs = wb.addWorksheet('說明')
  const stamp = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
  const lines: [string, string][] = [
    ['群組', input.groupName],
    ['結算幣別', currency],
    ['匯出時間', stamp],
    ['匯出的人', input.exportedBy],
    ['', ''],
    ['記帳工作表', '一筆紀錄一列，依日期由舊到新排列。'],
    ['類型', '帳款、退款、還款。'],
    ['原幣金額、匯率', '外幣帳款才有；金額欄是記帳時用鎖定的匯率換算的金額。'],
    ['每人欄位', 'TRUE 代表這個人有分攤這一筆。'],
    ['每人平均', '金額 ÷ 打勾的人數（公式）。'],
    ['退款', '寫成負的金額，支付人是收到退款的人，勾選原本分攤的人。'],
    ['還款', '支付人是付款的人，只勾收款的人。'],
    [
      '多人付款',
      '一筆帳款由好幾個人一起付時，支付人寫「多人付款」，每個人付多少列在「多人付款」工作表，代墊會一起算進去。',
    ],
    ['每人合計', '代墊＝付出去的錢；應付＝有勾的每人平均加總；合計＝代墊 − 應付，正的是應收。'],
    ['', ''],
    [
      '和 app 的差異',
      'Excel 的每人平均是小數，app 把每一筆分到整數元，所以 Excel 的合計可能和 app 差幾元；以「結算建議」工作表的數字為準。',
    ],
  ]
  for (const [k, v] of lines) hs.addRow([k, v])
  hs.getColumn(1).width = 16
  hs.getColumn(2).width = 90
  hs.getColumn(1).font = { bold: true }

  return wb.xlsx.writeBuffer() as Promise<ArrayBuffer>
}

/** 下載檔案；手機上用分享選單，可以存到檔案或傳到 LINE */
export async function downloadWorkbook(input: ExportInput) {
  const data = await buildWorkbook(input)
  const name = exportFileName(input.groupName, input.now)
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const file = new File([data], name, { type })
  const touch = window.matchMedia?.('(pointer: coarse)').matches
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name })
      return
    } catch (e) {
      // 使用者關掉分享選單就不用再下載
      if ((e as Error).name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
