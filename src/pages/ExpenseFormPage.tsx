import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import Avatar from '../components/Avatar'
import PersonSelect from '../components/PersonSelect'
import {
  useExpense,
  useGroup,
  useGroupMembers,
  useMyPersonId,
  type ExpenseView,
  type MemberView,
} from '../data/hooks'
import { deleteExpense, saveExpense } from '../data/ledgerMutations'
import { convertAmount, splitEvenly } from '../domain/settlement'
import { allocatePayers, mainPayer } from '../domain/payers'
import { rateBetween, useRates } from '../data/rates'
import type { GroupRow } from '../data/db'
import { CATEGORIES } from '../lib/categories'
import { groupPattern, groupStyle } from '../lib/groupTheme'
import { GroupPatternMark } from '../components/Icon'
import { CURRENCIES } from '../lib/currencies'
import { receiptErrorMessage, receiptItems, ReceiptScanError, scanReceipt } from '../lib/receipt'
import { ItemList, ItemSheet, SplitModeMenu, type SplitMode } from '../components/ExpenseItems'
import {
  customRemaining,
  itemsDiff,
  itemsTotal,
  sharesFromOriginal,
  splitByItems,
  type DiffMode,
  MAX_ITEMS,
  type ExpenseItem,
  type SplitDetail,
} from '../domain/itemSplit'

type FormItem = ExpenseItem & { fromReceipt?: boolean }
import {
  currencySymbol,
  formatDate,
  formatMoney,
  fromLocalInput,
  originalMoney,
  toLocalInput,
} from '../lib/format'

/** 新增 / 編輯帳款（SPEC 5.6） */
export default function ExpenseFormPage() {
  const { groupId, expenseId } = useParams()
  const group = useGroup(groupId)
  const members = useGroupMembers(groupId)
  const me = useMyPersonId()
  const expense = useExpense(expenseId)

  if (!group || !members || !me || (expenseId && expense === undefined)) return null
  if (expenseId && !expense) return <p className="empty">找不到這筆帳款。</p>

  // 資料都載入後才建立表單，初始值才會正確
  return <ExpenseForm group={group} members={members} me={me} expense={expense ?? null} />
}

function ExpenseForm({
  group,
  members,
  me,
  expense,
}: {
  group: GroupRow
  members: MemberView[]
  me: string
  expense: ExpenseView | null
}) {
  const navigate = useNavigate()
  const readOnly = Boolean(group.archivedAt)
  const memberIds = members.map((m) => m.id)

  const [title, setTitle] = useState(expense?.title ?? '')
  const rates = useRates()
  const [currency, setCurrency] = useState(expense?.currency ?? group.currency)
  const [amountText, setAmountText] = useState(expense ? String(expense.amountOriginal) : '')
  const [rateText, setRateText] = useState(expense ? String(expense.exchangeRate) : '1')
  const [category, setCategory] = useState(expense?.category ?? 'other')
  const [payer, setPayer] = useState(expense?.payerPersonId ?? me)
  // 多人付款（SPEC 5.6.2）：null 是單人付款；每列是付款人和他付的原幣金額
  const [payerRows, setPayerRows] = useState<PayerRow[] | null>(() =>
    expense?.payers && expense.payers.length > 1
      ? expense.payers.map((p) => ({ personId: p.personId, text: String(p.amountOriginal) }))
      : null,
  )
  // 開啟多人付款時還沒填總金額：總金額跟著每人金額加總
  const [autoTotal, setAutoTotal] = useState(false)
  // 分攤方式（SPEC 5.6.3）：均分、每人自訂金額、依品項分攤
  const detail = expense?.splitDetail ?? null
  const [splitMode, setSplitMode] = useState<SplitMode>(detail?.mode ?? 'equal')
  // 均分時是分攤的人；依品項分攤時是一起分「大家分」品項的人。預設全員（SPEC 5.6）
  const [participants, setParticipants] = useState<string[]>(() =>
    detail?.mode === 'items'
      ? detail.shared
      : expense && !detail
        ? Object.keys(expense.splits)
        : memberIds,
  )
  const [customTexts, setCustomTexts] = useState<Record<string, string>>(() =>
    detail?.mode === 'custom'
      ? Object.fromEntries(Object.entries(detail.amounts).map(([id, n]) => [id, String(n)]))
      : {},
  )
  // fromReceipt：之前掃描或已經存過的品項，再掃描一次時換成新的結果；在這頁自己新增的保留（SPEC 11.1）
  const [items, setItems] = useState<FormItem[]>(
    () => expense?.items?.map((i) => ({ ...i, fromReceipt: true })) ?? [],
  )
  // 差額怎麼分：沒選過時，有掃描收據預設依比例，自己列品項預設大家分
  const [diffChoice, setDiffChoice] = useState<DiffMode | null>(
    detail?.mode === 'items' ? detail.diff : null,
  )
  const [itemsFromReceipt, setItemsFromReceipt] = useState(false)
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  // 刪掉的品項在下方顯示幾秒「已刪除 牛乳・復原」
  const [deleted, setDeleted] = useState<{ item: FormItem; index: number } | null>(null)
  useEffect(() => {
    if (!deleted) return
    const t = setTimeout(() => setDeleted(null), 5000)
    return () => clearTimeout(t)
  }, [deleted])
  const removeItem = (index: number) => {
    setDeleted({ item: items[index], index })
    setItems(items.filter((_, i) => i !== index))
    setScanned((s) => ({ ...s, items: false }))
  }
  const undoDelete = () => {
    if (!deleted) return
    const next = [...items]
    next.splice(Math.min(deleted.index, next.length), 0, deleted.item)
    setItems(next)
    setDeleted(null)
  }
  const [occurredAt, setOccurredAt] = useState(() =>
    toLocalInput(expense?.occurredAt ?? new Date().toISOString()),
  )
  const [note, setNote] = useState(expense?.note ?? '')
  const [saving, setSaving] = useState(false)
  // 收據辨識（SPEC 11.1）
  const online = useOnline()
  const photoInput = useRef<HTMLInputElement>(null)
  const [scanning, setScanning] = useState<{ preview: string; controller: AbortController } | null>(
    null,
  )
  const [scanNote, setScanNote] = useState<ScanNote | null>(null)
  const [scanned, setScanned] = useState({ amount: false, title: false, items: false })

  const foreign = currency !== group.currency
  const suggestedRate = rateBetween(rates, currency, group.currency)
  const multi = payerRows !== null
  const payerSum = round2((payerRows ?? []).reduce((sum, r) => sum + (Number(r.text) || 0), 0))
  const customAmounts = Object.fromEntries(
    Object.entries(customTexts)
      .map(([id, t]) => [id, Number(t)] as const)
      .filter(([id, n]) => n > 0 && memberIds.includes(id)),
  )
  const customSum = round2(Object.values(customAmounts).reduce((a, b) => a + b, 0))
  // 總金額沒填時：多人付款跟著付款人加總，有品項跟著品項加總，自訂金額跟著每人加總（SPEC 5.6.2、5.6.3）
  const typed = Number(amountText)
  const autoSource =
    multi && autoTotal
      ? 'payers'
      : typed > 0
        ? null
        : items.length > 0
          ? 'items'
          : splitMode === 'custom' && customSum > 0
            ? 'custom'
            : null
  const original =
    autoSource === 'payers'
      ? payerSum
      : autoSource === 'items'
        ? itemsTotal(items)
        : autoSource === 'custom'
          ? customSum
          : typed
  const rate = foreign ? Number(rateText) : 1
  const validInput = original > 0 && original < 1e12 && rate > 0
  // 外幣換算成結算幣別，四捨五入到整數（SPEC 6.1）
  const amount = validInput ? convertAmount(original, rate) : 0
  const validAmount = amount > 0

  const changeCurrency = (next: string) => {
    setCurrency(next)
    const r = rateBetween(rates, next, group.currency)
    setRateText(next === group.currency ? '1' : r ? String(r) : '')
  }
  // 多人付款：每人金額都大於 0，加起來等於總金額；付最多的人當主要付款人（SPEC 5.6.2）
  const payerDiff = multi ? round2(original - payerSum) : 0
  const payersValid =
    !multi || ((payerRows ?? []).every((r) => Number(r.text) > 0) && payerDiff === 0)
  const payers =
    multi && validAmount && payersValid
      ? allocatePayers(
          amount,
          payerRows!.map((r) => ({ personId: r.personId, amountOriginal: Number(r.text) })),
          memberIds,
        )
      : null
  const mainPayerId = payers ? mainPayer(payers, memberIds) : multi ? payerRows![0].personId : payer

  // 依加入群組的順序分攤，餘數優先給付款人（SPEC 6.2）
  const ordered = memberIds.filter((id) => participants.includes(id))
  const diffMode: DiffMode = diffChoice ?? (itemsFromReceipt ? 'proportional' : 'shared')
  const diff = items.length > 0 && original > 0 ? itemsDiff(items, original) : 0
  const itemSplit =
    splitMode === 'items' ? splitByItems(items, original, ordered, diffMode, memberIds) : null
  const customLeft = splitMode === 'custom' ? customRemaining(customAmounts, original) : 0
  const splitsValid =
    splitMode === 'equal'
      ? ordered.length > 0
      : splitMode === 'custom'
        ? customSum > 0 && customLeft === 0
        : Boolean(itemSplit?.ok)
  const splits: Record<string, number> =
    !validAmount || !splitsValid
      ? {}
      : splitMode === 'equal'
        ? splitEvenly(amount, ordered, mainPayerId)
        : splitMode === 'custom'
          ? sharesFromOriginal(amount, customAmounts, memberIds)
          : itemSplit?.ok
            ? sharesFromOriginal(
                amount,
                Object.fromEntries(
                  Object.entries(itemSplit.people).map(([id, p]) => [id, p.total]),
                ),
                memberIds,
              )
            : {}
  const splitDetail: SplitDetail | null =
    splitMode === 'custom'
      ? { mode: 'custom', amounts: customAmounts }
      : splitMode === 'items'
        ? { mode: 'items', shared: ordered, diff: diffMode }
        : null
  const itemProblem =
    splitMode !== 'items' || !itemSplit || itemSplit.ok
      ? null
      : itemSplit.reason === 'no_items'
        ? '至少要有一個品項'
        : itemSplit.reason === 'no_shared'
          ? '有「大家分」的品項或差額，至少要勾選一個人'
          : '每個品項的金額都要大於 0'

  const openMulti = () => {
    const next = memberIds.find((id) => id !== payer)
    if (!next) return
    setAutoTotal(!(Number(amountText) > 0))
    setPayerRows([
      { personId: payer, text: '' },
      { personId: next, text: '' },
    ])
  }
  const addPayer = () => {
    const used = new Set(payerRows!.map((r) => r.personId))
    const next = memberIds.find((id) => !used.has(id))
    if (next) setPayerRows([...payerRows!, { personId: next, text: '' }])
  }
  const updatePayer = (index: number, change: Partial<PayerRow>) =>
    setPayerRows(payerRows!.map((r, i) => (i === index ? { ...r, ...change } : r)))
  // 移除到只剩一人就回到單人付款，留下的人就是付款人
  const removePayer = (index: number) => {
    const rest = payerRows!.filter((_, i) => i !== index)
    if (rest.length > 1) {
      setPayerRows(rest)
      return
    }
    if (autoTotal) setAmountText(String(original || ''))
    setPayer(rest[0].personId)
    setPayerRows(null)
  }

  // 已經退了的錢不能比帳款金額多（SPEC 5.6.1）
  const refunded = expense?.refunded ?? 0
  const belowRefunded = validAmount && amount < refunded
  const canSave =
    !readOnly &&
    title.trim() &&
    validAmount &&
    payersValid &&
    !belowRefunded &&
    splitsValid &&
    Object.keys(splits).length > 0 &&
    !saving

  const toggle = (id: string) =>
    setParticipants((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const save = async () => {
    setSaving(true)
    await saveExpense({
      id: expense?.id,
      groupId: group.id,
      title,
      category,
      amountOriginal: original,
      currency,
      exchangeRate: rate,
      amount,
      payerPersonId: mainPayerId,
      payers,
      occurredAt: fromLocalInput(occurredAt),
      note,
      splits,
      items,
      splitDetail,
    })
    navigate(`/groups/${group.id}`, { replace: true })
  }

  const scan = async (file: File) => {
    const controller = new AbortController()
    const preview = URL.createObjectURL(file)
    setScanning({ preview, controller })
    setScanNote(null)
    try {
      const r = await scanReceipt(file, controller.signal)
      if (controller.signal.aborted) return
      if (multi && autoTotal) setAutoTotal(false)
      setAmountText(sanitizeAmount(String(r.total)))
      if (r.merchant) setTitle(r.merchant)
      // 明細換掉上一張收據的品項，接在自己新增的品項後面（SPEC 11.1「讀取明細」）
      const kept = items.filter((i) => !i.fromReceipt)
      const added = receiptItems(r.items)
        .slice(0, Math.max(0, MAX_ITEMS - kept.length))
        .map((i) => ({ ...i, fromReceipt: true }))
      setItems([...kept, ...added])
      if (added.length > 0) setItemsFromReceipt(true)
      setScanned({ amount: true, title: Boolean(r.merchant), items: added.length > 0 })
      const filled =
        added.length > 0
          ? `已從收據填入金額${r.merchant ? '、店名' : ''}和 ${added.length} 個品項，請確認後再儲存`
          : r.merchant
            ? '已從收據填入金額和店名，請確認後再儲存'
            : '已從收據填入金額，請確認後再儲存'
      // 剩 5 次以下才提醒還能掃描幾次
      const left =
        r.remaining !== null && r.remaining <= 5
          ? `今天還能掃描 ${r.remaining} 次`
          : added.length > 0
            ? '品項列在下面，讀錯了可以點進去改'
            : undefined
      setScanNote(
        r.currency && r.currency !== currency
          ? {
              kind: 'warn',
              text: `收據上的幣別好像是 ${r.currency}，表單是 ${currency}，請確認幣別`,
              sub: '金額照收據填入，幣別不會自動換',
            }
          : { kind: 'ok', text: filled, sub: left },
      )
    } catch (e) {
      if (controller.signal.aborted) return
      setScanNote(
        receiptErrorMessage(e instanceof ReceiptScanError ? e : new ReceiptScanError('failed')),
      )
    } finally {
      URL.revokeObjectURL(preview)
      setScanning((s) => (s?.controller === controller ? null : s))
    }
  }

  const remove = async () => {
    if (!expense || !confirm(`確定要刪除「${expense.title}」嗎？`)) return
    await deleteExpense(expense.id)
    navigate(`/groups/${group.id}`, { replace: true })
  }

  return (
    <section className="narrow expense-form" style={groupStyle(group.color)}>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          <Icon name="back" size={24} />
        </button>
        <h1 className="grow">{expense ? '編輯帳款' : '新增帳款'}</h1>
      </header>

      {readOnly && <p className="notice">群組已封存，只能查看。</p>}

      <fieldset disabled={readOnly} className="plain">
        {/* 電腦版：左邊填資料、右邊品項；手機版照原本的順序排（SPEC 5.6.4） */}
        <div className="expense-grid">
          <div className="expense-main">
            <div className="amount-block">
              <GroupPatternMark icon={groupPattern(group.pattern).icon} />
              <div className="amount-block-head">
                <select
                  className="currency-pill"
                  value={currency}
                  aria-label="幣別"
                  onChange={(e) => changeCurrency(e.target.value)}
                >
                  {currencyOptions(group.currency, currency).map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
                <span className="grow">
                  {autoSource === 'payers'
                    ? '金額・各付款人加總'
                    : autoSource === 'items'
                      ? '金額・品項加總'
                      : autoSource === 'custom'
                        ? '金額・每人加總'
                        : '金額'}
                </span>
                {!readOnly && (
                  <button
                    type="button"
                    className="scan-button"
                    disabled={!online || Boolean(scanning)}
                    onClick={() => photoInput.current?.click()}
                  >
                    <Icon name="camera" size={16} />
                    掃描收據
                  </button>
                )}
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void scan(file)
                  }}
                />
              </div>
              <label className="amount-block-input">
                <span>{currencySymbol(currency)}</span>
                <input
                  inputMode="decimal"
                  value={multi && autoTotal ? (payerSum ? String(payerSum) : '') : amountText}
                  readOnly={multi && autoTotal}
                  placeholder={autoSource && original > 0 ? String(original) : '0'}
                  aria-label="金額"
                  className={scanned.amount ? 'scanned' : undefined}
                  onChange={(e) => {
                    setAmountText(sanitizeAmount(e.target.value))
                    setScanned((s) => ({ ...s, amount: false }))
                  }}
                />
              </label>
              {foreign && validAmount && (
                <span className="amount-block-sub">
                  1 {currency} = {rate} {group.currency}・換算 {formatMoney(amount, group.currency)}
                </span>
              )}
              {refunded > 0 && (
                <span className="amount-block-sub">原本付的金額不用改，退款另外記在下方</span>
              )}
            </div>
            {!online && !scanNote && !readOnly && (
              <p className="scan-hint">沒有網路時不能掃描收據，可以先手動輸入</p>
            )}
            {scanNote && (
              <div className={`scan-note ${scanNote.kind}`} role="status">
                <Icon
                  name={
                    scanNote.kind === 'ok'
                      ? 'check'
                      : scanNote.kind === 'info'
                        ? 'refresh'
                        : 'alert'
                  }
                  size={18}
                />
                <span>
                  {scanNote.text}
                  {scanNote.sub && <small>{scanNote.sub}</small>}
                </span>
                <button type="button" aria-label="關閉" onClick={() => setScanNote(null)}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}
            {belowRefunded && (
              <p className="notice">
                已經退了 {formatMoney(refunded, group.currency)}，金額不能比這個少。
              </p>
            )}
            {foreign && (
              <div className="rate-box">
                <label className="rate-row">
                  <span>1 {currency} =</span>
                  <input
                    className="input rate-input"
                    inputMode="decimal"
                    value={rateText}
                    aria-label="匯率"
                    onChange={(e) => setRateText(e.target.value.replace(/[^\d.]/g, ''))}
                  />
                  <span>{group.currency}</span>
                </label>
                {suggestedRate ? (
                  <p className="hint">
                    {rates?.date} 的匯率是 {suggestedRate}
                    {Number(rateText) !== suggestedRate && (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => setRateText(String(suggestedRate))}
                        >
                          使用這個匯率
                        </button>
                      </>
                    )}
                    <br />
                    可以改成信用卡帳單上的實際匯率。匯率資料來源：ExchangeRate-API
                  </p>
                ) : (
                  <p className="hint">目前沒有 {currency} 的匯率資料，請手動輸入。</p>
                )}
              </div>
            )}
            <label className="field">
              <span>標題</span>
              <input
                className={`input ${scanned.title ? 'scanned' : ''}`}
                value={title}
                maxLength={100}
                placeholder="例如：晚餐"
                onChange={(e) => {
                  setTitle(e.target.value)
                  setScanned((s) => ({ ...s, title: false }))
                }}
              />
            </label>

            <div className="field">
              <span>分類</span>
              <div className="category-grid">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={category === c.key}
                    className={`category-option ${category === c.key ? 'selected' : ''}`}
                    onClick={() => setCategory(c.key)}
                  >
                    <Icon name={c.icon} size={20} />
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            {payerRows ? (
              <div className="field">
                <span>誰付的錢</span>
                <ul className="payer-list">
                  {payerRows.map((row, i) => {
                    const others = new Set(
                      payerRows.map((r) => r.personId).filter((_, j) => j !== i),
                    )
                    const showFill = !autoTotal && !(Number(row.text) > 0) && payerDiff > 0
                    return (
                      <li key={i} className="payer-row">
                        <PersonPicker
                          label={`付款人 ${i + 1}`}
                          value={row.personId}
                          onChange={(id) => updatePayer(i, { personId: id })}
                          members={members.filter((m) => !others.has(m.id))}
                          me={me}
                        />
                        <label className="payer-amount">
                          <span>{currencySymbol(currency)}</span>
                          <input
                            inputMode="decimal"
                            value={row.text}
                            placeholder="金額"
                            aria-label={`付款人 ${i + 1} 的金額`}
                            onChange={(e) =>
                              updatePayer(i, { text: sanitizeAmount(e.target.value) })
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="icon-button payer-remove"
                          aria-label="移除付款人"
                          onClick={() => removePayer(i)}
                        >
                          <Icon name="close" size={18} />
                        </button>
                        {showFill && (
                          <button
                            type="button"
                            className="chip-button payer-fill"
                            onClick={() => updatePayer(i, { text: String(payerDiff) })}
                          >
                            填入剩下的
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
                {payerRows.length < memberIds.length && (
                  <button type="button" className="add-link" onClick={addPayer}>
                    <Icon name="plus" size={18} />
                    新增付款人
                  </button>
                )}
                {original > 0 && (
                  <p className={`payer-status ${payerDiff === 0 ? 'ok' : 'short'}`}>
                    {payerDiff === 0 && <Icon name="check" size={16} />}
                    {payerDiff === 0
                      ? `加起來 ${money(original, currency)}，跟總金額一樣`
                      : `${payerDiff > 0 ? '還差' : '多了'} ${money(Math.abs(payerDiff), currency)}，加起來要等於總金額 ${money(original, currency)}`}
                  </p>
                )}
              </div>
            ) : (
              <div className="field">
                <PersonSelect
                  label="誰付的錢"
                  value={payer}
                  onChange={setPayer}
                  members={members}
                  me={me}
                />
                {memberIds.length > 1 && (
                  <button type="button" className="add-link" onClick={openMulti}>
                    <Icon name="plus" size={18} />
                    還有其他付款人？
                  </button>
                )}
              </div>
            )}

            <div className="field">
              <span className="field-row">
                分攤的人
                <span className="split-head-tools">
                  {splitMode !== 'custom' && (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() =>
                        setParticipants(participants.length === memberIds.length ? [] : memberIds)
                      }
                    >
                      {participants.length === memberIds.length ? '全部取消' : '全選'}
                    </button>
                  )}
                  <SplitModeMenu
                    value={splitMode}
                    onChange={setSplitMode}
                    equalLabel={`均分 ${ordered.length} 人`}
                    itemCount={items.length}
                  />
                </span>
              </span>
              {splitMode === 'equal' && (
                <p className="hint">付款人不一定要分攤，例如幫朋友代墊時，只勾選實際使用的人。</p>
              )}
              {splitMode === 'equal' && (
                <ul className="split-list">
                  {members.map((m) => {
                    const checked = participants.includes(m.id)
                    return (
                      <li key={m.id}>
                        <label className={`split-row ${checked ? 'checked' : ''}`}>
                          <input type="checkbox" checked={checked} onChange={() => toggle(m.id)} />
                          <Avatar name={m.displayName} url={m.avatarUrl} size={28} />
                          <span className="grow">{m.displayName}</span>
                          <span className="amount">
                            {checked && splits[m.id] !== undefined
                              ? formatMoney(splits[m.id], group.currency)
                              : ''}
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
              {splitMode === 'custom' && (
                <>
                  <ul className="split-list">
                    {members.map((m) => {
                      const text = customTexts[m.id] ?? ''
                      return (
                        <li key={m.id} className="custom-row">
                          <Avatar name={m.displayName} url={m.avatarUrl} size={28} />
                          <span className="grow">{m.displayName}</span>
                          {!(Number(text) > 0) && customLeft > 0 && (
                            <button
                              type="button"
                              className="chip-button"
                              onClick={() =>
                                setCustomTexts({ ...customTexts, [m.id]: String(customLeft) })
                              }
                            >
                              填入剩下的
                            </button>
                          )}
                          <label className="payer-amount">
                            <span>{currencySymbol(currency)}</span>
                            <input
                              inputMode="decimal"
                              value={text}
                              placeholder="0"
                              aria-label={`${m.displayName} 的金額`}
                              onChange={(e) =>
                                setCustomTexts({
                                  ...customTexts,
                                  [m.id]: sanitizeAmount(e.target.value),
                                })
                              }
                            />
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                  {original > 0 && (
                    <p className={`payer-status ${customLeft === 0 ? 'ok' : 'short'}`}>
                      {customLeft === 0 && <Icon name="check" size={16} />}
                      {customLeft === 0
                        ? `加起來 ${money(original, currency)}，跟總金額一樣`
                        : `${customLeft > 0 ? '還差' : '多了'} ${money(Math.abs(customLeft), currency)}，加起來要等於總金額 ${money(original, currency)}`}
                    </p>
                  )}
                  <p className="hint">沒填金額的人不分攤。</p>
                </>
              )}
              {splitMode === 'items' && (
                <>
                  <ul className="split-list">
                    {members.map((m) => {
                      const checked = participants.includes(m.id)
                      const p = itemSplit?.ok ? itemSplit.people[m.id] : undefined
                      // 組成取整數時，差額用總額減掉前兩項，加起來才會跟右邊一樣
                      const whole = WHOLE_CURRENCIES.has(currency)
                      const r = (n: number) => (whole ? Math.round(n) : n)
                      const shownDiff = p
                        ? round2(
                            r(foreign ? p.total : (splits[m.id] ?? p.total)) -
                              r(p.own) -
                              r(p.shared),
                          )
                        : 0
                      const parts = p
                        ? [
                            p.own > 0 && `個人 ${shownMoney(p.own, currency)}`,
                            p.shared > 0 && `大家分 ${shownMoney(p.shared, currency)}`,
                            Math.abs(p.diff) >= 0.005 &&
                              `差額 ${originalMoney(shownDiff, currency)}`,
                          ].filter(Boolean)
                        : []
                      return (
                        <li key={m.id}>
                          <label className={`split-row ${checked || p ? 'checked' : ''}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              aria-label={`${m.displayName} 一起分大家分的品項`}
                              onChange={() => toggle(m.id)}
                            />
                            <Avatar name={m.displayName} url={m.avatarUrl} size={28} />
                            <span className="grow">
                              {m.displayName}
                              {parts.length > 0 && (
                                <span className="hint block">{parts.join('・')}</span>
                              )}
                            </span>
                            <span className="amount split-amount">
                              {splits[m.id] !== undefined &&
                                formatMoney(splits[m.id], group.currency)}
                              {p && foreign && (
                                <span className="hint block">{shownMoney(p.total, currency)}</span>
                              )}
                            </span>
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                  <p className="hint">
                    勾選的人一起分「大家分」的品項；金額是品項算出來的，不能直接改。
                  </p>
                </>
              )}
            </div>

            <label className="field expense-late">
              <span>日期</span>
              <input
                className="input"
                type="datetime-local"
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
              />
            </label>

            <label className="field expense-late">
              <span>備註</span>
              <textarea
                className="input"
                rows={Math.min(10, Math.max(3, note.split('\n').length + 1))}
                maxLength={500}
                placeholder="選填，例如：含 10% 服務費"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          <div className="field expense-side">
            <span className="field-row">
              品項
              <span className="hint">
                {splitMode === 'items'
                  ? '點品項選要分給誰'
                  : items.length > 0
                    ? `${items.length} 項・加總 ${money(itemsTotal(items), currency)}`
                    : '選填'}
              </span>
            </span>
            <ItemList
              items={items}
              diff={diff}
              diffNote={itemsFromReceipt ? '稅、折扣或服務費' : '沒有列出來的部分'}
              diffMode={diffMode}
              onDiffMode={setDiffChoice}
              assign={splitMode === 'items'}
              members={members}
              me={me}
              currency={currency}
              scanned={scanned.items}
              onEdit={setEditing}
              onDelete={removeItem}
              onAdd={() => setEditing('new')}
            />
            {itemProblem && <p className="payer-status short">{itemProblem}</p>}
            {splitMode === 'items' && items.length > 0 && original > 0 && !itemProblem && (
              <p className="payer-status ok">
                <Icon name="check" size={16} />
                加起來 {money(original, currency)}，跟總金額一樣
              </p>
            )}
            {splitMode !== 'items' && items.length === 0 && (
              <p className="hint">
                列出買了什麼；分攤方式選「依品項分攤」可以把個人物品分給特定的人。
              </p>
            )}
          </div>
        </div>
      </fieldset>

      {expense && <RefundSection group={group} expense={expense} members={members} me={me} />}

      {!readOnly && (
        <div className="expense-actions">
          <button className="button primary" disabled={!canSave} onClick={save}>
            儲存
          </button>
          <button className="button secondary desktop-only" onClick={() => navigate(-1)}>
            取消
          </button>
          {expense && (
            <button className="button danger" onClick={remove}>
              刪除這筆帳款
            </button>
          )}
        </div>
      )}
      {deleted && (
        <div className="undo-toast" role="status">
          <span className="grow ellipsis">已刪除 {deleted.item.name}</span>
          <button type="button" onClick={undoDelete}>
            復原
          </button>
        </div>
      )}
      {editing !== null && (
        <ItemSheet
          item={
            editing === 'new'
              ? { name: '', translation: null, amount: 0, people: null }
              : items[editing]
          }
          isNew={editing === 'new'}
          assign={splitMode === 'items'}
          members={members}
          me={me}
          currency={currency}
          sharedCount={ordered.length}
          onClose={() => setEditing(null)}
          onDelete={() => {
            if (typeof editing === 'number') removeItem(editing)
            setEditing(null)
          }}
          onSave={(item) => {
            setItems(
              editing === 'new'
                ? [...items, item]
                : items.map((x, i) =>
                    i === editing ? { ...item, fromReceipt: x.fromReceipt } : x,
                  ),
            )
            setScanned((s) => ({ ...s, items: false }))
            setEditing(null)
          }}
        />
      )}
      {scanning && (
        <ScanOverlay preview={scanning.preview} onCancel={() => scanning.controller.abort()} />
      )}
    </section>
  )
}

/** 編輯帳款下方的退款區塊：退款列表和「記錄退款」（SPEC 5.6.1） */
function RefundSection({
  group,
  expense,
  members,
  me,
}: {
  group: GroupRow
  expense: ExpenseView
  members: MemberView[]
  me: string
}) {
  const readOnly = Boolean(group.archivedAt)
  if (readOnly && expense.refunds.length === 0) return null
  const full = expense.refunded >= expense.amount
  const name = (id: string) =>
    id === me ? '你' : (members.find((m) => m.id === id)?.displayName ?? '已離開的成員')
  return (
    <div className="refund-section">
      <div className="refund-head">
        <h2>退款</h2>
        {expense.refunds.length > 0 && (
          <span className="hint">
            已退 {formatMoney(expense.refunded, group.currency)} /{' '}
            {formatMoney(expense.amount, group.currency)}
          </span>
        )}
      </div>
      {expense.refunds.length > 0 && (
        <ul className="refund-list">
          {expense.refunds.map((r) => (
            <li key={r.id}>
              <Link className="refund-row" to={`/groups/${group.id}/refunds/${r.id}`}>
                <span className="refund-icon">
                  <Icon name="refund" size={18} className="refund-mark" />
                </span>
                <span className="grow">
                  <strong>{name(r.receivedByPersonId)}</strong> 收到退款
                  <span className="hint block">
                    {formatDate(r.occurredAt)}
                    {r.note ? `・${r.note}` : ''}
                  </span>
                </span>
                <strong className="amount">{formatMoney(r.amount, group.currency)}</strong>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!readOnly &&
        (full ? (
          <span className="button dashed" aria-disabled="true">
            ＋ 記錄退款
          </span>
        ) : (
          <Link
            className="button dashed"
            to={`/groups/${group.id}/expenses/${expense.id}/refunds/new`}
          >
            ＋ 記錄退款
          </Link>
        ))}
      {!readOnly && (
        <p className="hint">
          {full
            ? '已經全額退完了。點退款那一列可以修改或刪除。'
            : '店家把錢退回來時記在這裡，不用刪掉帳款；可以分好幾次退。'}
        </p>
      )}
    </div>
  )
}

/** 只保留數字和一個小數點，最多 2 位小數 */
interface PayerRow {
  personId: string
  /** 原幣金額的輸入文字 */
  text: string
}

/** 不常用小數的幣別，組成的金額只顯示到整數（實際份額照樣精確計算） */
const WHOLE_CURRENCIES = new Set(['TWD', 'JPY', 'KRW', 'VND', 'IDR'])
const shownMoney = (n: number, currency: string) =>
  originalMoney(WHOLE_CURRENCIES.has(currency) ? Math.round(n) : n, currency)

/** 原幣金額可以有兩位小數，加減時先取到小數第二位，避免浮點誤差 */
const round2 = (n: number) => Math.round(n * 100) / 100

const amountFormat = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 })
const money = (n: number, currency: string) =>
  `${currencySymbol(currency)}${amountFormat.format(n)}`

/** 多人付款每一列的付款人選單（頭貼 + 名字，點開用系統選單） */
function PersonPicker({
  label,
  value,
  onChange,
  members,
  me,
}: {
  label: string
  value: string
  onChange: (id: string) => void
  members: MemberView[]
  me: string
}) {
  const current = members.find((m) => m.id === value)
  const name = (m: MemberView) => `${m.displayName}${m.id === me ? '（我）' : ''}`
  return (
    <span className="person-select payer-person">
      <Avatar name={current?.displayName ?? '?'} url={current?.avatarUrl} size={32} />
      <span className="grow ellipsis">{current ? name(current) : '請選擇'}</span>
      <Icon name="chevd" size={18} className="muted" />
      <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {name(m)}
          </option>
        ))}
      </select>
    </span>
  )
}

interface ScanNote {
  kind: 'ok' | 'warn' | 'info' | 'error'
  text: string
  sub?: string
}

/** 讀取收據時整頁蓋一層：縮圖、讀取中、取消 */
function ScanOverlay({ preview, onCancel }: { preview: string; onCancel: () => void }) {
  return (
    <div className="scan-overlay" role="dialog" aria-modal="true" aria-label="讀取收據中">
      <div className="scan-card">
        <img src={preview} alt="" className="scan-thumb" />
        <p className="scan-reading">
          <Icon name="loading" size={22} className="scan-spinner" />
          讀取收據中…
        </p>
        <p className="hint">照片讀完就丟掉，不會儲存</p>
        <button type="button" className="button secondary" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  )
}

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

function sanitizeAmount(value: string) {
  const cleaned = value.replace(/[^\d.]/g, '')
  const [int, ...rest] = cleaned.split('.')
  if (rest.length === 0) return int
  return `${int}.${rest.join('').slice(0, 2)}`
}

/** 結算幣別排第一，其次是目前選的，再來是常用幣別 */
function currencyOptions(groupCurrency: string, current: string) {
  return [...new Set([groupCurrency, current, ...CURRENCIES.map((c) => c.code)])]
}
