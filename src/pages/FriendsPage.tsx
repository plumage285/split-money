import { Link } from 'react-router-dom'
import Avatar from '../components/Avatar'
import Icon from '../components/Icon'
import { useFriends } from '../data/hooks'

/** 朋友分頁（SPEC 5.10）：曾經和自己同群組的人 */
export default function FriendsPage() {
  const friends = useFriends()

  return (
    <section>
      <header className="page-header">
        <h1 className="grow">朋友</h1>
      </header>
      {friends && friends.length === 0 && (
        <p className="empty">曾經和你在同一個群組的朋友會出現在這裡。</p>
      )}
      {friends && friends.length > 0 && (
        <ul className="card-list">
          {friends.map((f) => (
            <li key={f.id}>
              <Link className="list-item" to={`/friends/${f.id}`}>
                <Avatar name={f.displayName} url={f.avatarUrl} size={40} />
                <span className="grow">
                  <span className="list-title">{f.displayName}</span>
                  {f.sameFamily && <span className="tag family">同家庭</span>}
                  {!f.userId && <span className="tag">虛擬</span>}
                  <span className="hint block">{f.commonGroupCount} 個共同群組</span>
                </span>
                <Icon name="chev" size={18} stroke={2} className="muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
