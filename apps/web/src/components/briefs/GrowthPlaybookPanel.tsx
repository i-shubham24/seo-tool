'use client';

import { useState } from 'react';
import { Code2, Layers, Link2, Loader2, Wrench } from 'lucide-react';

export interface GrowthArtifactItem {
  id: string;
  artifactType:
    | 'schema_jsonld'
    | 'internal_links'
    | 'programmatic_seo'
    | 'decay_refresh'
    | 'stage_strategist'
    | 'local_international';
  targetTopic: string;
  outputJson: Record<string, unknown>;
  modelUsed: string;
  createdAt: string;
}

interface GrowthPlaybookPanelProps {
  projectId: string;
  initialArtifacts: GrowthArtifactItem[];
}

export function GrowthPlaybookPanel({
  projectId,
  initialArtifacts,
}: GrowthPlaybookPanelProps) {
  const [artifacts, setArtifacts] =
    useState<GrowthArtifactItem[]>(initialArtifacts);
  const [artifactType, setArtifactType] =
    useState<GrowthArtifactItem['artifactType']>('schema_jsonld');
  const [topic, setTopic] = useState('');
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!topic.trim()) return;
    setGenerating(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/growth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ artifactType, targetTopic: topic.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to generate growth artifact');
        return;
      }
      if (json.artifact) {
        setArtifacts((prev) => [json.artifact, ...prev]);
        setTopic('');
      }
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="mt-6 bg-white border border-[#E6E8EC] rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#4361EE]" />
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">
              On-page generators
            </h2>
            <p className="text-[11px] text-[#6B7280]">
              Schema.org JSON-LD · Internal Link Map · Programmatic Page Templates
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={handleGenerate} className="mt-4 flex flex-wrap gap-2.5 items-center">
        <div className="inline-flex rounded-xl bg-[#F3F4F6] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setArtifactType('schema_jsonld')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
              artifactType === 'schema_jsonld'
                ? 'bg-white text-[#111827] font-medium shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Schema JSON-LD</span>
          </button>
          <button
            type="button"
            onClick={() => setArtifactType('internal_links')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
              artifactType === 'internal_links'
                ? 'bg-white text-[#111827] font-medium shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Internal Links</span>
          </button>
          <button
            type="button"
            onClick={() => setArtifactType('programmatic_seo')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
              artifactType === 'programmatic_seo'
                ? 'bg-white text-[#111827] font-medium shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Programmatic SEO</span>
          </button>
          <button
            type="button"
            onClick={() => setArtifactType('decay_refresh')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
              artifactType === 'decay_refresh'
                ? 'bg-white text-[#111827] font-medium shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            <span>Decay Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setArtifactType('stage_strategist')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
              artifactType === 'stage_strategist'
                ? 'bg-white text-[#111827] font-medium shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            <span>90-Day Stage Plan</span>
          </button>
          <button
            type="button"
            onClick={() => setArtifactType('local_international')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
              artifactType === 'local_international'
                ? 'bg-white text-[#111827] font-medium shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            <span>Local & Hreflang</span>
          </button>
        </div>

        <input
          type="text"
          required
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Topic or page template (e.g., product category, service guide)"
          className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
        />

        <button
          type="submit"
          disabled={generating || !topic.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
        >
          {generating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Wrench className="w-3.5 h-3.5" />
          )}
          <span>Generate</span>
        </button>
      </form>

      {errorMsg && (
        <div className="mt-3 px-3 py-2 rounded-xl bg-[#FEF2F2] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {artifacts.length > 0 && (
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          {artifacts.slice(0, 6).map((a) => (
            <div
              key={a.id}
              className="p-3.5 rounded-xl border border-[#E6E8EC] bg-[#F9FAFB] text-xs space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#111827] truncate">
                  {a.targetTopic}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] text-[10px] font-medium">
                  {a.artifactType.replace('_', ' ')}
                </span>
              </div>
              <pre className="p-2.5 rounded-lg bg-white border border-[#E6E8EC] text-[11px] max-h-48 overflow-auto font-mono">
                {JSON.stringify(a.outputJson, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
