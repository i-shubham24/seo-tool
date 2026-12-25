'use client';

import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileSearch,
  Link2,
  Loader2,
  XCircle,
} from 'lucide-react';

interface LinkSuggestionRow {
  id: string;
  sourceUrl: string;
  targetUrl: string;
  anchorText: string;
  targetKeyword: string;
  reason: string;
  status: 'pending' | 'applied' | 'dismissed';
}

interface ContentGradeRow {
  id: string;
  targetUrl: string;
  targetKeyword: string;
  overallScore: number;
  wordCountGap: number;
  missingEntitiesJson: string[];
  missingH2Json: string[];
  eeatChecklistJson: Array<{ signal: string; present: boolean; fix: string }>;
  aiRecommendationsJson: string[];
  modelUsed: string;
  createdAt: string;
}

export function ContentGraderAndLinksPanel({
  projectId,
  defaultDomain,
}: {
  projectId: string;
  defaultDomain: string;
}) {
  const defaultUrl = defaultDomain.startsWith('http')
    ? defaultDomain
    : `https://${defaultDomain}/`;

  const [targetUrl, setTargetUrl] = useState(defaultUrl);
  const [targetKeyword, setTargetKeyword] = useState('');
  const [grading, setGrading] = useState(false);
  const [reports, setReports] = useState<ContentGradeRow[]>([]);
  const [comparedNote, setComparedNote] = useState<string | null>(null);

  const [links, setLinks] = useState<LinkSuggestionRow[]>([]);
  const [generatingLinks, setGeneratingLinks] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function loadAll() {
    const [gRes, lRes] = await Promise.all([
      fetch(`/api/agency/projects/${projectId}/content-grade`),
      fetch(`/api/agency/projects/${projectId}/internal-links`),
    ]);
    if (gRes.ok) {
      const j = (await gRes.json()) as { reports: ContentGradeRow[] };
      setReports(j.reports ?? []);
    }
    if (lRes.ok) {
      const j = (await lRes.json()) as { suggestions: LinkSuggestionRow[] };
      setLinks(j.suggestions ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [projectId]);

  async function handleGrade(e: React.FormEvent) {
    e.preventDefault();
    if (!targetUrl.trim() || !targetKeyword.trim()) return;
    setGrading(true);
    setErrMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/content-grade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl: targetUrl.trim(),
          targetKeyword: targetKeyword.trim(),
        }),
      });
      const j = (await res.json()) as {
        error?: string;
        competitorsUsed?: string[];
        competitorSource?: string;
        serpError?: string | null;
      };
      if (!res.ok) {
        setErrMsg(j.error ?? 'Content grading failed.');
        return;
      }
      const used = j.competitorsUsed ?? [];
      const hosts = used.map((u) => {
        try {
          return new URL(u).hostname.replace(/^www\./, '');
        } catch {
          return u;
        }
      });
      setComparedNote(
        used.length === 0
          ? 'No competitor pages could be fetched — graded against best practice only.'
          : `Compared against ${used.length} ${
              j.competitorSource === 'live_serp' ? 'live top-ranking' : 'saved competitor'
            } page${used.length === 1 ? '' : 's'}: ${hosts.join(', ')}`
      );
      await loadAll();
    } finally {
      setGrading(false);
    }
  }

  async function handleGenerateLinks() {
    setGeneratingLinks(true);
    setErrMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/internal-links`, {
        method: 'POST',
      });
      if (!res.ok) {
        setErrMsg('Failed to generate internal link suggestions.');
        return;
      }
      await loadAll();
    } finally {
      setGeneratingLinks(false);
    }
  }

  async function handleUpdateLink(id: string, status: 'applied' | 'dismissed') {
    const res = await fetch(`/api/agency/projects/${projectId}/internal-links`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    if (res.ok) await loadAll();
  }

  const latest = reports[0] ?? null;

  return (
    <div className="mt-6 space-y-5">
      {errMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {errMsg}
        </div>
      )}

      {/* 1. On-Page Content Grader & E-E-A-T Auditor */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <div className="border-b border-[#E6E8EC] pb-3">
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <FileSearch className="w-4 h-4 text-[#4361EE]" />
            On-Page Content Grader &amp; E-E-A-T Scorer
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Compare any live URL against top competitor depth, Wikidata semantic entities, missing H2 subtopics, and E-E-A-T trust signals.
          </p>
        </div>

        <form onSubmit={(e) => void handleGrade(e)} className="flex flex-wrap gap-2">
          <input
            type="url"
            required
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder={defaultUrl}
            className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <input
            type="text"
            required
            value={targetKeyword}
            onChange={(e) => setTargetKeyword(e.target.value)}
            placeholder="Target keyword (e.g., truck tail lifts)"
            className="w-64 px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <button
            type="submit"
            disabled={grading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {grading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {grading ? 'Grading...' : 'Grade Page'}
          </button>
        </form>

        {comparedNote && <p className="text-[11px] text-[#6B7280]">{comparedNote}</p>}

        {latest && (
          <div className="grid grid-cols-1 [&>*]:min-w-0 lg:grid-cols-3 gap-4 pt-2">
            <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#6B7280]">Content Score</span>
                <span className="text-2xl font-semibold text-[#111827] tabular-nums">
                  {latest.overallScore}/100
                </span>
              </div>
              <div className="text-xs text-[#374151] tabular-nums">
                Word Count Gap:{' '}
                <strong>
                  {latest.wordCountGap > 0
                    ? `+${latest.wordCountGap} words needed`
                    : `${Math.abs(latest.wordCountGap)} words ahead`}
                </strong>
              </div>
              {latest.missingEntitiesJson.length > 0 && (
                <div className="pt-1">
                  <div className="text-[11px] font-medium text-[#6B7280] mb-1">
                    Missing Entities
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {latest.missingEntitiesJson.map((e) => (
                      <span
                        key={e}
                        className="px-2 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-[11px]"
                      >
                        {e}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2">
              <div className="text-xs font-semibold text-[#111827]">
                E-E-A-T Trust Checklist
              </div>
              <ul className="space-y-1.5 text-xs">
                {latest.eeatChecklistJson.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    {item.present ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-medium text-[#111827]">{item.signal}:</span>{' '}
                      <span className="text-[#6B7280]">{item.fix}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2">
              <div className="text-xs font-semibold text-[#111827]">
                Missing Subtopics &amp; Priority Edits
              </div>
              {latest.missingH2Json.length > 0 && (
                <div className="text-[11px] text-[#374151]">
                  <strong>Add H2s:</strong> {latest.missingH2Json.join(' · ')}
                </div>
              )}
              <ul className="space-y-1 text-xs text-[#374151] list-disc pl-4">
                {latest.aiRecommendationsJson.map((rec, idx) => (
                  <li key={idx}>{rec}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* 2. Internal Link Anchor & Placement Finder */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E8EC] pb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[#4361EE]" />
              Internal Link Anchor &amp; Placement Finder
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Exact source page → anchor text → striking-distance target URL pairs generated from synced Search Console performance.
            </p>
          </div>
          <button
            type="button"
            disabled={generatingLinks}
            onClick={() => void handleGenerateLinks()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {generatingLinks && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {generatingLinks ? 'Analyzing...' : 'Find Internal Link Opportunities'}
          </button>
        </div>

        {links.length === 0 ? (
          <p className="text-xs text-[#6B7280]">
            Click &ldquo;Find Internal Link Opportunities&rdquo; to map high-authority donor pages to striking-distance URLs.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#E6E8EC] text-left text-[#6B7280]">
                  <th className="py-2 pr-3">Add Link On (Source)</th>
                  <th className="py-2 pr-3">Anchor Text</th>
                  <th className="py-2 pr-3">Point To (Target)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {links.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-3 text-[#111827] max-w-[200px] truncate">
                      {l.sourceUrl}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[#4361EE]">
                      {l.anchorText}
                    </td>
                    <td className="py-2.5 pr-3 text-[#374151] max-w-[200px] truncate">
                      {l.targetUrl}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] capitalize ${
                          l.status === 'applied'
                            ? 'bg-[#ECFDF5] text-[#059669]'
                            : l.status === 'dismissed'
                              ? 'bg-[#F3F4F6] text-[#6B7280]'
                              : 'bg-[#FFFBEB] text-[#92400E]'
                        }`}
                      >
                        {l.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {l.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleUpdateLink(l.id, 'applied')}
                            className="px-2 py-1 rounded-lg bg-[#ECFDF5] text-[#059669] font-medium cursor-pointer"
                          >
                            Applied
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleUpdateLink(l.id, 'dismissed')}
                            className="px-2 py-1 rounded-lg border border-[#E6E8EC] text-[#6B7280] cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </>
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
  );
}
