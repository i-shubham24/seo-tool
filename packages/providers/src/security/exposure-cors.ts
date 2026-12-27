import { validateHttpTargetUrl } from '../audit/validate-target.js';
import {
  makeSecurityFinding,
  maskSecretValue,
  type SecurityChecklistUpdate,
  type SecurityFinding,
} from './types.js';

export interface ExposureAndCorsResult {
  score: number;
  findings: SecurityFinding[];
  checklistUpdates: SecurityChecklistUpdate[];
  healthEndpointOk: boolean | null;
  securityTxtFound: boolean;
  privacyPolicyFound: boolean;
}

const SENSITIVE_PATHS: Array<{
  path: string;
  ruleId: string;
  title: string;
  severity: 'critical' | 'high' | 'medium';
  checklistItemKeys: string[];
  signature: RegExp;
}> = [
  {
    path: '/.env',
    ruleId: 'exposed-dotenv',
    title: 'Publicly accessible .env file exposed',
    severity: 'critical',
    checklistItemKeys: ['arch-015'],
    signature: /(?:DB_PASSWORD|DATABASE_URL|API_KEY|SECRET_KEY|APP_KEY|AWS_SECRET|STRIPE_)=/i,
  },
  {
    path: '/.git/HEAD',
    ruleId: 'exposed-git-head',
    title: 'Exposed .git repository directory (/.git/HEAD)',
    severity: 'critical',
    checklistItemKeys: ['arch-015'],
    signature: /^ref:\s*refs\/heads\//m,
  },
  {
    path: '/phpinfo.php',
    ruleId: 'exposed-phpinfo',
    title: 'Publicly accessible phpinfo() diagnostics page',
    severity: 'high',
    checklistItemKeys: ['arch-015'],
    signature: /<title>phpinfo\(\)<\/title>|PHP Version/i,
  },
  {
    path: '/wp-config.php.bak',
    ruleId: 'exposed-wp-config-bak',
    title: 'Exposed WordPress backup configuration (wp-config.php.bak)',
    severity: 'critical',
    checklistItemKeys: ['arch-015'],
    signature: /DB_NAME|DB_PASSWORD/i,
  },
];

const DB_ERROR_LEAK_SIGNATURE =
  /(SQLSTATE\[|pg_query|pg_connect|PrismaClientKnownRequestError|SequelizeDatabaseError|MongoServerError|ORA-\d{4,5}|Traceback \(most recent call last\)|at Object\.<anonymous>.*node_modules)/i;

export async function checkExposuresAndCors(input: {
  baseUrl: string;
  homepageHtml: string;
  fetchFn?: typeof fetch;
}): Promise<ExposureAndCorsResult> {
  const fetchImpl = input.fetchFn ?? fetch;
  const origin = new URL(input.baseUrl).origin;
  const findings: SecurityFinding[] = [];
  const checklistUpdates: SecurityChecklistUpdate[] = [];
  let score = 100;

  if (process.env.MOCK_SECURITY_SCANNER === 'true') {
    return {
      score: 95,
      findings,
      checklistUpdates: [
        {
          checklistScope: 'production_103',
          itemKey: 'prod-052',
          status: 'pass',
          autoSource: 'step3:exposure-cors',
          evidenceSummary: 'Mock scanner verified strict CORS policy.',
        },
      ],
      healthEndpointOk: true,
      securityTxtFound: true,
      privacyPolicyFound: /privacy/i.test(input.homepageHtml),
    };
  }

  const safeFetchPrefix = async (path: string, extraHeaders?: Record<string, string>) => {
    try {
      const safeUrl = await validateHttpTargetUrl(`${origin}${path}`);
      const res = await fetchImpl(safeUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent': 'AssignXperts-SecurityAudit/1.0',
          ...extraHeaders,
        },
      });
      const text = (await res.text()).slice(0, 4096);
      return { url: safeUrl, res, text };
    } catch {
      return null;
    }
  };

  // 1. Sensitive leak paths (.env, .git/HEAD, phpinfo, wp-config.bak)
  const sensitiveChecks = await Promise.all(
    SENSITIVE_PATHS.map(async (item) => {
      const probe = await safeFetchPrefix(item.path);
      return { item, probe };
    })
  );

  let sensitiveLeakFound = false;
  for (const { item, probe } of sensitiveChecks) {
    if (probe && probe.res.status === 200 && item.signature.test(probe.text)) {
      sensitiveLeakFound = true;
      score -= item.severity === 'critical' ? 35 : 20;
      findings.push(
        makeSecurityFinding({
          category: 'exposure_cors',
          ruleId: item.ruleId,
          cweId: 'CWE-538',
          owaspRef: 'A05:2021-Security Misconfiguration',
          checklistItemKeys: item.checklistItemKeys,
          severity: item.severity,
          urlOrFile: probe.url,
          title: item.title,
          description: `Matched sensitive configuration/repository signature at HTTP 200 on ${item.path}.`,
          evidenceMasked: `HTTP 200 matched signature (${maskSecretValue(probe.text.slice(0, 60))})`,
          recommendation: `Immediately block public webroot access to ${item.path}, delete leaked artifacts from the server, and rotate all credentials.`,
        })
      );
    }
  }

  // 2. Admin endpoint public reachability check (Attack #1)
  const adminCheck = await safeFetchPrefix('/admin');
  if (adminCheck && adminCheck.res.status === 200) {
    const looksLikePublicLogin = /type=["']password["']|sign in|log in/i.test(adminCheck.text);
    const looksLikeUnlockedDashboard = /users|settings|delete|api keys|billing/i.test(adminCheck.text) && !looksLikePublicLogin;
    if (looksLikeUnlockedDashboard) {
      score -= 30;
      findings.push(
        makeSecurityFinding({
          category: 'exposure_cors',
          ruleId: 'unauthenticated-admin-route',
          cweId: 'CWE-306',
          owaspRef: 'A01:2021-Broken Access Control',
          checklistItemKeys: ['arch-013'],
          severity: 'critical',
          urlOrFile: adminCheck.url,
          title: 'Admin dashboard content returned HTTP 200 without auth redirect',
          description: 'Requesting /admin returned HTTP 200 with administrative terms and no password prompt or redirect.',
          evidenceMasked: 'GET /admin -> HTTP 200 (no login form or redirect)',
          recommendation: 'Enforce server-side authentication and role checks before rendering /admin routes.',
        })
      );
    } else if (looksLikePublicLogin) {
      findings.push(
        makeSecurityFinding({
          category: 'exposure_cors',
          ruleId: 'public-admin-login-path',
          cweId: 'CWE-200',
          owaspRef: 'A01:2021-Broken Access Control',
          checklistItemKeys: [],
          severity: 'info',
          urlOrFile: adminCheck.url,
          title: 'Standard /admin login path is publicly discoverable',
          description: '/admin renders a login form cleanly (good: protected by auth), though predictable paths increase brute-force noise.',
          evidenceMasked: 'GET /admin -> HTTP 200 (password login prompt)',
          recommendation: 'Ensure strong MFA and strict rate limiting protect this login route.',
        })
      );
    }
  }

  // 3. Friendly 404 & Raw DB/Stack Trace Leak check (Attack #14, prod-040)
  const notFoundCheck = await safeFetchPrefix('/__ax_security_probe_404_check__');
  if (notFoundCheck) {
    const leaksTrace = DB_ERROR_LEAK_SIGNATURE.test(notFoundCheck.text);
    if (leaksTrace) {
      score -= 20;
      findings.push(
        makeSecurityFinding({
          category: 'exposure_cors',
          ruleId: 'verbose-error-stack-trace',
          cweId: 'CWE-209',
          owaspRef: 'A05:2021-Security Misconfiguration',
          checklistItemKeys: ['prod-040'],
          severity: 'high',
          urlOrFile: notFoundCheck.url,
          title: 'Verbose database or stack trace exposed in error response',
          description: 'Error output reveals internal database driver errors or file paths.',
          evidenceMasked: 'Error response matched internal stack/SQL signature',
          recommendation: 'Return generic friendly 404/500 pages in production and log stack traces server-side only.',
        })
      );
    }
    checklistUpdates.push({
      checklistScope: 'production_103',
      itemKey: 'prod-040',
      status: !leaksTrace && notFoundCheck.res.status === 404 ? 'pass' : leaksTrace ? 'fail' : 'warn',
      autoSource: 'step3:exposure-cors',
      evidenceSummary: `Probe returned HTTP ${notFoundCheck.res.status}; stackTraceLeak=${leaksTrace}.`,
    });
  }

  // 4. Active CORS Misconfiguration check (prod-052)
  const evilOrigin = 'https://evil-cors-probe.invalid';
  const corsProbe = await safeFetchPrefix('/', { Origin: evilOrigin });
  let corsPass = true;
  if (corsProbe) {
    const acao = corsProbe.res.headers.get('access-control-allow-origin') ?? '';
    const acac = corsProbe.res.headers.get('access-control-allow-credentials') ?? '';
    if (acao === evilOrigin && acac.toLowerCase() === 'true') {
      corsPass = false;
      score -= 30;
      findings.push(
        makeSecurityFinding({
          category: 'exposure_cors',
          ruleId: 'cors-arbitrary-origin-credentials',
          cweId: 'CWE-942',
          owaspRef: 'A01:2021-Broken Access Control',
          checklistItemKeys: ['prod-052'],
          severity: 'critical',
          urlOrFile: corsProbe.url,
          title: 'Dangerous CORS configuration reflects arbitrary Origin with credentials',
          description: 'Server echoes untrusted Origin back with Access-Control-Allow-Credentials: true.',
          evidenceMasked: `acao=${acao}, acac=${acac}`,
          recommendation: 'Replace dynamic Origin reflection with a strict static allowlist of trusted origins.',
        })
      );
    } else if (acao === evilOrigin || (acao === '*' && acac.toLowerCase() === 'true')) {
      corsPass = false;
      score -= 15;
      findings.push(
        makeSecurityFinding({
          category: 'exposure_cors',
          ruleId: 'cors-permissive-origin',
          cweId: 'CWE-942',
          owaspRef: 'A05:2021-Security Misconfiguration',
          checklistItemKeys: ['prod-052'],
          severity: 'medium',
          urlOrFile: corsProbe.url,
          title: 'Permissive CORS Origin reflection detected',
          description: 'Server reflects arbitrary untrusted Origin in Access-Control-Allow-Origin.',
          evidenceMasked: `acao=${acao}, acac=${acac || 'false'}`,
          recommendation: 'Allowlist explicit trusted frontend domains only.',
        })
      );
    }
  }
  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-052',
    status: corsPass ? 'pass' : 'fail',
    autoSource: 'step3:exposure-cors',
    evidenceSummary: corsPass ? 'Origin reflection probe rejected.' : 'Permissive CORS response detected.',
  });

  // 5. Health Check (/api/health, /health) & RFC 9116 security.txt & Privacy Policy
  const [healthApi, healthRoot, secTxt, privacyRes] = await Promise.all([
    safeFetchPrefix('/api/health'),
    safeFetchPrefix('/health'),
    safeFetchPrefix('/.well-known/security.txt'),
    safeFetchPrefix('/privacy'),
  ]);

  const healthEndpointOk = Boolean(
    (healthApi && healthApi.res.status === 200) ||
      (healthRoot && healthRoot.res.status === 200)
  );
  const securityTxtFound = Boolean(
    secTxt && secTxt.res.status === 200 && /contact:/i.test(secTxt.text)
  );
  const privacyPolicyFound = Boolean(
    (privacyRes && privacyRes.res.status === 200) ||
      /href=["'][^"']*privacy[^"']*["']/i.test(input.homepageHtml)
  );

  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-038',
    status: healthEndpointOk ? 'pass' : 'warn',
    autoSource: 'step3:exposure-cors',
    evidenceSummary: healthEndpointOk
      ? 'Health endpoint returned HTTP 200.'
      : 'Neither /api/health nor /health returned HTTP 200.',
  });
  checklistUpdates.push({
    checklistScope: 'production_103',
    itemKey: 'prod-086',
    status: privacyPolicyFound ? 'pass' : 'warn',
    autoSource: 'step3:exposure-cors',
    evidenceSummary: privacyPolicyFound
      ? 'Privacy policy link or /privacy page detected.'
      : 'No /privacy page or link detected on homepage.',
  });

  if (!securityTxtFound) {
    findings.push(
      makeSecurityFinding({
        category: 'exposure_cors',
        ruleId: 'missing-security-txt',
        cweId: 'CWE-1059',
        owaspRef: 'A05:2021-Security Misconfiguration',
        checklistItemKeys: [],
        severity: 'info',
        urlOrFile: `${origin}/.well-known/security.txt`,
        title: 'Missing RFC 9116 /.well-known/security.txt file',
        description: 'No security vulnerability disclosure contact file was found.',
        evidenceMasked: 'GET /.well-known/security.txt -> not present',
        recommendation: 'Publish /.well-known/security.txt with Contact: mailto:security@yourdomain.com and Expires timestamp.',
      })
    );
  }

  if (sensitiveLeakFound) {
    checklistUpdates.push({
      checklistScope: 'architecture_resilience',
      itemKey: 'arch-015',
      status: 'fail',
      autoSource: 'step3:exposure-cors',
      evidenceSummary: 'Critical exposed file (.env / .git / backup) reachable over HTTP.',
    });
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    findings,
    checklistUpdates,
    healthEndpointOk,
    securityTxtFound,
    privacyPolicyFound,
  };
}
