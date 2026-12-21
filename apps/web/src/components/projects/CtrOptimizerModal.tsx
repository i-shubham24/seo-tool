'use client';

import { useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';

interface CtrVariant {
  title: string;
  metaDescription: string;
  angle: string;
  rationale: string;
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
  const [diagnosis, setDiagnosis] = useState<string | null>(null);
  const [variants, setVariants] = useState<CtrVariant[]>([]);
  const [createdIdx, setCreatedIdx] = useState<number | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!targetUrl.trim() || !targetQuery.trim()) return;
    setLoading(true);
    setErrMsg(null);
    setVariants([]);
    setDiagnosis(null);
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
        error?: string;
      };
      if (!res.ok || !json.result) {
        setErrMsg(json.error ?? 'Failed to generate CTR variants.');
        return;
      }
      setDiagnosis(json.result.diagnosis);
      setVariants(json.result.variants);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateTask(v: CtrVariant, idx: number) {
    const res = await fetch(`/api/agency/projects/${projectId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: `Update title & meta on ${new URL(targetUrl).pathname || '/'} (${v.angle})`,
        description: `New Title (${v.title.length} chars): ${v.title}\nNew Meta (${v.metaDescription.length} chars): ${v.metaDescription}\nRationale: ${v.rationale}`,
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

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
      <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-[#E6E8EC] pb-3">
          <div>
            <h3 className="text-base font-semibold text-[#111827]">
              AI CTR Title &amp; Meta Optimizer
            </h3>
            <p className="text-xs text-[#6B7280]">
              Generate pixel-safe Google title/meta rewrites with live SERP preview.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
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
            className="w-56 px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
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

        {diagnosis && (
          <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs text-[#374151]">
            <strong>Diagnosis:</strong> {diagnosis}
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
                    <span>Title: {v.title.length}/60 ch</span>
                    <span>Meta: {v.metaDescription.length}/155 ch</span>
                    <button
                      type="button"
                      onClick={() => void handleCreateTask(v, idx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E85D3F] text-white font-medium cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      {createdIdx === idx ? 'Task Added' : 'Create Task'}
                    </button>
                  </div>
                </div>
                {/* Google SERP Preview */}
                <div className="p-3 rounded-lg bg-white border border-[#E6E8EC] space-y-0.5">
                  <div className="text-[11px] text-[#6B7280] truncate">{targetUrl}</div>
                  <div className="text-sm font-medium text-[#2563EB] leading-snug">
                    {v.title}
                  </div>
                  <div className="text-xs text-[#374151] leading-relaxed">
                    {v.metaDescription}
                  </div>
                </div>
                <p className="text-[11px] text-[#6B7280]">{v.rationale}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
