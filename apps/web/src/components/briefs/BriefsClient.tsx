'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  Loader2,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import {
  GrowthPlaybookPanel,
  type GrowthArtifactItem,
} from '@/components/briefs/GrowthPlaybookPanel';
import { ContentGraderAndLinksPanel } from '@/components/briefs/ContentGraderAndLinksPanel';
import type { AppRole } from '@seo/db/schema';

export interface ContentBriefItem {
  id: string;
  targetKeyword: string;
  country: string;
  language: string;
  serpUrlsJson: string[];
  coreEeatScore: number | null;
  briefMarkdown: string;
  structuredBriefJson: {
    targetWordCountRange?: string;
    searchIntent?: string;
    recommendedTitleTags?: string[];
    outlineH2H3?: Array<{
      level: 2 | 3;
      heading: string;
      purpose: string;
      keyPoints: string[];
      targetEntities: string[];
    }>;
    requiredEntities?: string[];
    coreEeatChecklist?: string[];
    uniqueAngle?: string;
  };
  modelUsed: string;
  createdAt: string;
}

interface BriefsClientProps {
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  project: {
    id: string;
    name: string;
    domain: string;
    targetCountry: string;
    targetLanguage: string;
  };
  initialBriefs: ContentBriefItem[];
  initialKeyword?: string;
  initialGrowthArtifacts?: GrowthArtifactItem[];
}

export function BriefsClient({
  user,
  organization,
  project,
  initialBriefs,
  initialKeyword = '',
  initialGrowthArtifacts = [],
}: BriefsClientProps) {
  const [briefs, setBriefs] = useState<ContentBriefItem[]>(initialBriefs);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialBriefs[0]?.id ?? null
  );
  const [targetKeyword, setTargetKeyword] = useState(initialKeyword);
  const [country, setCountry] = useState(project.targetCountry || 'US');
  const [language, setLanguage] = useState(project.targetLanguage || 'en');
  const [forceRefresh, setForceRefresh] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [polling, setPolling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const selectedBrief = briefs.find((b) => b.id === selectedId) ?? briefs[0] ?? null;

  useEffect(() => {
    if (!polling) return;
    const baselineCount = briefs.length;
    let attempts = 0;
    const timer = setInterval(async () => {
      attempts += 1;
      try {
        const res = await fetch(`/api/agency/projects/${project.id}/briefs`);
        if (res.ok) {
          const json = (await res.json()) as { briefs: ContentBriefItem[] };
          if (json.briefs.length > baselineCount) {
            setBriefs(json.briefs);
            setSelectedId(json.briefs[0]?.id ?? null);
            setPolling(false);
            setStatusMessage('Content brief generated and saved.');
            return;
          }
        }
      } catch {
        // retry on next interval
      }
      if (attempts >= 20) {
        setPolling(false);
        setStatusMessage(
          'Brief job is still running in the background. Refresh shortly to view.'
        );
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [polling, briefs.length, project.id]);

  async function handleGenerateBrief(e: React.FormEvent) {
    e.preventDefault();
    if (!targetKeyword.trim()) return;
    setSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const res = await fetch(`/api/agency/projects/${project.id}/briefs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetKeyword: targetKeyword.trim(),
          country: country.trim().toUpperCase(),
          language: language.trim().toLowerCase(),
          forceRefresh:
            user.role === 'agency_super_admin' ? forceRefresh : false,
        }),
      });
      const json = (await res.json()) as { error?: string; jobId?: string };
      if (!res.ok) {
        setErrorMessage(json.error ?? 'Failed to enqueue content brief');
        return;
      }
      setTargetKeyword('');
      setPolling(true);
      setStatusMessage(
        `Queued content brief job (${json.jobId ?? 'queued'}). Scraping Top 10 SERP URLs and running CORE-EEAT synthesis...`
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyMarkdown(markdown: string) {
    await navigator.clipboard.writeText(markdown);
    setCopiedMarkdown(true);
    setTimeout(() => setCopiedMarkdown(false), 1800);
  }

  const filteredBriefs = briefs.filter((b) =>
    searchQuery.trim()
      ? b.targetKeyword.toLowerCase().includes(searchQuery.trim().toLowerCase())
      : true
  );

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#E85D3F"
      user={user}
      activeOrgId={organization.id}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
    >
      {/* Header & Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <Link
            href={`/agency/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Overview
          </Link>
          <div>
            <h1 className="text-base font-semibold text-[#111827]">
              {project.name} — Content Briefs & CORE-EEAT Optimizer
            </h1>
            <p className="text-xs text-[#6B7280]">{project.domain}</p>
          </div>
        </div>

        <div className="inline-flex flex-wrap sm:flex-nowrap rounded-xl bg-white border border-[#E6E8EC] p-0.5 text-xs">
          <Link
            href={`/agency/projects/${project.id}`}
            className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Overview
          </Link>
          <Link
            href={`/agency/projects/${project.id}/health`}
            className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Site Health
          </Link>
          <Link
            href={`/agency/projects/${project.id}/competitors`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Competitors & Gap
          </Link>
          <Link
            href={`/agency/projects/${project.id}/backlinks`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Backlinks
          </Link>
          <Link
            href={`/agency/projects/${project.id}/geo`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            AI Visibility
          </Link>
          <Link
            href={`/agency/projects/${project.id}/briefs`}
            className="px-3 py-1 rounded-lg bg-[#F3F4F6] text-[#111827] font-medium whitespace-nowrap"
          >
            Content Briefs
          </Link>
          <Link
            href={`/agency/projects/${project.id}/reports`}
            className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Reports
          </Link>
        </div>
      </div>

      {/* Generate Brief Bar */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 mb-5">
        <form
          onSubmit={handleGenerateBrief}
          className="flex flex-wrap items-end gap-3"
        >
          <div className="flex-1 min-w-[220px]">
            <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
              Target Keyword
            </label>
            <input
              type="text"
              required
              value={targetKeyword}
              onChange={(e) => setTargetKeyword(e.target.value)}
              placeholder="e.g., enterprise technical seo audit"
              className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl focus:outline-none focus:border-[#E85D3F]"
            />
          </div>

          <div className="w-24">
            <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
              Country
            </label>
            <input
              type="text"
              maxLength={2}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl uppercase"
            />
          </div>

          <div className="w-24">
            <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
              Language
            </label>
            <input
              type="text"
              maxLength={10}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl lowercase"
            />
          </div>

          {user.role === 'agency_super_admin' && (
            <label className="flex items-center gap-1.5 text-xs text-[#4B5563] pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={forceRefresh}
                onChange={(e) => setForceRefresh(e.target.checked)}
              />
              <span>Force Refresh SERP</span>
            </label>
          )}

          <button
            type="submit"
            disabled={submitting || polling}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium hover:opacity-95 cursor-pointer disabled:opacity-60"
          >
            {submitting || polling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileText className="w-3.5 h-3.5" />
            )}
            <span>{polling ? 'Generating Brief...' : 'Generate Brief'}</span>
          </button>
        </form>

        {statusMessage && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#EFF6FF] border border-[#DBEAFE] text-xs text-[#1E40AF]">
            {statusMessage}
          </div>
        )}
        {errorMessage && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {errorMessage}
          </div>
        )}
      </div>

      {/* Bento Grid: Saved Briefs List + Structured Detail */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-4 bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
            <h2 className="text-sm font-semibold text-[#111827]">
              Generated Briefs
            </h2>
            <span className="text-xs text-[#6B7280] tabular-nums">
              {filteredBriefs.length} saved
            </span>
          </div>

          {filteredBriefs.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#6B7280]">
              No briefs yet. Enter a target keyword above to run SERP + Crawl4AI
              analysis.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {filteredBriefs.map((brief) => {
                const active = selectedBrief?.id === brief.id;
                return (
                  <li key={brief.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(brief.id)}
                      className={`w-full text-left px-3.5 py-3 rounded-xl border transition-colors cursor-pointer ${
                        active
                          ? 'border-[#E85D3F] bg-[#FFF4ED]'
                          : 'border-[#E6E8EC] bg-white hover:bg-[#FAFAFB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#111827] truncate">
                          {brief.targetKeyword}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151] tabular-nums shrink-0">
                          {brief.country}/{brief.language}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-[#6B7280]">
                        <span>{brief.modelUsed}</span>
                        <span className="tabular-nums">
                          {brief.createdAt.slice(0, 10)}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="xl:col-span-8 space-y-5">
          {!selectedBrief ? (
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-10 text-center text-sm text-[#6B7280]">
              Select or generate a content brief to inspect H2/H3 outline,
              entities, and CORE-EEAT recommendations.
            </div>
          ) : (
            <>
              <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6E8EC]">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      {selectedBrief.targetKeyword}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#6B7280]">
                      <span className="px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]">
                        Intent:{' '}
                        {selectedBrief.structuredBriefJson.searchIntent ??
                          'mixed'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] tabular-nums">
                        Words:{' '}
                        {selectedBrief.structuredBriefJson
                          .targetWordCountRange ?? '—'}
                      </span>
                      {selectedBrief.coreEeatScore !== null && (
                        <span className="px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] tabular-nums">
                          CORE-EEAT: {selectedBrief.coreEeatScore}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      handleCopyMarkdown(selectedBrief.briefMarkdown)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
                  >
                    {copiedMarkdown ? (
                      <Check className="w-3.5 h-3.5 text-[#059669]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedMarkdown ? 'Copied Markdown' : 'Copy Brief'}
                    </span>
                  </button>
                </div>

                {selectedBrief.structuredBriefJson.uniqueAngle && (
                  <div className="mt-3 p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs text-[#374151]">
                    <span className="font-semibold text-[#111827]">
                      Unique Angle:{' '}
                    </span>
                    {selectedBrief.structuredBriefJson.uniqueAngle}
                  </div>
                )}

                {selectedBrief.structuredBriefJson.recommendedTitleTags &&
                  selectedBrief.structuredBriefJson.recommendedTitleTags.length >
                    0 && (
                    <div className="mt-4">
                      <h3 className="text-xs font-semibold text-[#111827] mb-1.5">
                        Recommended Title Tags
                      </h3>
                      <ul className="space-y-1 text-xs text-[#374151]">
                        {selectedBrief.structuredBriefJson.recommendedTitleTags.map(
                          (title, idx) => (
                            <li
                              key={idx}
                              className="px-3 py-1.5 rounded-lg bg-[#F9FAFB]"
                            >
                              {title}
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  )}

                {selectedBrief.structuredBriefJson.requiredEntities &&
                  selectedBrief.structuredBriefJson.requiredEntities.length >
                    0 && (
                    <div className="mt-4">
                      <h3 className="text-xs font-semibold text-[#111827] mb-1.5">
                        Required Semantic Entities
                      </h3>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedBrief.structuredBriefJson.requiredEntities.map(
                          (entity) => (
                            <span
                              key={entity}
                              className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]"
                            >
                              {entity}
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  )}

                {selectedBrief.structuredBriefJson.outlineH2H3 &&
                  selectedBrief.structuredBriefJson.outlineH2H3.length > 0 && (
                    <div className="mt-4">
                      <h3 className="text-xs font-semibold text-[#111827] mb-2">
                        Structured H2 / H3 Outline
                      </h3>
                      <div className="space-y-2.5">
                        {selectedBrief.structuredBriefJson.outlineH2H3.map(
                          (sec, idx) => (
                            <div
                              key={idx}
                              className={`p-3 rounded-xl border border-[#E6E8EC] ${
                                sec.level === 3 ? 'ml-4 bg-[#FAFAFB]' : 'bg-white'
                              }`}
                            >
                              <div className="text-xs font-semibold text-[#111827]">
                                H{sec.level}: {sec.heading}
                              </div>
                              <div className="text-[11px] text-[#6B7280] mt-0.5">
                                {sec.purpose}
                              </div>
                              <ul className="mt-1.5 list-disc list-inside text-xs text-[#374151] space-y-0.5">
                                {sec.keyPoints.map((pt, pIdx) => (
                                  <li key={pIdx}>{pt}</li>
                                ))}
                              </ul>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  )}

                {selectedBrief.structuredBriefJson.coreEeatChecklist &&
                  selectedBrief.structuredBriefJson.coreEeatChecklist.length >
                    0 && (
                    <div className="mt-4">
                      <h3 className="text-xs font-semibold text-[#111827] mb-2">
                        CORE-EEAT Quality Checklist
                      </h3>
                      <ul className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs text-[#374151]">
                        {selectedBrief.structuredBriefJson.coreEeatChecklist.map(
                          (item, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-1.5 p-2 rounded-lg bg-[#F9FAFB]"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" />
                              <span>{item}</span>
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  )}
              </div>

              {/* Analyzed Competitors + Full Markdown */}
              <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
                <div className="flex items-center gap-2 mb-2">
                  <FileText className="w-4 h-4 text-[#4F7CAC]" />
                  <h3 className="text-xs font-semibold text-[#111827]">
                    Analyzed Top SERP URLs ({selectedBrief.serpUrlsJson.length})
                  </h3>
                </div>
                <ul className="space-y-1 text-xs text-[#4F7CAC] mb-4">
                  {selectedBrief.serpUrlsJson.map((url) => (
                    <li key={url} className="truncate">
                      {url}
                    </li>
                  ))}
                </ul>
                <pre className="p-3 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC] text-[11px] text-[#374151] whitespace-pre-wrap max-h-72 overflow-y-auto">
                  {selectedBrief.briefMarkdown}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>

      {/* M8: On-Page Content Grader, E-E-A-T & Internal Link Placement Finder */}
      <ContentGraderAndLinksPanel
        projectId={project.id}
        defaultDomain={project.domain}
      />

      {/* Phase 2E: Growth Skills Pack (Schema JSON-LD, Internal Links, Programmatic SEO) */}
      <GrowthPlaybookPanel
        projectId={project.id}
        initialArtifacts={initialGrowthArtifacts}
      />
    </AppShell>
  );
}
