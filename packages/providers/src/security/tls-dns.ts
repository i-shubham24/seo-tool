import { resolve4, resolveCaa, resolveMx, resolveTxt } from 'node:dns/promises';
import tls from 'node:tls';
import {
  extractRootDomain,
  makeSecurityFinding,
  type DnsSecuritySummary,
  type SecurityChecklistUpdate,
  type SecurityFinding,
  type TlsInspectionSummary,
} from './types.js';

const COMMON_DKIM_SELECTORS = [
  'default',
  'google',
  'selector1',
  'selector2',
  'k1',
  's1',
  's2',
  'mail',
] as const;

export async function inspectTlsEndpoint(
  hostname: string,
  port = 443
): Promise<TlsInspectionSummary> {
  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    return {
      reachable: true,
      protocol: 'TLSv1.3',
      alpnProtocol: 'h2',
      authorized: true,
      authorizationError: null,
      subjectCn: hostname,
      issuer: "Let's Encrypt",
      validFrom: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      validTo: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      daysUntilExpiry: 60,
      httpRedirectsToHttps: true,
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: TlsInspectionSummary) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: false,
        ALPNProtocols: ['h2', 'http/1.1'],
        timeout: 8000,
      },
      () => {
        try {
          const protocol = socket.getProtocol() ?? null;
          const alpn =
            typeof socket.alpnProtocol === 'string' && socket.alpnProtocol
              ? socket.alpnProtocol
              : null;
          const cert = socket.getPeerCertificate();
          const validFrom = cert?.valid_from ? new Date(cert.valid_from).toISOString() : null;
          const validTo = cert?.valid_to ? new Date(cert.valid_to).toISOString() : null;
          const daysUntilExpiry = validTo
            ? Math.floor((new Date(validTo).getTime() - Date.now()) / 86_400_000)
            : null;
          const subjectCn =
            typeof cert?.subject?.CN === 'string' ? cert.subject.CN : null;
          const issuer =
            typeof cert?.issuer?.O === 'string'
              ? cert.issuer.O
              : typeof cert?.issuer?.CN === 'string'
              ? cert.issuer.CN
              : null;
          const authorized = socket.authorized;
          const authErr = socket.authorizationError
            ? String(socket.authorizationError)
            : null;
          socket.end();
          finish({
            reachable: true,
            protocol,
            alpnProtocol: alpn,
            authorized,
            authorizationError: authErr,
            subjectCn,
            issuer,
            validFrom,
            validTo,
            daysUntilExpiry,
            httpRedirectsToHttps: null,
          });
        } catch {
          socket.destroy();
          finish({
            reachable: false,
            protocol: null,
            alpnProtocol: null,
            authorized: false,
            authorizationError: 'tls_read_error',
            subjectCn: null,
            issuer: null,
            validFrom: null,
            validTo: null,
            daysUntilExpiry: null,
            httpRedirectsToHttps: null,
          });
        }
      }
    );

    socket.on('timeout', () => {
      socket.destroy();
      finish({
        reachable: false,
        protocol: null,
        alpnProtocol: null,
        authorized: false,
        authorizationError: 'tls_timeout',
        subjectCn: null,
        issuer: null,
        validFrom: null,
        validTo: null,
        daysUntilExpiry: null,
        httpRedirectsToHttps: null,
      });
    });

    socket.on('error', (err) => {
      finish({
        reachable: false,
        protocol: null,
        alpnProtocol: null,
        authorized: false,
        authorizationError: err.message,
        subjectCn: null,
        issuer: null,
        validFrom: null,
        validTo: null,
        daysUntilExpiry: null,
        httpRedirectsToHttps: null,
      });
    });
  });
}

export async function checkHttpToHttpsRedirect(hostname: string): Promise<boolean> {
  if (process.env.MOCK_SECURITY_SCANNER === 'true') return true;
  try {
    const res = await fetch(`http://${hostname}/`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
      headers: { 'User-Agent': 'AssignXperts-SecurityAudit/1.0' },
    });
    const loc = res.headers.get('location') ?? '';
    return res.status >= 300 && res.status < 400 && loc.toLowerCase().startsWith('https://');
  } catch {
    return false;
  }
}

export async function inspectDnsSecurityRecords(
  hostname: string
): Promise<DnsSecuritySummary> {
  const rootDomain = extractRootDomain(hostname);

  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    return {
      rootDomain,
      spfRecord: 'v=spf1 include:_spf.google.com ~all',
      spfPolicy: 'softfail',
      dmarcRecord: 'v=DMARC1; p=quarantine; rua=mailto:dmarc@example.com',
      dmarcPolicy: 'quarantine',
      dkimSelectorsFound: ['google'],
      caaPresent: true,
      mxRecords: ['aspmx.l.google.com'],
      ipv4Addresses: ['93.184.216.34'],
    };
  }

  const safeResolve = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };

  const [rootTxt, dmarcTxt, caaRecs, mxRecs, v4Recs, ...dkimResults] =
    await Promise.all([
      safeResolve(() => resolveTxt(rootDomain), [] as string[][]),
      safeResolve(() => resolveTxt(`_dmarc.${rootDomain}`), [] as string[][]),
      safeResolve(() => resolveCaa(rootDomain), []),
      safeResolve(() => resolveMx(rootDomain), []),
      safeResolve(() => resolve4(hostname), [] as string[]),
      ...COMMON_DKIM_SELECTORS.map((sel) =>
        safeResolve(
          () => resolveTxt(`${sel}._domainkey.${rootDomain}`),
          [] as string[][]
        ).then((rows) => ({ sel, rows }))
      ),
    ]);

  const flatRootTxt = rootTxt.map((chunks) => chunks.join(''));
  const spfRecord =
    flatRootTxt.find((t) => t.toLowerCase().startsWith('v=spf1')) ?? null;
  let spfPolicy: DnsSecuritySummary['spfPolicy'] = 'missing';
  if (spfRecord) {
    if (/\+all/i.test(spfRecord)) spfPolicy = 'permissive_all';
    else if (/-all/i.test(spfRecord)) spfPolicy = 'strict';
    else spfPolicy = 'softfail';
  }

  const flatDmarcTxt = dmarcTxt.map((chunks) => chunks.join(''));
  const dmarcRecord =
    flatDmarcTxt.find((t) => t.toLowerCase().startsWith('v=dmarc1')) ?? null;
  let dmarcPolicy: DnsSecuritySummary['dmarcPolicy'] = 'missing';
  if (dmarcRecord) {
    const pMatch = /;\s*p=([a-z]+)/i.exec(dmarcRecord) ?? /^v=dmarc1[^;]*;\s*p=([a-z]+)/i.exec(dmarcRecord);
    const pVal = pMatch?.[1]?.toLowerCase();
    if (pVal === 'reject') dmarcPolicy = 'reject';
    else if (pVal === 'quarantine') dmarcPolicy = 'quarantine';
    else dmarcPolicy = 'none';
  }

  const dkimSelectorsFound = dkimResults
    .filter((d) => d.rows.length > 0)
    .map((d) => d.sel);

  return {
    rootDomain,
    spfRecord,
    spfPolicy,
    dmarcRecord,
    dmarcPolicy,
    dkimSelectorsFound,
    caaPresent: caaRecs.length > 0,
    mxRecords: mxRecs.map((m) => m.exchange),
    ipv4Addresses: v4Recs,
  };
}

export function evaluateTlsAndDnsFindings(input: {
  targetUrl: string;
  tls: TlsInspectionSummary;
  dns: DnsSecuritySummary;
}): {
  score: number;
  findings: SecurityFinding[];
  checklistUpdates: SecurityChecklistUpdate[];
} {
  const findings: SecurityFinding[] = [];
  const checklistUpdates: SecurityChecklistUpdate[] = [];
  let score = 100;

  // TLS checks
  if (!input.tls.reachable) {
    score -= 40;
    findings.push(
      makeSecurityFinding({
        category: 'tls_dns',
        ruleId: 'tls-unreachable',
        cweId: 'CWE-319',
        owaspRef: 'A02:2021-Cryptographic Failures',
        checklistItemKeys: ['prod-075', 'arch-014'],
        severity: 'critical',
        urlOrFile: input.targetUrl,
        title: 'TLS endpoint unreachable on port 443',
        description: `Could not complete TLS handshake (${input.tls.authorizationError ?? 'connection failed'}).`,
        evidenceMasked: `tls_error: ${input.tls.authorizationError ?? 'unreachable'}`,
        recommendation: 'Verify HTTPS termination on port 443 and DNS/firewall routing.',
      })
    );
  } else {
    if (!input.tls.authorized) {
      score -= 30;
      findings.push(
        makeSecurityFinding({
          category: 'tls_dns',
          ruleId: 'tls-cert-untrusted',
          cweId: 'CWE-295',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['prod-075', 'arch-014'],
          severity: 'critical',
          urlOrFile: input.targetUrl,
          title: 'TLS certificate validation failed',
          description: `Certificate chain validation returned: ${input.tls.authorizationError ?? 'untrusted'}.`,
          evidenceMasked: `subject=${input.tls.subjectCn ?? '?'}, err=${input.tls.authorizationError ?? 'untrusted'}`,
          recommendation: 'Install a valid, trusted CA certificate matching the domain and full intermediate chain.',
        })
      );
    }

    if (input.tls.protocol && /TLSv1(?:\.0|\.1)?$/i.test(input.tls.protocol)) {
      score -= 25;
      findings.push(
        makeSecurityFinding({
          category: 'tls_dns',
          ruleId: 'tls-deprecated-protocol',
          cweId: 'CWE-326',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['arch-014'],
          severity: 'high',
          urlOrFile: input.targetUrl,
          title: `Deprecated TLS protocol negotiated (${input.tls.protocol})`,
          description: 'TLS 1.0/1.1 are deprecated due to BEAST/POODLE weaknesses.',
          evidenceMasked: `negotiated_protocol=${input.tls.protocol}`,
          recommendation: 'Disable TLS 1.0 and 1.1; enforce TLS 1.2+ and TLS 1.3.',
        })
      );
    }

    if (input.tls.daysUntilExpiry !== null && input.tls.daysUntilExpiry < 21) {
      const expiredOrCritical = input.tls.daysUntilExpiry <= 7;
      score -= expiredOrCritical ? 25 : 10;
      findings.push(
        makeSecurityFinding({
          category: 'tls_dns',
          ruleId: 'tls-cert-expiring',
          cweId: 'CWE-298',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['prod-075'],
          severity: expiredOrCritical ? 'critical' : 'medium',
          urlOrFile: input.targetUrl,
          title: `SSL certificate expires in ${input.tls.daysUntilExpiry} day(s)`,
          description: `Certificate validTo is ${input.tls.validTo}.`,
          evidenceMasked: `days_remaining=${input.tls.daysUntilExpiry}, valid_to=${input.tls.validTo}`,
          recommendation: 'Renew SSL certificate and enable automated ACME/Cloudflare renewal.',
        })
      );
    }

    if (input.tls.httpRedirectsToHttps === false) {
      score -= 10;
      findings.push(
        makeSecurityFinding({
          category: 'tls_dns',
          ruleId: 'http-no-https-redirect',
          cweId: 'CWE-319',
          owaspRef: 'A02:2021-Cryptographic Failures',
          checklistItemKeys: ['prod-075', 'arch-014'],
          severity: 'medium',
          urlOrFile: input.targetUrl.replace(/^https:/, 'http:'),
          title: 'HTTP port 80 does not cleanly redirect to HTTPS',
          description: 'Plain HTTP traffic should immediately redirect (301/308) to HTTPS.',
          evidenceMasked: 'http->https redirect: false',
          recommendation: 'Enable permanent HTTP->HTTPS redirect at CDN/reverse proxy.',
        })
      );
    }

    const tlsOk =
      input.tls.authorized &&
      (input.tls.daysUntilExpiry === null || input.tls.daysUntilExpiry >= 21);
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-075',
      status: tlsOk ? 'pass' : 'fail',
      autoSource: 'step3:tls-dns',
      evidenceSummary: `TLS ${input.tls.protocol ?? '?'}, expires in ${input.tls.daysUntilExpiry ?? '?'} days.`,
    });
    checklistUpdates.push({
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-019',
      status: input.tls.alpnProtocol === 'h2' || input.tls.alpnProtocol === 'h3' ? 'pass' : 'warn',
      autoSource: 'step3:tls-dns',
      evidenceSummary: `TLS ALPN protocol: ${input.tls.alpnProtocol ?? 'http/1.1'}.`,
    });
  }

  // DNS Email Authentication (SPF, DMARC, DKIM -> prod-076, prod-074)
  if (input.dns.spfPolicy === 'missing' || input.dns.spfPolicy === 'permissive_all') {
    score -= input.dns.spfPolicy === 'permissive_all' ? 12 : 8;
    findings.push(
      makeSecurityFinding({
        category: 'tls_dns',
        ruleId: input.dns.spfPolicy === 'permissive_all' ? 'spf-permissive-all' : 'missing-spf',
        cweId: 'CWE-290',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: ['prod-076'],
        severity: input.dns.spfPolicy === 'permissive_all' ? 'high' : 'medium',
        urlOrFile: `dns://${input.dns.rootDomain}`,
        title:
          input.dns.spfPolicy === 'permissive_all'
            ? 'Permissive SPF (+all) allows anyone to spoof domain email'
            : 'Missing SPF TXT record on root domain',
        description: 'Missing or permissive SPF allows attackers to send forged password-reset or phishing emails from your domain.',
        evidenceMasked: `spf=${input.dns.spfRecord ?? '<absent>'}`,
        recommendation: 'Publish an explicit SPF TXT record ending in ~all or -all authorizing only valid mail senders.',
      })
    );
  }

  if (input.dns.dmarcPolicy === 'missing' || input.dns.dmarcPolicy === 'none') {
    score -= input.dns.dmarcPolicy === 'missing' ? 8 : 4;
    findings.push(
      makeSecurityFinding({
        category: 'tls_dns',
        ruleId: 'weak-or-missing-dmarc',
        cweId: 'CWE-290',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: ['prod-076'],
        severity: input.dns.dmarcPolicy === 'missing' ? 'medium' : 'low',
        urlOrFile: `dns://_dmarc.${input.dns.rootDomain}`,
        title:
          input.dns.dmarcPolicy === 'missing'
            ? 'Missing DMARC DNS policy'
            : 'DMARC is set to monitor-only (p=none)',
        description: 'Receiving mail servers cannot enforce quarantine/reject on spoofed domain emails.',
        evidenceMasked: `dmarc=${input.dns.dmarcRecord ?? '<absent>'}`,
        recommendation: 'Configure _dmarc TXT record with p=quarantine or p=reject once aligned.',
      })
    );
  }

  const emailAuthHealthy =
    (input.dns.spfPolicy === 'strict' || input.dns.spfPolicy === 'softfail') &&
    (input.dns.dmarcPolicy === 'quarantine' || input.dns.dmarcPolicy === 'reject');

  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-076',
    status: emailAuthHealthy ? 'pass' : 'warn',
    autoSource: 'step3:tls-dns',
    evidenceSummary: `SPF=${input.dns.spfPolicy}, DMARC=${input.dns.dmarcPolicy}, DKIM selectors=${input.dns.dkimSelectorsFound.join(',') || 'none detected'}`,
  });

  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-074',
    status: input.dns.ipv4Addresses.length > 0 ? 'pass' : 'warn',
    autoSource: 'step3:tls-dns',
    evidenceSummary: `DNS A=${input.dns.ipv4Addresses.join(',') || 'none'}, MX=${input.dns.mxRecords.length}, CAA=${input.dns.caaPresent}`,
  });

  return {
    score: Math.max(0, Math.min(100, score)),
    findings,
    checklistUpdates,
  };
}
