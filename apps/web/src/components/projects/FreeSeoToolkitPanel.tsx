'use client';

import { useState } from 'react';
import { Activity, Copy, Check, Globe, Send } from 'lucide-react';
import { Select } from '@/components/ui/Select';

interface CruxMetricView {
  p75: number | null;
  rating: string;
  histogram: { goodPct: number; needsImprovementPct: number; poorPct: number } | null;
}

interface CruxResult {
  target: string;
  formFactor: string;
  available: boolean;
  collectionStart: string | null;
  collectionEnd: string | null;
  lcpMs: CruxMetricView;
  inpMs: CruxMetricView;
  cls: CruxMetricView;
  fcpMs: CruxMetricView;
  ttfbMs: CruxMetricView;
  note?: string | null;
}

interface WikidataEntity {
  id: string;
  label: string;
  description: string | null;
  wikidataUrl: string;
  wikipediaUrl: string | null;
}

export function FreeSeoToolkitPanel({
  projectId,
  defaultDomain,
  projectName,
}: {
  projectId: string;
  defaultDomain: string;
  projectName: string;
}) {
  const [cruxLoading, setCruxLoading] = useState(false);
  const [cruxFormFactor, setCruxFormFactor] = useState<'PHONE' | 'DESKTOP'>('PHONE');
  const [cruxResult, setCruxResult] = useState<CruxResult | null>(null);

  const [entityQuery, setEntityQuery] = useState(projectName);
  const [entityLoading, setEntityLoading] = useState(false);
  const [entities, setEntities] = useState<WikidataEntity[]>([]);
  const [jsonLd, setJsonLd] = useState<string>('');
  const [copiedLd, setCopiedLd] = useState(false);

  const [indexNowKey, setIndexNowKey] = useState('');
  const [indexNowUrls, setIndexNowUrls] = useState(
    defaultDomain.startsWith('http') ? defaultDomain : `https://${defaultDomain}/`
  );
  const [indexNowLoading, setIndexNowLoading] = useState(false);
  const [indexNowResult, setIndexNowResult] = useState<string | null>(null);

  const [localCity, setLocalCity] = useState('');
  const [localPhone, setLocalPhone] = useState('');
  const [localAddress, setLocalAddress] = useState('');
  const [localSchemaCopied, setLocalSchemaCopied] = useState(false);

  const localBusinessJsonLd = JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@type': 'LocalBusiness',
      name: projectName,
      url: defaultDomain.startsWith('http') ? defaultDomain : `https://${defaultDomain}/`,
      ...(localPhone.trim() ? { telephone: localPhone.trim() } : {}),
      address: {
        '@type': 'PostalAddress',
        ...(localAddress.trim() ? { streetAddress: localAddress.trim() } : {}),
        ...(localCity.trim() ? { addressLocality: localCity.trim() } : {}),
      },
      ...(localCity.trim() ? { areaServed: localCity.trim() } : {}),
    },
    null,
    2
  );

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runCrux() {
    setCruxLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/free-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'crux',
          formFactor: cruxFormFactor,
          mode: 'origin',
        }),
      });
      const json = (await res.json()) as { report?: CruxResult; error?: string };
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to fetch CrUX field report.');
        return;
      }
      setCruxResult(json.report ?? null);
    } finally {
      setCruxLoading(false);
    }
  }

  async function runWikidata(e: React.FormEvent) {
    e.preventDefault();
    if (!entityQuery.trim()) return;
    setEntityLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/free-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'wikidata', query: entityQuery.trim() }),
      });
      const json = (await res.json()) as {
        entities?: WikidataEntity[];
        jsonLd?: Record<string, unknown>;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Wikidata lookup failed.');
        return;
      }
      setEntities(json.entities ?? []);
      setJsonLd(json.jsonLd ? JSON.stringify(json.jsonLd, null, 2) : '');
    } finally {
      setEntityLoading(false);
    }
  }

  async function runIndexNow(e: React.FormEvent) {
    e.preventDefault();
    const urls = indexNowUrls
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (!indexNowKey.trim() || urls.length === 0) return;
    setIndexNowLoading(true);
    setErrorMsg(null);
    setIndexNowResult(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/free-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'indexnow',
          key: indexNowKey.trim(),
          urls,
        }),
      });
      const json = (await res.json()) as {
        submission?: { submittedCount: number; statusCode: number; accepted: boolean };
        error?: string;
      };
      if (!res.ok || !json.submission) {
        setErrorMsg(json.error ?? 'IndexNow submission failed.');
        return;
      }
      setIndexNowResult(
        json.submission.accepted
          ? `Submitted ${json.submission.submittedCount} URL(s) — HTTP ${json.submission.statusCode} Accepted.`
          : `IndexNow returned HTTP ${json.submission.statusCode}.`
      );
    } finally {
      setIndexNowLoading(false);
    }
  }

  async function copyJsonLd() {
    if (!jsonLd) return;
    await navigator.clipboard.writeText(jsonLd);
    setCopiedLd(true);
    setTimeout(() => setCopiedLd(false), 1600);
  }

  function badgeClass(rating: string) {
    if (rating === 'good') return 'bg-[#ECFDF5] text-[#059669]';
    if (rating === 'needs-improvement') return 'bg-[#FFFBEB] text-[#92400E]';
    if (rating === 'poor') return 'bg-[#FEF2F2] text-[#B91C1C]';
    return 'bg-[#F3F4F6] text-[#6B7280]';
  }

  return (
    <div className="mt-5 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-5">
      <div className="border-b border-[#E6E8EC] pb-3">
        <h2 className="text-sm font-semibold text-[#111827]">
          Free SEO tools
        </h2>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Pull real Chrome field Core Web Vitals, build verified JSON-LD <code>sameAs</code> entity links, and ping search engines instantly after publishing fixes.
        </p>
      </div>

      {errorMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 [&>*]:min-w-0 lg:grid-cols-3 gap-4">
        {/* 1. CrUX Real-User Field CWV */}
        <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-[#4361EE]" />
              Chrome UX field data
            </h3>
            <Select
              ariaLabel="CrUX form factor"
              value={cruxFormFactor}
              onChange={(v) => setCruxFormFactor(v as 'PHONE' | 'DESKTOP')}
              options={[
                { value: 'PHONE', label: 'Mobile' },
                { value: 'DESKTOP', label: 'Desktop' },
              ]}
              size="sm"
              className="w-24"
              buttonClassName="h-7 px-2 rounded-lg text-[11px]"
              menuClassName="left-auto right-0"
            />
          </div>
          <button
            type="button"
            onClick={() => void runCrux()}
            disabled={cruxLoading}
            className="w-full px-3 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {cruxLoading ? 'Checking CrUX...' : 'Check 28d Field Data'}
          </button>
          {cruxResult && (
            <div className="space-y-2 text-xs">
              {cruxResult.available ? (
                <div className="grid grid-cols-2 gap-1.5 tabular-nums">
                  {[
                    { label: 'LCP', m: cruxResult.lcpMs, unit: 'ms' },
                    { label: 'INP', m: cruxResult.inpMs, unit: 'ms' },
                    { label: 'CLS', m: cruxResult.cls, unit: '' },
                    { label: 'TTFB', m: cruxResult.ttfbMs, unit: 'ms' },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="p-2 rounded-lg bg-white border border-[#E6E8EC]"
                    >
                      <div className="text-[10px] text-[#6B7280]">{item.label} p75</div>
                      <div className="flex items-center justify-between gap-1 mt-0.5">
                        <span className="font-semibold text-[#111827]">
                          {item.m.p75 !== null ? `${item.m.p75}${item.unit}` : '—'}
                        </span>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded-full ${badgeClass(item.m.rating)}`}
                        >
                          {item.m.rating === 'needs-improvement' ? 'fair' : item.m.rating}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[#6B7280]">{cruxResult.note}</p>
              )}
            </div>
          )}
        </div>

        {/* 2. Wikidata Entity / sameAs JSON-LD */}
        <form
          onSubmit={(e) => void runWikidata(e)}
          className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-3"
        >
          <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-[#4F7CAC]" />
            Wikidata entity schema
          </h3>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={entityQuery}
              onChange={(e) => setEntityQuery(e.target.value)}
              placeholder="Topic or brand (e.g., Truck)"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-xl bg-white"
            />
            <button
              type="submit"
              disabled={entityLoading}
              className="px-3 py-1.5 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              {entityLoading ? '...' : 'Find'}
            </button>
          </div>
          {entities.length > 0 && (
            <div className="space-y-1.5 max-h-32 overflow-y-auto text-[11px]">
              {entities.map((ent) => (
                <div
                  key={ent.id}
                  className="p-1.5 rounded-lg bg-white border border-[#E6E8EC] flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#111827] truncate">
                      {ent.label} ({ent.id})
                    </div>
                    {ent.description && (
                      <div className="text-[#6B7280] truncate">{ent.description}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {jsonLd && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
                <span>JSON-LD snippet</span>
                <button
                  type="button"
                  onClick={() => void copyJsonLd()}
                  className="inline-flex items-center gap-1 text-[#111827] cursor-pointer"
                >
                  {copiedLd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedLd ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-2 rounded-lg bg-white border border-[#E6E8EC] text-[10px] overflow-x-auto max-h-24 text-[#374151]">
                {jsonLd}
              </pre>
            </div>
          )}
        </form>

        {/* 3. IndexNow ping */}
        <form
          onSubmit={(e) => void runIndexNow(e)}
          className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2.5"
        >
          <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-[#059669]" />
            IndexNow ping
          </h3>
          <input
            type="text"
            value={indexNowKey}
            onChange={(e) => setIndexNowKey(e.target.value)}
            placeholder="Host IndexNow key (8+ chars)"
            className="w-full px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-xl bg-white"
          />
          <textarea
            rows={2}
            value={indexNowUrls}
            onChange={(e) => setIndexNowUrls(e.target.value)}
            placeholder="One URL per line..."
            className="w-full px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-xl bg-white"
          />
          <button
            type="submit"
            disabled={indexNowLoading}
            className="w-full px-3 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {indexNowLoading ? 'Submitting...' : 'Ping Search Engines'}
          </button>
          {indexNowResult && (
            <div className="text-[11px] text-[#059669] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-2.5 py-1.5">
              {indexNowResult}
            </div>
          )}
        </form>
      </div>

      {/* Local SEO & LocalBusiness JSON-LD Generator */}
      <div className="p-4 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-[#111827]">
              LocalBusiness schema generator
            </h3>
            <p className="text-[11px] text-[#6B7280]">
              Generate copy-ready <code>LocalBusiness</code> JSON-LD for Google Maps / local pack alignment (NAP consistency).
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(localBusinessJsonLd);
              setLocalSchemaCopied(true);
              setTimeout(() => setLocalSchemaCopied(false), 1600);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer"
          >
            {localSchemaCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {localSchemaCopied ? 'Copied' : 'Copy LocalBusiness JSON-LD'}
          </button>
        </div>
        <div className="grid grid-cols-1 [&>*]:min-w-0 sm:grid-cols-3 gap-2">
          <input
            type="text"
            value={localCity}
            onChange={(e) => setLocalCity(e.target.value)}
            placeholder="City / Service Area (e.g., Melbourne VIC)"
            className="px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-xl bg-white"
          />
          <input
            type="text"
            value={localAddress}
            onChange={(e) => setLocalAddress(e.target.value)}
            placeholder="Street Address"
            className="px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-xl bg-white"
          />
          <input
            type="text"
            value={localPhone}
            onChange={(e) => setLocalPhone(e.target.value)}
            placeholder="Phone (+61 ...)"
            className="px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-xl bg-white"
          />
        </div>
        <pre className="p-2.5 rounded-lg bg-white border border-[#E6E8EC] text-[11px] overflow-x-auto max-h-32 text-[#374151]">
          {localBusinessJsonLd}
        </pre>
      </div>
    </div>
  );
}
