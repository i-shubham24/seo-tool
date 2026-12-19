# Step-by-Step Production Deployment Guide

A single end-to-end checklist to deploy the Self-Hosted Multi-Tenant SEO & GEO Agency Platform on a Linux VM (Ubuntu 24.04) with Docker Compose, Cloudflare HTTPS, automated backups, and live client integrations.

> Reference architecture & full backup runbook: [`06_DEPLOYMENT_AND_BACKUPS.md`](./06_DEPLOYMENT_AND_BACKUPS.md)

---

## Architecture Deployed on Your Server

All containers communicate exclusively on the internal `seo_internal` Docker bridge network (`postgres`, `redis`, `crawl4ai`, `openserp`, `web`, and `workers` never bind public ports):

- **`web`** (`docker/web.Dockerfile`): Next.js standalone server (non-root `uid=1001`)
- **`workers`** (`docker/workers.Dockerfile`): BullMQ workers (`sync`, `crawl`, `serp`, `content`, `report`) + Playwright Chromium + `SquirrelScan` CLI + compiled `@seo/db` migrator (`uid=1001`)
- **`postgres`**: PostgreSQL 16 with strict Row-Level Security (`seo_migrator` vs `seo_app_user` `NOBYPASSRLS`)
- **`redis`**: Redis 7 (`noeviction` + AOF persistence)
- **`crawl4ai`**: JS-rendered page scraper (`unclecode/crawl4ai:latest`)
- **`openserp`**: Self-hosted SERP engine (`karust/openserp:latest`)
- **`cloudflared`** *(default, `--profile tunnel`)* or **`caddy`** *(`--profile caddy`)*: Public TLS termination (`https://seo.yourdomain.com`)

---

## Step 1 — Provision an Ubuntu 24.04 Linux Server

Choose either option:

### Option A — Oracle Cloud Always Free ARM64 (`$0/month`)
1. Launch a **`VM.Standard.A1.Flex`** instance running **Ubuntu 24.04 Minimal** (**2+ OCPUs, 12+ GB RAM**, 50–200 GB boot volume).
2. Attach a **Reserved Public IPv4** in OCI (**Networking → IP Management → Reserved Public IPs**, then attach it to the VM's Primary VNIC) so your outbound IP never rotates (required for OpenPageRank).
3. *(Recommended)* Upgrade your OCI account to PAYG and set a **$1 monthly Budget Alert** so Always Free A1 instances are protected against idle reclamation while staying `$0`.

### Option B — Entry Paid VPS (`~$5/month`, `x86_64`)
1. Provision an **Ubuntu 24.04 LTS** VPS with at least **2 vCores, 4 GB RAM, 40+ GB NVMe SSD**, and a dedicated IPv4 address.
2. Add a **4 GB swapfile** immediately after SSH login so Chromium containers (`crawl4ai` / `openserp` / `workers`) never hit OOM on 4 GB RAM:
   ```bash
   sudo fallocate -l 4G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=20' | sudo tee -a /etc/sysctl.conf && sudo sysctl -p
   ```

---

## Step 2 — Harden OS, Install Docker & Clone the Repository

SSH into your server (`ssh ubuntu@<SERVER_IP>` or `ssh root@<SERVER_IP>`) and run:

```bash
# 1. System updates & security essentials
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl gnupg fail2ban unattended-upgrades jq git

# 2. Install Docker Engine & Compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker

# 3. Harden SSH (test key-based login in a second terminal before disconnecting!)
sudo tee /etc/ssh/sshd_config.d/99-hardening.conf > /dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes
EOF
sudo systemctl reload ssh

# 4. Clone your repo into /opt/seo-platform
sudo mkdir -p /opt/seo-platform
sudo chown "$USER":"$USER" /opt/seo-platform
git clone <YOUR_GIT_REPO_URL> /opt/seo-platform
cd /opt/seo-platform
```

---

## Step 3 — Configure HTTPS Edge (Choose Tunnel or Caddy)

Make sure your domain's DNS is managed by **Cloudflare** (orange cloud **Proxied**, **SSL/TLS → Overview = Full (Strict)**).

### Option 3A — Cloudflare Tunnel (Recommended Default: `--profile tunnel`)
Keeps **ports `80` and `443` closed** on your server firewall (ideal for Oracle Cloud).
1. Open **Cloudflare Zero Trust → Networks → Tunnels** → create a tunnel named `seo-platform-prod`.
2. Copy the **`CLOUDFLARE_TUNNEL_TOKEN`**.
3. Under the tunnel's **Public Hostname** tab, add:
   - **Hostname:** `seo.yourdomain.com`
   - **Service Type:** `HTTP`
   - **URL:** `web:3000`

### Option 3B — Caddy + Cloudflare Origin CA (`--profile caddy`)
1. In Cloudflare Dashboard (**SSL/TLS → Origin Server**), generate a 15-year Origin Certificate.
2. Save the files on your server:
   ```bash
   mkdir -p /opt/seo-platform/docker/certs
   # Paste certificate into origin.pem and private key into origin.key
   chmod 600 /opt/seo-platform/docker/certs/origin.key
   ```
3. `docker/Caddyfile` is already pre-configured and reads `SEO_DOMAIN` from `.env`.
4. Open inbound TCP ports `80` and `443` in your cloud firewall (and OCI `iptables` if using Oracle Cloud — see `06_DEPLOYMENT_AND_BACKUPS.md` Section 1).

---

## Step 4 — Create Production `.env` & Secrets

Start from the production template at `docker/.env.prod.example`:

```bash
cd /opt/seo-platform
cp docker/.env.prod.example .env
chmod 600 .env
```

Generate fresh random secrets in your terminal:

```bash
echo "ENCRYPTION_MASTER_KEY=$(openssl rand -hex 32)"
echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)"
echo "CRAWL4AI_API_TOKEN=$(openssl rand -hex 24)"
echo "REDIS_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9')"
echo "POSTGRES_MIGRATOR_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9')"
echo "POSTGRES_APP_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9')"
```

Edit `/opt/seo-platform/.env` (`nano .env`) and fill in:
1. All 6 generated secrets above.
2. Your domain URLs:
   ```env
   NODE_ENV=production
   APP_URL=https://seo.yourdomain.com
   BETTER_AUTH_URL=https://seo.yourdomain.com
   SEO_DOMAIN=seo.yourdomain.com
   ```
3. Reverse proxy secret (if using `--profile tunnel`):
   ```env
   CLOUDFLARE_TUNNEL_TOKEN=eyJh...
   ```
4. Live provider flags & AI/SEO keys:
   ```env
   OPENSERP_ENABLED=true
   MOCK_FREE_PROVIDERS=false
   MOCK_AI_PROVIDER=false
   MOCK_AUDIT_PROVIDER=false
   DATAFORSEO_ENV=sandbox

   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_GENERATIVE_AI_API_KEY=...
   OPENPAGERANK_API_KEY=...
   ```
5. **If deploying on a 12+ GB Oracle ARM64 VM**, uncomment the RAM tuning block at the bottom of `.env`. *(Leave it commented out on a 4 GB VPS.)*

---

## Step 5 — Whitelist Server Static IPv4 for OpenPageRank

Run on the server to confirm your outbound IPv4:

```bash
curl -4 -s https://api.ipify.org && echo ""
```

Log in to **`https://openpagerank.keywordseverywhere.com/dashboard`**, set the allowed IPv4 to that exact server IP, and confirm your `opr_live_...` key is saved in `.env`.

---

## Step 6 — Build Images, Boot Stack & Run Database Migrations

```bash
cd /opt/seo-platform

# Build and start all services (use --profile caddy instead if using Caddy)
docker compose -f docker/docker-compose.prod.yml --profile tunnel up -d --build

# Watch container health until all services show "healthy"
docker compose -f docker/docker-compose.prod.yml ps

# Apply PostgreSQL 16 schema, RLS policies, and views strictly as seo_migrator
docker compose -f docker/docker-compose.prod.yml exec -T workers \
  pnpm --filter @seo/db migrate
```

### Verify Runtime & Run Smoke Tests

```bash
# Confirm OpenPageRank IPv4 parity (0 domain quota used)
docker compose -f docker/docker-compose.prod.yml exec -T workers \
  sh -c 'curl -4 -s https://openpagerank.keywordseverywhere.com/v1/usage -H "Authorization: Bearer ${OPENPAGERANK_API_KEY}" | jq .'

# Run full automated production smoke test (checks containers, UID 1001, SquirrelScan, Playwright, port isolation, /api/health)
bash scripts/smoke-test.sh --dir /opt/seo-platform
```

---

## Step 7 — Create Your Production Super Admin & First Client

Because public organization self-creation is locked (`allowUserToCreateOrganization: false`), bootstrap your first `agency_super_admin` user and agency organization directly on the server:

1. Register your user account via Better Auth (replace email, password, and name):
   ```bash
   curl -sS -X POST https://seo.yourdomain.com/api/auth/sign-up/email \
     -H "Content-Type: application/json" \
     -H "Origin: https://seo.yourdomain.com" \
     -d '{"email":"admin@yourdomain.com","password":"USE_A_STRONG_PASSWORD","name":"Agency Admin"}'
   ```
2. Attach that user as `agency_super_admin` in PostgreSQL (`seo_migrator`):
   ```bash
   docker compose -f docker/docker-compose.prod.yml exec -T postgres \
     psql -U seo_migrator -d seo_platform -c "
       WITH new_org AS (
         INSERT INTO organization (id, name, slug, primary_color, monthly_api_budget_cents)
         VALUES (gen_random_uuid()::text, 'My SEO Agency', 'my-seo-agency', '#E85D3F', 500)
         RETURNING id
       ), target_user AS (
         SELECT id FROM \"user\" WHERE email = 'admin@yourdomain.com' LIMIT 1
       )
       INSERT INTO member (id, organization_id, user_id, role)
       SELECT gen_random_uuid()::text, new_org.id, target_user.id, 'agency_super_admin'
       FROM new_org, target_user;
     "
   ```
3. Log in at `https://seo.yourdomain.com/login`, open `/agency`, create your client organization (e.g. **Aurex Truck Parts**, `aurex-truck-parts`), add the website project (`https://www.aurextruckparts.com.au/`, country `AU`, language `en`), and add up to 5 competitors.

---

## Step 8 — Connect Google (GSC + GA4) & Bing From Any Laptop

### Google Search Console + GA4 (Pick Either Method)

#### Option A — Google OAuth (Multi-Laptop Friendly Once Hosted on `https://`)
1. Open your OAuth 2.0 Client in Google Cloud Console (`APIs & Services → Credentials`).
2. Under **Authorized JavaScript origins**, add:
   ```text
   https://seo.yourdomain.com
   ```
3. Under **Authorized redirect URIs**, add:
   ```text
   https://seo.yourdomain.com/api/agency/integrations/google/agency-callback
   ```
4. Under **OAuth consent screen / Audience**, add your agency Google emails to **Test users** (or publish to Production / set Internal for Google Workspace to avoid 7-day refresh token expiration).
5. Open `https://seo.yourdomain.com/agency/settings/integrations` → click **Connect Google OAuth**.

#### Option B — Google Service Account JSON (Never Expires)
1. In Google Cloud Console (**IAM & Admin → Service Accounts**), create a service account and download a **JSON key**.
2. Grant its `client_email` read access in **Google Search Console** (*Full/Restricted*) and **GA4** (*Viewer* on `properties/565881078`).
3. On `https://seo.yourdomain.com/agency/settings/integrations`, click **Add Service Account JSON** and paste the JSON.

### Bind Project & Trigger First Live `$0` Sync
1. Open your project (`Aurex Truck Parts`) → **Integrations & Bindings**.
2. Select your connected Google integration + Search Console property (`sc-domain:aurextruckparts.com.au` or URL prefix) and confirm `ga4PropertyId` (`properties/565881078`).
3. Under **Shared Bing Connections**, save your Bing Webmaster API key and set `bingSiteUrl` (`https://www.aurextruckparts.com.au/`).
4. Click **Sync Free Data Now ($0)** and run a **Site Audit** (`SquirrelScan` now runs natively inside the Linux `workers` container!).

---

## Step 9 — Enable Automated Daily Encrypted PostgreSQL Backups (Cloudflare R2)

Follow **Section 9** of [`06_DEPLOYMENT_AND_BACKUPS.md`](./06_DEPLOYMENT_AND_BACKUPS.md) to configure:
- Cloudflare R2 bucket `seo-platform-backups` (10 GB/month free tier) with a 30-day object lifecycle rule.
- `/usr/local/bin/pg-backup-r2.sh` (`AES-256-CBC` + `PBKDF2` encrypted `pg_dump` daily cron at `03:30 UTC`).
- One test decrypt + restore drill before onboarding clients.

---

## Routine Operations & Updates

```bash
# Pull latest changes & zero-downtime rebuild
cd /opt/seo-platform
git pull
docker compose -f docker/docker-compose.prod.yml --profile tunnel up -d --build
docker compose -f docker/docker-compose.prod.yml exec -T workers pnpm --filter @seo/db migrate

# Inspect worker logs (BullMQ syncs, crawls, PDF reports)
docker compose -f docker/docker-compose.prod.yml logs -f --tail=100 workers web

# Check memory footprint across all containers
docker stats --no-stream
```

### Going Live With Paid APIs (`DataForSEO` / `Serper.dev`)
Only after verifying RBAC isolation (`client_viewer` blocked from `/agency` and paid routes) and setting a **$2/day spend cap** inside your DataForSEO dashboard:
1. Set `monthly_api_budget_cents` per organization in the Agency Portal.
2. Add `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, and/or `SERPER_API_KEY` to `.env`.
3. Flip `DATAFORSEO_ENV=live` in `.env` and recreate `web` & `workers`:
   ```bash
   docker compose -f docker/docker-compose.prod.yml --profile tunnel up -d web workers
   ```
