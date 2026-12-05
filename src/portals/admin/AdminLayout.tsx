import {
  AlertTriangle,
  Bell,
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  Gift,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Settings,
  ShieldCheck,
  Search,
  Truck,
  UsersRound,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { data, NavLink, Outlet, useLoaderData, useLocation, useNavigate, useNavigation, type ShouldRevalidateFunctionArgs } from 'react-router'
import type { Route } from './+types/AdminLayout'
import QaffyLogo from '../../components/QaffyLogo'
import { requireRole } from '../../lib/auth.server'
import { supabase } from '../../lib/supabase.client'
import { AdminRouteSkeleton } from '../../components/admin/AdminPageSkeleton'

// eslint-disable-next-line react-refresh/only-export-components
export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireRole(request, 'admin')
  return data({ profile: auth?.profile ?? null }, { headers: auth?.headers, status: 200 })
}

// eslint-disable-next-line react-refresh/only-export-components
export function shouldRevalidate({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const ordersSearchChanged =
    !formMethod &&
    currentUrl.pathname === '/admin/orders' &&
    nextUrl.pathname === '/admin/orders' &&
    currentUrl.search !== nextUrl.search

  return ordersSearchChanged ? false : defaultShouldRevalidate
}

const navItems = [
  { to: '/admin', label: 'Overview', end: true, icon: LayoutDashboard },
  {
    to: '/admin/partners',
    label: 'Partners',
    icon: ShieldCheck,
    children: [
      { to: '/admin/partners/vendors', label: 'Vendors' },
      { to: '/admin/partners/logistics', label: 'Logistics' },
    ],
  },
  { to: '/admin/orders', label: 'Orders', icon: ClipboardList },
  { to: '/admin/mismatches', label: 'Mismatches', icon: AlertTriangle },
  { to: '/admin/finance', label: 'Finance', icon: CircleDollarSign },
  { to: '/admin/users', label: 'Users', icon: UsersRound },
  { to: '/admin/plans', label: 'Plans', icon: CircleDollarSign },
  { to: '/admin/reward', label: 'Reward', icon: Gift },
  {
    to: '/admin/settings',
    label: 'Settings',
    icon: Settings,
    children: [
      { to: '/admin/categories', label: 'Categories', icon: Boxes },
      { to: '/admin/delivery-fee', label: 'Delivery fee', icon: Truck },
      { to: '/admin/pickup-locations', label: 'Pickup locations', icon: MapPin },
      { to: '/admin/admins', label: 'Admins', icon: ShieldCheck },
    ],
  },
]

function matchesAdminRoute(pathname: string, route: string, end = false) {
  return end ? pathname === route : pathname === route || pathname.startsWith(`${route}/`)
}

export default function AdminLayout() {
  useLoaderData<typeof loader>()
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const targetPath = navigation.location?.pathname ?? location.pathname
  const isNavigatingToAdminPage =
    navigation.state === 'loading' && targetPath.startsWith('/admin') && targetPath !== location.pathname
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [openNav, setOpenNav] = useState<string | null>(
    location.pathname.startsWith('/admin/partners')
      ? 'Partners'
      : location.pathname.startsWith('/admin/categories') ||
          location.pathname.startsWith('/admin/delivery-fee') ||
          location.pathname.startsWith('/admin/pickup-locations') ||
          location.pathname.startsWith('/admin/admins')
        ? 'Settings'
        : null,
  )
  const pageTitle =
    targetPath === '/admin'
      ? 'Overview'
      : targetPath.includes('/orders')
        ? 'Orders'
        : targetPath.includes('/finance')
          ? 'Finance'
          : targetPath.includes('/partners')
            ? 'Partners'
            : targetPath.includes('/logistics')
              ? 'Logistics'
              : targetPath.includes('/vendors')
                ? 'Vendors'
                : targetPath.includes('/categories')
                  ? 'Categories'
                  : targetPath.includes('/delivery-fee')
                    ? 'Delivery fee'
                    : targetPath.includes('/pickup-locations')
                    ? 'Pickup locations'
                    : targetPath.includes('/mismatches')
                      ? 'Mismatches'
                      : targetPath.includes('/users')
                        ? 'Users'
                        : targetPath.includes('/plans')
                          ? 'Plans'
                          : targetPath.includes('/reward')
                            ? 'Reward'
                            : targetPath.includes('/settings') || targetPath.includes('/admins')
                              ? 'Settings'
                              : 'Admin'
  const handleLogout = async () => {
    if (supabase) await supabase.auth.signOut()
    navigate('/admin/login', { replace: true })
  }
  const closeMobileMenu = () => setMobileMenuOpen(false)
  return (
    <div className="flex min-h-screen bg-[#fafafa] text-slate-900">
      <aside
        className={`fixed left-0 top-0 z-30 hidden h-screen max-h-screen shrink-0 self-start flex-col overflow-visible border-r border-[#f2f3f3] bg-white py-7 transition-[width] duration-300 lg:flex ${isCollapsed ? 'w-[76px] px-3' : 'w-[221px] px-[13px]'}`}
      >
        <div className="scrollbar-hidden flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className={`mb-8 flex flex-col gap-3 ${isCollapsed ? 'items-center text-center' : ''}`}>
            {isCollapsed ? (
              <NavLink
                to="/admin"
                aria-label="Go to admin home"
                title="Admin home"
                className="mt-2 rounded-sm text-3xl leading-[33px] text-brand-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
                style={{ fontFamily: 'Pacifico, cursive' }}
              >
                Q
              </NavLink>
            ) : (
              <NavLink to="/admin" aria-label="Go to admin home" className="inline-flex rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary">
                <QaffyLogo className="mt-2 origin-left px-3 scale-[0.78]" />
              </NavLink>
            )}
            <p className={`text-[10px] font-semibold capitalize tracking-[0.22em] text-brand-primary ${isCollapsed ? 'sr-only' : 'px-3'}`}>
              Admin
            </p>
          </div>

          <nav className={`mx-auto space-y-2 ${isCollapsed ? 'w-full' : 'w-[194px]'}`}>
            {navItems.map((item) => (
              <div key={item.to} className="space-y-1.5">
                {item.children ? (
                  <button
                    type="button"
                    onClick={() => setOpenNav((open) => (open === item.label ? null : item.label))}
                    aria-expanded={openNav === item.label}
                    className={`group relative flex h-11 w-full items-center rounded-xl text-sm font-medium transition ${isCollapsed ? 'justify-center px-0' : 'gap-3 px-4'} ${(item.label === 'Partners' && targetPath.startsWith('/admin/partners')) || (item.label === 'Settings' && (targetPath.startsWith('/admin/settings') || targetPath.startsWith('/admin/categories') || targetPath.startsWith('/admin/delivery-fee') || targetPath.startsWith('/admin/pickup-locations') || targetPath.startsWith('/admin/admins'))) ? 'bg-brand-soft text-brand-primary' : 'text-[#121212] hover:bg-brand-soft hover:text-brand-primary'}`}
                  >
                    <item.icon size={17} strokeWidth={1.8} aria-hidden="true" />
                    <span className={isCollapsed ? 'sr-only' : ''}>{item.label}</span>
                    {!isCollapsed && (
                      <ChevronDown
                        size={15}
                        aria-hidden="true"
                        className={`ml-auto transition-transform duration-300 ${openNav === item.label ? 'rotate-180' : ''}`}
                      />
                    )}
                    {isCollapsed && (
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute left-[calc(100%+12px)] z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg group-hover:block group-focus-visible:block"
                      >
                        {item.label}
                      </span>
                    )}
                  </button>
                ) : (
                  <NavLink
                    to={item.to}
                    end={item.end}
                    prefetch="intent"
                    className={`group relative flex h-11 items-center rounded-xl text-sm font-medium transition ${isCollapsed ? 'justify-center px-0' : 'gap-3 px-4'} ${matchesAdminRoute(targetPath, item.to, item.end) ? 'bg-brand-soft text-brand-primary' : 'text-[#121212] hover:bg-brand-soft hover:text-brand-primary'}`}
                  >
                    <item.icon size={17} strokeWidth={1.8} aria-hidden="true" />
                    <span className={isCollapsed ? 'sr-only' : ''}>{item.label}</span>
                    {isCollapsed && (
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute left-[calc(100%+12px)] z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg group-hover:block group-focus-visible:block"
                      >
                        {item.label}
                      </span>
                    )}
                  </NavLink>
                )}
                {item.children && !isCollapsed && (
                  <div
                    className={`grid transition-[grid-template-rows,opacity] duration-300 ${openNav === item.label ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0'}`}
                  >
                    <div className="min-h-0 overflow-hidden pl-5">
                      <div className="space-y-1 border-l border-brand-border pl-3">
                        {item.children.map((child) => (
                          <NavLink
                            key={child.to}
                            to={child.to}
                            className={`flex min-h-9 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${matchesAdminRoute(targetPath, child.to) ? 'bg-brand-soft text-brand-primary' : 'text-slate-500 hover:bg-brand-soft hover:text-brand-primary'}`}
                          >
                            <ChevronRight size={13} strokeWidth={2} aria-hidden="true" />
                            {child.label}
                          </NavLink>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </nav>
          <button
            type="button"
            onClick={() => void handleLogout()}
            aria-label="Log out"
            className={`group relative mt-auto flex h-10 w-full items-center rounded-[10px] text-left text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700 ${isCollapsed ? 'justify-center px-0' : 'gap-3 px-4'}`}
          >
            <LogOut size={17} strokeWidth={1.8} aria-hidden="true" className="text-red-600 group-hover:text-red-700" />
            <span className={`${isCollapsed ? 'sr-only' : ''} text-red-600 group-hover:text-red-700`}>Log out</span>
            {isCollapsed && (
              <span
                role="tooltip"
                className="pointer-events-none absolute left-[calc(100%+12px)] z-20 hidden whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg group-hover:block group-focus-visible:block"
              >
                Log out
              </span>
            )}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setIsCollapsed((collapsed) => !collapsed)}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="absolute -right-3 top-7 z-20 flex h-6 w-6 items-center justify-center rounded-full border border-[#f0eeee] bg-white text-slate-400 shadow-[0_2px_8px_rgba(0,0,0,0.05)] transition hover:text-brand-primary"
        >
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
        </button>
      </aside>

      <div className="fixed inset-x-0 top-0 z-40 flex h-14 items-center justify-between border-b border-[#f2f3f3] bg-white px-4 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open admin navigation"
          aria-expanded={mobileMenuOpen}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600"
        >
          <Menu size={18} />
        </button>
        <div className="flex flex-col items-center justify-center gap-3">
          <NavLink to="/admin" aria-label="Go to admin home" className="inline-flex rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary">
            <QaffyLogo className="scale-[0.82]" />
          </NavLink>
          <span className="text-[10px] font-semibold capitalize tracking-[0.18em] text-brand-primary">Admin</span>
        </div>
        <div className="w-9" aria-hidden="true" />
      </div>
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close admin navigation overlay"
            onClick={closeMobileMenu}
            className="absolute inset-0 bg-slate-950/35"
          />
          <aside className="relative z-10 flex h-full w-[84%] max-w-sm flex-col overflow-y-auto bg-white px-[13px] py-5 shadow-xl">
            <div className="mb-6 flex items-center justify-between">
              <div className="flex flex-1 flex-col items-start gap-3">
                <NavLink
                  to="/admin"
                  aria-label="Go to admin home"
                  onClick={closeMobileMenu}
                  className="inline-flex rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
                >
                  <QaffyLogo className="scale-[0.78] origin-left px-0" />
                </NavLink>
                <p className="text-[10px] font-semibold capitalize tracking-[0.22em] text-brand-primary">Admin</p>
              </div>
              <button
                type="button"
                onClick={closeMobileMenu}
                aria-label="Close admin navigation"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600"
              >
                <X size={17} />
              </button>
            </div>
            <nav className="space-y-2">
              {navItems.map((item) => (
                <div key={item.to} className="space-y-1.5">
                  {item.children ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setOpenNav((open) => (open === item.label ? null : item.label))}
                        aria-expanded={openNav === item.label}
                        className={`group flex h-11 w-full items-center rounded-xl px-4 text-sm font-medium transition ${openNav === item.label || (item.label === 'Partners' && targetPath.startsWith('/admin/partners')) || (item.label === 'Settings' && (targetPath.startsWith('/admin/settings') || targetPath.startsWith('/admin/categories') || targetPath.startsWith('/admin/delivery-fee') || targetPath.startsWith('/admin/pickup-locations') || targetPath.startsWith('/admin/admins'))) ? 'bg-brand-soft text-brand-primary' : 'text-[#121212] hover:bg-brand-soft hover:text-brand-primary'}`}
                      >
                        <item.icon size={17} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                        <span className="ml-3">{item.label}</span>
                        <ChevronDown
                          size={15}
                          aria-hidden="true"
                          className={`ml-auto transition-transform duration-300 ${openNav === item.label ? 'rotate-180' : ''}`}
                        />
                      </button>
                      <div
                        className={`grid transition-[grid-template-rows,opacity] duration-300 ${openNav === item.label ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0'}`}
                      >
                        <div className="min-h-0 overflow-hidden pl-5">
                          <div className="space-y-1 border-l border-brand-border pl-3">
                            {item.children.map((child) => (
                              <NavLink
                                key={child.to}
                                to={child.to}
                                prefetch="intent"
                                onClick={closeMobileMenu}
                                className={`flex min-h-9 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${matchesAdminRoute(targetPath, child.to) ? 'bg-brand-soft text-brand-primary' : 'text-slate-500 hover:bg-brand-soft hover:text-brand-primary'}`}
                              >
                                <ChevronRight size={13} strokeWidth={2} aria-hidden="true" />
                                {child.label}
                              </NavLink>
                            ))}
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <NavLink
                      to={item.to}
                      end={item.end}
                      prefetch="intent"
                      onClick={closeMobileMenu}
                      className={`group flex h-11 items-center rounded-xl px-4 text-sm font-medium transition ${matchesAdminRoute(targetPath, item.to, item.end) ? 'bg-brand-soft text-brand-primary' : 'text-[#121212] hover:bg-brand-soft hover:text-brand-primary'}`}
                    >
                      <item.icon size={17} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                      <span className="ml-3">{item.label}</span>
                    </NavLink>
                  )}
                </div>
              ))}
            </nav>
            <button
              type="button"
              onClick={() => {
                closeMobileMenu()
                void handleLogout()
              }}
              className="mt-auto flex h-10 w-full items-center rounded-[10px] px-4 text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700"
            >
              <LogOut size={17} strokeWidth={1.8} aria-hidden="true" className="mr-3 text-red-600" />
              Log out
            </button>
          </aside>
        </div>
      )}
      <main
        className={`min-h-screen min-w-0 flex-1 px-4 pb-10 pt-[4.5rem] transition-[margin] lg:px-7 lg:pt-[22px] ${isCollapsed ? 'lg:ml-[76px]' : 'lg:ml-[221px]'}`}
      >
        <div className="mx-auto max-w-[1180px]">
          <div className="sticky top-0 z-20 -mx-4 mb-6 hidden h-12 items-center justify-between gap-4 bg-[#fafafa] px-4 py-1 lg:-mx-7 lg:flex lg:px-7">
            <h2 className="text-[28px] font-semibold leading-[34px] tracking-tight text-[#121212]">{pageTitle}</h2>
            <div className="ml-auto flex h-12 w-full max-w-[310px] items-center gap-2 rounded-full border border-[#f2f3f3] bg-white px-4 text-sm text-[#8e9a9a] shadow-[0_2px_8px_rgba(0,0,0,0.02)]">
              <Search size={14} /> Search
            </div>
            <button
              type="button"
              aria-label="Notifications"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-[#f2f3f3] bg-white text-[#121212]"
            >
              <Bell size={16} />
            </button>
          </div>
          {isNavigatingToAdminPage ? <AdminRouteSkeleton pathname={targetPath} /> : <Outlet />}
        </div>
      </main>
    </div>
  )
}
