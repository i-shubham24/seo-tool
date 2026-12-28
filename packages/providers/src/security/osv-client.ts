import { sha256Hex } from '../normalize.js';
import type { SecurityIntelCacheStore } from './external-intel.js';
import { makeSecurityFinding, type SecurityFinding, type SecuritySeverity } from './types.js';

export interface ParsedDependency {
  ecosystem: 'npm' | 'PyPI';
  name: string;
  version: string;
  sourceFile: string;
}

export interface OsvVulnerabilitySummary {
  id: string;
  summary?: string;
  details?: string;
  severity?: Array<{ type: string; score: string }>;
  database_specific?: { severity?: string };
  aliases?: string[];
}

export function extractDependenciesFromLockfiles(
  files: Array<{ path: string; content: string }>
): ParsedDependency[] {
  const deps = new Map<string, ParsedDependency>();
  const add = (dep: ParsedDependency) => {
    const cleanVer = dep.version.replace(/^[\^~>=<v\s]+/, '').split('(')[0]?.trim() ?? '';
    if (!dep.name || !cleanVer || cleanVer === '*' || cleanVer === 'latest' || cleanVer.startsWith('workspace:')) {
      return;
    }
    const key = `${dep.ecosystem}:${dep.name}@${cleanVer}`;
    if (!deps.has(key)) {
      deps.set(key, { ...dep, version: cleanVer });
    }
  };

  // Track directories that already have a real lockfile so package.json lower-bounds
  // (e.g. ^8.3.0) do not produce duplicate advisories over pinned lockfile versions.
  const dirsWithLockfile = new Set<string>();
  for (const file of files) {
    const lower = file.path.toLowerCase();
    if (
      lower.endsWith('package-lock.json') ||
      lower.endsWith('pnpm-lock.yaml') ||
      lower.endsWith('yarn.lock')
    ) {
      const slash = lower.lastIndexOf('/');
      dirsWithLockfile.add(slash >= 0 ? lower.slice(0, slash) : '');
    }
  }

  for (const file of files) {
    const lower = file.path.toLowerCase();
    if (lower.endsWith('package-lock.json')) {
      try {
        const parsed = JSON.parse(file.content) as {
          packages?: Record<string, { version?: string }>;
          dependencies?: Record<string, { version?: string }>;
        };
        if (parsed.packages) {
          for (const [pkgPath, meta] of Object.entries(parsed.packages)) {
            if (!pkgPath || !meta?.version) continue;
            const idx = pkgPath.lastIndexOf('node_modules/');
            const name = idx >= 0 ? pkgPath.slice(idx + 'node_modules/'.length) : pkgPath;
            if (name) add({ ecosystem: 'npm', name, version: meta.version, sourceFile: file.path });
          }
        } else if (parsed.dependencies) {
          for (const [name, meta] of Object.entries(parsed.dependencies)) {
            if (meta?.version) add({ ecosystem: 'npm', name, version: meta.version, sourceFile: file.path });
          }
        }
      } catch {
        // skip malformed JSON
      }
    } else if (lower.endsWith('pnpm-lock.yaml')) {
      // Matches entries like `/lodash@4.17.20:` or `  lodash@4.17.20:` or `'@next/font@15.0.0':`
      const regex = /^\s{1,4}['"]?\/?((?:@[^/@\s]+\/)?[^/@\s:'"]+)@(\d+\.\d+\.\d+[^:\s'"]*)['"]?:/gm;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(file.content)) !== null) {
        add({ ecosystem: 'npm', name: m[1]!, version: m[2]!, sourceFile: file.path });
      }
    } else if (lower.endsWith('package.json')) {
      const slash = lower.lastIndexOf('/');
      const dirKey = slash >= 0 ? lower.slice(0, slash) : '';
      if (dirsWithLockfile.has(dirKey)) continue;
      try {
        const parsed = JSON.parse(file.content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        for (const group of [parsed.dependencies, parsed.devDependencies]) {
          if (!group) continue;
          for (const [name, ver] of Object.entries(group)) {
            if (/^\d+\.\d+\.\d+/.test(ver.replace(/^[\^~]/, ''))) {
              add({ ecosystem: 'npm', name, version: ver, sourceFile: file.path });
            }
          }
        }
      } catch {
        // skip invalid JSON
      }
    } else if (lower.endsWith('requirements.txt')) {
      for (const line of file.content.split(/\r?\n/)) {
        const m = /^\s*([a-zA-Z0-9._-]+)==([a-zA-Z0-9._+-]+)/.exec(line);
        if (m) {
          add({ ecosystem: 'PyPI', name: m[1]!, version: m[2]!, sourceFile: file.path });
        }
      }
    }
  }

  return Array.from(deps.values()).slice(0, 600);
}

function mapOsvSeverity(vuln: OsvVulnerabilitySummary): SecuritySeverity {
  const dbSev = vuln.database_specific?.severity?.toUpperCase();
  if (dbSev === 'CRITICAL') return 'critical';
  if (dbSev === 'HIGH') return 'high';
  if (dbSev === 'MODERATE' || dbSev === 'MEDIUM') return 'medium';
  if (dbSev === 'LOW') return 'low';
  return 'medium';
}

export async function auditDependenciesWithOsv(
  dependencies: ParsedDependency[],
  options: {
    cache?: SecurityIntelCacheStore;
    fetchFn?: typeof fetch;
  } = {}
): Promise<{
  checkedCount: number;
  vulnerablePackagesCount: number;
  findings: SecurityFinding[];
}> {
  if (dependencies.length === 0) {
    return { checkedCount: 0, vulnerablePackagesCount: 0, findings: [] };
  }

  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    return {
      checkedCount: dependencies.length,
      vulnerablePackagesCount: 0,
      findings: [],
    };
  }

  const fetchImpl = options.fetchFn ?? fetch;
  const findings: SecurityFinding[] = [];
  let vulnerablePackagesCount = 0;

  // Check cache first per batch signature so identical lockfile sets cost 0 HTTP requests
  const batchSignature = sha256Hex(
    dependencies
      .map((d) => `${d.ecosystem}:${d.name}@${d.version}`)
      .sort()
  );

  let results: Array<{ vulns?: OsvVulnerabilitySummary[] }> | null = null;
  if (options.cache) {
    try {
      const cached = await options.cache.get(batchSignature);
      if (cached && Array.isArray(cached.results)) {
        results = cached.results as Array<{ vulns?: OsvVulnerabilitySummary[] }>;
      }
    } catch {
      // ignore cache errors
    }
  }

  if (!results) {
    results = [];
    for (let i = 0; i < dependencies.length; i += 250) {
      const chunk = dependencies.slice(i, i + 250);
      try {
        const res = await fetchImpl('https://api.osv.dev/v1/querybatch', {
          method: 'POST',
          signal: AbortSignal.timeout(12_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            queries: chunk.map((d) => ({
              package: { name: d.name, ecosystem: d.ecosystem },
              version: d.version,
            })),
          }),
        });
        if (!res.ok) {
          results.push(...chunk.map(() => ({})));
          continue;
        }
        const json = (await res.json()) as {
          results?: Array<{ vulns?: OsvVulnerabilitySummary[] }>;
        };
        const chunkResults = json.results ?? [];
        for (let j = 0; j < chunk.length; j++) {
          results.push(chunkResults[j] ?? {});
        }
      } catch {
        results.push(...chunk.map(() => ({})));
      }
    }

    if (options.cache && results.length === dependencies.length) {
      try {
        await options.cache.set({
          cacheHash: batchSignature,
          source: 'osv_batch',
          subjectKey: `deps:${dependencies.length}`,
          payloadJson: { results },
          ttlDays: 7,
        });
      } catch {
        // non-fatal cache error
      }
    }
  }

  for (let i = 0; i < dependencies.length; i++) {
    const dep = dependencies[i]!;
    const vulns = results[i]?.vulns ?? [];
    if (vulns.length === 0) continue;

    vulnerablePackagesCount++;
    const top = vulns[0]!;
    const severity = vulns.reduce<SecuritySeverity>((worst, v) => {
      const order: Record<SecuritySeverity, number> = {
        critical: 5,
        high: 4,
        medium: 3,
        low: 2,
        info: 1,
      };
      const cur = mapOsvSeverity(v);
      return order[cur] > order[worst] ? cur : worst;
    }, 'info');

    const ids = vulns.slice(0, 4).map((v) => v.aliases?.[0] ?? v.id);
    findings.push(
      makeSecurityFinding({
        category: 'dependencies',
        ruleId: 'osv-vulnerable-dependency',
        cweId: 'CWE-1104',
        owaspRef: 'A06:2021-Vulnerable and Outdated Components',
        checklistItemKeys: ['prod-061', 'arch-021'],
        severity,
        urlOrFile: dep.sourceFile,
        disambiguator: `${dep.ecosystem}:${dep.name}@${dep.version}`,
        title: `Vulnerable dependency: ${dep.name}@${dep.version} (${vulns.length} CVE/advisory)`,
        description:
          top.summary ??
          top.details?.slice(0, 200) ??
          `Known security advisory matched in OSV.dev (${ids.join(', ')}).`,
        evidenceMasked: `${dep.ecosystem} ${dep.name}@${dep.version} -> ${ids.join(', ')}`,
        recommendation: `Upgrade ${dep.name} to a patched release and regenerate lockfile.`,
      })
    );
  }

  return {
    checkedCount: dependencies.length,
    vulnerablePackagesCount,
    findings,
  };
}
