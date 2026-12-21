'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, PlugZap, ShieldAlert, Trash2, Upload } from 'lucide-react';

type CmsType = 'wordpress' | 'shopify';
type SeoPlugin = 'none' | 'yoast' | 'rankmath';

interface Connection {
  id: string;
  cmsType: CmsType;
  siteUrl: string;
  accountLabel: string | null;
  seoPlugin: SeoPlugin;
  status: 'active' | 'error' | 'disabled';
  lastVerifiedAt: string | null;
  lastError: string | null;
}

interface LogRow {
  id: string;
  targetUrl: string;
  status: 'published' | 'failed';
  errorMessage: string | null;
  approvalBasis: 'client_approved' | 'super_admin_override';
  createdAt: string;
}

export interface PublishPayload {
  targetUrl: string;
  seoTitle?: string;
  metaDescription?: string;
  jsonLd?: string;
}

export interface PublishableTask {
  id: string;
  title: string;
  status: string;
  targetUrl: string | null;
  approvalStatus?: string;
  publishPayloadJson?: PublishPayload | null;
}

interface FieldChange {
  field: 'seoTitle' | 'metaDescription' | 'jsonLd';
  before: string | null;
  after: string;
}

const FIELD_LABEL: Record<FieldChange['field'], string> = {
  seoTitle: 'Title tag',
  metaDescription: 'Meta description',
  jsonLd: 'JSON-LD',
};

const inputCls =
  'w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#D1D5DB]';
const secondaryBtn =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] cursor-pointer disabled:opacity-60';
const primaryBtn =
  'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#E85D3F] text-white cursor-pointer disabled:opacity-60';

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
}) {
  return (
    <div className="inline-flex bg-white border border-[#E6E8EC] rounded-xl p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`px-3 py-1 rounded-lg cursor-pointer ${
            value === o.value ? 'bg-[#111827] text-white font-medium' : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ApprovalBadge({ status }: { status?: string }) {
  const map: Record<string, string> = {
    approved: 'bg-[#ECFDF5] text-[#059669]',
    changes_requested: 'bg-[#FFF4ED] text-[#C2410C]',
    pending: 'bg-[#F3F4F6] text-[#6B7280]',
  };
  const label: Record<string, string> = {
    approved: 'Client approved',
    changes_requested: 'Changes requested',
    pending: 'Awaiting client approval',
  };
  const s = status ?? 'pending';
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${map[s] ?? map.pending}`}>
      {label[s] ?? s}
    </span>
  );
}

export function CmsPublishingPanel({
  projectId,
  projectDomain,
  tasks,
  onTaskUpdated,
}: {
  projectId: string;
  projectDomain: string;
  tasks: PublishableTask[];
  onTaskUpdated: (taskId: string, patch: Partial<PublishableTask>) => void;
}) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/agency/projects/${projectId}/cms`);
    const json = (await res.json()) as {
      connection?: Connection | null;
      log?: LogRow[];
      canManageCredentials?: boolean;
      error?: string;
    };
    if (!res.ok) {
      setError(json.error ?? 'Failed to load CMS settings');
    } else {
      setConnection(json.connection ?? null);
      setLog(json.log ?? []);
      setCanManage(Boolean(json.canManageCredentials));
    }
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openTasks = useMemo(() => tasks.filter((t) => t.status !== 'done'), [tasks]);

  if (loading) {
    return (
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6 text-xs text-[#6B7280] flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading publishing settings…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">{error}</div>
      )}

      <ConnectionCard
        projectId={projectId}
        connection={connection}
        canManage={canManage}
        onSaved={(c) => setConnection(c)}
      />

      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <h3 className="text-sm font-semibold text-[#111827]">Changes to publish</h3>
        <p className="text-xs text-[#6B7280] mt-0.5 mb-4">
          Write the exact title, meta description or JSON-LD for a task. The client admin approves it in their
          portal, then you can publish it to the live site. Editing a change resets its approval.
        </p>
        {openTasks.length === 0 ? (
          <p className="text-xs text-[#6B7280] py-6 text-center">No open tasks. Add a task first.</p>
        ) : (
          <ul className="space-y-3">
            {openTasks.map((t) => (
              <TaskPublishRow
                key={t.id}
                projectId={projectId}
                projectDomain={projectDomain}
                task={t}
                hasConnection={Boolean(connection && connection.status !== 'disabled')}
                canOverride={canManage}
                onUpdated={(patch) => onTaskUpdated(t.id, patch)}
                onPublished={() => void load()}
              />
            ))}
          </ul>
        )}
      </div>

      {log.length > 0 && (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-[#111827] mb-3">Publish history</h3>
          <ul className="divide-y divide-[#F3F4F6] text-xs">
            {log.map((l) => (
              <li key={l.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[#111827]" title={l.targetUrl}>
                  {l.targetUrl}
                </span>
                <span className="flex items-center gap-2 shrink-0 text-[#6B7280]">
                  {l.approvalBasis === 'super_admin_override' && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C]">Override</span>
                  )}
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full ${
                      l.status === 'published' ? 'bg-[#ECFDF5] text-[#059669]' : 'bg-[#FEF2F2] text-[#991B1B]'
                    }`}
                    title={l.errorMessage ?? undefined}
                  >
                    {l.status === 'published' ? 'Published' : 'Failed'}
                  </span>
                  <span className="tabular-nums">{new Date(l.createdAt).toLocaleString()}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ConnectionCard({
  projectId,
  connection,
  canManage,
  onSaved,
}: {
  projectId: string;
  connection: Connection | null;
  canManage: boolean;
  onSaved: (c: Connection | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [cmsType, setCmsType] = useState<CmsType>(connection?.cmsType ?? 'wordpress');
  const [siteUrl, setSiteUrl] = useState(connection?.siteUrl ?? '');
  const [seoPlugin, setSeoPlugin] = useState<SeoPlugin>(connection?.seoPlugin ?? 'yoast');
  const [username, setUsername] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const body =
      cmsType === 'wordpress'
        ? { cmsType, siteUrl, seoPlugin, credentials: { username, applicationPassword: appPassword } }
        : { cmsType, siteUrl, seoPlugin: 'none', credentials: { accessToken } };
    const res = await fetch(`/api/agency/projects/${projectId}/cms`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { connection?: Connection; error?: string };
    setBusy(false);
    if (!res.ok || !json.connection) {
      setMsg({ ok: false, text: json.error ?? 'Could not save the connection.' });
      return;
    }
    setAppPassword('');
    setAccessToken('');
    setEditing(false);
    setMsg({ ok: true, text: `Connected as ${json.connection.accountLabel ?? 'verified account'}.` });
    onSaved(json.connection);
  }

  async function disconnect() {
    if (!window.confirm('Remove this CMS connection and delete its stored credentials?')) return;
    setBusy(true);
    const res = await fetch(`/api/agency/projects/${projectId}/cms`, { method: 'DELETE' });
    setBusy(false);
    if (res.ok) {
      onSaved(null);
      setMsg({ ok: true, text: 'Connection removed.' });
    }
  }

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <PlugZap className="w-4 h-4 text-[#6B7280]" /> CMS connection
          </h3>
          <p className="text-xs text-[#6B7280] mt-0.5">
            {connection
              ? `${connection.cmsType === 'wordpress' ? 'WordPress' : 'Shopify'} · ${connection.siteUrl}${
                  connection.accountLabel ? ` · ${connection.accountLabel}` : ''
                }`
              : 'Not connected. Publishing is optional; nothing is sent to your site until you connect it.'}
          </p>
          {connection?.status === 'error' && (
            <p className="text-xs text-[#991B1B] mt-1">Last error: {connection.lastError}</p>
          )}
        </div>
        {canManage ? (
          <div className="flex gap-2">
            {connection && (
              <button type="button" onClick={() => void disconnect()} disabled={busy} className={secondaryBtn}>
                <Trash2 className="w-3.5 h-3.5" /> Disconnect
              </button>
            )}
            <button type="button" onClick={() => setEditing((v) => !v)} className={secondaryBtn}>
              {connection ? 'Rotate credentials' : 'Connect'}
            </button>
          </div>
        ) : (
          <span className="text-[11px] text-[#9CA3AF]">Only a super admin can change credentials.</span>
        )}
      </div>

      {msg && (
        <p className={`mt-3 text-xs ${msg.ok ? 'text-[#059669]' : 'text-[#991B1B]'}`}>{msg.text}</p>
      )}

      {canManage && editing && (
        <form onSubmit={save} className="mt-4 pt-4 border-t border-[#E6E8EC] grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
            <Segmented
              value={cmsType}
              onChange={setCmsType}
              options={[
                { value: 'wordpress', label: 'WordPress' },
                { value: 'shopify', label: 'Shopify' },
              ]}
            />
            {cmsType === 'wordpress' && (
              <Segmented
                value={seoPlugin}
                onChange={setSeoPlugin}
                options={[
                  { value: 'yoast', label: 'Yoast' },
                  { value: 'rankmath', label: 'Rank Math' },
                  { value: 'none', label: 'No SEO plugin' },
                ]}
              />
            )}
          </div>
          <label className="sm:col-span-2 text-[11px] font-medium text-[#6B7280]">
            {cmsType === 'wordpress' ? 'Site URL (https)' : 'Store admin URL'}
            <input
              required
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              placeholder={cmsType === 'wordpress' ? 'https://www.example.com' : 'https://your-store.myshopify.com'}
              className={`${inputCls} mt-1`}
            />
          </label>
          {cmsType === 'wordpress' ? (
            <>
              <label className="text-[11px] font-medium text-[#6B7280]">
                WordPress username
                <input required value={username} onChange={(e) => setUsername(e.target.value)} className={`${inputCls} mt-1`} autoComplete="off" />
              </label>
              <label className="text-[11px] font-medium text-[#6B7280]">
                Application Password
                <input
                  required
                  type="password"
                  value={appPassword}
                  onChange={(e) => setAppPassword(e.target.value)}
                  placeholder="xxxx xxxx xxxx xxxx xxxx xxxx"
                  className={`${inputCls} mt-1`}
                  autoComplete="new-password"
                />
              </label>
            </>
          ) : (
            <label className="sm:col-span-2 text-[11px] font-medium text-[#6B7280]">
              Admin API access token
              <input
                required
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="shpat_…"
                className={`${inputCls} mt-1`}
                autoComplete="new-password"
              />
            </label>
          )}
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
            <span className="text-[11px] text-[#9CA3AF]">
              Credentials are verified, then stored encrypted (AES-256-GCM). They are never shown again.
            </span>
            <button type="submit" disabled={busy} className={primaryBtn}>
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              Verify & save
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function TaskPublishRow({
  projectId,
  projectDomain,
  task,
  hasConnection,
  canOverride,
  onUpdated,
  onPublished,
}: {
  projectId: string;
  projectDomain: string;
  task: PublishableTask;
  hasConnection: boolean;
  canOverride: boolean;
  onUpdated: (patch: Partial<PublishableTask>) => void;
  onPublished: () => void;
}) {
  const p = task.publishPayloadJson ?? null;
  const [open, setOpen] = useState(false);
  const [targetUrl, setTargetUrl] = useState(p?.targetUrl ?? task.targetUrl ?? `https://${projectDomain}/`);
  const [seoTitle, setSeoTitle] = useState(p?.seoTitle ?? '');
  const [metaDescription, setMetaDescription] = useState(p?.metaDescription ?? '');
  const [jsonLd, setJsonLd] = useState(p?.jsonLd ?? '');
  const [busy, setBusy] = useState<null | 'save' | 'preview' | 'publish'>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<FieldChange[] | null>(null);
  const [needsOverride, setNeedsOverride] = useState(false);
  const [overrideChecked, setOverrideChecked] = useState(false);

  async function save() {
    setBusy('save');
    setMsg(null);
    const body: PublishPayload = { targetUrl };
    if (seoTitle.trim()) body.seoTitle = seoTitle.trim();
    if (metaDescription.trim()) body.metaDescription = metaDescription.trim();
    if (jsonLd.trim()) body.jsonLd = jsonLd.trim();
    const res = await fetch(`/api/agency/projects/${projectId}/tasks/${task.id}/publish`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      task?: { approvalStatus: string; publishPayloadJson: PublishPayload };
      error?: string;
      issues?: Array<{ message: string }>;
    };
    setBusy(null);
    if (!res.ok || !json.task) {
      setMsg({ ok: false, text: json.error ?? json.issues?.[0]?.message ?? 'Could not save the change.' });
      return;
    }
    onUpdated({ approvalStatus: json.task.approvalStatus, publishPayloadJson: json.task.publishPayloadJson, targetUrl });
    setPreview(null);
    setMsg({ ok: true, text: 'Saved. The client admin can now approve it in their portal.' });
  }

  async function run(dryRun: boolean) {
    setBusy(dryRun ? 'preview' : 'publish');
    setMsg(null);
    const res = await fetch(`/api/agency/projects/${projectId}/tasks/${task.id}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dryRun, confirmOverride: !dryRun && overrideChecked }),
    });
    const json = (await res.json()) as {
      preview?: { changes: FieldChange[] };
      published?: { changes: FieldChange[] };
      error?: string;
      needsOverride?: boolean;
    };
    setBusy(null);
    if (!res.ok) {
      setNeedsOverride(Boolean(json.needsOverride));
      setMsg({ ok: false, text: json.error ?? 'Request failed.' });
      return;
    }
    if (json.preview) {
      setPreview(json.preview.changes);
      return;
    }
    setPreview(json.published?.changes ?? null);
    setNeedsOverride(false);
    setOverrideChecked(false);
    setMsg({ ok: true, text: 'Published to the live site and added to the chart annotations.' });
    onPublished();
  }

  const titleLen = seoTitle.trim().length;
  const descLen = metaDescription.trim().length;

  return (
    <li className="rounded-xl border border-[#E6E8EC] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className="min-w-0 text-left cursor-pointer">
          <div className="text-xs font-medium text-[#111827] truncate">{task.title}</div>
          <div className="text-[11px] text-[#6B7280] truncate">
            {p ? p.targetUrl : 'No proposed change yet'}
          </div>
        </button>
        <div className="flex items-center gap-2 shrink-0">
          {p && <ApprovalBadge status={task.approvalStatus} />}
          <button type="button" onClick={() => setOpen((v) => !v)} className={secondaryBtn}>
            {open ? 'Close' : p ? 'Review' : 'Propose change'}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-3 pt-3 border-t border-[#E6E8EC] space-y-3">
          <label className="block text-[11px] font-medium text-[#6B7280]">
            Page URL
            <input value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} className={`${inputCls} mt-1`} />
          </label>
          <label className="block text-[11px] font-medium text-[#6B7280]">
            <span className="flex justify-between">
              <span>Title tag</span>
              <span className={titleLen > 60 ? 'text-[#C2410C]' : ''}>{titleLen}/60</span>
            </span>
            <input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} className={`${inputCls} mt-1`} />
          </label>
          <label className="block text-[11px] font-medium text-[#6B7280]">
            <span className="flex justify-between">
              <span>Meta description</span>
              <span className={descLen > 155 ? 'text-[#C2410C]' : ''}>{descLen}/155</span>
            </span>
            <textarea
              rows={2}
              value={metaDescription}
              onChange={(e) => setMetaDescription(e.target.value)}
              className={`${inputCls} mt-1 resize-y`}
            />
          </label>
          <label className="block text-[11px] font-medium text-[#6B7280]">
            JSON-LD (optional)
            <textarea
              rows={3}
              value={jsonLd}
              onChange={(e) => setJsonLd(e.target.value)}
              placeholder='{"@context":"https://schema.org","@type":"Product", …}'
              className={`${inputCls} mt-1 font-mono resize-y`}
            />
          </label>

          {preview && (
            <div className="rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] p-3 space-y-2 text-[11px]">
              {preview.length === 0 && <div className="text-[#6B7280]">Nothing would change.</div>}
              {preview.map((c) => (
                <div key={c.field}>
                  <div className="font-medium text-[#111827]">{FIELD_LABEL[c.field]}</div>
                  <div className="text-[#991B1B] line-through break-words">{c.before ?? '(empty)'}</div>
                  <div className="text-[#059669] break-words">{c.after}</div>
                </div>
              ))}
            </div>
          )}

          {needsOverride && canOverride && (
            <label className="flex items-start gap-2 text-[11px] text-[#C2410C]">
              <input
                type="checkbox"
                checked={overrideChecked}
                onChange={(e) => setOverrideChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span className="flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                Publish without client approval. This is recorded as a super admin override.
              </span>
            </label>
          )}

          {msg && (
            <p className={`text-xs flex items-center gap-1 ${msg.ok ? 'text-[#059669]' : 'text-[#991B1B]'}`}>
              {msg.ok && <CheckCircle2 className="w-3.5 h-3.5" />}
              {msg.text}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" disabled={busy !== null} onClick={() => void save()} className={secondaryBtn}>
              {busy === 'save' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save change
            </button>
            <button
              type="button"
              disabled={busy !== null || !p || !hasConnection}
              title={!hasConnection ? 'Connect a CMS first' : !p ? 'Save the change first' : undefined}
              onClick={() => void run(true)}
              className={secondaryBtn}
            >
              {busy === 'preview' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
              Preview on site
            </button>
            <button
              type="button"
              disabled={busy !== null || !p || !hasConnection || (needsOverride && !overrideChecked)}
              onClick={() => void run(false)}
              className={primaryBtn}
            >
              {busy === 'publish' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              Publish
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
