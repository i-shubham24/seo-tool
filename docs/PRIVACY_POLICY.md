# Privacy Policy

**Effective Date:** [Month DD, YYYY]  
**Last Updated:** [Month DD, YYYY]  
**Service / Application Name:** [App Name, e.g., Acme SEO Portal]  
**Operated By:** [Legal Business / Agency Name] ("we," "us," or "our")  
**Website:** https://[yourdomain.com]  
**Application URL:** https://[seo.yourdomain.com]  
**Privacy Contact:** [privacy@yourdomain.com]  
**Business Address:** [Street Address, City, State/Region, Postal Code, Country]

---

## 1. Overview

This Privacy Policy explains how [Legal Business / Agency Name] collects, accesses, uses, stores, protects, shares, and deletes information in connection with **[App Name]** (accessible at `https://[seo.yourdomain.com]`), our SEO reporting and website auditing platform for agency staff and authorized clients.

Because [App Name] connects to Google Search Console and Google Analytics 4 (GA4) via Google OAuth 2.0, this policy includes specific disclosures required under the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including its Limited Use requirements.

---

## 2. Information We Collect and Access

### A. Account and Portal Information
When we create or invite users to [App Name], we collect:
- Name, email address, and encrypted authentication credentials (or magic-link/password session records).
- Organization membership and role assignments (for example, agency staff, client administrator, or read-only client viewer).
- Workspace branding settings uploaded by the agency (such as an organization logo and brand color).

### B. Google User Data (Read-Only OAuth Access)
Only when an authorized account holder explicitly connects a property via Google OAuth 2.0 do we request the following **read-only** scopes:

| Google OAuth Scope | API Service | Exact Data Retrieved | Access Type |
| :--- | :--- | :--- | :--- |
| `https://www.googleapis.com/auth/webmasters.readonly` | Google Search Console API | Daily aggregate search performance metrics (`date`, `query`, `page`, `clicks`, `impressions`, `CTR`, and `average position`) for the selected verified property. | Read-only |
| `https://www.googleapis.com/auth/analytics.readonly` | Google Analytics Data API (GA4) | Daily aggregate organic-search metrics (`date`, `organic sessions`, `engaged sessions`, `conversions / key events`, and `average engagement duration`) filtered to the Organic Search channel group for the selected property. | Read-only |

We do **not** request write access to modify your Search Console or GA4 settings, and we do **not** request access to Gmail, Google Drive, Calendar, Contacts, Photos, YouTube, or other Google Workspace data. We do not pull individual website visitor identifiers, IP addresses, or cookie-level GA4 user profiles.

### C. Other Connected Website & Audit Data
Depending on the project configuration, [App Name] may also process:
- Bing Webmaster Tools backlink counts and referring-domain summaries (when explicitly connected).
- Publicly available technical SEO crawl data (broken links, metadata, structured data, Core Web Vitals, and page speed scores) for configured domains.
- Server logs strictly needed for security monitoring, error diagnosis, and abuse prevention.

---

## 3. How We Use Information (Including Google User Data)

We use the information described above solely to provide, operate, and secure [App Name]:
- Synchronizing and visualizing historical organic search performance, traffic trends, keyword cannibalization, and declining-page alerts inside authorized agency and client dashboards.
- Generating periodic white-label SEO progress reports (HTML/PDF) for the specific website owner or client organization.
- Authenticating users, enforcing organization-level and project-level access controls, and troubleshooting integration sync errors.
- Meeting legal obligations, preventing fraud or abuse, and protecting system integrity.

We do **not** sell Google user data, use Google user data for serving advertising (including retargeting, personalized, or interest-based ads), or build cross-client consumer profiles.

---

## 4. Google API Services User Data Policy — Limited Use Disclosure

[App Name]'s use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

Specifically, for both raw Google API data and metrics derived or aggregated from it:
- **Purpose Limitation:** We limit our use of Google user data to providing or improving the user-facing SEO reporting and analytics features visible in [App Name].
- **Transfer Restrictions:** We do not transfer Google user data to third parties except: (a) as necessary to provide the user-facing reporting features with user authorization (see Infrastructure & Service Providers below); (b) for security purposes (such as investigating abuse); (c) to comply with applicable law; or (d) as part of a merger, acquisition, or asset sale with explicit prior user consent.
- **No Advertising:** We do not use Google user data for advertising, retargeting, or interest-based marketing.
- **No Model Training:** We do not use Google user data to develop, improve, or train generalized AI/ML models. When optional AI-generated narrative summaries are enabled for monthly client reports, only aggregate period metrics are sent over paid/commercial API agreements that exclude customer API inputs from model training.
- **Human Access Restrictions:** Humans do not read Google user data except: (a) with the account holder's explicit consent for specific data (for example, agency staff reviewing the connected client's SEO dashboard under an active client agreement or support request); (b) as necessary for security or debugging; (c) to comply with applicable law; or (d) where data is aggregated and anonymized for internal operational maintenance.

---

## 5. Third-Party Infrastructure & Service Providers

We use a limited set of service providers strictly as needed to host and deliver [App Name], each subject to applicable confidentiality and data-protection obligations:

- **Cloud Hosting / VPS Provider:** `[e.g., Oracle Cloud Infrastructure / OVHcloud]` — runs our self-hosted application server, PostgreSQL database, Redis queue, and report storage.
- **DNS, Edge Routing & Encrypted Backups:** `[e.g., Cloudflare (DNS, Tunnel, and R2 object storage)]` — secures HTTPS traffic routing and stores encrypted off-site database backups.
- **AI Report Narrative Providers (Optional / Commercial APIs Only):** `[e.g., Google Gemini API (Paid Tier) and/or Anthropic Claude API (Commercial Terms)]` — processes aggregate period SEO metrics strictly to draft executive report summaries on a per-request basis. *(Delete any provider you do not enable.)*

We do not share one client organization's Google Search Console, GA4, or report data with any other client organization.

---

## 6. Data Storage, Security & Tenant Isolation

We implement reasonable administrative and technical safeguards designed to protect data against unauthorized access, alteration, disclosure, or destruction:
- **Encryption in Transit & at Rest:** All network connections use HTTPS/TLS. Google OAuth refresh tokens are encrypted at rest in our database using **AES-256-GCM** authenticated encryption and are never exposed to client-facing web browsers or read-only client roles.
- **Multi-Tenant Isolation:** Database access is enforced using PostgreSQL **Row-Level Security (RLS)** and server-side role-based access control (RBAC) so each client organization and viewer can access only their explicitly assigned project(s).
- **Network Isolation:** Our database, job queue, and internal audit engines run on an isolated private container network and are not exposed directly to the public internet.
- **Encrypted Backups:** Daily automated database backups are encrypted prior to off-site upload and automatically purged after **30 days** via lifecycle rules.

---

## 7. Data Retention & Deletion

- **Active Connection:** We retain synced aggregate GSC and GA4 metrics and generated client reports for the duration of the active client/project engagement so multi-month trend comparisons remain available.
- **Revoking Google Access:** You can revoke [App Name]'s access to your Google account at any time by visiting your [Google Account Permissions page](https://myaccount.google.com/permissions) (or by requesting disconnection through your agency contact). Once revoked, we can no longer pull new data from Google.
- **Requesting Data Deletion:** To request deletion of your Google OAuth tokens, synced Search Console/GA4 metrics, and associated project records, email **[privacy@yourdomain.com]** with the subject line `"Data Deletion Request"` and the connected domain name. Upon verifying requester authority:
  1. Stored OAuth tokens are revoked and purged immediately (or within **7 business days**).
  2. Live database records (synced metrics and reports) for the requested property are deleted within **30 days**, unless retention is required by law.
  3. Residual copies inside encrypted off-site backups expire automatically on their rolling **30-day** retention schedule.

---

## 8. Your Rights & International Users

Depending on your jurisdiction (for example, under applicable regional data-protection laws), you may have the right to request access to, correction of, export of, restriction of, or deletion of personal information we hold about you, as well as to withdraw consent for future processing. Submit requests to **[privacy@yourdomain.com]**. We respond to verified requests within a reasonable timeframe (typically within 30 days, or shorter where required by applicable law).

---

## 9. Children's Privacy

[App Name] is a business-to-business (B2B) SEO analytics and reporting platform. It is not directed at children under 16 (or the applicable age of digital consent in your jurisdiction), and we do not knowingly collect personal data from minors.

---

## 10. Changes to This Policy

If we materially change how [App Name] accesses, uses, stores, or shares Google user data, we will update the "Last Updated" date at the top of this page, provide prominent notice inside the application or via email, and—where required—request renewed user consent before applying those changes to previously collected Google user data.

---

## 11. Contact Us

If you have questions, concerns, or privacy requests regarding this policy or our handling of Google API data, contact:

- **Email:** [privacy@yourdomain.com]  
- **Organization:** [Legal Business / Agency Name]  
- **Address:** [Street Address, City, State/Region, Postal Code, Country]
