import { useEffect } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useAuth } from './auth/AuthProvider'
import Icon, { type IconName } from './components/Icon'
import InstallBanner from './components/InstallBanner'
import { useMyGroupBalances, useMyGroups } from './data/hooks'
import { groupColor } from './lib/groupTheme'
import { formatSigned } from './lib/format'
import Brand from './components/Brand'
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
import RefundFormPage from './pages/RefundFormPage'
import RepaymentFormPage from './pages/RepaymentFormPage'
import SettingsPage from './pages/SettingsPage'
import FamilyPage from './pages/FamilyPage'
import AdminPage, { AdminFamilyPage, AdminNewFamilyPage } from './pages/AdminPage'
import AllSettlementsPage from './pages/AllSettlementsPage'
import CategoryDetailPage from './pages/CategoryDetailPage'
import AppearancePage from './pages/AppearancePage'

const tabs: { to: string; label: string; icon: IconName }[] = [
  { to: '/friends', label: '朋友', icon: 'user' },
  { to: '/groups', label: '群組', icon: 'group' },
  { to: '/settings', label: '設定', icon: 'gear' },
]
/** 電腦版左側選單的順序 */
const sideTabs = [tabs[1], tabs[0], tabs[2]]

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

  // 登入前打開的邀請連結：登入後導回去（在登入回呼頁時由回呼頁導向）
  useEffect(() => {
    if (window.location.pathname === '/auth/callback') return
    const redirect = takeRedirect()
    if (redirect) navigate(redirect, { replace: true })
  }, [navigate])

  return (
    <div className="app">
      <InstallBanner />
      <Sidebar />
      <main className="content">
        <Routes>
          <Route path="/groups" element={<GroupsPage />} />
          <Route path="/groups/new" element={<NewGroupPage />} />
          <Route path="/groups/:groupId" element={<GroupPage />} />
          <Route path="/groups/:groupId/settings" element={<GroupSettingsPage />} />
          <Route path="/groups/:groupId/settings/appearance" element={<AppearancePage />} />
          <Route path="/groups/:groupId/settlements" element={<AllSettlementsPage />} />
          <Route path="/groups/:groupId/categories/:category" element={<CategoryDetailPage />} />
          <Route path="/groups/:groupId/expenses/new" element={<ExpenseFormPage />} />
          <Route path="/groups/:groupId/expenses/:expenseId" element={<ExpenseFormPage />} />
          <Route
            path="/groups/:groupId/expenses/:expenseId/refunds/new"
            element={<RefundFormPage />}
          />
          <Route path="/groups/:groupId/refunds/:refundId" element={<RefundFormPage />} />
          <Route path="/groups/:groupId/repayments/new" element={<RepaymentFormPage />} />
          <Route path="/groups/:groupId/repayments/:repaymentId" element={<RepaymentFormPage />} />
          <Route path="/join/:token" element={<JoinPage />} />
          {/* 這個瀏覽器已經登入，但登入是從主畫面 app 發起的：仍要把登入轉交回 app */}
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/friends" element={<FriendsPage />} />
          <Route path="/friends/:personId" element={<FriendDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/family" element={<FamilyPage />} />
          <Route path="/settings/admin" element={<AdminPage />} />
          <Route path="/settings/admin/families/new" element={<AdminNewFamilyPage />} />
          <Route path="/settings/admin/families/:familyId" element={<AdminFamilyPage />} />
          <Route path="*" element={<Navigate to="/groups" replace />} />
        </Routes>
      </main>
      <nav className="tab-bar">
        {tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="tab">
            {({ isActive }) => (
              <>
                <Icon name={tab.icon} fill={isActive} />
                <span>{tab.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

/** 電腦版左側：產品名稱、選單和群組清單（手機版隱藏） */
function Sidebar() {
  const groups = useMyGroups()
  const balances = useMyGroupBalances()
  const active = groups?.filter((g) => !g.archivedAt) ?? []
  return (
    <aside className="sidebar">
      <Brand />
      <nav className="side-nav">
        {sideTabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="side-link" end={tab.to !== '/groups'}>
            {({ isActive }) => (
              <>
                <Icon name={tab.icon} size={20} fill={isActive} />
                {tab.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="side-groups">
        <div className="side-groups-head">
          <span>我的群組</span>
          <Link className="side-add" to="/groups/new" aria-label="建立群組">
            <Icon name="plus" size={16} />
          </Link>
        </div>
        {active.map((g) => {
          const b = balances?.get(g.id)
          return (
            <NavLink key={g.id} to={`/groups/${g.id}`} className="side-group">
              <span className="side-dot" style={{ background: groupColor(g.color).base }} />
              <span className="grow">{g.name}</span>
              <span className="side-amount">
                {!b?.hasRecords ? '' : b.net === 0 ? '已結清' : formatSigned(b.net, g.currency)}
              </span>
            </NavLink>
          )
        })}
      </div>
    </aside>
  )
}
