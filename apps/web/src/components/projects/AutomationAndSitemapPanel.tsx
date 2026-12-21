'use client';

import { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  FileCode2,
  Play,
  RefreshCw,
  Save,
} from 'lucide-react';

interface AutomationSettings {
  projectId: string;
  enableNightlySync: boolean;
  enableDecayAutoTasks: boolean;
  enableWeeklyDriftGuard: boolean;
  enableSitemapWatcher: boolean;
  enableMondayDigest: boolean;
  enableIndexnowOnDone: boolean;
  sitemapUrl: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
}

interface SitemapSnapshot {
  id: string;
  sitemapUrl: string;
  totalUrls: number;
  addedUrlsJson: string[];
  removedUrlsJson: string[];
  brokenSampleJson?: Array<{ url: string; status: number }>;
  checkedAt: string;
}

const TOGGLES: Array<{
  key: keyof Pick<
    AutomationSettings,
    | 'enableNightlySync'
    | 'enableDecayAutoTasks'
    | 'enableWeeklyDriftGuard'
    | 'enableSitemapWatcher'
    | 'enableMondayDigest'
    | 'enableIndexnowOnDone'
  >;
  label: string;
  desc: string;
}> = [
  {
    key: 'enableNightlySync',
    label: 'Nightly GSC / GA4 / Bing Sync',
    desc: 'Pull fresh 1st-party metrics every night at 02:00 UTC ($0).',
  },
  {
    key: 'enableSitemapWatcher',
    label: 'Weekly Sitemap Watcher',
    desc: 'Diff XML sitemap URLs every Monday 05:00 UTC to catch dropped or unexpected pages.',
  },
  {
    key: 'enableWeeklyDriftGuard',
    label: 'Weekly SEO Drift Guard',
    desc: 'Re-verify locked canonical, title, and robots baselines automatically.',
  },
  {
    key: 'enableDecayAutoTasks',
    label: 'Auto-Create Drift & Decay Tasks',
    desc: 'Create deduped Action Plan tasks automatically when contract drift is detected.',
  },
  {
    key: 'enableIndexnowOnDone',
    label: 'IndexNow Ping on Task Done',
    desc: 'Automatically ping IndexNow when a task with a target URL is marked done.',
  },
  {
    key: 'enableMondayDigest',
    label: 'Monday Executive Digest',
    desc: 'Flag project for automated Monday morning progress summary.',
  },
];

export function AutomationAndSitemapPanel({
  projectId,
  defaultDomain,
}: {
  projectId: string;
  defaultDomain: string;
}) {
  const defaultSitemap = defaultDomain.startsWith('http')
    ? `${defaultDomain.replace(/\/$/, '')}/sitemap.xml`
    : `https://${defaultDomain}/sitemap.xml`;

  const [settings, setSettings] = useState<AutomationSettings>({
    projectId,
    enableNightlySync: true,
    enableDecayAutoTasks: false,
    enableWeeklyDriftGuard: false,
    enableSitemapWatcher: false,
    enableMondayDigest: false,
    enableIndexnowOnDone: false,
    sitemapUrl: defaultSitemap,
    lastRunAt: null,
    lastStatus: null,
  });
  const [snapshots, setSnapshots] = useState<SitemapSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/automations`);
      if (res.ok) {
        const json = (await res.json()) as {
          automation?: AutomationSettings;
          snapshots?: SitemapSnapshot[];
        };
        if (json.automation) {
          setSettings({
            ...json.automation,
            sitemapUrl: json.automation.sitemapUrl ?? defaultSitemap,
          });
        }
        setSnapshots(json.snapshots ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleSave() {
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/automations`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enableNightlySync: settings.enableNightlySync,
          enableDecayAutoTasks: settings.enableDecayAutoTasks,
          enableWeeklyDriftGuard: settings.enableWeeklyDriftGuard,
          enableSitemapWatcher: settings.enableSitemapWatcher,
          enableMondayDigest: settings.enableMondayDigest,
          enableIndexnowOnDone: settings.enableIndexnowOnDone,
          sitemapUrl: settings.sitemapUrl?.trim() || defaultSitemap,
        }),
      });
      const json = (await res.json()) as {
        automation?: AutomationSettings;
        error?: string;
      };
      if (!res.ok) {
        setStatusMsg(json.error ?? 'Failed to save automation settings.');
        return;
      }
      if (json.automation) setSettings(json.automation);
      setStatusMsg('Automation rules saved.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRunAutopilot() {
    setRunning(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/automations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runSitemapCheck: true, runDriftCheck: true }),
      });
      const json = (await res.json()) as {
        automation?: AutomationSettings;
        snapshot?: SitemapSnapshot | null;
        sitemapError?: string | null;
        driftCheckedCount?: number;
        driftDetectedCount?: number;
        tasksCreatedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setStatusMsg(json.error ?? 'Autopilot run failed.');
        return;
      }
      if (json.automation) setSettings(json.automation);
      await loadData();
      setStatusMsg(
        json.sitemapError
          ? `Drift checked (${json.driftCheckedCount ?? 0}), sitemap note: ${json.sitemapError}`
          : `Autopilot complete: ${json.snapshot?.totalUrls ?? 0} sitemap URLs, ${json.driftDetectedCount ?? 0} drift alerts, ${json.tasksCreatedCount ?? 0} tasks created.`
      );
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              SEO Automation Autopilot &amp; Sitemap Watcher
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Zero-cost scheduled sitemap diffs, contract drift guards, and IndexNow auto-pings.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save Rules'}
          </button>
          <button
            type="button"
            onClick={handleRunAutopilot}
            disabled={running || loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {running ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {running ? 'Running…' : 'Run Autopilot Now'}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {TOGGLES.map((t) => {
          const checked = Boolean(settings[t.key]);
          return (
            <label
              key={t.key}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 hover:border-emerald-500/40"
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, [t.key]: e.target.checked }))
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-emerald-600"
              />
              <div className="space-y-0.5">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {t.label}
                </div>
                <div className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {t.desc}
                </div>
              </div>
            </label>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3">
        <div className="flex flex-1 items-center gap-2">
          <FileCode2 className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            type="url"
            value={settings.sitemapUrl ?? ''}
            onChange={(e) =>
              setSettings((prev) => ({ ...prev, sitemapUrl: e.target.value }))
            }
            placeholder={defaultSitemap}
            className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <Activity className="h-3.5 w-3.5" />
          <span>
            Last run:{' '}
            {settings.lastRunAt
              ? `${new Date(settings.lastRunAt).toLocaleString()} (${settings.lastStatus ?? 'ok'})`
              : 'Never'}
          </span>
        </div>
      </div>

      {snapshots.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Sitemap Diff History
          </h4>
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Checked</th>
                  <th className="px-3 py-2 font-medium">Total URLs</th>
                  <th className="px-3 py-2 font-medium">Added</th>
                  <th className="px-3 py-2 font-medium">Removed</th>
                  <th className="px-3 py-2 font-medium">Broken (sample)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {snapshots.slice(0, 5).map((snap) => (
                  <tr key={snap.id} className="text-slate-700 dark:text-slate-300">
                    <td className="px-3 py-2 whitespace-nowrap">
                      {new Date(snap.checkedAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-mono">{snap.totalUrls}</td>
                    <td className="px-3 py-2 font-mono text-emerald-600 dark:text-emerald-400">
                      +{snap.addedUrlsJson?.length ?? 0}
                    </td>
                    <td className="px-3 py-2 font-mono text-rose-600 dark:text-rose-400">
                      -{snap.removedUrlsJson?.length ?? 0}
                    </td>
                    <td
                      className={`px-3 py-2 font-mono ${
                        (snap.brokenSampleJson?.length ?? 0) > 0
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {snap.brokenSampleJson?.length ?? 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(snapshots[0]?.brokenSampleJson?.length ?? 0) > 0 && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3 space-y-1">
              <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                Broken URLs listed in the latest sitemap
              </p>
              <ul className="space-y-0.5 text-xs">
                {snapshots[0]!.brokenSampleJson!.slice(0, 10).map((b) => (
                  <li key={b.url} className="flex items-center gap-2 min-w-0">
                    <span className="shrink-0 font-mono text-rose-600 dark:text-rose-400">
                      {b.status}
                    </span>
                    <span className="truncate text-slate-700 dark:text-slate-300">{b.url}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Fix or remove these from the sitemap — Google wastes crawl budget on them.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
