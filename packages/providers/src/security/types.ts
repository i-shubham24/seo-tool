import type { RecommendedCspPolicy } from './csp-builder.js';
import { sha256Hex } from '../normalize.js';

export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type SecurityGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface SecurityFinding {
  category:
    | 'secrets'
    | 'headers_cookies'
    | 'tls_dns'
    | 'exposure_cors'
    | 'js_leaks'
    | 'auth_rbac'
    | 'injection_ssrf'
    | 'dependencies'
    | 'architecture_ops'
    | 'privacy_ai';
  ruleId: string;
  cweId?: string;
  owaspRef?: string;
  checklistItemKeys: string[];
  severity: SecuritySeverity;
  urlOrFile: string;
  lineNumber?: number;
  title: string;
  description: string;
  evidenceMasked: string;
  recommendation: string;
  fingerprintHash: string;
}

export interface SecurityChecklistUpdate {
  checklistScope: 'production_103' | 'architecture_resilience';
  itemKey: string;
  status: 'pass' | 'fail' | 'warn' | 'not_applicable';
  autoSource: string;
  evidenceSummary: string;
}

export interface TlsInspectionSummary {
  reachable: boolean;
  protocol: string | null;
  alpnProtocol: string | null;
  authorized: boolean;
  authorizationError: string | null;
  subjectCn: string | null;
  issuer: string | null;
  validFrom: string | null;
  validTo: string | null;
  daysUntilExpiry: number | null;
  httpRedirectsToHttps: boolean | null;
}

export interface DnsSecuritySummary {
  rootDomain: string;
  spfRecord: string | null;
  spfPolicy: 'strict' | 'softfail' | 'permissive_all' | 'missing';
  dmarcRecord: string | null;
  dmarcPolicy: 'reject' | 'quarantine' | 'none' | 'missing';
  dkimSelectorsFound: string[];
  caaPresent: boolean;
  mxRecords: string[];
  ipv4Addresses: string[];
}

export interface ExternalSecurityIntelSummary {
  observatoryGrade: string | null;
  observatoryScore: number | null;
  crtshSubdomains: string[];
  safeBrowsingFlagged: boolean | null;
  urlhausStatus: string | null;
  abuseIpScore: number | null;
}

export interface LiveSecurityScanResult {
  domain: string;
  targetUrl: string;
  overallScore: number;
  grade: SecurityGrade;
  categoryScores: {
    headersCookies: number;
    tlsDns: number;
    exposureCors: number;
    jsSecrets: number;
    externalIntel: number;
    operationalReadiness: number;
  };
  findings: SecurityFinding[];
  checklistUpdates: SecurityChecklistUpdate[];
  summary: {
    httpStatus: number;
    latencyMs: number;
    technologies: Array<{ name: string; category: string; evidence: string }>;
    tls: TlsInspectionSummary;
    dns: DnsSecuritySummary;
    externalIntel: ExternalSecurityIntelSummary;
    healthEndpointOk: boolean | null;
    privacyPolicyFound: boolean;
    securityTxtFound: boolean;
    jsBytesAnalyzed: number;
    sourceMapsExposed: number;
    recommendedCsp?: RecommendedCspPolicy;
  };
}

/**
 * Masks any secret / credential string before logging or persisting in PostgreSQL.
 * Preserves only prefix + suffix (for longer secrets) and a short SHA-256 tag.
 */
export function maskSecretValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '<empty>';
  const hashTag = sha256Hex([trimmed]).slice(0, 8);
  if (trimmed.length <= 10) {
    return `***[len=${trimmed.length},sha=${hashTag}]`;
  }
  const head = trimmed.slice(0, 5);
  const tail = trimmed.slice(-3);
  return `${head}***${tail} [sha=${hashTag}]`;
}

export function makeSecurityFinding(
  input: Omit<SecurityFinding, 'fingerprintHash'> & { disambiguator?: string }
): SecurityFinding {
  const { disambiguator, ...rest } = input;
  const fingerprintHash = sha256Hex([
    rest.ruleId.toLowerCase(),
    rest.urlOrFile.toLowerCase(),
    disambiguator ?? String(rest.lineNumber ?? ''),
  ]);
  return { ...rest, fingerprintHash };
}

export function scoreToGrade(score: number): SecurityGrade {
  if (score >= 95) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

export function extractRootDomain(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.+$/, '').split('.');
  if (parts.length <= 2) return parts.join('.');
  const secondLast = parts[parts.length - 2] ?? '';
  const last = parts[parts.length - 1] ?? '';
  // Common multi-part ccTLDs like .com.au, .co.uk, .org.au
  if (last.length === 2 && ['com', 'co', 'org', 'net', 'gov', 'edu'].includes(secondLast) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}
