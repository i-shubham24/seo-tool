#!/usr/bin/env bash
# =============================================================================
# Production Go-Live Smoke Test — Self-Hosted SEO & GEO Platform
# Verifies:
#   1. Container running & healthcheck status (core + edge profile)
#   2. Strict port isolation (host sockets + Docker port bindings + Crawl4AI auth)
#   3. /api/health (internal web, internal workers->web, and public APP_URL)
#   4. Non-root UID 1001, SquirrelScan CLI, Playwright Chromium & /data/reports
#   5. OpenPageRank static IPv4 parity, ipv4first DNS & GET /v1/usage (0 quota)
#   6. Postgres NOBYPASSRLS / schema, Redis noeviction & DATAFORSEO_ENV safety
#
# Usage:
#   bash smoke-test.sh                        # Uses /opt/seo-platform (or $PWD)
#   bash smoke-test.sh --dir /path/to/repo    # Custom repo path
#   bash smoke-test.sh --skip-public          # Skip external APP_URL curl check
# =============================================================================

set -u
set -o pipefail

# -----------------------------------------------------------------------------
# Configuration & Arguments
# -----------------------------------------------------------------------------
PROJECT_DIR=""
SKIP_PUBLIC=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      PROJECT_DIR="${2:-}"
      shift 2
      ;;
    --skip-public)
      SKIP_PUBLIC=true
      shift
      ;;
    -h|--help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$PROJECT_DIR" ]]; then
  if [[ -f "./docker/docker-compose.prod.yml" ]]; then
    PROJECT_DIR="$PWD"
  else
    PROJECT_DIR="/opt/seo-platform"
  fi
fi

COMPOSE_FILE="${PROJECT_DIR}/docker/docker-compose.prod.yml"
ENV_FILE="${PROJECT_DIR}/.env"
FORBIDDEN_PORTS=(5432 6379 7000 11235 3000)
CORE_SERVICES=(postgres redis crawl4ai openserp web workers)
TMP_REPORT_NAME=".smoke-test-$$-$(date +%s).tmp"

# Output styling (disabled automatically if stdout is not a TTY)
if [[ -t 1 ]]; then
  C_GREEN='\033[0;32m'
  C_RED='\033[0;31m'
  C_YELLOW='\033[0;33m'
  C_CYAN='\033[0;36m'
  C_BOLD='\033[1m'
  C_RESET='\033[0m'
else
  C_GREEN='' C_RED='' C_YELLOW='' C_CYAN='' C_BOLD='' C_RESET=''
fi

PASS_COUNT=0
FAIL_COUNT=0
WARN_COUNT=0
SKIP_COUNT=0

section() { printf "\n${C_BOLD}${C_CYAN}==> %s${C_RESET}\n" "$1"; }
pass()    { printf "  ${C_GREEN}[PASS]${C_RESET} %s\n" "$1"; PASS_COUNT=$((PASS_COUNT + 1)); }
fail()    { printf "  ${C_RED}[FAIL]${C_RESET} %s\n" "$1"; FAIL_COUNT=$((FAIL_COUNT + 1)); }
warn()    { printf "  ${C_YELLOW}[WARN]${C_RESET} %s\n" "$1"; WARN_COUNT=$((WARN_COUNT + 1)); }
skip()    { printf "  ${C_YELLOW}[SKIP]${C_RESET} %s\n" "$1"; SKIP_COUNT=$((SKIP_COUNT + 1)); }

# Safe .env reader: never evals/sources arbitrary shell code, handles CRLF & quotes
get_env_val() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  local line
  line="$(grep -E "^[[:space:]]*${key}=" "$ENV_FILE" | tail -n 1 || true)"
  [[ -n "$line" ]] || return 0
  line="${line#*=}"
  line="${line%$'\r'}"
  # Strip matching outer single or double quotes
  if [[ "$line" =~ ^\"(.*)\"$ ]]; then
    line="${BASH_REMATCH[1]}"
  elif [[ "$line" =~ ^\'(.*)\'$ ]]; then
    line="${BASH_REMATCH[1]}"
  fi
  printf '%s' "$line"
}

dc() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

# Remove any leftover temp file in /data/reports if interrupted mid-run
cleanup() {
  if [[ -f "$COMPOSE_FILE" && -f "$ENV_FILE" ]]; then
    dc exec -T workers rm -f "/data/reports/${TMP_REPORT_NAME}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# =============================================================================
# 1. Prerequisites & Compose / .env Sanity
# =============================================================================
section "1. Prerequisites & File Permissions"

if ! command -v docker >/dev/null 2>&1; then
  fail "docker CLI not found"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  fail "docker compose plugin not found"
  exit 1
fi
pass "Docker Engine & Compose plugin available"

if [[ -f "$COMPOSE_FILE" ]]; then
  pass "Found compose file: ${COMPOSE_FILE}"
else
  fail "Compose file not found: ${COMPOSE_FILE} (use --dir to specify repo root)"
  exit 1
fi

if [[ -f "$ENV_FILE" ]]; then
  env_perm="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || stat -f '%Lp' "$ENV_FILE" 2>/dev/null || echo 'unknown')"
  if [[ "$env_perm" == "600" || "$env_perm" == "400" ]]; then
    pass ".env exists with restricted permissions (${env_perm})"
  else
    warn ".env permissions are ${env_perm}; recommend: chmod 600 ${ENV_FILE}"
  fi
else
  fail ".env file not found at ${ENV_FILE}"
  exit 1
fi

# Determine active compose profiles safely
ACTIVE_PROFILES=()
for prof in tunnel caddy; do
  cid="$(dc --profile "$prof" ps -q "$([[ "$prof" == "tunnel" ]] && echo cloudflared || echo caddy)" 2>/dev/null || true)"
  if [[ -n "$cid" ]]; then
    ACTIVE_PROFILES+=(--profile "$prof")
  fi
done

# =============================================================================
# 2. Container Running & Healthcheck Status
# =============================================================================
section "2. Container Healthchecks"

for svc in "${CORE_SERVICES[@]}"; do
  cid="$(dc ps -q "$svc" 2>/dev/null | head -n 1 || true)"
  if [[ -z "$cid" ]]; then
    fail "Service '${svc}' is not running (no container ID)"
    continue
  fi

  info="$(docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.RestartCount}}' "$cid" 2>/dev/null || echo "unknown|unknown|0")"
  IFS='|' read -r run_state health_state restarts <<< "$info"

  if [[ "$run_state" == "running" && "$health_state" == "healthy" ]]; then
    if [[ "$restarts" -gt 2 ]]; then
      warn "Service '${svc}' is healthy but has restarted ${restarts} times"
    else
      pass "Service '${svc}' is running & healthy (restarts: ${restarts})"
    fi
  elif [[ "$run_state" == "running" && "$health_state" == "none" ]]; then
    warn "Service '${svc}' is running but defines no healthcheck"
  else
    fail "Service '${svc}' state=${run_state}, health=${health_state} (restarts: ${restarts})"
  fi
done

# Verify edge proxy / tunnel profile
edge_ok=false
for edge_svc in cloudflared caddy; do
  cid="$(dc --profile tunnel --profile caddy ps -q "$edge_svc" 2>/dev/null | head -n 1 || true)"
  if [[ -n "$cid" ]]; then
    run_state="$(docker inspect --format '{{.State.Status}}' "$cid" 2>/dev/null || echo unknown)"
    if [[ "$run_state" == "running" ]]; then
      pass "Edge ingress '${edge_svc}' is running"
      edge_ok=true
    else
      fail "Edge ingress '${edge_svc}' state=${run_state}"
    fi
  fi
done
if [[ "$edge_ok" == false ]]; then
  warn "Neither 'cloudflared' nor 'caddy' is running (expected with --profile tunnel or --profile caddy)"
fi

# =============================================================================
# 3. Port Isolation & Internal Sidecar Auth
# =============================================================================
section "3. Network Port Isolation & Sidecar Auth"

# 3a. Verify Docker published NO host ports on internal services
for svc in "${CORE_SERVICES[@]}"; do
  cid="$(dc ps -q "$svc" 2>/dev/null | head -n 1 || true)"
  [[ -n "$cid" ]] || continue
  published="$(docker inspect --format '{{range $p, $conf := .NetworkSettings.Ports}}{{if $conf}}{{$p}}->{{range $conf}}{{.HostIp}}:{{.HostPort}}{{end}} {{end}}{{end}}' "$cid" 2>/dev/null || true)"
  if [[ -z "${published// /}" ]]; then
    pass "Docker published 0 host ports for '${svc}'"
  else
    fail "Docker published host port(s) on '${svc}': ${published}"
  fi
done

# 3b. Verify host listening sockets on non-loopback addresses
if command -v ss >/dev/null 2>&1; then
  exposed_list=""
  # Inspect local-address:port column from listening TCP sockets
  listen_addrs="$(ss -H -ltn 2>/dev/null | awk '{print $4}' || true)"
  for p in "${FORBIDDEN_PORTS[@]}"; do
    while IFS= read -r addr; do
      [[ -n "$addr" ]] || continue
      if [[ "$addr" == *":${p}" ]]; then
        # Permit loopback-only binds (127.0.0.1, [::1], ::1)
        if [[ "$addr" != 127.0.0.1:* && "$addr" != "[::1]:"* && "$addr" != "::1:"* ]]; then
          exposed_list="${exposed_list} ${addr}"
        fi
      fi
    done <<< "$listen_addrs"
  done

  if [[ -z "${exposed_list// /}" ]]; then
    pass "Host TCP sockets: ports ${FORBIDDEN_PORTS[*]} not bound to public interfaces"
  else
    fail "Host TCP sockets exposed publicly:${exposed_list}"
  fi
else
  warn "'ss' command unavailable; skipped host socket check (Docker port check above still ran)"
fi

# 3c. Verify Crawl4AI rejects unauthenticated POST /crawl (no Bearer token)
c4a_code="$(dc exec -T workers curl -sS -o /dev/null -w '%{http_code}' --max-time 10 \
  -X POST http://crawl4ai:11235/crawl \
  -H 'Content-Type: application/json' \
  -d '{"urls":["https://example.invalid"]}' 2>/dev/null || echo '000')"
if [[ "$c4a_code" == "401" || "$c4a_code" == "403" ]]; then
  pass "Crawl4AI rejects unauthenticated POST /crawl (HTTP ${c4a_code})"
else
  fail "Crawl4AI unauthenticated POST /crawl returned HTTP ${c4a_code} (expected 401 or 403)"
fi

# =============================================================================
# 4. /api/health Endpoint Verification
# =============================================================================
section "4. /api/health Checks"

# 4a. Inside web container via Node built-in fetch (no curl/wget dependency in Alpine)
web_health_out="$(dc exec -T web node -e '
  fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(8000) })
    .then(async (r) => { console.log(r.status + "|" + (await r.text())); })
    .catch((e) => { console.log("000|" + e.message); });
' 2>/dev/null || echo '000|exec_failed')"
web_health_code="${web_health_out%%|*}"
web_health_body="${web_health_out#*|}"

if [[ "$web_health_code" == "200" && "$web_health_body" == *"ok"* ]]; then
  pass "Internal web /api/health returned HTTP 200 (${web_health_body})"
else
  fail "Internal web /api/health failed (HTTP ${web_health_code}: ${web_health_body})"
fi

# 4b. Cross-container check (workers -> http://web:3000/api/health on seo_internal)
net_health_code="$(dc exec -T workers curl -sS -o /dev/null -w '%{http_code}' --max-time 8 http://web:3000/api/health 2>/dev/null || echo '000')"
if [[ "$net_health_code" == "200" ]]; then
  pass "Internal DNS workers -> web:3000/api/health returned HTTP 200"
else
  fail "Internal DNS workers -> web:3000/api/health failed (HTTP ${net_health_code})"
fi

# 4c. Public HTTPS check via APP_URL
APP_URL="$(get_env_val APP_URL)"
if [[ "$SKIP_PUBLIC" == true ]]; then
  skip "Public APP_URL check skipped (--skip-public)"
elif [[ -z "$APP_URL" ]]; then
  skip "APP_URL not set in .env; skipped public /api/health check"
else
  pub_url="${APP_URL%/}/api/health"
  if command -v curl >/dev/null 2>&1; then
    pub_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 12 "$pub_url" 2>/dev/null || echo '000')"
    if [[ "$pub_code" == "200" ]]; then
      pass "Public ${pub_url} returned HTTP 200"
    else
      fail "Public ${pub_url} returned HTTP ${pub_code} (check Cloudflare Tunnel/Caddy & DNS)"
    fi
  else
    warn "curl not installed on host; skipped public check for ${pub_url}"
  fi
fi

# =============================================================================
# 5. Non-Root UID 1001, SquirrelScan CLI, Playwright & Shared PDF Volume
# =============================================================================
section "5. SquirrelScan Non-Root, Playwright & Shared Volume"

workers_uid="$(dc exec -T workers id -u 2>/dev/null | tr -d '\r\n' || echo 'err')"
workers_gid="$(dc exec -T workers id -g 2>/dev/null | tr -d '\r\n' || echo 'err')"
web_uid="$(dc exec -T web id -u 2>/dev/null | tr -d '\r\n' || echo 'err')"

if [[ "$workers_uid" == "1001" && "$workers_gid" == "1001" ]]; then
  pass "workers runs as non-root UID:GID 1001:1001"
else
  fail "workers UID:GID is ${workers_uid}:${workers_gid} (expected 1001:1001)"
fi

if [[ "$web_uid" == "1001" ]]; then
  pass "web runs as non-root UID 1001"
else
  fail "web UID is ${web_uid} (expected 1001)"
fi

# SquirrelScan CLI non-root execution
sq_ver="$(dc exec -T workers env NO_TELEMETRY=1 squirrel --version 2>&1 | tr -d '\r' | head -n 1 || true)"
if [[ -n "$sq_ver" ]] && dc exec -T workers env NO_TELEMETRY=1 squirrel --version >/dev/null 2>&1; then
  pass "SquirrelScan CLI executes as non-root appuser (${sq_ver})"
else
  fail "SquirrelScan CLI failed as non-root inside workers: ${sq_ver:-no output}"
fi

# Playwright Chromium directory check
if dc exec -T workers sh -c 'test -d /ms-playwright && ls /ms-playwright | grep -q chromium' >/dev/null 2>&1; then
  pass "Playwright Chromium browser present & readable in /ms-playwright"
else
  fail "Playwright Chromium missing or unreadable in /ms-playwright"
fi

# Shared /data/reports write (workers) -> read (web :ro) round-trip
marker="ok-${TMP_REPORT_NAME}"
if dc exec -T workers sh -c "printf '%s' '${marker}' > '/data/reports/${TMP_REPORT_NAME}'" >/dev/null 2>&1; then
  read_back="$(dc exec -T web cat "/data/reports/${TMP_REPORT_NAME}" 2>/dev/null || echo '')"
  if [[ "$read_back" == "$marker" ]]; then
    pass "Shared /data/reports volume: workers write -> web read-only OK"
  else
    fail "Shared /data/reports read mismatch in web container"
  fi
  dc exec -T workers rm -f "/data/reports/${TMP_REPORT_NAME}" >/dev/null 2>&1 || true
else
  fail "workers (UID 1001) could not write to /data/reports"
fi

# Verify web cannot write to /data/reports (:ro mount)
if dc exec -T web sh -c "touch /data/reports/.ro-check-$$ 2>/dev/null && rm -f /data/reports/.ro-check-$$" >/dev/null 2>&1; then
  fail "web container unexpectedly has WRITE access to /data/reports (should be :ro)"
else
  pass "web container /data/reports mount is strictly read-only"
fi

# =============================================================================
# 6. Static IPv4 Parity & OpenPageRank /v1/usage (0 Quota Spent)
# =============================================================================
section "6. Static IPv4 & OpenPageRank API (/v1/usage)"

# Verify ipv4first DNS flag in workers NODE_OPTIONS
worker_node_opts="$(dc exec -T workers sh -c 'printf "%s" "${NODE_OPTIONS:-}"' 2>/dev/null || echo '')"
if [[ "$worker_node_opts" == *"--dns-result-order=ipv4first"* ]]; then
  pass "workers NODE_OPTIONS includes --dns-result-order=ipv4first"
else
  warn "workers NODE_OPTIONS missing --dns-result-order=ipv4first (risk of IPv6 drift on OpenPageRank)"
fi

# Compare host vs workers outbound IPv4
host_ipv4=""
if command -v curl >/dev/null 2>&1; then
  host_ipv4="$(curl -4 -sS --max-time 10 https://api.ipify.org 2>/dev/null | tr -d '[:space:]' || echo '')"
fi
worker_ipv4="$(dc exec -T workers curl -4 -sS --max-time 10 https://api.ipify.org 2>/dev/null | tr -d '[:space:]' || echo '')"

ipv4_re='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
if [[ "$worker_ipv4" =~ $ipv4_re ]]; then
  if [[ -n "$host_ipv4" && "$host_ipv4" == "$worker_ipv4" ]]; then
    pass "Outbound IPv4 matches host and workers: ${worker_ipv4}"
  elif [[ -n "$host_ipv4" ]]; then
    warn "Host IPv4 (${host_ipv4}) differs from workers IPv4 (${worker_ipv4}) — register ${worker_ipv4}"
  else
    pass "workers outbound IPv4 detected: ${worker_ipv4}"
  fi
else
  fail "Could not resolve valid outbound IPv4 from workers (got: '${worker_ipv4:-empty}')"
fi

# Check OPENPAGERANK_API_KEY inside workers without exposing secret in host argv
opr_has_key="$(dc exec -T workers sh -c '[ -n "${OPENPAGERANK_API_KEY:-}" ] && echo yes || echo no' 2>/dev/null | tr -d '\r\n' || echo 'no')"
if [[ "$opr_has_key" != "yes" ]]; then
  skip "OPENPAGERANK_API_KEY not set in workers; skipped /v1/usage check"
else
  opr_raw="$(dc exec -T workers sh -c 'curl -4 -sS --max-time 12 -w "\n%{http_code}" https://openpagerank.keywordseverywhere.com/v1/usage -H "Authorization: Bearer ${OPENPAGERANK_API_KEY}"' 2>/dev/null || printf '\n000')"
  opr_code="$(printf '%s\n' "$opr_raw" | tail -n 1 | tr -d '\r')"
  opr_body="$(printf '%s\n' "$opr_raw" | sed '$d')"

  if [[ "$opr_code" == "200" ]]; then
    opr_summary="$(printf '%s' "$opr_body" | dc exec -T workers jq -r '"used=\(.used // .domains_used // "?") / limit=\(.monthly_domain_limit // .limit // "?")"' 2>/dev/null || echo "HTTP 200")"
    pass "OpenPageRank /v1/usage OK (0 quota spent) — ${opr_summary}"
  elif [[ "$opr_code" == "403" && "$opr_body" == *"address_error"* ]]; then
    fail "OpenPageRank HTTP 403 address_error — whitelist IPv4 '${worker_ipv4:-unknown}' in Keywords Everywhere"
  else
    fail "OpenPageRank /v1/usage returned HTTP ${opr_code} (check key & IPv4 whitelist)"
  fi
fi

# =============================================================================
# 7. DB Role Hardening, Redis Persistence & Cost-Safety Flags
# =============================================================================
section "7. Database, Redis & Cost-Safety Sanity Checks"

# 7a. PostgreSQL seo_app_user NOBYPASSRLS & schema presence (uses container's POSTGRES_USER)
pg_check="$(dc exec -T postgres sh -c 'psql -U "${POSTGRES_USER:-seo_migrator}" -d "${POSTGRES_DB:-seo_platform}" -tAc "SELECT r.rolbypassrls::text || '\''|'\'' || r.rolsuper::text || '\''|'\'' || (to_regclass('\''public.global_competitor_gap_cache'\'') IS NOT NULL)::text FROM pg_roles r WHERE r.rolname = '\''${POSTGRES_APP_USER:-seo_app_user}'\'';"' 2>/dev/null | tr -d '[:space:]' || echo 'err')"
if [[ "$pg_check" == "false|false|true" ]]; then
  pass "Postgres seo_app_user is NOBYPASSRLS, non-superuser & migrations table present"
elif [[ "$pg_check" == "false|false|false" ]]; then
  warn "Postgres seo_app_user is NOBYPASSRLS, but global_competitor_gap_cache is missing (run DB migrate)"
else
  fail "Postgres role/schema check unexpected result: '${pg_check}' (expected false|false|true)"
fi

# 7b. Redis noeviction + AOF persistence (export var so password never appears in argv)
REDIS_PW="$(get_env_val REDIS_PASSWORD)"
if [[ -n "$REDIS_PW" ]]; then
  export REDISCLI_AUTH="$REDIS_PW"
  redis_policy="$(dc exec -T -e REDISCLI_AUTH redis redis-cli --raw CONFIG GET maxmemory-policy 2>/dev/null | tail -n 1 | tr -d '[:space:]' || echo 'err')"
  redis_aof="$(dc exec -T -e REDISCLI_AUTH redis redis-cli --raw CONFIG GET appendonly 2>/dev/null | tail -n 1 | tr -d '[:space:]' || echo 'err')"
  unset REDISCLI_AUTH

  if [[ "$redis_policy" == "noeviction" && "$redis_aof" == "yes" ]]; then
    pass "Redis configured safely (maxmemory-policy=noeviction, appendonly=yes)"
  else
    fail "Redis unsafe config: maxmemory-policy='${redis_policy}', appendonly='${redis_aof}'"
  fi
else
  warn "REDIS_PASSWORD not found in .env; skipped Redis CONFIG GET check"
fi

# 7c. DataForSEO mode notice
dfs_env="$(dc exec -T workers sh -c 'printf "%s" "${DATAFORSEO_ENV:-unset}"' 2>/dev/null | tr -d '\r\n' || echo 'unset')"
if [[ "$dfs_env" == "sandbox" ]]; then
  pass "DATAFORSEO_ENV=sandbox (billing disabled — safe for final smoke tests)"
elif [[ "$dfs_env" == "live" ]]; then
  warn "DATAFORSEO_ENV=live (ensure DataForSEO daily cap & org monthly budgets are set)"
else
  warn "DATAFORSEO_ENV='${dfs_env}' (expected 'sandbox' or 'live')"
fi

# =============================================================================
# Summary
# =============================================================================
printf "\n${C_BOLD}=================================================================${C_RESET}\n"
printf "${C_BOLD}SMOKE TEST SUMMARY:${C_RESET} ${C_GREEN}%d passed${C_RESET}, ${C_RED}%d failed${C_RESET}, ${C_YELLOW}%d warned${C_RESET}, ${C_YELLOW}%d skipped${C_RESET}\n" \
  "$PASS_COUNT" "$FAIL_COUNT" "$WARN_COUNT" "$SKIP_COUNT"
printf "${C_BOLD}=================================================================${C_RESET}\n"

if [[ "$FAIL_COUNT" -gt 0 ]]; then
  exit 1
fi
exit 0
