import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { buildReport } from '../domain/report'
import { buildWorkbook, columnLetter, exportFileName } from './exportExcel'

const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T12:00:00+08:00`
const names: Record<string, string> = { a: '小安', b: '小明', c: '阿凱' }

const report = buildReport(
  ['a', 'b', 'c'],
  [
    {
      id: 'e1',
      title: '機票',
      category: 'transport',
      occurredAt: at(24),
      createdAt: at(24),
      payerPersonId: 'a',
      amount: 3000,
      amountOriginal: 3000,
      currency: 'TWD',
      exchangeRate: 1,
      splits: { a: 1000, b: 1000, c: 1000 },
      refunds: [],
    },
    {
      id: 'e2',
      title: '車票',
      category: 'transport',
      occurredAt: at(25),
      createdAt: at(25),
      payerPersonId: 'b',
      amount: 600,
      amountOriginal: 3000,
      currency: 'JPY',
      exchangeRate: 0.2,
      splits: { a: 300, b: 300 },
      refunds: [
        {
          id: 'r1',
          receivedByPersonId: 'c',
          amount: 200,
          amountOriginal: 1000,
          occurredAt: at(26),
          createdAt: at(26),
        },
      ],
    },
    {
      id: 'e3',
      title: '晚餐',
      category: 'food',
      occurredAt: at(28),
      createdAt: at(28),
      payerPersonId: 'a',
      payers: [
        { personId: 'a', amountOriginal: 400, amount: 400 },
        { personId: 'c', amountOriginal: 200, amount: 200 },
      ],
      amount: 600,
      amountOriginal: 600,
      currency: 'TWD',
      exchangeRate: 1,
      splits: { a: 200, b: 200, c: 200 },
      refunds: [],
    },
  ],
  [
    {
      id: 'p1',
      fromPersonId: 'b',
      toPersonId: 'a',
      amount: 500,
      occurredAt: at(27),
      createdAt: at(27),
    },
  ],
  'TWD',
)

async function load() {
  const data = await buildWorkbook({
    groupName: '東京五日遊',
    currency: 'TWD',
    report,
    settlement: { external: [{ fromId: 'c', toId: 'a', amount: 1200 }], internal: [] },
    balances: { a: 1200, b: 0, c: -1200 },
    nameOf: (id) => names[id],
    exportedBy: '小安',
    now: new Date(2026, 11, 28, 9, 30),
  })
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(data)
  return wb
}

describe('exportExcel', () => {
  it('欄位字母', () => {
    expect([1, 26, 27, 52].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ'])
  })

  it('檔名去掉不能用的字元', () => {
    expect(exportFileName('東京/五日遊?', new Date(2026, 0, 5))).toBe('東京五日遊_20260105.xlsx')
  })

  it('產生記帳、多人付款、結算建議、說明四個工作表', async () => {
    const wb = await load()
    expect(wb.worksheets.map((w) => w.name)).toEqual(['記帳', '多人付款', '結算建議', '說明'])
  })

  it('記帳：一筆一列，每人一欄 TRUE / FALSE，退款是負的、還款只勾收款人', async () => {
    const ws = (await load()).getWorksheet('記帳')!
    expect((ws.getRow(2).values as unknown[]).slice(1, 13)).toEqual([
      '日期',
      '項目',
      '類型',
      '分類',
      '原幣金額',
      '匯率',
      '金額（TWD）',
      '支付人',
      '小安',
      '小明',
      '阿凱',
      '每人平均',
    ])
    expect((ws.getRow(2).values as unknown[]).slice(14)).toEqual([
      '支付人',
      '代墊',
      '應付',
      '應收 / 應付',
      '合計',
    ])
    const row = (r: number) => (ws.getRow(r).values as unknown[]).slice(2, 12)
    expect(row(3)).toEqual([
      '機票',
      '帳款',
      '交通',
      undefined,
      undefined,
      3000,
      '小安',
      true,
      true,
      true,
    ])
    expect(row(4)).toEqual([
      '車票',
      '帳款',
      '交通',
      'JPY 3,000',
      0.2,
      600,
      '小明',
      true,
      true,
      false,
    ])
    expect(row(5)).toEqual([
      '車票・退款',
      '退款',
      '交通',
      'JPY -1,000',
      0.2,
      -200,
      '阿凱',
      true,
      true,
      false,
    ])
    expect(row(6)).toEqual([
      '小明 給 小安',
      '還款',
      '',
      undefined,
      undefined,
      500,
      '小明',
      true,
      false,
      false,
    ])
  })

  it('每人平均和右邊的合計都是公式', async () => {
    const ws = (await load()).getWorksheet('記帳')!
    expect((ws.getCell('L3').value as { formula: string }).formula).toBe(
      'IF(G3="","",IFERROR(G3/COUNTIF(I3:K3,TRUE),""))',
    )
    // 每人合計從 N 欄開始：支付人、代墊、應付、應收 / 應付、合計
    expect((ws.getCell('N3').value as { formula: string }).formula).toBe('I$2')
    expect((ws.getCell('O3').value as { formula: string }).formula).toBe(
      "SUMIF($H$3:$H$207,N3,$G$3:$G$207)+SUMIF('多人付款'!$C$3:$C$205,N3,'多人付款'!$D$3:$D$205)",
    )
    expect((ws.getCell('P4').value as { formula: string }).formula).toBe(
      'SUMIF(J$3:J$207,TRUE,$L$3:$L$207)',
    )
    expect(ws.getCell('N7').value).toBe('檢核列')
  })

  it('多人付款：支付人寫「多人付款」，每個付款人列在多人付款工作表', async () => {
    const wb = await load()
    const ws = wb.getWorksheet('記帳')!
    const row = [3, 4, 5, 6, 7].find((r) => ws.getCell(r, 2).value === '晚餐')!
    expect(ws.getCell(row, 8).value).toBe('多人付款')
    const ms = wb.getWorksheet('多人付款')!
    expect([ms.getCell(3, 2).value, ms.getCell(3, 3).value, ms.getCell(3, 4).value]).toEqual([
      '晚餐',
      '小安',
      400,
    ])
    expect([ms.getCell(4, 3).value, ms.getCell(4, 4).value]).toEqual(['阿凱', 200])
  })

  it('結算建議用 app 算出的數字', async () => {
    const ss = (await load()).getWorksheet('結算建議')!
    expect((ss.getRow(3).values as unknown[]).slice(1)).toEqual(['阿凱', '小安', 1200, ''])
  })
})
