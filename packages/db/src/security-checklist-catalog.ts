export type SecurityChecklistScope = 'production_103' | 'architecture_resilience';
export type SecurityVerificationMode = 'auto_live' | 'auto_repo' | 'manual_qa';

export interface SecurityChecklistDefinition {
  checklistScope: SecurityChecklistScope;
  itemKey: string;
  itemNumber: number;
  section: string;
  title: string;
  description: string;
  verificationMode: SecurityVerificationMode;
}

type ProdSeed = readonly [
  number,
  string,
  string,
  string,
  SecurityVerificationMode,
];

const RAW_PRODUCTION_103: readonly ProdSeed[] = [
  // 1. Database & Data Management (#1–#14)
  [1, 'Database & Data Management', 'Indexes', 'Add database indexes on columns you search or sort often so queries stay fast as data grows.', 'auto_repo'],
  [2, 'Database & Data Management', 'N+1 Queries', 'Avoid running separate database queries inside loops; fetch related data in one or two queries.', 'auto_repo'],
  [3, 'Database & Data Management', 'Connection Pooling', 'Reuse open database connections instead of creating a brand-new connection for every user request.', 'auto_repo'],
  [4, 'Database & Data Management', 'Migrations', 'Track all database table and column changes in versioned scripts instead of editing live tables manually.', 'auto_repo'],
  [5, 'Database & Data Management', 'Migration Rollbacks', 'Always keep a safe undo plan in case a database update breaks your live app.', 'manual_qa'],
  [6, 'Database & Data Management', 'Backups', 'Schedule automatic daily database backups and store copies in a separate, secure location.', 'manual_qa'],
  [7, 'Database & Data Management', 'Testing a Restore', 'Regularly test restoring your backup onto a test server to verify the backup files actually work.', 'manual_qa'],
  [8, 'Database & Data Management', 'Transactions', 'Group multi-step database writes together so either every step succeeds or nothing gets saved.', 'auto_repo'],
  [9, 'Database & Data Management', 'Race Conditions', 'Prevent bugs when two users edit or buy the exact same item at the same millisecond.', 'manual_qa'],
  [10, 'Database & Data Management', 'Row Locking', 'Temporarily lock a database record while updating sensitive balances or inventory counts.', 'auto_repo'],
  [11, 'Database & Data Management', 'Unique Constraints', 'Enforce uniqueness at the database level (like emails or usernames) so duplicates can never sneak in.', 'auto_repo'],
  [12, 'Database & Data Management', 'Foreign Keys', 'Link related tables properly so you do not end up with broken or orphaned records.', 'auto_repo'],
  [13, 'Database & Data Management', 'Soft Deletes', 'Mark records as deleted with a timestamp instead of permanently erasing data you might need later.', 'auto_repo'],
  [14, 'Database & Data Management', 'Pagination', 'Load data in small pages instead of returning thousands of records in a single API response.', 'auto_repo'],

  // 2. Performance & Infrastructure (#15–#36)
  [15, 'Performance & Infrastructure', 'Timezones', 'Store all dates and times in UTC on the server and convert them to local time only in the UI.', 'auto_repo'],
  [16, 'Performance & Infrastructure', 'Caching', 'Save frequently requested data in fast memory (like Redis) to reduce database load.', 'auto_live'],
  [17, 'Performance & Infrastructure', 'Cache Invalidation', 'Clear or update cached data immediately when underlying values change so users never see stale info.', 'manual_qa'],
  [18, 'Performance & Infrastructure', 'Load Testing', 'Simulate heavy user traffic before launch to find out where your app slows down or crashes.', 'manual_qa'],
  [19, 'Performance & Infrastructure', 'Cold Starts', 'Account for startup delays when serverless functions or idle containers wake up after inactivity.', 'manual_qa'],
  [20, 'Performance & Infrastructure', 'Timeouts', 'Set strict time limits on external API calls so one slow service does not freeze your whole server.', 'auto_repo'],
  [21, 'Performance & Infrastructure', 'Retries with Backoff', 'Retry failed network calls with increasing wait times instead of hammering a struggling server.', 'auto_repo'],
  [22, 'Performance & Infrastructure', 'Idempotency', 'Ensure repeating the same request (like a double-clicked payment) produces the exact same result once.', 'manual_qa'],
  [23, 'Performance & Infrastructure', 'Queues', 'Put heavy tasks into a queue so users get an instant response while work runs behind the scenes.', 'auto_repo'],
  [24, 'Performance & Infrastructure', 'Background Jobs', 'Move slow actions like sending emails, generating PDFs, or resizing videos off the main request thread.', 'auto_repo'],
  [25, 'Performance & Infrastructure', 'Dead Letter Queues', 'Capture background jobs that keep failing so you can inspect and replay them later without losing data.', 'auto_repo'],
  [26, 'Performance & Infrastructure', 'Cron Jobs', 'Schedule recurring tasks (like daily reports or cleanup scripts) and monitor if they fail to run.', 'auto_repo'],
  [27, 'Performance & Infrastructure', 'Webhooks', 'Listen for real-time event notifications from third-party services like payment or auth providers.', 'auto_repo'],
  [28, 'Performance & Infrastructure', 'Webhook Retries', 'Handle duplicate or delayed incoming webhooks safely, as providers resend them if your server is busy.', 'manual_qa'],
  [29, 'Performance & Infrastructure', 'Debouncing', 'Delay firing rapid repeated actions (like search typing) until the user pauses for a moment.', 'auto_repo'],
  [30, 'Performance & Infrastructure', 'Autoscaling', 'Configure servers to automatically add capacity during traffic spikes and scale down when quiet.', 'manual_qa'],
  [31, 'Performance & Infrastructure', 'CDN', 'Serve images, CSS, and JS files from edge servers close to users around the world for fast loading.', 'auto_live'],
  [32, 'Performance & Infrastructure', 'Image Optimization', 'Compress images and use modern formats (like WebP) so pages load quickly on mobile networks.', 'auto_live'],
  [33, 'Performance & Infrastructure', 'Bundle Size', 'Keep frontend JavaScript bundles small by removing unused libraries and lazy-loading heavy pages.', 'auto_live'],
  [34, 'Performance & Infrastructure', 'Error Tracking', 'Use tools (like Sentry) to capture crashes with full stack traces the moment users hit a bug.', 'auto_repo'],
  [35, 'Performance & Infrastructure', 'Structured Logs', 'Write clean JSON logs with user and request IDs so you can search and debug issues fast.', 'auto_repo'],
  [36, 'Performance & Infrastructure', 'Uptime Monitoring', 'Ping your app every minute from outside servers so you know immediately if your site goes offline.', 'manual_qa'],

  // 3. Reliability & System Management (#37–#47)
  [37, 'Reliability & System Management', 'Alerts', 'Send urgent notifications (Slack, SMS, email) when error rates spike or servers run out of memory.', 'manual_qa'],
  [38, 'Reliability & System Management', 'Health Checks', 'Expose a lightweight endpoint that verifies your app and database are alive and ready for traffic.', 'auto_live'],
  [39, 'Reliability & System Management', 'Error Boundaries', 'Catch UI component crashes gracefully so one broken widget does not turn the whole screen white.', 'auto_repo'],
  [40, 'Reliability & System Management', 'Friendly Error Pages', 'Show clear, helpful 404 and 500 pages instead of raw code stack traces when something goes wrong.', 'auto_live'],
  [41, 'Reliability & System Management', 'Status Page', 'Provide a public page where users can check live system status during outages or maintenance.', 'auto_live'],
  [42, 'Reliability & System Management', 'Rollbacks', 'Be able to revert back to the previous working version of your app in one click after a bad deploy.', 'manual_qa'],
  [43, 'Reliability & System Management', 'Feature Flags', 'Wrap new features in toggles so you can release them gradually or turn them off without redeploying.', 'manual_qa'],
  [44, 'Reliability & System Management', 'Kill Switches', 'Keep emergency switches to disable expensive or failing features instantly during an incident.', 'manual_qa'],
  [45, 'Reliability & System Management', 'Circuit Breakers', 'Temporarily stop calling a broken third-party service so your app fails fast instead of waiting.', 'manual_qa'],
  [46, 'Reliability & System Management', 'Fallbacks', 'Serve cached or default data when a live service fails so users can still use core parts of the app.', 'auto_repo'],
  [47, 'Reliability & System Management', 'Postmortems', 'Write a blameless summary after every outage explaining what happened and how to prevent it next time.', 'manual_qa'],

  // 4. Security (#48–#58)
  [48, 'Security', 'Input Validation', 'Validate and sanitize all user input on the backend — never trust data coming from the browser or app.', 'auto_repo'],
  [49, 'Security', 'SQL Injection', 'Always use parameterized queries or an ORM so attackers cannot run malicious database commands.', 'auto_repo'],
  [50, 'Security', 'XSS', 'Escape user-generated text before rendering HTML so attackers cannot inject malicious scripts.', 'auto_live'],
  [51, 'Security', 'CSRF', 'Protect state-changing actions with CSRF tokens and SameSite cookies against forged requests.', 'auto_live'],
  [52, 'Security', 'CORS', 'Restrict which domains can call your API instead of leaving cross-origin access open to everyone.', 'auto_live'],
  [53, 'Security', 'SSRF', 'Block user-supplied URLs from accessing internal cloud metadata or private local network addresses.', 'auto_repo'],
  [54, 'Security', 'Password Hashing', 'Hash passwords with strong algorithms like bcrypt or Argon2 — never store plain-text passwords.', 'auto_repo'],
  [55, 'Security', 'Session Expiry', 'Set reasonable expiration times on login sessions and allow users to log out from all devices.', 'auto_repo'],
  [56, 'Security', 'Token Rotation', 'Refresh authentication tokens regularly and revoke compromised tokens immediately.', 'manual_qa'],
  [57, 'Security', 'OAuth Scopes', 'Request only the minimum permissions needed when connecting a user account.', 'auto_repo'],
  [58, 'Security', '2FA', 'Support two-factor authentication (authenticator apps or OTPs) to protect user and admin accounts.', 'manual_qa'],

  // 5. Deployment & Development Workflow (#59–#75)
  [59, 'Deployment & Development Workflow', 'Webhook Signatures', 'Verify cryptographic signatures on incoming webhooks so attackers cannot send fake payment events.', 'auto_repo'],
  [60, 'Deployment & Development Workflow', 'Upload Limits', 'Restrict maximum file upload sizes and allowed file types to prevent storage abuse and server crashes.', 'auto_repo'],
  [61, 'Deployment & Development Workflow', 'Dependency Updates', 'Keep packages and frameworks updated to patch known security vulnerabilities promptly.', 'auto_repo'],
  [62, 'Deployment & Development Workflow', 'Least Privilege', 'Give each service, API key, and team member only the exact permissions required for their job.', 'auto_repo'],
  [63, 'Deployment & Development Workflow', 'Git Branches', 'Protect your main branch and build new features in separate branches to keep production code clean.', 'manual_qa'],
  [64, 'Deployment & Development Workflow', 'Code Review', 'Have another developer review pull requests before merging to catch bugs and logic mistakes early.', 'manual_qa'],
  [65, 'Deployment & Development Workflow', 'Tests', 'Write automated unit and integration tests covering your critical flows like signup, checkout, and auth.', 'auto_repo'],
  [66, 'Deployment & Development Workflow', 'CI/CD', 'Automate testing and deployments on every push so shipping updates is fast, repeatable, and safe.', 'auto_repo'],
  [67, 'Deployment & Development Workflow', 'Staging', 'Test new releases in a staging environment that mirrors production before real users see them.', 'manual_qa'],
  [68, 'Deployment & Development Workflow', 'Dev vs Prod', 'Keep development and production databases, API keys, and storage buckets completely separate.', 'auto_repo'],
  [69, 'Deployment & Development Workflow', 'Preview Deploys', 'Generate temporary live URLs for pull requests so teammates can test UI changes before merging.', 'manual_qa'],
  [70, 'Deployment & Development Workflow', 'Seed Data', 'Prepare clean sample data scripts so new developers and test environments can spin up quickly.', 'auto_repo'],
  [71, 'Deployment & Development Workflow', 'Versioning', 'Use clear version numbers (like v1.2.0) for releases and APIs so breaking changes stay predictable.', 'auto_repo'],
  [72, 'Deployment & Development Workflow', 'Changelogs', 'Maintain a readable log of new features, fixes, and updates shipped in each release.', 'auto_repo'],
  [73, 'Deployment & Development Workflow', 'Infrastructure as Code', 'Define servers, networks, and cloud resources in config files instead of clicking around dashboards.', 'auto_repo'],
  [74, 'Deployment & Development Workflow', 'DNS', 'Configure domain records properly and lower TTL values before migrations for smooth traffic switches.', 'auto_live'],
  [75, 'Deployment & Development Workflow', 'SSL Renewal', 'Ensure HTTPS certificates renew automatically so your site never greets users with security warnings.', 'auto_live'],

  // 6. Email, Payments & Billing (#76–#83)
  [76, 'Email, Payments & Billing', 'Email SPF + DKIM', 'Set up SPF, DKIM, and DMARC DNS records so password resets and receipts do not land in spam.', 'auto_live'],
  [77, 'Email, Payments & Billing', 'Stripe Webhooks', 'Update subscription status using verified payment webhooks, not just frontend redirect callbacks.', 'auto_repo'],
  [78, 'Email, Payments & Billing', 'Failed Payments', 'Handle declined cards gracefully with automatic retries, user alerts, and clear grace periods.', 'manual_qa'],
  [79, 'Email, Payments & Billing', 'Refunds', 'Support full and partial refunds cleanly while automatically revoking paid access when needed.', 'manual_qa'],
  [80, 'Email, Payments & Billing', 'Proration', 'Calculate fair partial charges or credits when users upgrade or downgrade plans mid-month.', 'manual_qa'],
  [81, 'Email, Payments & Billing', 'Sales Tax and VAT', 'Collect and calculate regional taxes (GST, VAT, sales tax) accurately based on customer location.', 'manual_qa'],
  [82, 'Email, Payments & Billing', 'Invoices', 'Generate downloadable, compliant PDF invoices and receipts automatically for every transaction.', 'manual_qa'],
  [83, 'Email, Payments & Billing', 'Usage Limits', 'Enforce plan quotas (API calls, seats, storage) accurately so free users cannot exceed paid limits.', 'auto_repo'],

  // 7. User Data & Privacy (#84–#90)
  [84, 'User Data & Privacy', 'Account Deletion', 'Let users delete their accounts easily and clean up their personal data across your systems.', 'manual_qa'],
  [85, 'User Data & Privacy', 'Data Export', 'Allow users to download a copy of their personal data to comply with privacy regulations.', 'manual_qa'],
  [86, 'User Data & Privacy', 'Privacy Policy', 'Publish clear, honest Privacy Policy and Terms of Service pages before collecting user info.', 'auto_live'],
  [87, 'User Data & Privacy', 'Cookie Consent', 'Ask user permission before loading non-essential tracking or advertising cookies where required.', 'auto_live'],
  [88, 'User Data & Privacy', 'Analytics', 'Track key user funnels and drop-off points without leaking sensitive personal information.', 'auto_live'],
  [89, 'User Data & Privacy', 'Accessibility', 'Support keyboard navigation, readable contrast, and screen-reader labels for all users.', 'auto_live'],
  [90, 'User Data & Privacy', 'SEO Basics', 'Add proper page titles, meta descriptions, Open Graph tags, and sitemaps for public pages.', 'auto_live'],

  // 8. AI Application Development (#91–#102)
  [91, 'AI Application Development', 'Prompt Injection', 'Protect your AI from malicious user prompts trying to override system rules or leak secret data.', 'auto_repo'],
  [92, 'AI Application Development', 'Token Costs', 'Monitor input and output token usage per user so AI features stay profitable at scale.', 'auto_repo'],
  [93, 'AI Application Development', 'Spend Caps', 'Set hard monthly budget limits on AI provider dashboards so a bug cannot drain your bank account.', 'auto_repo'],
  [94, 'AI Application Development', 'Context Limits', 'Trim or summarize long chat histories and documents so requests stay inside model token limits.', 'manual_qa'],
  [95, 'AI Application Development', 'Model Fallbacks', 'Automatically switch to a backup AI model if your primary provider slows down or goes offline.', 'auto_repo'],
  [96, 'AI Application Development', 'Streaming', 'Stream AI responses word-by-word so users see instant progress instead of staring at a spinner.', 'manual_qa'],
  [97, 'AI Application Development', 'Provider Rate Limits', 'Queue requests and handle 429 rate-limit errors smoothly during sudden bursts of AI traffic.', 'auto_repo'],
  [98, 'AI Application Development', 'Evals', 'Test prompt and model updates against a fixed set of real examples to ensure quality does not drop.', 'auto_repo'],
  [99, 'AI Application Development', 'Hallucination Checks', 'Ground answers in verified facts or citations and validate structured outputs before showing them.', 'auto_repo'],
  [100, 'AI Application Development', 'Embeddings', 'Convert text into numerical vectors to power smart semantic search and content recommendations.', 'manual_qa'],
  [101, 'AI Application Development', 'Vector Search', 'Index and filter embeddings accurately so RAG pipelines retrieve only relevant, authorized context.', 'auto_repo'],
  [102, 'AI Application Development', 'Caching AI Answers', 'Cache responses for repeated or similar prompts to cut latency and save API costs.', 'auto_repo'],

  // 9. Bonus Check (#103)
  [103, 'Bonus Check', 'Disaster Recovery Drills', 'Practice recovering your app, secrets, DNS, and data so the team knows exact steps under pressure.', 'manual_qa'],
] as const;

const RAW_ARCHITECTURE_RESILIENCE: readonly ProdSeed[] = [
  [1, 'Core Infrastructure & Architecture', 'Load Balancing & Reverse Proxies', 'Verify health-checked reverse proxy / CDN edge routing (Cloudflare, Nginx, Envoy) and safe proxy IP headers.', 'auto_live'],
  [2, 'Core Infrastructure & Architecture', 'API Gateways & Rate Limiting', 'Check API gateway throttling, per-route rate limiters, and 429 headers on auth, OTP, and expensive routes.', 'auto_live'],
  [3, 'Core Infrastructure & Architecture', 'Containers, Kubernetes & Service Discovery', 'Audit Docker Compose / Kubernetes manifests for resource caps, non-root users, and clean service discovery.', 'auto_repo'],
  [4, 'Core Infrastructure & Architecture', 'Circuit Breakers, Exponential Backoff & Idempotency', 'Verify upstream timeouts, jittered backoff, circuit breaking, and idempotency keys for payments/jobs.', 'manual_qa'],
  [5, 'Core Infrastructure & Architecture', 'Message Queues, Pub/Sub & Saga Pattern', 'Verify async job queues, dead-letter retention, and compensating transactions for distributed workflows.', 'auto_repo'],
  [6, 'Databases & Performance', 'Connection Pooling, Read Replicas & Partitioning', 'Confirm bounded connection pools, heavy read scaling strategy, and large time-series indexing/partitioning.', 'auto_repo'],
  [7, 'Databases & Performance', 'WebSockets, Long Polling & Server-Sent Events', 'Audit realtime connection auth, idle timeouts, and backpressure limits on WebSockets / SSE.', 'manual_qa'],
  [8, 'Databases & Performance', 'Query Optimization & CAP / Eventual Consistency', 'Inspect slow queries (EXPLAIN ANALYZE), explicit consistency boundaries, and stale-read handling.', 'manual_qa'],
  [9, 'Databases & Performance', 'Optimistic/Pessimistic Locking, Distributed Locks & Deadlocks', 'Verify FOR UPDATE / version checks on inventory, coupons, balances, and deterministic lock ordering.', 'auto_repo'],
  [10, 'Databases & Performance', 'Replication, Leader Election & Strict Data Validation', 'Verify schema validation (Zod), HA DB/Redis replication failover, and fencing tokens where locks apply.', 'auto_repo'],
  [11, 'Deployments & Reliability', 'Blue-Green, Canary & Rolling Deployments', 'Verify zero-downtime deployment strategy, liveness/readiness probes, and instant rollback path.', 'manual_qa'],
  [12, 'Deployments & Reliability', 'Monitoring, Distributed Tracing, SLOs & Error Budgets', 'Confirm Prometheus/OpenTelemetry trace IDs, error tracking, SLO thresholds, and actionable alerting.', 'manual_qa'],
  [13, 'Security (Deep Defense)', 'RBAC, BOLA/IDOR, Server-Side Permissions & RLS', 'Verify server-side auth & ownership checks on every route and ENABLE/FORCE ROW LEVEL SECURITY on Postgres.', 'auto_repo'],
  [14, 'Security (Deep Defense)', 'WAF, DDoS Protection & Encryption at Rest/Transit', 'Confirm TLS 1.2+/1.3 + HSTS, WAF rules, encrypted volumes/columns (AES-256-GCM), and key rotation.', 'auto_live'],
  [15, 'Security (Deep Defense)', 'Secrets Hygiene (.env/Git/Logs/Browser/Source Maps/Default Creds)', 'Zero raw secrets in bundles/logs/Git, zero default credentials, source maps blocked in prod.', 'auto_live'],
  [16, 'Operations & Resilience', 'Failover, Multi-Region & Chaos Testing', 'Validate failover runbook, regional outage plan, and fault-injection behavior when dependencies drop.', 'manual_qa'],
  [17, 'Operations & Resilience', 'Cost Optimization & Serverless/Container Limits', 'Confirm AI/API spend caps, worker memory caps, and idle/runaway quota protection.', 'auto_repo'],
  [18, 'Performance Metrics & Networking', 'Latency, Throughput, P99 & Tail Latency', 'Track P50/P95/P99 latency and req/s capacity under load before shipping.', 'manual_qa'],
  [19, 'Performance Metrics & Networking', 'Network Partitions, Clock Skew & DNS/TCP/HTTP2-3/gRPC', 'Check HTTP/2-3 ALPN, NTP time sync, partition timeouts, and webhook delivery durability.', 'auto_live'],
  [20, 'API Versioning & Build Tools', 'API Versioning & Semantic Versioning', 'Confirm SemVer release discipline and non-breaking versioned external API contracts.', 'auto_repo'],
  [21, 'API Versioning & Build Tools', 'Terraform, Helm Charts, Build Caching & Dependency Audit', 'Scan Dockerfiles, Terraform, Helm via Trivy and lockfiles via OSV.dev to prevent dependency hell.', 'auto_repo'],
  [22, 'Production Reality', 'Production Incidents, On-Call & Postmortems', 'Verify on-call escalation path, runbooks, status page, and blameless postmortem workflow.', 'manual_qa'],
  [23, 'Business Logic QA Scenarios', 'Price Tampering, -1 Qty, Coupon 100x & Fake Payment', 'Staging Playwright QA confirming authoritative server prices, positive qty, atomic coupon locks, HMAC webhooks.', 'manual_qa'],
  [24, 'Business Logic QA Scenarios', 'Signup Admin Escalation, OTP Brute Force & File Upload Bypass', 'Staging QA blocking client role injection, enforcing OTP rate-limits/lockouts, and magic-byte upload validation.', 'manual_qa'],
] as const;

export const PRODUCTION_103_ITEMS: readonly SecurityChecklistDefinition[] =
  RAW_PRODUCTION_103.map(([num, section, title, description, mode]) => ({
    checklistScope: 'production_103',
    itemKey: `prod-${String(num).padStart(3, '0')}`,
    itemNumber: num,
    section,
    title,
    description,
    verificationMode: mode,
  }));

export const ARCHITECTURE_RESILIENCE_ITEMS: readonly SecurityChecklistDefinition[] =
  RAW_ARCHITECTURE_RESILIENCE.map(([num, section, title, description, mode]) => ({
    checklistScope: 'architecture_resilience',
    itemKey: `arch-${String(num).padStart(3, '0')}`,
    itemNumber: num,
    section,
    title,
    description,
    verificationMode: mode,
  }));

export const SECURITY_CHECKLIST_CATALOG: readonly SecurityChecklistDefinition[] = [
  ...PRODUCTION_103_ITEMS,
  ...ARCHITECTURE_RESILIENCE_ITEMS,
];

export function buildInitialChecklistSeedRows(
  organizationId: string,
  projectId: string
) {
  return SECURITY_CHECKLIST_CATALOG.map((item) => ({
    organizationId,
    projectId,
    checklistScope: item.checklistScope,
    itemKey: item.itemKey,
    itemNumber: item.itemNumber,
    section: item.section,
    title: item.title,
    verificationMode: item.verificationMode,
    status: 'pending' as const,
  }));
}
