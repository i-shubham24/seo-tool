'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Megaphone, RefreshCw } from 'lucide-react';
import { Select } from '@/components/ui/Select';

interface AdCreative {
  headline: string;
  format: string;
  snippet: string;
}

interface AdsSnapshot {
  domain: string;
  country: string;
  transparencyUrl: string;
  status: 'active' | 'none_detected' | 'link_only';
  advertiserName: string | null;
  formatsDetected: string[];
  creatives: AdCreative[];
  note: string;
  fetchedAt: string;
}

interface CommercialKeyword {
  keyword: string;
  cpcUsd: number;
  searchVolume: number | null;
  intent: string | null;
  clientPosition: number | null;
}

export function CompetitorAdsPanel({
  projectId,
  domains,
  defaultCountry,
}: {
  projectId: string;
  domains: string[];
  defaultCountry: string;
}) {
  const [selectedDomain, setSelectedDomain] = useState(
    domains[1] ?? domains[0] ?? ''
  );
  const [formatFilter, setFormatFilter] = useState<string>('ALL');
  const [kwSort, setKwSort] = useState<'cpc' | 'volume' | 'opportunity'>('cpc');
  const [snapshots, setSnapshots] = useState<Record<string, AdsSnapshot>>({});
  const [commercialKeywords, setCommercialKeywords] = useState<CommercialKeyword[]>([]);
  const [scanning, setScanning] = useState(false);

  async function loadAll() {
    const res = await fetch(`/api/agency/projects/${projectId}/competitor-ads`);
    if (res.ok) {
      const json = (await res.json()) as {
        snapshots?: Record<string, AdsSnapshot>;
        commercialKeywords?: CommercialKeyword[];
      };
      setSnapshots(json.snapshots ?? {});
      setCommercialKeywords(json.commercialKeywords ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleScan() {
    if (!selectedDomain) return;
    setScanning(true);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/competitor-ads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: selectedDomain, country: defaultCountry }),
      });
      if (res.ok) {
        const json = (await res.json()) as { snapshot?: AdsSnapshot };
        if (json.snapshot) {
          setSnapshots((prev) => ({
            ...prev,
            [selectedDomain]: json.snapshot!,
          }));
        }
      }
    } finally {
      setScanning(false);
    }
  }

  const current = selectedDomain ? snapshots[selectedDomain] : undefined;
  const filteredCreatives = (current?.creatives ?? []).filter(
    (c) => formatFilter === 'ALL' || c.format.toUpperCase() === formatFilter
  );
  const sortedCommercial = [...commercialKeywords].sort((a, b) => {
    if (kwSort === 'volume') return (b.searchVolume ?? 0) - (a.searchVolume ?? 0);
    if (kwSort === 'opportunity') {
      const score = (k: CommercialKeyword) =>
        (k.clientPosition === null ? 2 : k.clientPosition > 10 ? 1 : 0) * 1000 +
        k.cpcUsd * 10;
      return score(b) - score(a);
    }
    return b.cpcUsd - a.cpcUsd;
  });
  const fallbackUrl = selectedDomain
    ? `https://adstransparency.google.com/?region=${encodeURIComponent(defaultCountry)}&domain=${encodeURIComponent(selectedDomain)}`
    : null;

  return (
    <section className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Megaphone className="w-4 h-4 text-[#4361EE]" />
            <span>Competitor Ad &amp; Creative Spy ($0)</span>
          </h3>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Inspect Google Ads Transparency creatives alongside high-CPC commercial keywords competitors bid on.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            ariaLabel="Competitor domain"
            value={selectedDomain}
            onChange={setSelectedDomain}
            size="sm"
            className="w-48"
            options={domains.map((d, i) => ({
              value: d,
              label: i === 0 ? `${d} (you)` : d,
            }))}
          />
          <button
            type="button"
            disabled={scanning || !selectedDomain}
            onClick={() => void handleScan()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4361EE] text-white text-xs font-medium hover:bg-[#3651D4] cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning…' : 'Scan Ads Transparency'}
          </button>
          {(current?.transparencyUrl || fallbackUrl) && (
            <a
              href={current?.transparencyUrl ?? fallbackUrl!}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E6E8EC] text-xs text-[#374151] hover:bg-[#F9FAFB]"
            >
              Open Google Ads Center
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#111827]">
              Ad Creatives — {selectedDomain || 'Select a domain'}
            </span>
            <div className="flex items-center gap-1.5">
              <Select
                ariaLabel="Filter ad format"
                value={formatFilter}
                onChange={setFormatFilter}
                size="sm"
                className="w-28"
                options={[
                  { value: 'ALL', label: 'All formats' },
                  { value: 'SEARCH', label: 'Search' },
                  { value: 'SHOPPING', label: 'Shopping' },
                  { value: 'DISPLAY', label: 'Display' },
                  { value: 'VIDEO', label: 'Video' },
                ]}
              />
              {current && (
                <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#EEF1FE] text-[#4361EE]">
                  {current.status.replace('_', ' ')}
                </span>
              )}
            </div>
          </div>
          {!current ? (
            <p className="text-[#6B7280]">
              Click &ldquo;Scan Ads Transparency&rdquo; to inspect active Search, Shopping &amp; Display ads.
            </p>
          ) : filteredCreatives.length === 0 ? (
            <div className="space-y-1.5 text-[#6B7280]">
              <p>{current.creatives.length > 0 ? 'No creatives match the selected format filter.' : current.note}</p>
              <a
                href={current.transparencyUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#4361EE] hover:underline"
              >
                Inspect live ads directly on Google Ads Transparency Center
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ) : (
            <div className="space-y-2">
              {current.formatsDetected.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {current.formatsDetected.map((fmt) => (
                    <span
                      key={fmt}
                      className="px-2 py-0.5 rounded-full text-[10px] bg-[#ECFDF5] text-[#065F46]"
                    >
                      {fmt}
                    </span>
                  ))}
                </div>
              )}
              {filteredCreatives.map((c, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-lg bg-white border border-[#E6E8EC] space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#111827]">{c.headline}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#374151] shrink-0">
                      {c.format}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B7280]">{c.snippet}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#111827]">
              Commercial Keywords (Paid Bid Intent)
            </span>
            <Select
              ariaLabel="Sort commercial keywords"
              value={kwSort}
              onChange={(v) => setKwSort(v as 'cpc' | 'volume' | 'opportunity')}
              size="sm"
              className="w-40"
              options={[
                { value: 'cpc', label: 'Sort: Highest CPC ($)' },
                { value: 'volume', label: 'Sort: Search Volume' },
                { value: 'opportunity', label: 'Sort: SEO Opportunity' },
              ]}
            />
          </div>
          {sortedCommercial.length === 0 ? (
            <p className="text-[#6B7280]">
              Run &ldquo;Compare keywords&rdquo; above to load commercial Google Ads CPC bids for competitor keywords.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-[#E6E8EC]">
              {sortedCommercial.slice(0, 12).map((kw) => (
                <div
                  key={kw.keyword}
                  className="py-1.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#111827] truncate">{kw.keyword}</div>
                    <div className="text-[10px] text-[#6B7280]">
                      Vol: {kw.searchVolume ?? '—'} · Your rank:{' '}
                      {kw.clientPosition ? `#${kw.clientPosition}` : 'Not ranking'}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] text-[#065F46] font-semibold tabular-nums shrink-0">
                    ${kw.cpcUsd.toFixed(2)} CPC
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
