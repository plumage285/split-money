import { useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  reportMismatch,
  reportTotals,
  rowNets,
  type Report,
  type ReportKind,
  type ReportRow,
} from '../domain/report'
import { formatDate, formatMoney, formatWithCode } from '../lib/format'
import Icon from './Icon'

/** 群組頁的報表分頁（SPEC 5.5.2）：一筆一列、每人一欄，方便瀏覽全局和對帳 */

type Mode = 'share' | 'net'
type KindFilter = 'all' | ReportKind

const number = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 })
const plain = (v: number) => (v < 0 ? '−' : '') + number.format(Math.abs(v))
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + number.format(Math.abs(v))
const tone = (v: number) => (v > 0 ? 'positive' : v < 0 ? 'negative' : 'zero')

const KIND_LABEL: Record<ReportKind, string> = {
  expense: '帳款',
  refund: '退款',
  repayment: '還款',
}

export default function GroupReport({
  groupId,
  report,
  currency,
  nameOf,
  onExport,
  exporting,
}: {
  groupId: string
  report: Report
  currency: string
  /** 畫面上的名字（自己顯示「你」） */
  nameOf: (personId: string) => string
  onExport: () => void
  exporting: boolean
}) {
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('share')
  const [kind, setKind] = useState<KindFilter>('all')
  const [person, setPerson] = useState('')
  const [query, setQuery] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  // 左右還有沒有看不到的欄位，給捲動按鈕和邊緣的漸層用
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  // 左右捲動時一次移動一整欄（像 Excel 的凍結窗格），欄位不會被固定的項目欄遮掉一半：
  // 捲動的對齊位置要讓出固定欄的寬度，寬度會隨內容和視窗改變，所以量出來設定
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const update = () => {
      const pinned = wrap.querySelector('thead .sticky-col.second')
      const date = wrap.querySelector<HTMLElement>('thead .sticky-col:not(.second)')
      if (!pinned) return
      // 日期欄寬度跟著內容，項目欄固定在它右邊
      wrap.style.setProperty('--date-w', `${date?.offsetWidth ?? 0}px`)
      const left = wrap.getBoundingClientRect().left + wrap.clientLeft
      const edge = Math.round(pinned.getBoundingClientRect().right - left)
      wrap.style.scrollPaddingLeft = `${edge}px`
      // 表格比框寬時，最後面留一段空白，最右邊的欄也能對齊到固定欄旁邊
      const spacer = wrap.querySelector<HTMLElement>('thead .report-spacer')
      const current = spacer?.offsetWidth ?? 0
      const overflowing = wrap.scrollWidth - current > wrap.clientWidth + 1
      wrap.style.setProperty('--spacer-w', overflowing ? `${edge}px` : '0px')
      updateEdges()
    }
    const updateEdges = () => {
      setCanLeft(wrap.scrollLeft > 1)
      setCanRight(wrap.scrollLeft + wrap.clientWidth < wrap.scrollWidth - 1)
    }
    // ResizeObserver 開始觀察時會先呼叫一次，不用在這裡直接呼叫
    const observer = new ResizeObserver(update)
    observer.observe(wrap)
    const table = wrap.querySelector('table')
    if (table) observer.observe(table)
    wrap.addEventListener('scroll', updateEdges, { passive: true })
    return () => {
      observer.disconnect()
      wrap.removeEventListener('scroll', updateEdges)
    }
  })

  /** 往左或往右移動一整欄 */
  const scrollColumn = (direction: 1 | -1) => {
    const wrap = wrapRef.current
    if (!wrap) return
    const pad = parseFloat(wrap.style.scrollPaddingLeft) || 0
    const current = wrap.scrollLeft + pad
    const starts = [
      ...wrap.querySelectorAll<HTMLElement>('thead th:not(.sticky-col):not(.report-spacer)'),
    ].map((th) => th.offsetLeft)
    const target =
      direction > 0
        ? starts.find((x) => x > current + 1)
        : [...starts].reverse().find((x) => x < current - 1)
    wrap.scrollTo({
      left: target === undefined ? (direction > 0 ? wrap.scrollWidth : 0) : target - pad,
      behavior: 'smooth',
    })
  }

  const people = report.personIds
  const title = (row: ReportRow) =>
    row.kind === 'repayment'
      ? `${nameOf(row.payerId)} 給 ${nameOf(row.toId!)}`
      : row.kind === 'refund'
        ? `${row.title}・退款`
        : (row.title ?? '')

  const q = query.trim().toLowerCase()
  const rows = report.rows.filter(
    (r) =>
      (kind === 'all' || r.kind === kind) &&
      (!person || r.payerId === person || person in r.shares) &&
      (!q || title(r).toLowerCase().includes(q)),
  )
  const filtered = rows.length !== report.rows.length
  const totals = filtered ? reportTotals(rows, people) : report.totals
  const mismatch = reportMismatch(report.totals)
  const count = (k: ReportKind) => report.rows.filter((r) => r.kind === k).length

  const open = (row: ReportRow) => {
    const path =
      row.kind === 'expense'
        ? `expenses/${row.id}`
        : row.kind === 'refund'
          ? `refunds/${row.id}`
          : `repayments/${row.id}`
    navigate(`/groups/${groupId}/${path}`)
  }

  if (report.rows.length === 0) {
    return <p className="empty">新增帳款後，這裡會像試算表一樣列出所有紀錄和每個人的數字。</p>
  }

  const kinds: { key: KindFilter; label: string }[] = [
    { key: 'all', label: `全部 ${report.rows.length}` },
    { key: 'expense', label: `帳款 ${count('expense')}` },
    { key: 'refund', label: `退款 ${count('refund')}` },
    { key: 'repayment', label: `還款 ${count('repayment')}` },
  ]
  const activeFilters = (kind !== 'all' ? 1 : 0) + (person ? 1 : 0) + (q ? 1 : 0)

  const footRow = (label: string, values: Record<string, number>, colored: boolean, total = '') => (
    <tr>
      <td className="desktop-cell sticky-col" />
      <td className="sticky-col second">{label}</td>
      <td className="desktop-cell" />
      <td className="desktop-cell" />
      <td className="num">{total}</td>
      {people.map((id) => (
        <td key={id} className={`num ${colored ? tone(values[id]) : ''}`}>
          {colored ? signed(values[id]) : plain(values[id])}
        </td>
      ))}
      <td className="report-spacer" aria-hidden="true" />
    </tr>
  )

  return (
    <div className="report">
      <div className="report-toolbar">
        <div className="segmented compact" role="tablist" aria-label="每格顯示">
          <button
            role="tab"
            aria-selected={mode === 'share'}
            className={mode === 'share' ? 'active' : ''}
            onClick={() => setMode('share')}
          >
            每人分攤
          </button>
          <button
            role="tab"
            aria-selected={mode === 'net'}
            className={mode === 'net' ? 'active' : ''}
            onClick={() => setMode('net')}
          >
            淨額變化
          </button>
        </div>
        <span className="grow" />
        {(canLeft || canRight) && (
          <span className="report-scroll-buttons desktop-only">
            <button
              className="icon-button"
              aria-label="往左一欄"
              disabled={!canLeft}
              onClick={() => scrollColumn(-1)}
            >
              <Icon name="back" size={20} />
            </button>
            <button
              className="icon-button"
              aria-label="往右一欄"
              disabled={!canRight}
              onClick={() => scrollColumn(1)}
            >
              <Icon name="chev" size={20} stroke={2} />
            </button>
          </span>
        )}
        <button
          className={`icon-button report-filter-toggle mobile-only ${activeFilters ? 'on' : ''}`}
          aria-label="篩選"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <Icon name="filter" size={20} />
          {activeFilters > 0 && <span className="badge-dot" />}
        </button>
        <button
          className="button small outline mobile-only"
          disabled={exporting}
          onClick={onExport}
        >
          <Icon name="download" size={18} stroke={1.8} />
          匯出
        </button>
      </div>

      <div className={`report-filters ${filtersOpen ? 'open' : ''}`}>
        {kinds.map((k) => (
          <button
            key={k.key}
            className={`report-chip ${kind === k.key ? 'active' : ''}`}
            onClick={() => setKind(k.key)}
          >
            {k.label}
          </button>
        ))}
        <select
          className="report-chip select"
          value={person}
          onChange={(e) => setPerson(e.target.value)}
          aria-label="只看"
        >
          <option value="">只看：所有人</option>
          {people.map((id) => (
            <option key={id} value={id}>
              只看：{nameOf(id)}
            </option>
          ))}
        </select>
        <label className="report-chip search">
          <Icon name="search" size={16} stroke={2} />
          <input placeholder="搜尋項目" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      <div className={`report-table-box ${canRight ? 'more-right' : ''}`}>
        <div className="report-table-wrap" ref={wrapRef}>
          <table className={`report-table ${mode}`}>
            <thead>
              <tr>
                <th className="desktop-cell sticky-col">日期</th>
                <th className="sticky-col second">項目</th>
                <th className="desktop-cell">付款人</th>
                <th className="desktop-cell num">原幣</th>
                <th className="num">{currency}</th>
                {people.map((id) => (
                  <th key={id} className="num person">
                    {nameOf(id)}
                  </th>
                ))}
                <th className="report-spacer" aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6 + people.length} className="empty-row sticky-col second">
                    沒有符合篩選的紀錄。
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const nets = mode === 'net' ? rowNets(row, people) : null
                return (
                  <tr
                    key={`${row.kind}:${row.id}`}
                    className={`row-${row.kind}`}
                    tabIndex={0}
                    onClick={() => open(row)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') open(row)
                    }}
                  >
                    <td className="desktop-cell sticky-col muted">{formatDate(row.occurredAt)}</td>
                    <td className="sticky-col second title-cell">
                      <span className="title-line">
                        <span className="ellipsis">{title(row)}</span>
                        {row.kind !== 'expense' && (
                          <span className={`tag ${row.kind}`}>{KIND_LABEL[row.kind]}</span>
                        )}
                      </span>
                      <span className="hint mobile-only">
                        {formatDate(row.occurredAt)}・{nameOf(row.payerId)} 付
                      </span>
                    </td>
                    <td className="desktop-cell">{nameOf(row.payerId)}</td>
                    <td className="desktop-cell num muted">
                      {row.original
                        ? formatWithCode(row.original.amount, row.original.currency)
                        : ''}
                    </td>
                    <td className="num strong">{plain(row.amount)}</td>
                    {people.map((id) => {
                      if (nets) {
                        const v = nets[id]
                        return (
                          <td key={id} className={`num ${tone(v)}`}>
                            {v === 0 ? '0' : signed(v)}
                          </td>
                        )
                      }
                      const share = row.shares[id]
                      const payer = id === row.payerId && row.kind === 'expense'
                      return (
                        <td key={id} className={`num ${payer ? 'strong' : ''}`}>
                          {share === undefined ? <span className="dash">—</span> : plain(share)}
                        </td>
                      )
                    })}
                    <td className="report-spacer" aria-hidden="true" />
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              {mode === 'share' ? (
                <>
                  {footRow('代墊合計', totals.paid, false, plain(totals.total))}
                  {footRow('分攤合計', totals.owed, false, plain(totals.total))}
                  {footRow('淨額', totals.net, true)}
                </>
              ) : (
                footRow('淨額', totals.net, true, plain(totals.total))
              )}
            </tfoot>
          </table>
        </div>
      </div>

      <div className="report-summary mobile-only">
        <div className="report-summary-row head">
          <span>每人合計{filtered && '（篩選中）'}</span>
          <span>代墊</span>
          <span>分攤</span>
          <span>淨額</span>
        </div>
        {people.map((id) => (
          <div key={id} className="report-summary-row">
            <span>{nameOf(id)}</span>
            <span>{plain(totals.paid[id])}</span>
            <span>{plain(totals.owed[id])}</span>
            <span className={tone(totals.net[id])}>{signed(totals.net[id])}</span>
          </div>
        ))}
      </div>

      {filtered ? (
        <p className="hint">篩選中：合計只加總看得到的列，清除篩選才會檢核。</p>
      ) : mismatch === 0 ? (
        <div className="report-check ok">
          <Icon name="check" size={16} stroke={2.4} />
          <span>
            檢核通過：代墊合計 {formatMoney(report.totals.total, currency)} ＝ 分攤合計{' '}
            {formatMoney(report.totals.total, currency)}，所有人淨額加起來是 0
          </span>
        </div>
      ) : (
        <div className="report-check bad">
          <span>
            檢核不符：代墊合計和分攤合計差了 {formatMoney(mismatch, currency)}
            ，可能有紀錄還在同步中。
          </span>
        </div>
      )}
      <p className="hint">
        {mode === 'share'
          ? '代墊合計是每個人付出去的錢，分攤合計是自己該出的錢，淨額＝代墊 − 分攤。'
          : '每格是這筆紀錄讓這個人的淨額變多少，每一列加起來是 0，淨額是每一欄的加總。'}
        點任一列可以打開那筆紀錄編輯。
      </p>
    </div>
  )
}
