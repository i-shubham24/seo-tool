# 06 — Production Deployment, Docker Stack, Multi-Arch Builds & Backups Runbook

> **Companion Document to `01_PRD.md` – `05_EXECUTION_ROADMAP.md`**
>
> **Instructions for Antigravity:** Treat this document as the single source of truth for all infrastructure, Dockerfiles, Compose topology, sidecar configurations, reverse proxy wiring, static IPv4 routing, backup automation, and required production build hooks. Do not expose `postgres`, `redis`, `crawl4ai`, `openserp`, or `web` directly to public network interfaces.

---

## 1. Infrastructure Options, OS Hardening & Swap

### Option A — Oracle Cloud Always Free (ARM64 — $0/mo Within Limits)
- **Shape:** `VM.Standard.A1.Flex` (`aarch64`, Ubuntu 24.04 Minimal).
  - Official Always Free documentation allowance: **2 OCPUs, 12 GB RAM** (1,500 OCPU hours + 9,000 GB hours/month), **200 GB** combined boot/block volume storage, and 5 volume backups in your home region. *(Some upgraded PAYG accounts report retaining legacy 4 OCPU / 24 GB allowances — verify Governance & Administration → Limits, Quotas and Usage before allocating above 2/12.)*
- **Idle Reclamation Protection:** Oracle may reclaim Always Free compute instances if 95th-percentile CPU, network, and memory utilization (A1 only) all stay below 20% over a 7-day period. Upgrading the account to **Pay-As-You-Go (PAYG)** generally helps avoid reclamation while keeping Always Free resources at $0—immediately configure a **$1 monthly Budget Alert** and compartment quotas to guard against accidental spend.
- **Persistent Static IPv4 (Reserved Public IP):**
  1. Go to **Networking → IP Management → Reserved Public IPs** and create a Reserved IPv4 (free; up to 50 per region).
  2. Open your VM's **Primary VNIC → IPv4 Addresses → Edit** on the Primary Private IP.
  3. Set Public IP to **No Public IP** (removes the ephemeral IP) and save.
  4. Edit again, choose **Reserved Public IP**, attach the address you created, and save. Keep it attached so it persists across stops and rebuilds.

### Option B — Entry Paid VPS (~$5/mo x86_64)
- Minimum target: **2 vCores, 4 GB RAM, 40+ GB NVMe SSD**, Ubuntu 24.04 LTS, dedicated IPv4 (e.g., OVHcloud `VPS-1` or equivalent).
- **Recommended 4 GB Swap File:** Crucial on 4 GB VMs to reduce Linux OOM kills when `crawl4ai` and `openserp` spawn headless Chromium concurrently:

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=20' | sudo tee -a /etc/sysctl.conf && sudo sysctl -p
```

### Base OS Hardening & Docker Installation (Both Options)
```bash
# 1. Update OS & install Docker Engine + basic hardening packages
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl gnupg fail2ban unattended-upgrades jq

curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker

# 2. Harden SSH (confirm ed25519 key login works in a second terminal first!)
sudo tee /etc/ssh/sshd_config.d/99-hardening.conf > /dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes
EOF
sudo systemctl reload ssh
```

### Oracle Cloud Firewall Caveat (Only Needed If Using Caddy Instead of Tunnel)
OCI Ubuntu images enforce layered firewalls: VCN Security List/NSG **and** kernel `iptables` (which often includes a default `REJECT --reject-with icmp-host-prohibited` rule ahead of user rules).
- If using **Cloudflare Tunnel (Section 2B)**, leave inbound ports `80`/`443` closed.
- If using **Caddy (Section 2A)**, add TCP `80` and `443` ingress rules in the OCI VCN Security List (or attached NSG), check the `REJECT` rule line number via `sudo iptables -L INPUT --line-numbers`, insert `ACCEPT` rules **above** the `REJECT` line, and persist them:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo apt-get install -y iptables-persistent
sudo netfilter-persistent save
```

---

## 2. Cloudflare Edge & Reverse Proxy Options

Put Cloudflare DNS (Proxied / orange cloud) in front of your domain with **SSL/TLS mode set to Full (Strict)**.

### Option 2A — Caddy + Cloudflare Origin CA Certificate (`--profile caddy`)
1. Generate a 15-year **Cloudflare Origin Certificate** under **SSL/TLS → Origin Server**.
2. Save `origin.pem` and `origin.key` into `/opt/seo-platform/docker/certs/` (`chmod 600 origin.key`).
3. Create `/opt/seo-platform/docker/Caddyfile`:

```caddyfile
seo.yourdomain.com {
    tls /etc/caddy/certs/origin.pem /etc/caddy/certs/origin.key
    encode zstd gzip

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
        -Server
    }

    reverse_proxy web:3000
}
```

### Option 2B — Cloudflare Tunnel (Recommended Default — `--profile tunnel`)
Keeps **zero inbound HTTP/HTTPS ports** open on the host VM and avoids OCI firewall friction.
1. Open **Cloudflare Zero Trust → Networks → Tunnels**, create a tunnel (`seo-platform-prod`), and copy `CLOUDFLARE_TUNNEL_TOKEN`.
2. Add a Public Hostname pointing `seo.yourdomain.com` → Service type `HTTP` → URL `web:3000`.
3. Outbound API traffic from `workers` still exits directly through your VM's static IPv4.

---

## 3. Static IPv4 Whitelisting (OpenPageRank API Lock)

Since November 1, 2026, free Keywords Everywhere OpenPageRank keys accept requests from **only one registered IPv4 address** (changeable once per week); calls from any other IP return HTTP `403 address_error`.

1. **Confirm outbound IPv4 matches between host and Docker:**
   ```bash
   curl -4 -s https://api.ipify.org && echo ""
   docker run --rm curlimages/curl -4 -s https://api.ipify.org && echo ""
   ```
2. **Enforce IPv4-first DNS in Node:** Both `web` and `workers` in `docker-compose.prod.yml` pass `--dns-result-order=ipv4first` inside `NODE_OPTIONS` so calls do not drift onto IPv6 when IPv6 is enabled on the VPS.
3. **Register IPv4:** Paste the verified IPv4 in the **Open Page Rank** tab of Keywords Everywhere and save your `opr_live_...` API key in `.env`.
4. **Zero-quota verification test (consumes 0 domains):**
   ```bash
   docker compose -f docker/docker-compose.prod.yml exec workers \
     curl -4 -s https://openpagerank.keywordseverywhere.com/v1/usage \
     -H "Authorization: Bearer ${OPENPAGERANK_API_KEY}" | jq .
   ```
   Expect HTTP `200` showing `monthly_domain_limit: 30000`.

---

## 4. Production `.env` Secrets & RAM Tuning Presets

Generate fresh production secrets directly on the host (`chmod 600 /opt/seo-platform/.env`):

```bash
mkdir -p /opt/seo-platform && cd /opt/seo-platform
echo "ENCRYPTION_MASTER_KEY=$(openssl rand -hex 32)"
echo "BETTER_AUTH_SECRET=$(openssl rand -hex 32)"
echo "CRAWL4AI_API_TOKEN=$(openssl rand -hex 24)"
echo "REDIS_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9')"
echo "POSTGRES_MIGRATOR_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9')"
echo "POSTGRES_APP_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9')"
```

Required production baseline flags:
```bash
NODE_ENV=production
APP_URL=https://seo.yourdomain.com
BETTER_AUTH_URL=https://seo.yourdomain.com
POSTGRES_DB=seo_platform
POSTGRES_MIGRATOR_USER=seo_migrator
POSTGRES_APP_USER=seo_app_user
CLOUDFLARE_TUNNEL_TOKEN= # Required when using --profile tunnel
DATAFORSEO_ENV=sandbox   # Keep "sandbox" until go-live RBAC/RLS tests pass; then switch to "live"
```

### RAM Presets
- **4 GB VPS Preset (Default):** Leave all `MEM_LIMIT_*`, `SHM_*`, and `PG_*` overrides unset — the Compose defaults fit inside 4 GB RAM + 4 GB swap (~1.6 GB steady-state reservations, ~3.97 GB combined container ceiling).
- **Oracle Cloud Always Free ARM64 Preset (12 GB RAM — append to `.env`):**
  ```bash
  PG_SHARED_BUFFERS=512MB
  PG_EFFECTIVE_CACHE_SIZE=2GB
  MEM_LIMIT_POSTGRES=2G
  MEM_RES_POSTGRES=512M

  REDIS_MAXMEMORY=256mb
  MEM_LIMIT_REDIS=384M

  SHM_CRAWL4AI=1g
  CRAWL4AI_MAX_CONCURRENT=4
  MEM_LIMIT_CRAWL4AI=3G
  MEM_RES_CRAWL4AI=1G

  SHM_OPENSERP=1g
  MEM_LIMIT_OPENSERP=1536M
  MEM_RES_OPENSERP=512M

  NODE_MEM_WEB=768
  MEM_LIMIT_WEB=1G
  MEM_RES_WEB=384M

  NODE_MEM_WORKERS=1536
  MEM_LIMIT_WORKERS=2G
  MEM_RES_WORKERS=512M
  ```

---

## 5. Production Compose Stack (`docker/docker-compose.prod.yml`)

```yaml
name: seo-platform-prod

x-logging: &default-logging
  driver: json-file
  options:
    max-size: "10m"
    max-file: "3"

services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    logging: *default-logging
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-seo_platform}
      POSTGRES_USER: ${POSTGRES_MIGRATOR_USER:-seo_migrator}
      POSTGRES_PASSWORD: ${POSTGRES_MIGRATOR_PASSWORD:?POSTGRES_MIGRATOR_PASSWORD is required}
      POSTGRES_APP_USER: ${POSTGRES_APP_USER:-seo_app_user}
      POSTGRES_APP_PASSWORD: ${POSTGRES_APP_PASSWORD:?POSTGRES_APP_PASSWORD is required}
    command:
      - "postgres"
      - "-c"
      - "shared_buffers=${PG_SHARED_BUFFERS:-128MB}"
      - "-c"
      - "effective_cache_size=${PG_EFFECTIVE_CACHE_SIZE:-384MB}"
      - "-c"
      - "work_mem=4MB"
      - "-c"
      - "max_connections=100"
      - "-c"
      - "log_min_duration_statement=1000"
    volumes:
      - postgres_data:/var/lib/postgresql/data
      - ./postgres/init-roles.sh:/docker-entrypoint-initdb.d/01-init-roles.sh:ro
    networks:
      - seo_internal
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_MIGRATOR_USER:-seo_migrator} -d ${POSTGRES_DB:-seo_platform}"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 15s
    deploy:
      resources:
        limits:
          memory: ${MEM_LIMIT_POSTGRES:-512M}
        reservations:
          memory: ${MEM_RES_POSTGRES:-256M}

  redis:
    image: redis:7-alpine
    restart: unless-stopped
    logging: *default-logging
    command:
      - "redis-server"
      - "--appendonly"
      - "yes"
      - "--appendfsync"
      - "everysec"
      - "--requirepass"
      - "${REDIS_PASSWORD:?REDIS_PASSWORD is required}"
      - "--maxmemory"
      - "${REDIS_MAXMEMORY:-96mb}"
      - "--maxmemory-policy"
      - "noeviction"
    volumes:
      - redis_data:/data
    networks:
      - seo_internal
    healthcheck:
      test: ["CMD-SHELL", "REDISCLI_AUTH=${REDIS_PASSWORD} redis-cli ping | grep -q PONG"]
      interval: 10s
      timeout: 5s
      retries: 5
    deploy:
      resources:
        limits:
          memory: ${MEM_LIMIT_REDIS:-128M}
        reservations:
          memory: 64M

  crawl4ai:
    image: unclecode/crawl4ai:latest
    restart: unless-stopped
    logging: *default-logging
    shm_size: ${SHM_CRAWL4AI:-512m}
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    read_only: true
    tmpfs:
      - /tmp
      - /var/lib/redis:uid=999,gid=999,mode=0700
      - /var/lib/crawl4ai/outputs:uid=999,gid=999,mode=0700
      - /home/appuser/.crawl4ai:uid=999,gid=999,mode=0700
      - /home/appuser/.cache/url_seeder:uid=999,gid=999,mode=0700
      - /home/appuser/.gunicorn:uid=999,gid=999,mode=0700
    environment:
      CRAWL4AI_API_TOKEN: ${CRAWL4AI_API_TOKEN:?CRAWL4AI_API_TOKEN is required}
      CRAWL4AI_ALLOW_DEEP_CRAWL: "false"
      MAX_CONCURRENT_TASKS: ${CRAWL4AI_MAX_CONCURRENT:-2}
    networks:
      - seo_internal
    healthcheck:
      test: ["CMD", "curl", "-f", "http://127.0.0.1:11235/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 30s
    deploy:
      resources:
        limits:
          memory: ${MEM_LIMIT_CRAWL4AI:-1280M}
          pids: 512
        reservations:
          memory: ${MEM_RES_CRAWL4AI:-512M}

  openserp:
    image: karust/openserp:latest
    restart: unless-stopped
    init: true
    logging: *default-logging
    shm_size: ${SHM_OPENSERP:-512m}
    security_opt:
      - no-new-privileges:true
    command: ["serve", "-a", "0.0.0.0", "-p", "7000"]
    volumes:
      - ./openserp/config.yaml:/app/config.yaml:ro
    networks:
      - seo_internal
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:7000/health >/dev/null 2>&1 || curl -sf http://127.0.0.1:7000/health >/dev/null 2>&1 || exit 1"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 20s
    deploy:
      resources:
        limits:
          memory: ${MEM_LIMIT_OPENSERP:-640M}
          pids: 256
        reservations:
          memory: ${MEM_RES_OPENSERP:-256M}

  web:
    build:
      context: ..
      dockerfile: docker/web.Dockerfile
    restart: unless-stopped
    logging: *default-logging
    security_opt:
      - no-new-privileges:true
    env_file:
      - ../.env
    environment:
      NODE_ENV: production
      PORT: "3000"
      HOSTNAME: "0.0.0.0"
      NODE_OPTIONS: "--max-old-space-size=${NODE_MEM_WEB:-384} --dns-result-order=ipv4first"
      DATABASE_URL: postgresql://${POSTGRES_APP_USER:-seo_app_user}:${POSTGRES_APP_PASSWORD}@postgres:5432/${POSTGRES_DB:-seo_platform}
      REDIS_URL: redis://:${REDIS_PASSWORD}@redis:6379
      CRAWL4AI_BASE_URL: http://crawl4ai:11235
      OPENSERP_BASE_URL: http://openserp:7000
      REPORTS_STORAGE_DIR: /data/reports
    volumes:
      - reports_data:/data/reports:ro
    networks:
      - seo_internal
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || curl -sf http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1"]
      interval: 20s
      timeout: 5s
      retries: 5
      start_period: 25s
    deploy:
      resources:
        limits:
          memory: ${MEM_LIMIT_WEB:-512M}
        reservations:
          memory: ${MEM_RES_WEB:-256M}

  workers:
    build:
      context: ..
      dockerfile: docker/workers.Dockerfile
    restart: unless-stopped
    init: true
    logging: *default-logging
    security_opt:
      - no-new-privileges:true
    env_file:
      - ../.env
    environment:
      NODE_ENV: production
      NO_TELEMETRY: "1"
      NODE_OPTIONS: "--max-old-space-size=${NODE_MEM_WORKERS:-512} --dns-result-order=ipv4first"
      DATABASE_URL: postgresql://${POSTGRES_APP_USER:-seo_app_user}:${POSTGRES_APP_PASSWORD}@postgres:5432/${POSTGRES_DB:-seo_platform}
      DATABASE_MIGRATION_URL: postgresql://${POSTGRES_MIGRATOR_USER:-seo_migrator}:${POSTGRES_MIGRATOR_PASSWORD}@postgres:5432/${POSTGRES_DB:-seo_platform}
      REDIS_URL: redis://:${REDIS_PASSWORD}@redis:6379
      CRAWL4AI_BASE_URL: http://crawl4ai:11235
      OPENSERP_BASE_URL: http://openserp:7000
      REPORTS_STORAGE_DIR: /data/reports
    volumes:
      - reports_data:/data/reports
    networks:
      - seo_internal
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
      crawl4ai:
        condition: service_healthy
      openserp:
        condition: service_healthy
    healthcheck:
      test: ["CMD-SHELL", "node -e 'process.exit(0)'"]
      interval: 30s
      timeout: 5s
      retries: 3
    deploy:
      resources:
        limits:
          memory: ${MEM_LIMIT_WORKERS:-768M}
          pids: 256
        reservations:
          memory: ${MEM_RES_WORKERS:-256M}

  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    logging: *default-logging
    profiles:
      - tunnel
    command: ["tunnel", "--no-autoupdate", "run"]
    environment:
      TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN:?CLOUDFLARE_TUNNEL_TOKEN is required when using tunnel profile}
    networks:
      - seo_internal
    depends_on:
      web:
        condition: service_healthy
    deploy:
      resources:
        limits:
          memory: 128M
        reservations:
          memory: 32M

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    logging: *default-logging
    profiles:
      - caddy
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./certs:/etc/caddy/certs:ro
      - caddy_data:/data
      - caddy_config:/config
    networks:
      - seo_internal
    depends_on:
      web:
        condition: service_healthy
    deploy:
      resources:
        limits:
          memory: 128M
        reservations:
          memory: 32M

volumes:
  postgres_data:
  redis_data:
  reports_data:
  caddy_data:
  caddy_config:

networks:
  seo_internal:
    driver: bridge
```

> **Security Tip:** In production, consider pinning image versions/digests for `crawl4ai`, `openserp`, and `cloudflared` once verified so unattended upgrades do not introduce breaking config schema changes. Also note `workers`'s basic `node -e 'process.exit(0)'` healthcheck can be upgraded to check Redis/DB heartbeat file freshness during Milestone 3.

---

## 6. Supporting Sidecar Configuration Files

### `docker/postgres/init-roles.sh` (`chmod +x`)
Creates the restricted `seo_app_user` (`NOBYPASSRLS`) role on initial PostgreSQL boot using `.env` passwords.

### `docker/openserp/config.yaml`
Low-memory configuration for OpenSERP (verify optional keys against your pinned `karust/openserp` release tag before production boot).

---

## 7. Multi-Arch Dockerfiles (`amd64` / `arm64`) & `.dockerignore`

Both runtime images use **matching UID/GID `1001:1001`** so PDF reports generated by `workers` inside `/data/reports` are immediately readable by `web` (`:ro`).

See `docker/web.Dockerfile`, `docker/workers.Dockerfile`, and `.dockerignore` in the repository.

---

## 8. Mandatory Application Wiring (For Antigravity)

Ensure these three items exist before building Docker images:
1. Monorepo Standalone Tracing (`apps/web/next.config.ts`: `output: "standalone"`, `outputFileTracingRoot: path.join(__dirname, "../../")`).
2. Container Healthcheck Route (`apps/web/src/app/api/health/route.ts` returning `{ status: "ok" }`, HTTP `200`).
3. Compiled Migrator (`packages/db`: compiled `dist/migrate.js` with `"migrate": "node dist/migrate.js"` so `workers` can execute migrations in production without `tsx` or `drizzle-kit`).

---

## 9. Automated Encrypted PostgreSQL Backups (Cloudflare R2 — $0/mo Within Free Tier)

Cloudflare R2's free tier provides **10 GB-month** storage, **1M Class A** operations/month, **10M Class B** operations/month, and **free egress** (Standard overages above 10 GB-month rise to `$0.0185/GB-month` starting January 1, 2027).

### Step 1: Create Bucket & Configure `rclone`
1. Create an R2 bucket named `seo-platform-backups` in Cloudflare Dashboard.
2. Add an **Object Lifecycle Rule** deleting objects after **30 days**.
3. Create an R2 API Token with **Object Read & Write** scoped strictly to `seo-platform-backups`.
4. Install `rclone` on the host and save `/root/.config/rclone/rclone.conf` (`chmod 600`):

```ini
[r2]
type = s3
provider = Cloudflare
access_key_id = YOUR_R2_ACCESS_KEY_ID
secret_access_key = YOUR_R2_SECRET_ACCESS_KEY
endpoint = https://YOUR_CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com
acl = private
```

### Step 2: Backup Script (`/usr/local/bin/pg-backup-r2.sh`, `chmod 700`)
```bash
#!/usr/bin/env bash
set -euo pipefail

PASSPHRASE_FILE="/root/.pg_backup_passphrase"
COMPOSE_FILE="/opt/seo-platform/docker/docker-compose.prod.yml"
TIMESTAMP="$(date -u +%Y-%m-%d_%H%M%S)"
TMP_FILE="/tmp/seo_platform_${TIMESTAMP}.sql.gz.enc"
R2_DEST="r2:seo-platform-backups/postgres/"

trap 'rm -f "${TMP_FILE}"' EXIT

docker compose -f "${COMPOSE_FILE}" exec -T postgres \
  pg_dump -U seo_migrator -d seo_platform --no-owner --no-privileges --clean --if-exists \
  | gzip -9 \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -pass "file:${PASSPHRASE_FILE}" \
  > "${TMP_FILE}"

if [ ! -s "${TMP_FILE}" ]; then
  echo "ERROR: Backup archive is empty!" >&2
  exit 1
fi

rclone copy "${TMP_FILE}" "${R2_DEST}" --retries 3
echo "[$(date -u)] Backup uploaded successfully: $(basename "${TMP_FILE}")"
```

### Step 3: Schedule Daily Cron & Run Restore Integrity Drill
```bash
# 1. Generate passphrase (SAVE AN OFFLINE COPY IN YOUR PASSWORD MANAGER!)
openssl rand -base64 32 | sudo tee /root/.pg_backup_passphrase > /dev/null
sudo chmod 600 /root/.pg_backup_passphrase

# 2. Schedule daily at 03:30 UTC (after 02:00 UTC GSC sync finishes)
(sudo crontab -l 2>/dev/null; echo "30 3 * * * /usr/local/bin/pg-backup-r2.sh >> /var/log/pg-backup-r2.log 2>&1") | sudo crontab -

# 3. Trigger first manual backup and confirm upload
sudo /usr/local/bin/pg-backup-r2.sh
sudo rclone ls r2:seo-platform-backups/postgres/

# 4. Mandatory decrypt + decompress verification drill
LATEST=$(sudo rclone lsf r2:seo-platform-backups/postgres/ | sort | tail -n 1)
sudo rclone cat "r2:seo-platform-backups/postgres/${LATEST}" \
  | openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass file:/root/.pg_backup_passphrase \
  | gunzip \
  | head -n 30
```

---

## 10. Launch Sequence & Go-Live Verification Checklist

```bash
# 1. Build & start stack (default: Cloudflare Tunnel; swap to --profile caddy if using Caddy)
docker compose -f docker/docker-compose.prod.yml --profile tunnel up -d --build

# 2. Confirm all containers report "healthy"
docker compose -f docker/docker-compose.prod.yml ps

# 3. Run Drizzle migrations strictly as seo_migrator inside workers
docker compose -f docker/docker-compose.prod.yml exec -T workers \
  pnpm --filter @seo/db migrate

# 4. Verify internal port isolation (none of 5432, 6379, 7000, 11235, 3000 should listen publicly)
sudo ss -tulpn | grep -E ':(5432|6379|7000|11235|3000)\b' || echo "PASS: All internal ports isolated"
```

### Final Pre-Client Sign-Off Checklist
1. [ ] VM provisioned (Oracle Always Free ARM64 2 OCPU / 12 GB+ OR ~$5/mo 4 GB VPS + 4 GB swap). On OCI, PAYG enabled + $1 budget alert configured.
2. [ ] SSH hardened (`ed25519` keys only, root & password logins disabled); Docker + `fail2ban` + `unattended-upgrades` installed.
3. [ ] Cloudflare DNS proxied with SSL/TLS **Full (Strict)**; Cloudflare Tunnel (`--profile tunnel`) or Caddy + Origin CA cert (`--profile caddy`) running.
4. [ ] Permanent static IPv4 attached and registered in Keywords Everywhere OpenPageRank; `GET /v1/usage` returns HTTP `200` from inside `workers`.
5. [ ] Production `.env` (`chmod 600`) populated with distinct strong secrets for `seo_migrator`, `seo_app_user`, `REDIS_PASSWORD`, `CRAWL4AI_API_TOKEN`, `ENCRYPTION_MASTER_KEY`, and `BETTER_AUTH_SECRET`.
6. [ ] `docker compose ps` shows all services healthy; `web` `/api/health` returns `200`; `workers` runs `NO_TELEMETRY=1 squirrel --version` cleanly as non-root `appuser` (UID `1001`).
7. [ ] Port isolation scan confirms `5432`, `6379`, `7000`, `11235`, and `3000` are inaccessible from public interfaces.
8. [ ] Cloudflare R2 bucket (`seo-platform-backups`) configured with 30-day lifecycle rule, daily `03:30 UTC` encrypted `pg_dump` cron live, and decrypt/restore drill verified.
9. [ ] Throwaway `client_viewer` smoke test passes: `/agency` blocked, `/api/agency/*` returns `403`, Org B project IDs return `404` / `0 rows`, unpublished PDF returns `404`.
10. [ ] DataForSEO dashboard daily spend cap configured (e.g., `$2/day`) and per-org `monthly_api_budget_cents` populated **before** flipping `DATAFORSEO_ENV=live`.
11. [ ] Trigger 1 `SquirrelScan` audit + 1 `Crawl4AI` content brief while monitoring `docker stats` to verify peak RAM stays safely below ~80% of host capacity.
