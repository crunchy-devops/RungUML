# rungUML Docker Installation Guide (Ubuntu & AlmaLinux 10)

This guide explains how to deploy **rungUML** in Docker containers on **Ubuntu (22.04 / 24.04 LTS)** and **AlmaLinux 10**, with **ngrok** providing HTTPS/WSS termination and **CrowdSec** providing Fail2Ban-style intrusion detection and active IP banning.

---

## Container Architecture

```text
Internet (HTTPS / WSS)
  │
  ▼
[ runguml-ngrok ]      (ngrok/ngrok:latest — HTTPS & WebSocket tunnel, local inspector on 127.0.0.1:4040)
  │  X-Forwarded-For: <real client IP>
  ▼
[ runguml-frontend ]   (nginxinc/nginx-unprivileged — extracts real IP, runs CrowdSec auth_request check)
  │  ├── writes real-IP access/error logs ──────────┐
  │  ├── queries CrowdSec LAPI via backend bouncer  │
  ▼                                                 ▼
[ runguml-backend ]    (Express + WS + 2FA + CLI) [ runguml-crowdsec ] (IDS/IPS + runguml 2FA brute-force scenario)
  │  └── writes auth/2FA failures ──────────────────┘
  ▼
[ runguml-postgres ]   (PostgreSQL 16 + JSONB GIN + TimescaleDB hypertables + pgvector HNSW)
```

| Service | Container Name | Image / Stack | Purpose |
| :--- | :--- | :--- | :--- |
| **ngrok** | `runguml-ngrok` | `ngrok/ngrok:latest` | Managed HTTPS & WebSocket (`wss://`) provider with zero public inbound ports required on the host. |
| **frontend** | `runguml-frontend` | `node:22-alpine` → `nginxinc/nginx-unprivileged:1.27-alpine` | Serves React 19 SPA, extracts real client IP from ngrok `X-Forwarded-For`, enforces CrowdSec bans via `auth_request`, and proxies `/api/*` and `/ws`. |
| **crowdsec** | `runguml-crowdsec` | `crowdsecurity/crowdsec:latest` | Modern Fail2Ban replacement tailing Nginx & rungUML auth/2FA logs with HTTP CVE + custom `runguml/auth-2fa-bruteforce` scenarios. |
| **backend** | `runguml-backend` | `node:22-alpine` (non-root `uid 1001`) | Express REST API, real-time WebSocket hub, RBAC, RFC 6238 TOTP 2FA, Agentic CLI, and CrowdSec LAPI bouncer middleware. |
| **postgres** | `runguml-postgres` | `timescale/timescaledb-ha:pg16` | PostgreSQL 16 with **JSON/JSONB** GIN indexes, **TimescaleDB** hypertables, and **pgvector** HNSW semantic indexes. |
| **go-backend** *(optional)* | `runguml-go-backend` | `golang:1.23-alpine` → `distroless/static:nonroot` | Optional Go core microservice (`--profile go-core`). |

### Prerequisites
- **Host**: 2 vCPUs, 2 GB RAM minimum (4 GB recommended), 10 GB disk space.
- **ngrok Account**: Free or paid account from [dashboard.ngrok.com](https://dashboard.ngrok.com/get-started/your-authtoken) to obtain your `NGROK_AUTHTOKEN` (and optional free static HTTPS domain).

---

## Option A — Ubuntu (22.04 LTS / 24.04 LTS)

### 1. Update packages and install prerequisites
```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git openssl jq
```

### 2. Add Docker’s official GPG key and APT repository
```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
```

### 3. Install Docker Engine & Docker Compose v2
```bash
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

### 4. Allow your user to run Docker without `sudo`
```bash
sudo usermod -aG docker "$USER"
newgrp docker
docker --version && docker compose version
```

### 5. Configure Ubuntu Firewall (UFW)
Because **ngrok** establishes an outbound HTTPS tunnel and all local container ports (`8080`, `5432`, `4040`) are bound strictly to `127.0.0.1`, **no public HTTP/HTTPS ports need to be opened**:
```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw enable
sudo ufw status
```

Continue to [Deploy rungUML with Docker Compose](#deploy-runguml-with-docker-compose).

---

## Option B — AlmaLinux 10 (EL10)

### 1. Update the system and install prerequisites
```bash
sudo dnf update -y
sudo dnf install -y git curl openssl jq ca-certificates dnf-plugins-core
```

### 2. Remove conflicting Podman Docker shim (if present)
AlmaLinux 10 may include `podman-docker` by default, which conflicts with `docker-ce`:
```bash
sudo dnf remove -y docker docker-client docker-client-latest docker-common \
  docker-latest docker-latest-logrotate docker-logrotate docker-engine \
  podman-docker runc || true
```

### 3. Add the Docker CE repository and install Docker Engine + Compose v2
```bash
sudo dnf config-manager addrepo --from-repofile=https://download.docker.com/linux/centos/docker-ce.repo
# If your host uses legacy dnf4 syntax instead, run:
# sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo

sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

### 4. Allow your user to run Docker without `sudo`
```bash
sudo usermod -aG docker "$USER"
newgrp docker
docker --version && docker compose version
```

### 5. Configure Firewalld & SELinux on AlmaLinux 10
Because **ngrok** initiates an outbound TLS tunnel and all local ports (`8080`, `5432`, `4040`) bind exclusively to `127.0.0.1`, keep only SSH exposed on Firewalld:
```bash
sudo firewall-cmd --permanent --add-service=ssh
sudo firewall-cmd --reload
sudo firewall-cmd --list-all
```

**SELinux (Enforcing mode):**
- All read-only config bind mounts in `docker-compose.yml` (`./docker/ngrok/ngrok.yml` and `./docker/crowdsec/*`) already include the `:ro,z` SELinux relabeling flag, and all database/log volumes use Docker named volumes. No manual `chcon` or disabling of SELinux is required on AlmaLinux 10.

---

## Deploy rungUML with Docker Compose

Run the following steps on **both Ubuntu and AlmaLinux 10**.

### 1. Clone the repository
```bash
git clone <YOUR_RUNGUML_REPO_URL> runguml
cd runguml
```

### 2. Configure `.env` (PostgreSQL, Session/2FA, CrowdSec & ngrok)
```bash
cp .env.docker.example .env

POSTGRES_PW=$(openssl rand -hex 24)
SESSION_KEY=$(openssl rand -hex 32)
CROWDSEC_KEY=$(openssl rand -hex 24)

sed -i "s|CHANGE_ME_STRONG_DB_PASSWORD|${POSTGRES_PW}|g" .env
sed -i "s|CHANGE_ME_STRONG_32_PLUS_CHAR_SESSION_SECRET|${SESSION_KEY}|g" .env
sed -i "s|CHANGE_ME_CROWDSEC_BOUNCER_KEY|${CROWDSEC_KEY}|g" .env
chmod 600 .env
```

Now edit `.env` and paste your ngrok authtoken:
```bash
nano .env
# Set: NGROK_AUTHTOKEN=2abc...your_real_ngrok_token
```

*(Optional — Recommended)* To use a **fixed HTTPS domain** (available free in the ngrok dashboard under *Domains*), edit `docker/ngrok/ngrok.yml` and uncomment the `url:` line:
```yaml
endpoints:
  - name: runguml-https
    url: https://your-static-domain.ngrok-free.app
    upstream:
      url: http://frontend:8080
      protocol: http1
```

### 3. Build and start the full stack
Starts **PostgreSQL 16 (JSONB + TimescaleDB + pgvector) + CrowdSec + Backend + Frontend + ngrok**:
```bash
docker compose up -d --build
```

To also include the optional **Golang core backend** on `127.0.0.1:8081`:
```bash
docker compose --profile go-core up -d --build
```

---

## Verification & Security Testing

### 1. Check container health and retrieve your public ngrok HTTPS URL
```bash
docker compose ps
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/api/health
```

Print the live **ngrok HTTPS URL**:
```bash
curl -fsS http://127.0.0.1:4040/api/tunnels | jq -r '.tunnels[].public_url'
```
Open that `https://...` URL in your browser (both REST `/api/*` and real-time WebSockets `wss://.../ws` work automatically through ngrok).

### 2. Verify CrowdSec (Fail2Ban Engine + Active Bouncer)
Wait ~30 seconds after first boot for CrowdSec to finish pulling its Hub collections, then run:
```bash
# Confirm CrowdSec LAPI, bouncer, parsers, and scenarios are loaded
docker compose exec crowdsec cscli lapi status
docker compose exec crowdsec cscli bouncers list
docker compose exec crowdsec cscli scenarios list | grep -E "runguml|nginx|http"
docker compose exec crowdsec cscli metrics
```

**Test active CrowdSec IP blocking end-to-end:**
```bash
# 1. Add a temporary test ban for documentation IP 203.0.113.10
docker compose exec crowdsec cscli decisions add --ip 203.0.113.10 --duration 5m --type ban

# 2. Simulate an external request arriving via ngrok with that IP (must return HTTP 403 Forbidden)
curl -i -H "X-Forwarded-For: 203.0.113.10" http://127.0.0.1:8080/api/workspace

# 3. Remove the test ban (must return HTTP 200 OK after the 10s bouncer cache expires)
docker compose exec crowdsec cscli decisions delete --ip 203.0.113.10
```

*(Optional)* Connect CrowdSec to the free **CrowdSec Console** for community threat intelligence & visual dashboards:
```bash
docker compose exec crowdsec cscli console enroll <YOUR_CROWDSEC_ENROLLMENT_KEY>
docker compose restart crowdsec
```

### 3. Verify PostgreSQL JSONB, TimescaleDB & pgvector
```bash
docker compose exec postgres psql -U runguml -d runguml -c "
  SELECT extname, extversion FROM pg_extension WHERE extname IN ('timescaledb', 'vector', 'pgcrypto');
  SELECT hypertable_name, num_dimensions FROM timescaledb_information.hypertables;
  SELECT indexname, tablename FROM pg_indexes WHERE schemaname = 'public' AND (indexdef LIKE '%gin%' OR indexdef LIKE '%hnsw%');
"
```

### 4. Claim the Workspace Owner Account & Enable 2FA
1. Open your **ngrok HTTPS URL** in a browser.
2. Click **Sign In → Owner** to claim the initial workspace Owner account.
3. Open **Access & Storage → Two-Factor Authentication** to scan the QR code and save your 6 single-use recovery codes.
4. Use **Team Directory → Create 2FA Invite** to generate 7-day invite codes (`XXXX-XXXX-XXXX`) and direct HTTPS activation links (`https://<your-ngrok-domain>/?activate=...&email=...`).

---

## Day-2 Operations

### Manage CrowdSec bans and alerts
```bash
# View active IP bans
docker compose exec crowdsec cscli decisions list

# View recent intrusion / 2FA brute-force alerts
docker compose exec crowdsec cscli alerts list

# Unban a specific IP address
docker compose exec crowdsec cscli decisions delete --ip <IP_ADDRESS>
```

### Inspect logs
```bash
docker compose logs -f ngrok
docker compose logs -f crowdsec
docker compose logs -f backend
```

### Backup & restore PostgreSQL
```bash
docker compose exec -T postgres pg_dump -U runguml -d runguml -Fc > "runguml-$(date +%F).dump"
cat runguml-YYYY-MM-DD.dump | docker compose exec -T postgres pg_restore -U runguml -d runguml --clean --if-exists
```

### Upgrade or stop containers
```bash
# Pull updates and rebuild safely
git pull && docker compose up -d --build

# Stop containers (preserves PostgreSQL, workspace, and CrowdSec volumes)
docker compose down
```
