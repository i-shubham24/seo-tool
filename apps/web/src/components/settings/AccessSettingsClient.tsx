'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy, KeyRound, RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { Select } from '@/components/ui/Select';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { EmailText } from '@/components/ui/EmailText';
import { stableDate } from '@/lib/stable-format';
import type { AppRole } from '@seo/db/schema';
import type { AccessOverview } from '@/lib/user-admin';

const card = 'bg-white border border-[#E6E8EC] rounded-2xl p-5';
const input =
  'w-full px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl text-[#111827] placeholder:text-[#9CA3AF]';
const label = 'block text-[11px] font-medium text-[#6B7280] mb-1';
const btn =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer';
const ghostBtn =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-[#E6E8EC] text-[#374151] hover:bg-[#F9FAFB] cursor-pointer disabled:opacity-60';

const ROLE_LABEL = { client_admin: 'Client admin', client_viewer: 'Viewer' } as const;

/** Readable random password (no look-alike characters). */
function generatePassword(length = 12): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

async function callJson(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fieldErrors = json?.details?.fieldErrors as Record<string, string[]> | undefined;
    const first = fieldErrors ? Object.values(fieldErrors).flat()[0] : undefined;
    throw new Error(first ?? json.error ?? 'Request failed');
  }
  return json;
}

interface Props {
  user: { name: string; email: string; role: AppRole };
  organization: { id: string; name: string; whiteLabelLogoUrl: string | null };
  initial: AccessOverview;
}

export function AccessSettingsClient({ user, organization, initial }: Props) {
  const [data, setData] = useState<AccessOverview>(initial);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Own password
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [signOutOthers, setSignOutOthers] = useState(false);

  // New client login
  const [orgId, setOrgId] = useState(initial.organizations[0]?.id ?? '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'client_admin' | 'client_viewer'>('client_admin');
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Per-row password reset
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState('');

  const org = data.organizations.find((o) => o.id === orgId);
  const projectName = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of data.organizations) for (const p of o.projects) m.set(p.id, p.name);
    return m;
  }, [data]);

  async function refresh() {
    setData(await callJson('/api/admin/users', 'GET'));
  }

  async function changeOwnPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPw !== confirmPw) {
      setNotice({ kind: 'error', text: 'The new passwords do not match' });
      return;
    }
    setBusy('own');
    setNotice(null);
    try {
      await callJson('/api/account/password', 'POST', {
        currentPassword: currentPw,
        newPassword: newPw,
        signOutOthers,
      });
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setNotice({
        kind: 'ok',
        text: signOutOthers
          ? 'Admin password changed. Everyone else using this login has been signed out.'
          : 'Admin password changed. Share the new password with your team.',
      });
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function createLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy('create');
    setNotice(null);
    setCreated(null);
    try {
      await callJson('/api/admin/users', 'POST', {
        organizationId: orgId,
        name,
        email,
        password,
        role,
        projectIds: role === 'client_viewer' ? projectIds : [],
      });
      setCreated({ email: email.trim().toLowerCase(), password });
      setCopied(false);
      setName('');
      setEmail('');
      setPassword('');
      setProjectIds([]);
      await refresh();
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function resetPassword(login: AccessOverview['logins'][number]) {
    setBusy(`reset:${login.userId}`);
    setNotice(null);
    try {
      await callJson('/api/admin/users', 'PATCH', {
        action: 'reset_password',
        organizationId: login.organizationId,
        userId: login.userId,
        password: resetPw,
      });
      setCreated({ email: login.email, password: resetPw });
      setCopied(false);
      setResetFor(null);
      setResetPw('');
      setNotice({ kind: 'ok', text: `New password set for ${login.email}. They have been signed out.` });
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function removeLogin(login: AccessOverview['logins'][number]) {
    if (!window.confirm(`Remove ${login.email}'s access to ${login.organizationName}? They will be signed out.`)) return;
    setBusy(`remove:${login.userId}`);
    setNotice(null);
    try {
      await callJson('/api/admin/users', 'DELETE', { organizationId: login.organizationId, userId: login.userId });
      await refresh();
      setNotice({ kind: 'ok', text: `${login.email} no longer has access.` });
    } catch (err) {
      setNotice({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const loginUrl = typeof window !== 'undefined' ? `${window.location.origin}/login` : '/login';
  const shareText = created ? `Sign in: ${loginUrl}\nEmail: ${created.email}\nPassword: ${created.password}` : '';

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#4361EE"
      user={user}
      activeOrgId={organization.id}
    >
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <Link
          href="/agency"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Projects
        </Link>
        <div>
          <h1 className="text-[22px] sm:text-2xl font-bold uppercase tracking-tight text-[#111827] leading-tight">Access &amp; logins</h1>
          <p className="text-xs text-[#6B7280]">
            Set the shared agency admin password and create read-only logins for clients.
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`mb-4 px-4 py-2.5 rounded-xl text-xs border ${
            notice.kind === 'ok'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)] gap-5 items-start">
        <form onSubmit={changeOwnPassword} className={card}>
          <div className="flex items-center gap-2 mb-1">
            <KeyRound className="w-4 h-4 text-[#4361EE]" />
            <h2 className="text-sm font-semibold text-[#111827]">Agency admin password</h2>
          </div>
          <p className="text-xs text-[#6B7280] mb-4">
            Changes the password for <EmailText className="font-medium text-[#111827]" email={user.email} />, the login your
            SEO team shares. At least 8 characters.
          </p>
          <div className="space-y-3">
            <div>
              <label className={label} htmlFor="cur-pw">Current password</label>
              <PasswordInput id="cur-pw" autoComplete="current-password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} className={input} required />
            </div>
            <div>
              <label className={label} htmlFor="new-pw">New password</label>
              <PasswordInput id="new-pw" autoComplete="new-password" minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} className={input} required />
            </div>
            <div>
              <label className={label} htmlFor="confirm-pw">Repeat new password</label>
              <PasswordInput id="confirm-pw" autoComplete="new-password" minLength={8} value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} className={input} required />
            </div>
            <label className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
              <input type="checkbox" checked={signOutOthers} onChange={(e) => setSignOutOthers(e.target.checked)} />
              Sign out everyone else using this login
            </label>
            <button type="submit" disabled={busy === 'own'} className={btn}>
              {busy === 'own' ? 'Saving…' : 'Change admin password'}
            </button>
          </div>
        </form>

        <div className="space-y-5 min-w-0">
          <form onSubmit={createLogin} className={card}>
            <div className="flex items-center gap-2 mb-1">
              <UserPlus className="w-4 h-4 text-[#4361EE]" />
              <h2 className="text-sm font-semibold text-[#111827]">Create a client login</h2>
            </div>
            <p className="text-xs text-[#6B7280] mb-4">
              Clients get the read-only portal: dashboards and published reports. They can never run paid checks or
              crawls.
            </p>
            {data.organizations.length === 0 ? (
              <p className="text-xs text-[#6B7280]">Add a client and project first.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <span className={label}>Client</span>
                  <Select
                    value={orgId}
                    onChange={(v) => {
                      setOrgId(v);
                      setProjectIds([]);
                    }}
                    ariaLabel="Client"
                    className="w-full"
                    options={data.organizations.map((o) => ({ value: o.id, label: o.name }))}
                  />
                </div>
                <div>
                  <span className={label}>Access</span>
                  <Select
                    value={role}
                    onChange={(v) => setRole(v as 'client_admin' | 'client_viewer')}
                    ariaLabel="Access level"
                    className="w-full"
                    options={[
                      { value: 'client_admin', label: 'Client admin: all projects of this client' },
                      { value: 'client_viewer', label: 'Viewer: only the projects I pick' },
                    ]}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="cl-name">Name</label>
                  <input id="cl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam (Aurex)" className={input} required />
                </div>
                <div>
                  <label className={label} htmlFor="cl-email">Email (their username)</label>
                  <input id="cl-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@client.com" className={input} required />
                </div>
                <div className="md:col-span-2">
                  <label className={label} htmlFor="cl-pw">Password</label>
                  <div className="flex gap-2">
                    <input id="cl-pw" type="text" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" className={`${input} font-mono`} required />
                    <button type="button" className={ghostBtn} onClick={() => setPassword(generatePassword())}>
                      <RefreshCw className="w-3 h-3" /> Generate
                    </button>
                  </div>
                </div>
                {role === 'client_viewer' && (
                  <div className="md:col-span-2">
                    <span className={label}>Projects they can see</span>
                    {org && org.projects.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {org.projects.map((p) => (
                          <label key={p.id} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#E6E8EC] text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={projectIds.includes(p.id)}
                              onChange={(e) =>
                                setProjectIds((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id)))
                              }
                            />
                            {p.name} <span className="text-[#9CA3AF]">{p.domain}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#6B7280]">This client has no projects yet.</p>
                    )}
                  </div>
                )}
                <div className="md:col-span-2">
                  <button type="submit" disabled={busy === 'create'} className={btn}>
                    {busy === 'create' ? 'Creating…' : 'Create login'}
                  </button>
                </div>
              </div>
            )}
            {created && (
              <div className="mt-4 p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
                <div className="font-medium mb-1">Login ready. Send these details to the client:</div>
                <pre className="font-mono text-[11px] whitespace-pre-wrap text-[#064E3B]">{shareText}</pre>
                <div className="flex items-center gap-3 mt-2">
                  <button
                    type="button"
                    className={ghostBtn}
                    onClick={() => {
                      void navigator.clipboard.writeText(shareText);
                      setCopied(true);
                    }}
                  >
                    {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {copied ? 'Copied' : 'Copy'}
                  </button>
                  <span className="text-[11px]">The password is only shown now; you can set a new one any time.</span>
                </div>
              </div>
            )}
          </form>

          <div className={card}>
            <h2 className="text-sm font-semibold text-[#111827] mb-3">Client logins ({data.logins.length})</h2>
            {data.logins.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No client logins yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] text-[#6B7280] border-b border-[#F3F4F6]">
                      <th className="py-2 pr-3 font-medium">Login</th>
                      <th className="py-2 pr-3 font-medium">Client</th>
                      <th className="py-2 pr-3 font-medium">Access</th>
                      <th className="py-2 pr-3 font-medium">Last sign-in</th>
                      <th className="py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.logins.map((l) => (
                      <tr key={`${l.organizationId}:${l.userId}`} className="border-b border-[#F3F4F6] align-top">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-[#111827]">{l.name}</div>
                          <EmailText className="block text-[#6B7280]" email={l.email} />
                        </td>
                        <td className="py-2.5 pr-3">{l.organizationName}</td>
                        <td className="py-2.5 pr-3">
                          <div>{ROLE_LABEL[l.role]}</div>
                          <div className="text-[11px] text-[#6B7280]">
                            {l.role === 'client_admin'
                              ? 'All projects'
                              : l.projectIds.map((id) => projectName.get(id) ?? 'Unknown').join(', ') || 'No projects'}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-[#6B7280]">
                          {l.lastSignInAt ? stableDate(l.lastSignInAt) : 'Never'}
                        </td>
                        <td className="py-2.5 text-right">
                          {resetFor === l.userId ? (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <input
                                value={resetPw}
                                onChange={(e) => setResetPw(e.target.value)}
                                placeholder="New password"
                                minLength={8}
                                className={`${input} w-36 font-mono py-1`}
                                aria-label={`New password for ${l.email}`}
                              />
                              <button type="button" className={ghostBtn} onClick={() => setResetPw(generatePassword())}>
                                Generate
                              </button>
                              <button
                                type="button"
                                className={ghostBtn}
                                disabled={resetPw.length < 8 || busy === `reset:${l.userId}`}
                                onClick={() => void resetPassword(l)}
                              >
                                Save
                              </button>
                              <button type="button" className={ghostBtn} onClick={() => setResetFor(null)}>
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                className={ghostBtn}
                                onClick={() => {
                                  setResetFor(l.userId);
                                  setResetPw('');
                                }}
                              >
                                <KeyRound className="w-3 h-3" /> Reset password
                              </button>
                              <button
                                type="button"
                                className={`${ghostBtn} text-[#B91C1C]`}
                                disabled={busy === `remove:${l.userId}`}
                                onClick={() => void removeLogin(l)}
                              >
                                <Trash2 className="w-3 h-3" /> Remove
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
