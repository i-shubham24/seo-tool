import { lookup } from 'node:dns/promises';
import net from 'node:net';

export class InvalidAuditTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAuditTargetError';
  }
}

const FQDN_REGEX =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'postgres',
  'redis',
  'crawl4ai',
  'openserp',
  'web',
  'workers',
  'caddy',
  'cloudflared',
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (
    (((parts[0] ?? 0) << 24) >>> 0) +
    (((parts[1] ?? 0) << 16) >>> 0) +
    (((parts[2] ?? 0) << 8) >>> 0) +
    ((parts[3] ?? 0) >>> 0)
  );
}

function inCidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (ipv4ToInt(baseIp) & mask);
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();

  if (net.isIPv4(clean)) {
    const ipInt = ipv4ToInt(clean);
    return (
      inCidr(ipInt, '0.0.0.0', 8) || // "This" network
      inCidr(ipInt, '10.0.0.0', 8) || // RFC 1918
      inCidr(ipInt, '100.64.0.0', 10) || // CGNAT
      inCidr(ipInt, '127.0.0.0', 8) || // Loopback
      inCidr(ipInt, '169.254.0.0', 16) || // Link-local / Cloud metadata
      inCidr(ipInt, '172.16.0.0', 12) || // RFC 1918
      inCidr(ipInt, '192.0.0.0', 24) || // IETF protocol
      inCidr(ipInt, '192.168.0.0', 16) || // RFC 1918
      inCidr(ipInt, '198.18.0.0', 15) || // Benchmarking
      inCidr(ipInt, '224.0.0.0', 4) || // Multicast
      inCidr(ipInt, '240.0.0.0', 4) // Reserved
    );
  }

  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(clean.slice('::ffff:'.length));
    }
    // fc00::/7 Unique local, fe80::/10 Link-local, ff00::/8 Multicast
    if (
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe8') ||
      clean.startsWith('fe9') ||
      clean.startsWith('fea') ||
      clean.startsWith('feb') ||
      clean.startsWith('ff')
    ) {
      return true;
    }
  }

  return true;
}

/**
 * Validates that the target domain is a safe, public FQDN before spawning
 * any external CLI process. Rejects shell metacharacters, whitespace, IPs,
 * localhost, link-local, and RFC 1918 private addresses.
 */
export async function validateAuditTargetDomain(
  rawDomain: string,
  options: { skipDnsLookup?: boolean } = {}
): Promise<string> {
  if (typeof rawDomain !== 'string') {
    throw new InvalidAuditTargetError('Domain must be a string');
  }

  if (/[\s;|&$`<>\\'"(){}[\]!*?~]/.test(rawDomain)) {
    throw new InvalidAuditTargetError(
      'Domain contains forbidden characters or whitespace'
    );
  }

  let candidate = rawDomain.trim().toLowerCase();
  candidate = candidate.replace(/^https?:\/\//, '');
  if (candidate.includes('/') || candidate.includes('?') || candidate.includes('#')) {
    throw new InvalidAuditTargetError(
      'Domain must be a bare hostname without paths, queries, or ports'
    );
  }
  if (candidate.includes(':')) {
    throw new InvalidAuditTargetError('Domain must not contain a port');
  }
  candidate = candidate.replace(/\.+$/, '');

  if (!candidate || BLOCKED_HOSTNAMES.has(candidate)) {
    throw new InvalidAuditTargetError(`Blocked target hostname: ${candidate || 'empty'}`);
  }

  if (net.isIP(candidate) !== 0) {
    throw new InvalidAuditTargetError('Raw IP addresses are not permitted');
  }

  if (!FQDN_REGEX.test(candidate)) {
    throw new InvalidAuditTargetError(`Invalid FQDN hostname: ${candidate}`);
  }

  if (!options.skipDnsLookup && process.env.MOCK_AUDIT_PROVIDER !== 'true') {
    const records = await lookup(candidate, { all: true });
    if (records.length === 0) {
      throw new InvalidAuditTargetError(`DNS resolution returned no addresses for ${candidate}`);
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new InvalidAuditTargetError(
          `Target ${candidate} resolved to blocked private/reserved IP (${rec.address})`
        );
      }
    }
  }

  return candidate;
}

/**
 * Validates a full HTTP/HTTPS target URL for sidecar scrapers (OpenSERP / Crawl4AI),
 * blocking localhost, internal Docker hostnames, raw IPs, link-local, and RFC 1918 ranges.
 */
export async function validateHttpTargetUrl(
  rawUrl: string,
  options: { skipDnsLookup?: boolean } = {}
): Promise<string> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new InvalidAuditTargetError('URL must be a non-empty string');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new InvalidAuditTargetError(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InvalidAuditTargetError(
      `Unsupported URL protocol: ${parsed.protocol}`
    );
  }
  if (parsed.username || parsed.password) {
    throw new InvalidAuditTargetError('Credentials inside URLs are forbidden');
  }

  await validateAuditTargetDomain(parsed.hostname, {
    skipDnsLookup:
      options.skipDnsLookup ??
      (process.env.MOCK_SIDECARS === 'true' ||
        process.env.MOCK_AUDIT_PROVIDER === 'true'),
  });

  return parsed.toString();
}
