'use client';

import { useEffect, useState } from 'react';
import { stableDate } from '@/lib/stable-format';
import { createPortal } from 'react-dom';
import { Loader2, Monitor, Plus, Smartphone, X } from 'lucide-react';
import { fitSerpText, type SerpDevice, type SerpFit } from '@/lib/serp-pixel-width';

interface CtrVariant {
  title: string;
  metaDescription: string;
  angle: string;
  rationale: string;
}

interface CompetitorSerpRow {
  rank: number;
  url: string;
  domain: string;
  title: string;
  description: string;
  isClient: boolean;
}

function PixelBar({ label, fit }: { label: string; fit: SerpFit }) {
  const pct = Math.min(100, Math.round((fit.widthPx / fit.maxPx) * 100));
  const over = fit.truncated;
  return (
    <div className="space-y-0.5">
      <div className="flex justify-between text-[10px] tabular-nums text-[#6B7280]">
        <span>{label}</span>
        <span className={over ? 'text-[#B91C1C] font-medium' : ''}>
          {fit.widthPx}/{fit.maxPx}px{over ? ' · truncated' : ''}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-[#E6E8EC] overflow-hidden">
        <div
          className={`h-full rounded-full ${
            over ? 'bg-[#DC2626]' : pct > 90 ? 'bg-[#F59E0B]' : 'bg-[#10B981]'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function SerpPreview({
  url,
  title,
  description,
  device,
}: {
  url: string;
  title: string;
  description: string;
  device: SerpDevice;
}) {
  const t = fitSerpText(title, device, 'title');
  const d = fitSerpText(description, device, 'description');
  return (
    <div className="space-y-2">
      <div
        className={`p-3 rounded-lg bg-white border border-[#E6E8EC] space-y-0.5 ${
          device === 'mobile' ? 'max-w-[360px]' : 'max-w-[600px]'
        }`}
      >
        <div className="text-[11px] text-[#6B7280] truncate">{url}</div>
        <div
          className={`font-medium text-[#1A0DAB] leading-snug ${
            device === 'mobile' ? 'text-[15px]' : 'text-base'
          }`}
        >
          {t.display}
        </div>
        <div className="text-xs text-[#4D5156] leading-relaxed">{d.display}</div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <PixelBar label="Title width" fit={t} />
        <PixelBar label="Description width" fit={d} />
      </div>
    </div>
  );
}

interface CtrResponse {
  result?: { diagnosis: string; variants: CtrVariant[] };
  currentTitle?: string | null;
  currentMetaDescription?: string | null;
  competitorSerp?: CompetitorSerpRow[];
  competitorSerpSource?: string | null;
  competitorSerpError?: string | null;
  error?: string;
}

export function CtrOptimizerModal({
  projectId,
  defaultUrl,
  onClose,
}: {
  projectId: string;
  defaultUrl: string;
  onClose: () => void;
}) {
  const [targetUrl, setTargetUrl] = useState(
    defaultUrl.startsWith('http') ? defaultUrl : `https://${defaultUrl}/`
  );
  const [targetQuery, setTargetQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [device, setDevice] = useState<SerpDevice>('desktop');
  const [diagnosis, setDiagnosis] = useState<string | null>(null);
  const [current, setCurrent] = useState<{ title: string; meta: string } | null>(null);
  const [variants, setVariants] = useState<CtrVariant[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorSerpRow[]>([]);
  const [competitorNote, setCompetitorNote] = useState<string | null>(null);
  const [createdIdx, setCreatedIdx] = useState<number | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  function applyResult(json: CtrResponse) {
    if (!json.result) return;
    setDiagnosis(json.result.diagnosis);
    setVariants(json.result.variants);
    setCurrent({
      title: json.currentTitle ?? '',
      meta: json.currentMetaDescription ?? '',
    });
    setCompetitors(json.competitorSerp ?? []);
    setCompetitorNote(
      json.competitorSerpError
        ? `Competitor SERP unavailable: ${json.competitorSerpError}`
        : json.competitorSerpSource
          ? `Source: ${json.competitorSerpSource}`
          : null
    );
  }

  // Reopening shows the last paid result for this page (docs/17), until it is run again.
  useEffect(() => {
    let cancelled = false;
    const url = defaultUrl.startsWith('http') ? defaultUrl : `https://${defaultUrl}/`;
    fetch(`/api/agency/projects/${projectId}/ctr-optimize?url=${encodeURIComponent(url)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { saved?: { input: { targetQuery?: string }; result: CtrResponse; savedAt: string }[] } | null) => {
        const latest = json?.saved?.[0];
        if (cancelled || !latest?.result?.result) return;
        setTargetQuery((q) => q || (latest.input.targetQuery ?? ''));
        applyResult(latest.result);
        setSavedAt(latest.savedAt);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, defaultUrl]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!targetUrl.trim() || !targetQuery.trim()) return;
    setLoading(true);
    setErrMsg(null);
    setVariants([]);
    setDiagnosis(null);
    setCurrent(null);
    setCompetitors([]);
    setCompetitorNote(null);
    setCreatedIdx(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/ctr-optimize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl: targetUrl.trim(),
          targetQuery: targetQuery.trim(),
        }),
      });
      const json = (await res.json()) as {
        result?: { diagnosis: string; variants: CtrVariant[] };
        currentTitle?: string | null;
        currentMetaDescription?: string | null;
        competitorSerp?: CompetitorSerpRow[];
        competitorSerpSource?: string | null;
        competitorSerpError?: string | null;
        error?: string;
      };
      if (!res.ok || !json.result) {
        setErrMsg(json.error ?? 'Failed to generate CTR variants.');
        return;
      }
      applyResult(json as CtrResponse);
      setSavedAt(new Date().toISOString());
    } catch {
      setErrMsg('Network error while generating CTR variants.');
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateTask(v: CtrVariant, idx: number) {
    const dt = fitSerpText(v.title, 'desktop', 'title');
    const md = fitSerpText(v.metaDescription, 'mobile', 'description');
    const res = await fetch(`/api/agency/projects/${projectId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: `Update title & meta on ${new URL(targetUrl).pathname || '/'} (${v.angle})`,
        description: `New Title (${v.title.length} chars, ~${dt.widthPx}px desktop): ${v.title}\nNew Meta (${v.metaDescription.length} chars, ~${md.widthPx}px mobile): ${v.metaDescription}\nRationale: ${v.rationale}`,
        category: 'on_page',
        priority: 'high',
        weekBucket: 'next_week',
        targetUrl: targetUrl.trim(),
        targetKeyword: targetQuery.trim(),
        clientVisible: true,
      }),
    });
    if (res.ok) setCreatedIdx(idx);
  }

  const DeviceToggle = (
    <div className="inline-flex rounded-lg border border-[#E6E8EC] p-0.5 bg-[#F9FAFB]">
      {(['desktop', 'mobile'] as const).map((d) => (
        <button
          key={d}
          type="button"
          onClick={() => setDevice(d)}
          aria-pressed={device === d}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
            device === d ? 'bg-white text-[#111827] shadow-sm' : 'text-[#6B7280]'
          }`}
        >
          {d === 'desktop' ? <Monitor className="w-3 h-3" /> : <Smartphone className="w-3 h-3" />}
          {d === 'desktop' ? 'Desktop' : 'Mobile'}
        </button>
      ))}
    </div>
  );

  const modalContent = (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[120]">
      <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#E6E8EC] pb-3">
          <div>
            <h3 className="text-base font-semibold text-[#111827]">
              AI CTR Title &amp; Meta Optimizer
            </h3>
            <p className="text-xs text-[#6B7280]">
              Pixel-checked Google title/meta rewrites, compared against the current top results.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg border border-[#E6E8EC] text-[#6B7280] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleGenerate(e)} className="flex flex-wrap gap-2">
          <input
            type="url"
            required
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="https://..."
            className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <input
            type="text"
            required
            value={targetQuery}
            onChange={(e) => setTargetQuery(e.target.value)}
            placeholder="Primary query (e.g., truck tail lifts)"
            className="w-full sm:w-56 px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4361EE] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {loading ? 'Optimizing...' : 'Generate 3 Variants'}
          </button>
        </form>

        {errMsg && (
          <div className="px-3.5 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {errMsg}
          </div>
        )}

        {diagnosis && savedAt && (
          <p className="text-[11px] text-[#6B7280]">
            Saved {stableDate(savedAt)}. It stays here until you generate again.
          </p>
        )}
        {diagnosis && (
          <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs text-[#374151]">
            <strong>Diagnosis:</strong> {diagnosis}
          </div>
        )}

        {(current || variants.length > 0) && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#111827]">Google preview</span>
            {DeviceToggle}
          </div>
        )}

        {current && (current.title || current.meta) && (
          <div className="p-4 rounded-xl border border-dashed border-[#D1D5DB] space-y-2">
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]">
              Current
            </span>
            <SerpPreview
              url={targetUrl}
              title={current.title || '(no title tag)'}
              description={current.meta || '(no meta description — Google will pick a snippet)'}
              device={device}
            />
          </div>
        )}

        {variants.length > 0 && (
          <div className="space-y-3">
            {variants.map((v, idx) => (
              <div
                key={idx}
                className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8]">
                    {v.angle}
                  </span>
                  <div className="flex items-center gap-2 text-[11px] text-[#6B7280] tabular-nums">
                    <span>
                      {v.title.length} / {v.metaDescription.length} chars
                    </span>
                    <button
                      type="button"
                      disabled={createdIdx === idx}
                      onClick={() => void handleCreateTask(v, idx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] font-medium cursor-pointer disabled:opacity-60"
                    >
                      <Plus className="w-3 h-3" />
                      {createdIdx === idx ? 'Task Added' : 'Create Sprint Task'}
                    </button>
                  </div>
                </div>
                <SerpPreview
                  url={targetUrl}
                  title={v.title}
                  description={v.metaDescription}
                  device={device}
                />
                <p className="text-[11px] text-[#6B7280]">{v.rationale}</p>
              </div>
            ))}
          </div>
        )}

        {(competitors.length > 0 || competitorNote) && variants.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#111827]">
                Competitor SERP for &ldquo;{targetQuery}&rdquo;
              </span>
              {competitorNote && (
                <span className="text-[10px] text-[#6B7280] truncate">{competitorNote}</span>
              )}
            </div>
            <div className="space-y-1.5">
              {competitors.slice(0, 8).map((c) => {
                const t = fitSerpText(c.title, device, 'title');
                return (
                  <div
                    key={`${c.rank}-${c.url}`}
                    className={`p-2.5 rounded-lg border text-xs ${
                      c.isClient ? 'bg-[#ECFDF5] border-[#A7F3D0]' : 'bg-white border-[#E6E8EC]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] text-[#6B7280] tabular-nums">
                      <span className="truncate">
                        #{c.rank} · {c.domain}
                        {c.isClient ? ' (you)' : ''}
                      </span>
                      <span className={t.truncated ? 'text-[#B91C1C]' : ''}>
                        {t.widthPx}px{t.truncated ? ' · truncated' : ''}
                      </span>
                    </div>
                    <div className="font-medium text-[#1A0DAB] truncate">{t.display}</div>
                    <div className="text-[#4D5156] line-clamp-2">{c.description}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
}
