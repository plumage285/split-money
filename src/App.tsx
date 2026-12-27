import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import FriendsPage from './pages/FriendsPage'
import GroupsPage from './pages/GroupsPage'
import SettingsPage from './pages/SettingsPage'

const tabs = [
  { to: '/groups', label: '群組', icon: '👥' },
  { to: '/friends', label: '朋友', icon: '🤝' },
  { to: '/settings', label: '設定', icon: '⚙️' },
]

export default function App() {
  return (
    <div className="app">
      <main className="content">
        <Routes>
          <Route path="/" element={<Navigate to="/groups" replace />} />
          <Route path="/groups" element={<GroupsPage />} />
          <Route path="/friends" element={<FriendsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/groups" replace />} />
        </Routes>
      </main>
      <nav className="tab-bar">
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="tab">
            <span className="tab-icon" aria-hidden="true">
              {tab.icon}
            </span>
            <span>{tab.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
