import { useEffect } from 'react'
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useAuth } from './auth/AuthProvider'
import InstallBanner from './components/InstallBanner'
import { startSync, stopSync } from './data/sync'
import { takeRedirect } from './lib/invite'
import AuthCallbackPage from './pages/AuthCallbackPage'
import FriendsPage from './pages/FriendsPage'
import FriendDetailPage from './pages/FriendDetailPage'
import ExpenseFormPage from './pages/ExpenseFormPage'
import GroupPage from './pages/GroupPage'
import GroupSettingsPage from './pages/GroupSettingsPage'
import GroupsPage from './pages/GroupsPage'
import JoinLoggedOutPage from './pages/JoinLoggedOutPage'
import JoinPage from './pages/JoinPage'
import LoginPage from './pages/LoginPage'
import NewGroupPage from './pages/NewGroupPage'
import RepaymentFormPage from './pages/RepaymentFormPage'
import SettingsPage from './pages/SettingsPage'
import FamilyPage from './pages/FamilyPage'

const tabs = [
  { to: '/groups', label: '群組', icon: '👥' },
  { to: '/friends', label: '朋友', icon: '🤝' },
  { to: '/settings', label: '設定', icon: '⚙️' },
]

export default function App() {
  const { session, loading } = useAuth()

  if (loading) return null

  if (!session) {
    return (
      <Routes>
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/join/:token" element={<JoinLoggedOutPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    )
  }

  return <SignedInApp userId={session.user.id} />
}

function SignedInApp({ userId }: { userId: string }) {
  const navigate = useNavigate()

  // 登入後開始同步；換帳號或登出時停止
  useEffect(() => {
    startSync()
    return stopSync
  }, [userId])

  // 登入前打開的邀請連結：登入後導回去
  useEffect(() => {
    const redirect = takeRedirect()
    if (redirect) navigate(redirect, { replace: true })
  }, [navigate])

  return (
    <div className="app">
      <InstallBanner />
      <main className="content">
        <Routes>
          <Route path="/groups" element={<GroupsPage />} />
          <Route path="/groups/new" element={<NewGroupPage />} />
          <Route path="/groups/:groupId" element={<GroupPage />} />
          <Route path="/groups/:groupId/settings" element={<GroupSettingsPage />} />
          <Route path="/groups/:groupId/expenses/new" element={<ExpenseFormPage />} />
          <Route path="/groups/:groupId/expenses/:expenseId" element={<ExpenseFormPage />} />
          <Route path="/groups/:groupId/repayments/new" element={<RepaymentFormPage />} />
          <Route path="/groups/:groupId/repayments/:repaymentId" element={<RepaymentFormPage />} />
          <Route path="/join/:token" element={<JoinPage />} />
          <Route path="/friends" element={<FriendsPage />} />
          <Route path="/friends/:personId" element={<FriendDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/family" element={<FamilyPage />} />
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
