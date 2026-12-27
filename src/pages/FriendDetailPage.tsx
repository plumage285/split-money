import { Link, useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar'
import { useFriend } from '../data/hooks'

/** 朋友詳細頁（SPEC 5.10）：家庭成員和共同群組，不顯示金額 */
export default function FriendDetailPage() {
  const { personId } = useParams()
  const navigate = useNavigate()
  const data = useFriend(personId)

  if (data === undefined) return null

  return (
    <section>
      <header className="page-header">
        <button className="back" onClick={() => navigate(-1)} aria-label="返回">
          ‹
        </button>
        <h1 className="grow">朋友</h1>
      </header>

      {!data ? (
        <p className="empty">找不到這位朋友。</p>
      ) : (
        <>
          <div className="friend-header">
            <Avatar name={data.person.displayName} url={data.person.avatarUrl} size={88} />
            <h2>{data.person.displayName}</h2>
            {!data.person.userId && <span className="tag">虛擬成員</span>}
          </div>

          {data.family && (
            <div className="card">
              <h2>家庭：{data.family.name}</h2>
              <ul className="member-list">
                {data.family.members.map((m) => (
                  <li key={m.id} className="member">
                    <Avatar name={m.displayName} url={m.avatarUrl} size={32} />
                    <span className="grow">
                      {m.displayName}
                      {m.id === data.family!.headPersonId && (
                        <span className="tag family">戶長</span>
                      )}
                      {!m.userId && <span className="tag">虛擬</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card">
            <h2>共同群組（{data.groups.length}）</h2>
            {data.groups.length === 0 ? (
              <p className="hint">目前沒有共同群組。</p>
            ) : (
              <ul className="member-list">
                {data.groups.map((g) => (
                  <li key={g.id}>
                    <Link className="member link-row" to={`/groups/${g.id}`}>
                      <span className="grow">{g.name}</span>
                      {g.archivedAt && <span className="tag">已封存</span>}
                      <span className="muted">›</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  )
}
