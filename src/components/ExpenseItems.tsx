import { useEffect, useRef, useState } from 'react'
import Avatar from './Avatar'
import Icon from './Icon'
import type { MemberView } from '../data/hooks'
import { MAX_ITEM_NAME, MAX_ITEMS, type DiffMode, type ExpenseItem } from '../domain/itemSplit'
import { currencySymbol, originalMoney } from '../lib/format'

/** 分攤方式與品項清單的畫面（SPEC 5.6.3） */

export type SplitMode = 'equal' | 'custom' | 'items'

/** 「分攤的人」右邊的分攤方式按鈕和選單 */
export function SplitModeMenu({
  value,
  onChange,
  equalLabel,
  itemCount,
}: {
  value: SplitMode
  onChange: (mode: SplitMode) => void
  equalLabel: string
  itemCount: number
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      )
        setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  const options: { key: SplitMode; label: string; hint: string }[] = [
    { key: 'equal', label: '均分', hint: '勾選的人平均分' },
    { key: 'custom', label: '每人自訂金額', hint: '每個人自己填金額，加起來要等於總金額' },
    {
      key: 'items',
      label: '依品項分攤',
      hint: `把品項指定給人，個人物品只算他的${itemCount > 0 ? `・有 ${itemCount} 個品項` : ''}`,
    },
  ]
  const label = value === 'equal' ? equalLabel : options.find((o) => o.key === value)!.label
  return (
    <div className="view-menu" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        className="split-mode-button"
        onClick={() => setOpen(!open)}
      >
        {label}
        <Icon name="chevd" size={14} />
      </button>
      {open && (
        <div role="menu" className="view-menu-list">
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              role="menuitemradio"
              aria-checked={o.key === value}
              className={`view-menu-item ${o.key === value ? 'selected' : ''}`}
              onClick={() => {
                onChange(o.key)
                setOpen(false)
              }}
            >
              <span className="grow">
                <span className="view-menu-label">{o.label}</span>
                <span className="hint block">{o.hint}</span>
              </span>
              {o.key === value && <Icon name="check" size={18} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 品項清單：點一列打開面板修改；依品項分攤時右邊顯示分給誰 */
export function ItemList({
  items,
  diff,
  diffNote,
  diffMode,
  onDiffMode,
  assign,
  members,
  me,
  currency,
  scanned,
  onEdit,
  onDelete,
  onAdd,
}: {
  items: ExpenseItem[]
  diff: number
  diffNote: string
  diffMode: DiffMode
  onDiffMode: (mode: DiffMode) => void
  /** 依品項分攤：顯示分給誰、可以選差額怎麼分 */
  assign: boolean
  members: MemberView[]
  me: string
  currency: string
  scanned: boolean
  onEdit: (index: number) => void
  /** 電腦版每一列旁邊的刪除按鈕；手機版點進去才能刪 */
  onDelete: (index: number) => void
  onAdd: () => void
}) {
  const name = (id: string) =>
    id === me ? '你' : (members.find((m) => m.id === id)?.displayName ?? '已離開')
  return (
    <>
      {items.length > 0 && (
        <ul className={`item-list ${scanned ? 'scanned' : ''}`}>
          {items.map((item, i) => {
            const people = item.people?.filter((id) => members.some((m) => m.id === id)) ?? []
            return (
              <li key={i} className="item-line">
                <button type="button" className="item-row" onClick={() => onEdit(i)}>
                  <span className="grow item-name">
                    {item.name}
                    {item.translation && <span className="hint block">{item.translation}</span>}
                  </span>
                  {assign &&
                    (people.length > 0 ? (
                      <span className="item-who assigned">
                        <span className="item-avatars">
                          {people.slice(0, 3).map((id) => {
                            const m = members.find((x) => x.id === id)
                            return (
                              <Avatar
                                key={id}
                                name={m?.displayName ?? '?'}
                                url={m?.avatarUrl}
                                size={20}
                              />
                            )
                          })}
                        </span>
                        <span className="ellipsis">{people.map(name).join('、')}</span>
                      </span>
                    ) : (
                      <span className="item-who">大家分</span>
                    ))}
                  <span className="amount">{originalMoney(item.amount, currency)}</span>
                  {!assign && <Icon name="chev" size={16} className="muted" />}
                </button>
                <button
                  type="button"
                  className="item-delete desktop-only"
                  aria-label={`刪除 ${item.name}`}
                  title="刪除品項"
                  onClick={() => onDelete(i)}
                >
                  <Icon name="trash" size={18} />
                </button>
              </li>
            )
          })}
          {diff !== 0 && (
            <li className="item-row item-diff">
              <span className="grow item-name">
                差額
                <span className="hint block">{diffNote}</span>
              </span>
              {assign && (
                <select
                  className="item-who-select"
                  aria-label="差額怎麼分"
                  value={diff < 0 ? 'proportional' : diffMode}
                  disabled={diff < 0}
                  onChange={(e) => onDiffMode(e.target.value as DiffMode)}
                >
                  <option value="proportional">依比例</option>
                  <option value="shared">大家分</option>
                </select>
              )}
              <span className="amount">{originalMoney(diff, currency)}</span>
            </li>
          )}
        </ul>
      )}
      {items.length > 0 && diff !== 0 && (
        <p className="hint item-diff-note">差額＝總金額－品項加總，自動計算，不能修改</p>
      )}
      {items.length < MAX_ITEMS && (
        <button type="button" className="add-link" onClick={onAdd}>
          <Icon name="plus" size={18} />
          新增品項
        </button>
      )}
    </>
  )
}

/** 從下方打開的品項面板：改品名、中文名稱、金額；依品項分攤時選分給誰 */
export function ItemSheet({
  item,
  isNew,
  assign,
  members,
  me,
  currency,
  sharedCount,
  onSave,
  onDelete,
  onClose,
}: {
  item: ExpenseItem
  isNew: boolean
  assign: boolean
  members: MemberView[]
  me: string
  currency: string
  sharedCount: number
  onSave: (item: ExpenseItem) => void
  onDelete: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(item.name)
  const [translation, setTranslation] = useState(item.translation ?? '')
  const [amountText, setAmountText] = useState(item.amount > 0 ? String(item.amount) : '')
  const [people, setPeople] = useState<string[]>(item.people ?? [])
  const amount = Number(amountText)
  const valid = name.trim() !== '' && amount > 0 && amount < 1e12
  const each = people.length > 0 && amount > 0 ? amount / people.length : 0

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (id: string) =>
    setPeople((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const save = () =>
    onSave({
      name: name.trim(),
      translation: translation.trim() || null,
      amount: Math.round(amount * 100) / 100,
      people:
        people.length > 0 ? members.map((m) => m.id).filter((id) => people.includes(id)) : null,
    })

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? '新增品項' : '修改品項'}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="sheet-handle" aria-hidden="true" />
        <h2>{isNew ? '新增品項' : '修改品項'}</h2>
        <label className="field">
          <span>品名{isNew ? '' : '（收據上的名稱，可以改）'}</span>
          <input
            className="input"
            value={name}
            maxLength={MAX_ITEM_NAME}
            placeholder="例如：洗面乳"
            autoFocus={isNew}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="sheet-row">
          <label className="field grow">
            <span>中文名稱</span>
            <input
              className="input"
              value={translation}
              maxLength={MAX_ITEM_NAME}
              placeholder="選填"
              onChange={(e) => setTranslation(e.target.value)}
            />
          </label>
          <label className="field sheet-amount">
            <span>金額（{currencySymbol(currency)}）</span>
            <input
              className="input"
              inputMode="decimal"
              value={amountText}
              placeholder="0"
              onChange={(e) => setAmountText(cleanAmount(e.target.value))}
            />
          </label>
        </div>
        {assign && (
          <div className="field">
            <span>分給誰（可以選好幾個人）</span>
            <ul className="split-list">
              <li>
                <label className={`split-row ${people.length === 0 ? 'checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={people.length === 0}
                    onChange={() => setPeople([])}
                  />
                  <span className="everyone-mark" aria-hidden="true">
                    全
                  </span>
                  <span className="grow">
                    大家分
                    <span className="hint block">由勾選的分攤成員均分（{sharedCount} 人）</span>
                  </span>
                </label>
              </li>
              {members.map((m) => {
                const checked = people.includes(m.id)
                return (
                  <li key={m.id}>
                    <label className={`split-row ${checked ? 'checked' : ''}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggle(m.id)} />
                      <Avatar name={m.displayName} url={m.avatarUrl} size={28} />
                      <span className="grow">
                        {m.id === me ? '你' : m.displayName}
                        {checked && each > 0 && (
                          <span className="hint block">{originalMoney(each, currency)}</span>
                        )}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <div className="sheet-actions">
          {isNew ? (
            <button type="button" className="link-button" onClick={onClose}>
              取消
            </button>
          ) : (
            <button
              type="button"
              className="link-button danger-link mobile-only"
              onClick={onDelete}
            >
              刪除品項
            </button>
          )}
          <span className="grow" />
          <button type="button" className="button primary" disabled={!valid} onClick={save}>
            {isNew ? '新增' : '完成'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 只保留數字和一個小數點，最多 2 位小數 */
function cleanAmount(value: string) {
  const cleaned = value.replace(/[^\d.]/g, '')
  const [int, ...rest] = cleaned.split('.')
  if (rest.length === 0) return int
  return `${int}.${rest.join('').slice(0, 2)}`
}
