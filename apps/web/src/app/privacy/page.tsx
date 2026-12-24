import Link from 'next/link';
import { EmailText } from '@/components/ui/EmailText';
import { ArrowLeft, Compass, ShieldCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

export default function PrivacyPolicyPage() {
  const effectiveDate =
    process.env.PRIVACY_EFFECTIVE_DATE?.trim() || '[Month DD, YYYY]';
  const lastUpdated =
    process.env.PRIVACY_LAST_UPDATED?.trim() || effectiveDate;
  const appName =
    process.env.PRIVACY_APP_NAME?.trim() || '[App Name]';
  const operatorName =
    process.env.PRIVACY_OPERATOR_NAME?.trim() ||
    '[Legal Business / Agency Name]';
  const websiteUrl =
    process.env.PRIVACY_WEBSITE_URL?.trim() || 'https://[yourdomain.com]';
  const appUrl =
    process.env.APP_URL?.trim() || 'https://[seo.yourdomain.com]';
  const privacyEmail =
    process.env.PRIVACY_CONTACT_EMAIL?.trim() || '[privacy@yourdomain.com]';
  const businessAddress =
    process.env.PRIVACY_BUSINESS_ADDRESS?.trim() ||
    '[Street Address, City, State/Region, Postal Code, Country]';

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-[#111827] py-10 px-4">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center">
              <Compass className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-semibold">{appName}</div>
              <div className="text-xs text-[#6B7280]">
                Privacy Policy & Google API Limited Use Disclosure
              </div>
            </div>
          </div>

          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Sign In
          </Link>
        </div>

        <article className="bg-white border border-[#E6E8EC] rounded-2xl p-6 sm:p-8 space-y-6 text-sm leading-relaxed text-[#374151]">
          <header className="pb-5 border-b border-[#E6E8EC]">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#059669] text-[11px] font-medium mb-3">
              <ShieldCheck className="w-3.5 h-3.5" />
              Google API Services User Data Policy Compliant
            </div>
            <h1 className="text-2xl font-semibold text-[#111827]">
              Privacy Policy
            </h1>
            <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-[#4B5563]">
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Effective Date:{' '}
                </dt>
                <dd className="inline">{effectiveDate}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Last Updated:{' '}
                </dt>
                <dd className="inline">{lastUpdated}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Application:{' '}
                </dt>
                <dd className="inline">{appName}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Operated By:{' '}
                </dt>
                <dd className="inline">
                  {operatorName} (&quot;we,&quot; &quot;us,&quot; or &quot;our&quot;)
                </dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Website:{' '}
                </dt>
                <dd className="inline break-all">{websiteUrl}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Application URL:{' '}
                </dt>
                <dd className="inline break-all">{appUrl}</dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Privacy Contact:{' '}
                </dt>
                <dd className="inline"><EmailText email={privacyEmail} /></dd>
              </div>
              <div>
                <dt className="inline font-semibold text-[#111827]">
                  Address:{' '}
                </dt>
                <dd className="inline">{businessAddress}</dd>
              </div>
            </dl>
          </header>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              1. Overview
            </h2>
            <p>
              This Privacy Policy explains how {operatorName} collects, accesses,
              uses, stores, protects, shares, and deletes information in
              connection with <strong>{appName}</strong> (accessible at{' '}
              <code>{appUrl}</code>), our SEO reporting and website auditing
              platform for agency staff and authorized clients.
            </p>
            <p>
              Because {appName} connects to Google Search Console and Google
              Analytics 4 (GA4) via Google OAuth 2.0, this policy includes
              specific disclosures required under the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#E85D3F] underline"
              >
                Google API Services User Data Policy
              </a>
              , including its Limited Use requirements.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-base font-semibold text-[#111827]">
              2. Information We Collect and Access
            </h2>

            <h3 className="text-sm font-semibold text-[#111827]">
              A. Account and Portal Information
            </h3>
            <ul className="list-disc list-inside space-y-1">
              <li>
                Name, email address, and encrypted authentication credentials
                (or magic-link/password session records).
              </li>
              <li>
                Organization membership and role assignments (for example, agency
                staff, client administrator, or read-only client viewer).
              </li>
              <li>
                Workspace branding settings uploaded by the agency (such as an
                organization logo and brand color).
              </li>
            </ul>

            <h3 className="text-sm font-semibold text-[#111827] pt-1">
              B. Google User Data (Read-Only OAuth Access)
            </h3>
            <p>
              Only when an authorized account holder explicitly connects a
              property via Google OAuth 2.0 do we request the following{' '}
              <strong>read-only</strong> scopes:
            </p>

            <div className="overflow-x-auto border border-[#E6E8EC] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F9FAFB] text-[#111827] border-b border-[#E6E8EC]">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">
                      Google OAuth Scope
                    </th>
                    <th className="px-3 py-2.5 font-semibold">API Service</th>
                    <th className="px-3 py-2.5 font-semibold">
                      Exact Data Retrieved
                    </th>
                    <th className="px-3 py-2.5 font-semibold">Access Type</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6E8EC]">
                  <tr>
                    <td className="px-3 py-2.5 font-mono text-[11px]">
                      https://www.googleapis.com/auth/webmasters.readonly
                    </td>
                    <td className="px-3 py-2.5">Google Search Console API</td>
                    <td className="px-3 py-2.5">
                      Daily aggregate search performance metrics (
                      <code>date</code>, <code>query</code>, <code>page</code>,{' '}
                      <code>clicks</code>, <code>impressions</code>,{' '}
                      <code>CTR</code>, and <code>average position</code>) for
                      the selected verified property.
                    </td>
                    <td className="px-3 py-2.5">Read-only</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2.5 font-mono text-[11px]">
                      https://www.googleapis.com/auth/analytics.readonly
                    </td>
                    <td className="px-3 py-2.5">
                      Google Analytics Data API (GA4)
                    </td>
                    <td className="px-3 py-2.5">
                      Daily aggregate organic-search metrics (<code>date</code>,{' '}
                      <code>organic sessions</code>,{' '}
                      <code>engaged sessions</code>,{' '}
                      <code>conversions / key events</code>, and{' '}
                      <code>average engagement duration</code>) filtered to the
                      Organic Search channel group for the selected property.
                    </td>
                    <td className="px-3 py-2.5">Read-only</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p>
              We do <strong>not</strong> request write access to modify your
              Search Console or GA4 settings, and we do <strong>not</strong>{' '}
              request access to Gmail, Google Drive, Calendar, Contacts, Photos,
              YouTube, or other Google Workspace data. We do not pull individual
              website visitor identifiers, IP addresses, or cookie-level GA4
              user profiles.
            </p>

            <h3 className="text-sm font-semibold text-[#111827] pt-1">
              C. Other Connected Website &amp; Audit Data
            </h3>
            <ul className="list-disc list-inside space-y-1">
              <li>
                Bing Webmaster Tools backlink counts and referring-domain
                summaries (when explicitly connected).
              </li>
              <li>
                Publicly available technical SEO crawl data (broken links,
                metadata, structured data, Core Web Vitals, and page speed
                scores) for configured domains.
              </li>
              <li>
                Server logs strictly needed for security monitoring, error
                diagnosis, and abuse prevention.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              3. How We Use Information (Including Google User Data)
            </h2>
            <ul className="list-disc list-inside space-y-1">
              <li>
                Synchronizing and visualizing historical organic search
                performance, traffic trends, keyword cannibalization, and
                declining-page alerts inside authorized agency and client
                dashboards.
              </li>
              <li>
                Generating periodic white-label SEO progress reports (HTML/PDF)
                for the specific website owner or client organization.
              </li>
              <li>
                Authenticating users, enforcing organization-level and
                project-level access controls, and troubleshooting integration
                sync errors.
              </li>
              <li>
                Meeting legal obligations, preventing fraud or abuse, and
                protecting system integrity.
              </li>
            </ul>
            <p>
              We do <strong>not</strong> sell Google user data, use Google user
              data for serving advertising (including retargeting, personalized,
              or interest-based ads), or build cross-client consumer profiles.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              4. Google API Services User Data Policy — Limited Use Disclosure
            </h2>
            <p>
              {appName}&apos;s use and transfer to any other app of information
              received from Google APIs will adhere to the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#E85D3F] underline"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li>
                <strong>Purpose Limitation:</strong> We limit our use of Google
                user data to providing or improving the user-facing SEO
                reporting and analytics features visible in {appName}.
              </li>
              <li>
                <strong>Transfer Restrictions:</strong> We do not transfer
                Google user data to third parties except: (a) as necessary to
                provide user-facing reporting features with user authorization;
                (b) for security purposes; (c) to comply with applicable law; or
                (d) as part of a merger, acquisition, or asset sale with
                explicit prior user consent.
              </li>
              <li>
                <strong>No Advertising:</strong> We do not use Google user data
                for advertising, retargeting, or interest-based marketing.
              </li>
              <li>
                <strong>No Model Training:</strong> We do not use Google user
                data to develop, improve, or train generalized AI/ML models.
                When optional AI-generated narrative summaries are enabled for
                monthly client reports, only aggregate period metrics are sent
                over paid/commercial API agreements that exclude customer API
                inputs from model training.
              </li>
              <li>
                <strong>Human Access Restrictions:</strong> Humans do not read
                Google user data except: (a) with the account holder&apos;s
                explicit consent for specific data (such as agency staff
                reviewing the connected client&apos;s SEO dashboard under an
                active client agreement or support request); (b) as necessary
                for security or debugging; (c) to comply with applicable law; or
                (d) where data is aggregated and anonymized for internal
                operational maintenance.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              5. Third-Party Infrastructure &amp; Service Providers
            </h2>
            <p>
              We use a limited set of service providers strictly as needed to
              host and deliver {appName}, each subject to applicable
              confidentiality and data-protection obligations:
            </p>
            <ul className="list-disc list-inside space-y-1">
              <li>
                <strong>Cloud Hosting / VPS Provider:</strong>{' '}
                <code>[e.g., Oracle Cloud Infrastructure / OVHcloud]</code> —
                runs our self-hosted application server, PostgreSQL database,
                Redis queue, and report storage.
              </li>
              <li>
                <strong>DNS, Edge Routing &amp; Encrypted Backups:</strong>{' '}
                <code>[e.g., Cloudflare (DNS, Tunnel, and R2 object storage)]</code>{' '}
                — secures HTTPS traffic routing and stores encrypted off-site
                database backups.
              </li>
              <li>
                <strong>
                  AI Report Narrative Providers (Optional / Commercial APIs
                  Only):
                </strong>{' '}
                <code>
                  [e.g., Google Gemini API (Paid Tier) and/or Anthropic Claude
                  API (Commercial Terms)]
                </code>{' '}
                — processes aggregate period SEO metrics strictly to draft
                executive report summaries on a per-request basis.
              </li>
            </ul>
            <p>
              We do not share one client organization&apos;s Google Search
              Console, GA4, or report data with any other client organization.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              6. Data Storage, Security &amp; Tenant Isolation
            </h2>
            <ul className="list-disc list-inside space-y-1">
              <li>
                <strong>Encryption in Transit &amp; at Rest:</strong> All network
                connections use HTTPS/TLS. Google OAuth refresh tokens are
                encrypted at rest in our database using{' '}
                <strong>AES-256-GCM</strong> authenticated encryption and are
                never exposed to client-facing web browsers or read-only client
                roles.
              </li>
              <li>
                <strong>Multi-Tenant Isolation:</strong> Database access is
                enforced using PostgreSQL{' '}
                <strong>Row-Level Security (RLS)</strong> and server-side
                role-based access control (RBAC) so each client organization and
                viewer can access only their explicitly assigned project(s).
              </li>
              <li>
                <strong>Network Isolation:</strong> Our database, job queue,
                and internal audit engines run on an isolated private container
                network and are not exposed directly to the public internet.
              </li>
              <li>
                <strong>Encrypted Backups:</strong> Daily automated database
                backups are encrypted prior to off-site upload and automatically
                purged after <strong>30 days</strong> via lifecycle rules.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              7. Data Retention &amp; Deletion
            </h2>
            <ul className="list-disc list-inside space-y-1">
              <li>
                <strong>Active Connection:</strong> We retain synced aggregate
                GSC and GA4 metrics and generated client reports for the
                duration of the active client/project engagement so multi-month
                trend comparisons remain available.
              </li>
              <li>
                <strong>Revoking Google Access:</strong> You can revoke{' '}
                {appName}&apos;s access to your Google account at any time on
                your{' '}
                <a
                  href="https://myaccount.google.com/permissions"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#E85D3F] underline"
                >
                  Google Account Permissions page
                </a>
                . Once revoked, we can no longer pull new data from Google.
              </li>
              <li>
                <strong>Requesting Data Deletion:</strong> Email{' '}
                <strong><EmailText email={privacyEmail} /></strong> with the subject line{' '}
                <code>&quot;Data Deletion Request&quot;</code> and the connected
                domain name. Stored OAuth tokens are revoked and purged
                immediately (or within <strong>7 business days</strong>), live
                database records are deleted within <strong>30 days</strong>,
                and encrypted off-site backup copies expire on their rolling{' '}
                <strong>30-day</strong> schedule.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              8. Your Rights &amp; International Users
            </h2>
            <p>
              Depending on your jurisdiction, you may request access to,
              correction of, export of, restriction of, or deletion of personal
              information we hold about you, as well as withdraw consent for
              future processing, by emailing <strong><EmailText email={privacyEmail} /></strong>. We
              respond to verified requests typically within 30 days (or shorter
              where required by applicable law).
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              9. Children&apos;s Privacy
            </h2>
            <p>
              {appName} is a business-to-business (B2B) SEO analytics and
              reporting platform not directed at children under 16 (or the
              applicable age of digital consent in your jurisdiction), and we do
              not knowingly collect personal data from minors.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-[#111827]">
              10. Changes to This Policy
            </h2>
            <p>
              If we materially change how {appName} accesses, uses, stores, or
              shares Google user data, we will update the &quot;Last
              Updated&quot; date above, provide prominent notice inside the
              application or via email, and request renewed user consent where
              required before applying changes to previously collected Google
              user data.
            </p>
          </section>

          <section className="space-y-1.5 pt-2 border-t border-[#E6E8EC]">
            <h2 className="text-base font-semibold text-[#111827]">
              11. Contact Us
            </h2>
            <p>
              <strong>Email:</strong> <EmailText email={privacyEmail} />
            </p>
            <p>
              <strong>Organization:</strong> {operatorName}
            </p>
            <p>
              <strong>Address:</strong> {businessAddress}
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
