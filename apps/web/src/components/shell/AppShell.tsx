'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronRight,
  Compass,
  Database,
  FileText,
  Globe,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { authClient } from '@/lib/auth-client';
import type { AppRole } from '@seo/db/schema';

export interface NavItem {
  label: string;
  href: string;
  icon: 'overview' | 'seo' | 'rankings' | 'health' | 'reports' | 'settings';
}

interface AppShellProps {
  mode: 'agency' | 'portal';
  brandName: string;
  logoUrl?: string | null;
  primaryColor?: string;
  user: {
    name: string;
    email: string;
    role: AppRole;
  };
  organizations?: Array<{ id: string; name: string; slug: string }>;
  activeOrgId: string;
  defaultProjectId?: string;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  children: React.ReactNode;
}

const iconMap = {
  overview: Activity,
  seo: Compass,
  rankings: BarChart3,
  health: ShieldCheck,
  reports: FileText,
  settings: Settings,
};

export function AppShell({
  mode,
  brandName,
  logoUrl,
  primaryColor = '#E85D3F',
  user,
  organizations = [],
  activeOrgId,
  defaultProjectId,
  searchQuery = '',
  onSearchChange,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [sourcesOpen, setSourcesOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [switchingOrg, setSwitchingOrg] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains('dark'));
  }, []);

  function toggleTheme() {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('seo-theme', nextDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }

  const projectIdMatch = pathname.match(/\/(?:agency|portal)\/projects\/([^/]+)/);
  const currentProjectId = projectIdMatch?.[1] ?? null;
  const effectiveProjectId = currentProjectId ?? defaultProjectId ?? null;

  const navItems: NavItem[] =
    mode === 'agency'
      ? [
          { label: 'Agency Overview', href: '/agency', icon: 'overview' },
          { label: 'Executive Rollup', href: '/agency/executive', icon: 'rankings' },
          {
            label: 'Site Health & GEO',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/health`
              : '/agency?tab=projects',
            icon: 'health',
          },
          {
            label: 'Keywords & Competitors',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/competitors`
              : '/agency?tab=research',
            icon: 'rankings',
          },
          {
            label: 'Action Plan & Weekly',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/action-plan`
              : '/agency?tab=projects',
            icon: 'reports',
          },
          {
            label: 'Backlinks & Outreach',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/backlinks`
              : '/agency?tab=research',
            icon: 'seo',
          },
          {
            label: 'AI Visibility (GEO)',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/geo`
              : '/agency?tab=research',
            icon: 'seo',
          },
          {
            label: 'Content Briefs',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/briefs`
              : '/agency?tab=projects',
            icon: 'seo',
          },
          {
            label: 'Reports',
            href: effectiveProjectId
              ? `/agency/projects/${effectiveProjectId}/reports`
              : '/agency?tab=projects',
            icon: 'reports',
          },
          {
            label: 'Shared Integrations',
            href: '/agency/settings/integrations',
            icon: 'settings',
          },
          { label: 'Client Portal Preview', href: '/portal', icon: 'overview' },
        ]
      : [
          { label: 'All Projects', href: '/portal', icon: 'overview' },
          {
            label: 'Overview',
            href: effectiveProjectId
              ? `/portal/projects/${effectiveProjectId}`
              : '/portal',
            icon: 'rankings',
          },
          {
            label: 'Site Health',
            href: effectiveProjectId
              ? `/portal/projects/${effectiveProjectId}/health`
              : '/portal',
            icon: 'health',
          },
          {
            label: 'Reports',
            href: effectiveProjectId
              ? `/portal/projects/${effectiveProjectId}/reports`
              : '/portal',
            icon: 'reports',
          },
        ];

  async function handleOrgSwitch(orgId: string) {
    setSwitchingOrg(true);
    try {
      const res = await fetch('/api/admin/active-org', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organizationId: orgId }),
      });
      if (res.ok) {
        router.refresh();
      }
    } finally {
      setSwitchingOrg(false);
    }
  }

  async function handleSignOut() {
    await authClient.signOut();
    router.push('/login');
    router.refresh();
  }

  const initials = user.name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className="min-h-screen flex bg-[#F6F7F9] text-[#111827]"
      style={{ '--accent-primary': primaryColor } as React.CSSProperties}
    >
      {/* Mobile Slide-Over Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Navigation Sidebar (drawer on mobile, fixed rail on desktop) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[248px] border-r border-[#E6E8EC] bg-[#F6F7F9] flex flex-col justify-between px-3.5 py-5 transition-transform duration-200 lg:static lg:translate-x-0 lg:w-[236px] lg:shrink-0 ${
          mobileNavOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full'
        }`}
      >
        <div>
          {/* Brand Emblem */}
          <div className="flex items-center justify-between gap-2 px-2 mb-6">
            <div className="flex items-center gap-2.5 min-w-0">
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoUrl}
                  alt={brandName}
                  className="w-8 h-8 rounded-full object-cover border border-[#E6E8EC] bg-white shrink-0"
                />
              ) : (
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-semibold shrink-0"
                  style={{ backgroundColor: mode === 'portal' ? primaryColor : '#111827' }}
                >
                  <Compass className="w-4 h-4" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#111827] truncate">
                  {brandName}
                </div>
                <div className="text-[11px] text-[#6B7280] uppercase tracking-wider">
                  {mode === 'agency' ? 'AssignXperts Hub' : 'Client Portal'}
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Primary Navigation */}
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = iconMap[item.icon];
              const active =
                item.href === pathname ||
                (item.href === '/agency' && pathname === '/agency') ||
                (item.href === '/portal' && pathname === '/portal');

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors ${
                    active && item.href.indexOf('?') === -1
                      ? 'bg-white text-[#111827] border border-[#E6E8EC] shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
                      : 'text-[#6B7280] hover:text-[#111827] hover:bg-white/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Collapsible Data Sources Tree (Agency Workspace only) */}
          {mode === 'agency' && (
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setSourcesOpen((prev) => !prev)}
                className="w-full flex items-center justify-between px-3 py-1.5 text-[12px] font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Database className="w-3.5 h-3.5" />
                  Data Sources
                </span>
                {sourcesOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {sourcesOpen && (
                <div className="mt-1 ml-5 pl-3 border-l border-[#E6E8EC] space-y-1 text-[12px] text-[#6B7280]">
                  <Link
                    href="/agency/settings/integrations"
                    className="py-1 flex items-center justify-between hover:text-[#111827]"
                  >
                    <span>Search Console</span>
                  </Link>
                  <Link
                    href="/agency/settings/integrations"
                    className="py-1 flex items-center justify-between hover:text-[#111827]"
                  >
                    <span>Google Analytics 4</span>
                  </Link>
                  <Link
                    href="/agency/settings/integrations"
                    className="py-1 flex items-center justify-between hover:text-[#111827]"
                  >
                    <span>Bing Webmaster</span>
                  </Link>
                  <div className="py-1 flex items-center justify-between">
                    <span>OpenPageRank</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Utility Footer */}
        <div className="pt-4 border-t border-[#E6E8EC] space-y-1.5">
          <div className="px-3 py-1.5 flex items-center gap-2 text-[11px] text-[#6B7280]">
            {mode === 'agency' ? (
              <>
                <KeyRound className="w-3.5 h-3.5 text-[#E85D3F] shrink-0" />
                <span className="truncate">
                  {user.role === 'agency_super_admin'
                    ? 'Agency Super Admin'
                    : 'Agency Analyst'}
                </span>
              </>
            ) : (
              <>
                <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: primaryColor }} />
                <span>Read-Only Portal</span>
              </>
            )}
          </div>
          <Link
            href="/privacy"
            className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-[12px] font-medium text-[#6B7280] hover:text-[#111827] hover:bg-white/70 transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Privacy Policy</span>
          </Link>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium text-[#6B7280] hover:text-[#111827] hover:bg-white/70 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign out</span>
          </button>
          <div className="px-3 pt-1 text-[11px] text-[#9CA3AF]">
            Built by AssignXperts
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Utility Header */}
        <header className="h-16 px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 border-b border-[#E6E8EC]/80 bg-[#F6F7F9]">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-md">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden w-9 h-9 shrink-0 rounded-xl bg-white border border-[#E6E8EC] flex items-center justify-center text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            {onSearchChange && (
              <div className="relative w-full min-w-0 hidden sm:block">
                <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search projects, domains, keywords..."
                  className="w-full pl-9 pr-4 py-1.5 text-sm bg-white border border-[#E6E8EC] rounded-full placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#D1D5DB]"
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0 relative">
            {mode === 'agency' &&
              user.role === 'agency_super_admin' &&
              organizations.length > 0 && (
                <select
                  aria-label="Switch Organization"
                  value={activeOrgId}
                  disabled={switchingOrg}
                  onChange={(e) => handleOrgSwitch(e.target.value)}
                  className="text-xs font-medium bg-white border border-[#E6E8EC] rounded-full px-3 py-1.5 text-[#111827] focus:outline-none max-w-[180px]"
                >
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              )}

            {mode === 'agency' && (
              <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FFF4ED] text-[#C2410C] border border-[#FED7AA] whitespace-nowrap">
                <ShieldCheck className="w-3 h-3" />
                Sandbox Mode
              </span>
            )}

            <button
              type="button"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Light mode' : 'Dark mode'}
              onClick={toggleTheme}
              className="w-9 h-9 rounded-full bg-white border border-[#E6E8EC] flex items-center justify-center text-[#6B7280] hover:text-[#111827] cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              aria-label="Notifications"
              onClick={() => setShowAlerts((v) => !v)}
              className="w-9 h-9 rounded-full bg-white border border-[#E6E8EC] flex items-center justify-center text-[#6B7280] hover:text-[#111827] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
            </button>

            {showAlerts && (
              <div className="absolute right-0 top-12 w-72 bg-white border border-[#E6E8EC] rounded-2xl shadow-lg p-4 z-40 text-xs">
                <div className="font-semibold text-[#111827] mb-1.5">
                  Workspace Status
                </div>
                <ul className="space-y-1.5 text-[#4B5563]">
                  <li>
                    <span className="font-medium text-[#111827]">Role:</span>{' '}
                    {user.role}
                  </li>
                  <li>
                    <span className="font-medium text-[#111827]">Isolation:</span>{' '}
                    PostgreSQL RLS active
                  </li>
                  <li>
                    <span className="font-medium text-[#111827]">Sync Engine:</span>{' '}
                    BullMQ workers connected
                  </li>
                </ul>
              </div>
            )}

            <div className="flex items-center gap-2 pl-1">
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold text-white"
                style={{
                  backgroundColor: mode === 'portal' ? primaryColor : '#111827',
                }}
              >
                {initials || 'U'}
              </div>
              <div className="hidden md:block text-left">
                <div className="text-xs font-medium text-[#111827] leading-tight">
                  {user.name}
                </div>
                <div className="text-[11px] text-[#6B7280] leading-tight">
                  {user.email}
                </div>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-4 lg:p-6 overflow-x-hidden">{children}</main>
      </div>
    </div>
  );
}
