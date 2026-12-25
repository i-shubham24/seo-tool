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
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#111827]">
              Ad Creatives — {selectedDomain || 'Select a domain'}
            </span>
            {current && (
              <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#EEF1FE] text-[#4361EE]">
                {current.status.replace('_', ' ')}
              </span>
            )}
          </div>
          {!current ? (
            <p className="text-[#6B7280]">
              Click &ldquo;Scan Ads Transparency&rdquo; to inspect active Search, Shopping &amp; Display ads.
            </p>
          ) : current.creatives.length === 0 ? (
            <div className="space-y-1.5 text-[#6B7280]">
              <p>{current.note}</p>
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
              {current.creatives.map((c, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-lg bg-white border border-[#E6E8EC] space-y-0.5"
                >
                  <div className="font-medium text-[#111827]">{c.headline}</div>
                  <div className="text-[11px] text-[#6B7280]">{c.snippet}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2.5">
          <div className="font-semibold text-[#111827]">
            Highest-CPC Commercial Keywords (Paid Bid Intent)
          </div>
          {commercialKeywords.length === 0 ? (
            <p className="text-[#6B7280]">
              Run &ldquo;Compare keywords&rdquo; above to load commercial Google Ads CPC bids for competitor keywords.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-[#E6E8EC]">
              {commercialKeywords.slice(0, 12).map((kw) => (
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
