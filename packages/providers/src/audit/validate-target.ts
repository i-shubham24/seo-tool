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

/** Expands an IPv6 string (incl. trailing dotted IPv4 and zone ids) to 8 hextets. */
export function expandIpv6(ip: string): number[] | null {
  let addr = ip.split('%')[0]!.toLowerCase();
  const v4 = addr.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.some((n) => n > 255)) return null;
    addr =
      addr.slice(0, v4.index) +
      `${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const parts = [...head, ...Array(fill).fill('0'), ...tail];
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => (/^[0-9a-f]{1,4}$/.test(p) ? parseInt(p, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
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
    const h = expandIpv6(clean);
    if (!h) return true;
    const embeddedV4 = (hi: number, lo: number) =>
      `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;

    // :: and ::1, and anything else in ::/8 except IPv4-mapped
    if (h.slice(0, 5).every((x) => x === 0)) {
      if (h[5] === 0xffff) return isPrivateOrReservedIp(embeddedV4(h[6]!, h[7]!)); // ::ffff:a.b.c.d
      return true;
    }
    // NAT64 well-known prefix 64:ff9b::/96 — judge by the embedded IPv4 (RFC 6052)
    if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) {
      return isPrivateOrReservedIp(embeddedV4(h[6]!, h[7]!));
    }
    // 6to4 2002::/16 — embedded IPv4 in hextets 1-2
    if (h[0] === 0x2002) return isPrivateOrReservedIp(embeddedV4(h[1]!, h[2]!));
    // Teredo 2001::/32 and documentation 2001:db8::/32
    if (h[0] === 0x2001 && (h[1] === 0x0000 || h[1] === 0x0db8)) return true;
    // Global unicast 2000::/3 is public
    if ((h[0]! & 0xe000) === 0x2000) return false;
    // Everything else: fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast,
    // 64:ff9b:1::/48 local NAT64, and unassigned space.
    return true;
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
