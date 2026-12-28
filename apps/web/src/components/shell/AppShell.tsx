'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { EmailText } from '@/components/ui/EmailText';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Database,
  FileText,
  Globe,
  KeyRound,
  Link2,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  PenLine,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  Swords,
} from 'lucide-react';
import { authClient } from '@/lib/auth-client';
import {
  canAccessSecuritySuite,
  getSuiteSwitchTarget,
  type PlatformSuite,
} from '@/lib/suite-switcher';
import { SuiteShortcutListener } from '@/components/shell/SuiteShortcutListener';
import { OngoingTaskBadge } from '@/components/shell/OngoingTaskBadge';
import type { AppRole } from '@seo/db/schema';

export interface NavItem {
  label: string;
  href: string;
  icon:
    | 'overview'
    | 'seo'
    | 'rankings'
    | 'health'
    | 'reports'
    | 'settings'
    | 'keywords'
    | 'tasks'
    | 'links'
    | 'competitors'
    | 'ai'
    | 'content'
    | 'code'
    | 'checklist';
  /** Section heading this item sits under in the sidebar. */
  group?: string;
  /** Requires a project to be selected; disabled hint shown otherwise. */
  needsProject?: boolean;
}

interface AppShellProps {
  mode: 'agency' | 'portal';
  suite?: PlatformSuite;
  activeSecurityView?: 'overview' | 'findings' | 'code' | 'checklist' | 'reports' | 'evolve';
  securityProjectId?: string | null;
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
  activeBackgroundTasks?: Array<{ id: string; label: string; detail?: string; href?: string }>;
  children: React.ReactNode;
}

const iconMap = {
  overview: Activity,
  seo: Compass,
  rankings: BarChart3,
  health: ShieldCheck,
  reports: FileText,
  settings: Settings,
  keywords: Search,
  tasks: ListChecks,
  links: Link2,
  competitors: Swords,
  ai: Sparkles,
  content: PenLine,
  code: Database,
  checklist: ListChecks,
};

export function AppShell({
  mode,
  suite = 'seo',
  activeSecurityView = 'overview',
  securityProjectId,
  brandName,
  logoUrl,
  primaryColor = '#4361EE',
  user,
  organizations = [],
  activeOrgId,
  defaultProjectId,
  searchQuery = '',
  onSearchChange,
  activeBackgroundTasks = [],
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [sourcesOpen, setSourcesOpen] = useState(false);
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

  const isSecuritySuite = suite === 'security' && mode === 'agency';
  const effectiveAccent = isSecuritySuite ? '#D97757' : primaryColor;
  const canSwitchSuite = canAccessSecuritySuite(user.role);

  const projectIdMatch = pathname.match(/\/(?:agency|portal|security)\/projects\/([^/]+)/);
  const currentProjectId = projectIdMatch?.[1] ?? securityProjectId ?? null;
  const effectiveProjectId = currentProjectId ?? defaultProjectId ?? null;

  const projectHref = (slug: string) =>
    effectiveProjectId ? `/agency/projects/${effectiveProjectId}${slug}` : '/agency';

  const securityHref = (view?: 'overview' | 'findings' | 'code' | 'checklist' | 'reports' | 'evolve') => {
    const params = new URLSearchParams();
    if (effectiveProjectId) params.set('project', effectiveProjectId);
    if (view && view !== 'overview') params.set('view', view);
    const qs = params.toString();
    return qs ? `/security?${qs}` : '/security';
  };

  const suiteSwitchDestination = getSuiteSwitchTarget(
    pathname,
    isSecuritySuite ? 'security' : 'seo',
    effectiveProjectId
  );

  const navItems: NavItem[] =
    isSecuritySuite
      ? [
          { label: 'Security Overview', href: securityHref('overview'), icon: 'health', group: 'Security Suite' },
          { label: 'Findings & Leaks', href: securityHref('findings'), icon: 'seo', group: 'Audit' },
          { label: 'Code & Deps', href: securityHref('code'), icon: 'code', group: 'Audit' },
          { label: '103 Checklist', href: securityHref('checklist'), icon: 'checklist', group: 'Audit' },
          { label: 'Security Reports', href: securityHref('reports'), icon: 'reports', group: 'Audit' },
          { label: 'Self-Improve Evolve', href: securityHref('evolve'), icon: 'ai', group: 'Automation' },
          { label: 'Back to SEO Suite', href: suiteSwitchDestination, icon: 'overview', group: 'Workspace' },
        ]
      : mode === 'agency'
      ? [
          { label: 'Projects', href: '/agency', icon: 'overview', group: 'Workspace' },
          { label: 'Executive Rollup', href: '/agency/executive', icon: 'rankings', group: 'Workspace' },
          { label: 'Overview', href: projectHref(''), icon: 'seo', group: 'Project', needsProject: true },
          { label: 'Site Health', href: projectHref('/health'), icon: 'health', group: 'Project', needsProject: true },
          { label: 'Keywords', href: projectHref('/competitors'), icon: 'keywords', group: 'Project', needsProject: true },
          { label: 'Competitors', href: projectHref('/competitor-analysis'), icon: 'competitors', group: 'Project', needsProject: true },
          { label: 'Action Plan', href: projectHref('/action-plan'), icon: 'tasks', group: 'Project', needsProject: true },
          { label: 'Backlinks', href: projectHref('/backlinks'), icon: 'links', group: 'Project', needsProject: true },
          { label: 'AI Visibility', href: projectHref('/geo'), icon: 'ai', group: 'Project', needsProject: true },
          { label: 'Content', href: projectHref('/briefs'), icon: 'content', group: 'Project', needsProject: true },
          { label: 'Reports', href: projectHref('/reports'), icon: 'reports', group: 'Project', needsProject: true },
          { label: 'Integrations', href: '/agency/settings/integrations', icon: 'settings', group: 'Settings' },
          ...(user.role === 'agency_super_admin'
            ? ([{ label: 'Access & logins', href: '/agency/settings/access', icon: 'settings', group: 'Settings' }] as NavItem[])
            : []),
          { label: 'Client Portal Preview', href: '/portal', icon: 'overview', group: 'Settings' },
        ]
      : [
          { label: 'All Projects', href: '/portal', icon: 'overview' },
          {
            label: 'Overview',
            href: effectiveProjectId ? `/portal/projects/${effectiveProjectId}` : '/portal',
            icon: 'rankings',
            needsProject: true,
          },
          {
            label: 'Site Health',
            href: effectiveProjectId ? `/portal/projects/${effectiveProjectId}/health` : '/portal',
            icon: 'health',
            needsProject: true,
          },
          {
            label: 'Reports',
            href: effectiveProjectId ? `/portal/projects/${effectiveProjectId}/reports` : '/portal',
            icon: 'reports',
            needsProject: true,
          },
        ];

  function isActive(item: NavItem): boolean {
    if (isSecuritySuite) {
      if (item.label === 'Security Overview') return activeSecurityView === 'overview';
      if (item.label === 'Findings & Leaks') return activeSecurityView === 'findings';
      if (item.label === 'Code & Deps') return activeSecurityView === 'code';
      if (item.label === '103 Checklist') return activeSecurityView === 'checklist';
      if (item.label === 'Security Reports') return activeSecurityView === 'reports';
      return false;
    }
    if (item.needsProject && !effectiveProjectId) return false;
    if (item.href === '/agency' || item.href === '/portal') return pathname === item.href;
    const projectBase = `/${mode}/projects/${effectiveProjectId}`;
    if (item.href === projectBase) return pathname === projectBase;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }

  const isAgencyUser = user.role === 'agency_super_admin' || user.role === 'agency_analyst';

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
      data-suite={isSecuritySuite ? 'security' : 'seo'}
      className="min-h-screen flex bg-[#F6F7F9] text-[#111827]"
      style={{ '--accent-primary': effectiveAccent } as React.CSSProperties}
    >
      {canSwitchSuite && (
        <SuiteShortcutListener
          role={user.role}
          suite={isSecuritySuite ? 'security' : 'seo'}
          projectId={effectiveProjectId}
        />
      )}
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
        className={`fixed inset-y-0 left-0 z-50 w-[248px] border-r border-[#E6E8EC] bg-white flex flex-col justify-between px-3.5 py-5 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:w-[236px] lg:shrink-0 overflow-y-auto no-scrollbar ${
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
                  style={{ backgroundColor: effectiveAccent }}
                >
                  {isSecuritySuite ? (
                    <ShieldAlert className="w-4 h-4" />
                  ) : (
                    <Compass className="w-4 h-4" />
                  )}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#111827] truncate">
                  {brandName}
                </div>
                <div className="text-[11px] text-[#6B7280] uppercase tracking-wider">
                  {isSecuritySuite
                    ? 'Security Suite'
                    : mode === 'agency'
                    ? 'AssignXperts Hub'
                    : 'Client Portal'}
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
          <nav className="space-y-1.5">
            {navItems.map((item, idx) => {
              const Icon = iconMap[item.icon];
              const active = isActive(item);
              const disabled = item.needsProject && !effectiveProjectId;
              const showGroup = item.group && item.group !== navItems[idx - 1]?.group;
              return (
                <div key={item.label}>
                  {showGroup && (
                    <div
                      className={`px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF] ${
                        idx === 0 ? '' : 'pt-4'
                      }`}
                    >
                      {item.group}
                    </div>
                  )}
                  <Link
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    data-disabled={disabled ? 'true' : undefined}
                    title={disabled ? 'Open a project first' : undefined}
                    className="nav-pill"
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                </div>
              );
            })}
            {mode === 'portal' && isAgencyUser && (
              <Link
                href="/agency"
                className="mt-4 flex items-center gap-2.5 px-3 py-[7px] rounded-xl text-[13px] font-medium text-[#6B7280] border border-dashed border-[#E6E8EC] hover:text-[#111827] hover:bg-white/60"
              >
                <ChevronRight className="w-4 h-4 shrink-0 rotate-180" />
                <span className="truncate">Back to agency workspace</span>
              </Link>
            )}
          </nav>

          {/* Collapsible Data Sources Tree (SEO Agency Workspace only) */}
          {mode === 'agency' && !isSecuritySuite && (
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
                <KeyRound className="w-3.5 h-3.5 text-[#4361EE] shrink-0" />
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
        <header className="sticky top-0 z-30 h-16 px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 border-b border-[#E6E8EC]/80 bg-white/90 backdrop-blur-md">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-2xl">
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
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-white border border-[#E6E8EC] rounded-xl placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#4361EE] focus:ring-4 focus:ring-[#4361EE]/10 transition-shadow"
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0 relative">
            {mode === 'agency' &&
              user.role === 'agency_super_admin' &&
              organizations.length > 0 && (
                <OrgSwitcher
                  organizations={organizations}
                  activeOrgId={activeOrgId}
                  disabled={switchingOrg}
                  onSelect={handleOrgSwitch}
                />
              )}

            {canSwitchSuite && isSecuritySuite && (
              <button
                type="button"
                onClick={() => router.push(suiteSwitchDestination)}
                title="Switch back to SEO Suite (Ctrl+Shift+S)"
                className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: '#4361EE' }}
                />
                <span>SEO Suite</span>
                <kbd className="hidden xl:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded bg-[#F3F4F6] text-[#6B7280]">
                  Ctrl+Shift+S
                </kbd>
              </button>
            )}

            {mode === 'agency' && isSecuritySuite && (
              <span
                title="Security AI features strictly use Google Gemini keys — Anthropic Claude is hard-blocked."
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA] whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" />
                Gemini Only · $0 Claude
              </span>
            )}

            {mode === 'agency' &&
              !isSecuritySuite &&
              (process.env.NEXT_PUBLIC_DATA_MODE === 'live' ? (
                <span
                  title="Paid SEO data (DataForSEO) is live and counts against the monthly budget cap."
                  className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] whitespace-nowrap"
                >
                  <ShieldCheck className="w-3 h-3" />
                  Live data
                </span>
              ) : (
                <span
                  title="DataForSEO is in sandbox: keyword volumes, difficulty and rankings are sample data, not real."
                  className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FFF4ED] text-[#C2410C] border border-[#FED7AA] whitespace-nowrap"
                >
                  <ShieldCheck className="w-3 h-3" />
                  Sandbox data
                </span>
              ))}

            <button
              type="button"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Light mode' : 'Dark mode'}
              onClick={toggleTheme}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[#374151] hover:text-[#4361EE] hover:bg-[#EEF1FE] cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              aria-label="Notifications"
              onClick={() => setShowAlerts((v) => !v)}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[#374151] hover:text-[#4361EE] hover:bg-[#EEF1FE] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
            </button>

            {showAlerts && (
              <div className="absolute right-0 top-12 w-72 bg-white border border-[#E6E8EC] rounded-2xl shadow-lg p-4 z-40 text-xs">
                <div className="font-semibold text-[#111827] mb-1.5">
                  Notifications
                </div>
                <ul className="space-y-1.5 text-[#4B5563]">
                  <li>
                    <span className="font-medium text-[#111827]">Role:</span>{' '}
                    {user.role.replace(/_/g, ' ')}
                  </li>
                  <li>
                    <span className="font-medium text-[#111827]">Organization:</span>{' '}
                    {brandName}
                  </li>
                  <li className="text-[#6B7280]">No new alerts.</li>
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
                <EmailText className="block text-[11px] text-[#6B7280] leading-tight" email={user.email} />
              </div>
            </div>
          </div>
        </header>

        <main className="stagger flex-1 min-w-0 p-4 lg:p-6 overflow-x-hidden">{children}</main>
      </div>
      <OngoingTaskBadge
        suite={isSecuritySuite ? 'security' : 'seo'}
        brandName={brandName}
        serverActiveTasks={activeBackgroundTasks}
      />
    </div>
  );
}

function OrgSwitcher({
  organizations,
  activeOrgId,
  disabled,
  onSelect,
}: {
  organizations: Array<{ id: string; name: string; slug: string }>;
  activeOrgId: string;
  disabled?: boolean;
  onSelect: (orgId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Switch organization"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 h-9 pl-2.5 pr-2 rounded-full bg-white border border-[#E6E8EC] text-xs font-medium text-[#111827] hover:bg-[#F9FAFB] cursor-pointer disabled:opacity-60 max-w-[200px]"
      >
        <span className="w-5 h-5 rounded-full bg-[#F3F4F6] flex items-center justify-center shrink-0">
          <Building2 className="w-3 h-3 text-[#6B7280]" />
        </span>
        <span className="truncate hidden sm:inline">{active?.name}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#6B7280] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Organizations"
          className="absolute right-0 top-11 z-50 w-64 bg-white border border-[#E6E8EC] rounded-2xl shadow-lg p-1.5"
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
            Client organizations
          </div>
          <div className="max-h-72 overflow-y-auto">
            {organizations.map((org) => {
              const selected = org.id === active?.id;
              return (
                <button
                  key={org.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    setOpen(false);
                    if (!selected) onSelect(org.id);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-[13px] cursor-pointer ${
                    selected ? 'bg-[#F3F4F6] text-[#111827] font-medium' : 'text-[#374151] hover:bg-[#F9FAFB]'
                  }`}
                >
                  <span className="w-7 h-7 rounded-lg bg-[#111827] text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                    {org.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{org.name}</span>
                    <span className="block truncate text-[11px] text-[#9CA3AF]">{org.slug}</span>
                  </span>
                  {selected && <Check className="w-4 h-4 text-[#4361EE] shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
