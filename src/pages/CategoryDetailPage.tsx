import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Icon from '../components/Icon'
import {
  useGroup,
  useGroupLedger,
  useGroupMemberOrder,
  useMyPersonId,
  usePersonsMap,
} from '../data/hooks'
import {
  CATEGORY_SORTS,
  categoryDetail,
  sortCategoryItems,
  type CategorySort,
} from '../domain/categories'
import { CATEGORIES, categoryOf } from '../lib/categories'
import { formatDate, formatMoney, formatWithCode } from '../lib/format'
import { groupStyle } from '../lib/groupTheme'

const isSort = (v: string | null): v is CategorySort => CATEGORY_SORTS.some((s) => s.key === v)

/** 分類詳細（SPEC 5.5.4）：某個分類的帳款、每人花多少；可以切換只看我的和排序 */
export default function CategoryDetailPage() {
  const { groupId, category = '' } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const group = useGroup(groupId)
  const data = useGroupLedger(groupId)
  const persons = usePersonsMap()
  const memberOrder = useGroupMemberOrder(groupId)
  const me = useMyPersonId()

  const mineOnly = params.get('mine') === '1'
  const sortParam = params.get('sort')
  const sort: CategorySort = isSort(sortParam) ? sortParam : 'amount_desc'
  // 模式和排序記在網址上，從帳款編輯頁返回時會回到一樣的狀態
  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value === null) next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  if (group === undefined || !data || !persons || !memberOrder) return null
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(`/groups/${groupId}`))
  const known = CATEGORIES.some((c) => c.key === category)
  if (!group || !known) {
    return (
      <section className="narrow">
        <p className="empty">找不到這個分類。</p>
        <Link to={groupId ? `/groups/${groupId}` : '/groups'}>回到群組</Link>
      </section>
    )
  }

  const currency = group.currency
  const meta = categoryOf(category)
  const nameOf = (id: string) => (id === me ? '你' : (persons.get(id)?.displayName ?? '（未知）'))
  const detail = categoryDetail(
    data.expenses,
    category,
    me,
    mineOnly,
    memberOrder,
    CATEGORIES.map((c) => c.key),
    currency,
  )
  const items = sortCategoryItems(detail.items, sort)
  const maxShare = detail.perPerson[0]?.value ?? 0

  const header = (
    <header className="page-header category-header">
      <button className="back" onClick={back} aria-label="返回">
        <Icon name="back" size={24} />
      </button>
      <div className="grow category-title">
        <span className="hint desktop-only">{group.name}・花費分類</span>
        <h1>{meta.label}</h1>
      </div>
      <span className="category-header-spacer mobile-only" aria-hidden="true" />
    </header>
  )

  const toggle = (
    <div className="segmented category-mode" role="tablist">
      <button
        role="tab"
        aria-selected={!mineOnly}
        className={!mineOnly ? 'active' : ''}
        onClick={() => update('mine', null)}
      >
        整個群組
      </button>
      <button
        role="tab"
        aria-selected={mineOnly}
        className={mineOnly ? 'active' : ''}
        onClick={() => update('mine', '1')}
      >
        只看我的
      </button>
    </div>
  )

  // 直接切到其他分類；保留模式和排序，不多一筆瀏覽紀錄（SPEC 5.5.4）
  const switcher = detail.totals.length > 0 && (
    <nav className="category-switcher" aria-label="切換分類">
      {detail.totals.map((t) => {
        const c = categoryOf(t.key)
        const active = t.key === category
        return (
          <button
            key={t.key}
            className={`category-chip ${active ? 'active' : ''}`}
            style={active ? { background: c.color } : undefined}
            aria-current={active ? 'page' : undefined}
            onClick={() =>
              navigate(
                { pathname: `/groups/${group.id}/categories/${t.key}`, search: params.toString() },
                { replace: true },
              )
            }
          >
            <Icon
              name={c.icon}
              size={16}
              stroke={1.8}
              style={active ? undefined : { color: c.color }}
            />
            {c.label}
            <span className="category-chip-pct">{t.pct}%</span>
          </button>
        )
      })}
    </nav>
  )

  if (detail.items.length === 0) {
    return (
      <section className="category-page" style={groupStyle(group.color)}>
        <div className="category-top">
          {header}
          {toggle}
        </div>
        {switcher}
        <div className="card category-empty">
          <p className="empty">
            {mineOnly ? '你在這個分類沒有分攤的帳款。' : '這個分類沒有帳款了。'}
          </p>
          <button className="button secondary" onClick={back}>
            返回
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="category-page" style={groupStyle(group.color)}>
      <div className="category-top">
        {header}
        {toggle}
      </div>
      {switcher}

      <div className="category-layout">
        <div className="category-side">
          <div className="card category-summary">
            <span
              className="category-icon"
              style={{
                color: meta.color,
                background: `color-mix(in srgb, ${meta.color} 15%, white)`,
              }}
            >
              <Icon name={meta.icon} size={24} stroke={1.8} />
            </span>
            <div className="category-summary-text">
              <span className="hint">
                {mineOnly ? `你在${meta.label}的花費` : `${meta.label}總花費`}
              </span>
              <strong className="category-total">{formatMoney(detail.total, currency)}</strong>
              <span className="hint">
                {mineOnly ? '佔你的花費' : '佔總花費'} {detail.pct}%・{detail.items.length} 筆
              </span>
            </div>
          </div>

          {!mineOnly && detail.perPerson.length > 0 && (
            <div className="card category-people">
              <div className="category-people-head">
                <h2>每人花多少</h2>
                <span className="hint">各自分攤的金額</span>
              </div>
              <ul>
                {detail.perPerson.map((p) => (
                  <li key={p.id} className={p.id === me ? 'me' : ''}>
                    <span className="category-person">{nameOf(p.id)}</span>
                    <span className="category-bar">
                      <span
                        style={{
                          width: `${maxShare ? Math.max((p.value / maxShare) * 100, 2) : 0}%`,
                          background: meta.color,
                        }}
                      />
                    </span>
                    <span className="category-person-amount">{formatMoney(p.value, currency)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="category-main">
          <div className="category-list-head">
            <h2>
              {mineOnly ? '你有分攤的帳款' : '帳款'} {items.length} 筆
            </h2>
            <label className="category-sort">
              <Icon name="sort" size={16} stroke={1.8} />
              <select
                value={sort}
                onChange={(e) =>
                  update('sort', e.target.value === 'amount_desc' ? null : e.target.value)
                }
                aria-label="排序方式"
              >
                {CATEGORY_SORTS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
              <Icon name="chevd" size={14} stroke={2} />
            </label>
          </div>
          <ul className="card category-list">
            {items.map(({ expense: e, value, groupValue, originalValue }) => (
              <li key={e.id}>
                <Link to={`/groups/${group.id}/expenses/${e.id}`}>
                  <span className="grow category-item-main">
                    <span className="category-item-title">{e.title}</span>
                    <span className="hint">{formatDate(e.occurredAt)}</span>
                  </span>
                  <span className="category-item-side">
                    <strong>{formatMoney(value, currency)}</strong>
                    <span className="hint">
                      {mineOnly
                        ? `共 ${formatMoney(groupValue, currency)}`
                        : originalValue !== null
                          ? formatWithCode(originalValue, e.currency)
                          : ''}
                    </span>
                  </span>
                  <Icon name="chev" size={16} stroke={2} className="muted" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
