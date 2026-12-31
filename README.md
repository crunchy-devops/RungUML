# rungUML

**rungUML** is a collaborative PlantUML diagramming and Wordcraft-style technical document studio with real-time vector preview, syntax highlighting, Markdown/PDF export, multi-user WebSocket collaboration, role-based access control (RBAC), TOTP two-factor authentication (2FA), JSONB document persistence, and an agentic developer CLI.

---

## Core Capabilities

### 1. PlantUML Diagram Studio
- **Zero-latency PlantUML Parser & SVG Renderer** (`src/lib/plantuml/`): Parses and renders six diagram families directly into deterministic vector SVGs with no external rendering server required:
  - **Sequence Diagrams** (`participant`, `actor`, `database`, `autonumber`, `alt`/`else`/`end`, `loop`, `opt`, `note`, `== dividers ==`)
  - **Class & Entity-Relationship Diagrams** (`class`, `interface`, `abstract class`, `enum`, `entity`, visibility modifiers, cardinality, `<|--`, `*--`, `o--`, `..>`)
  - **Component & Architecture Diagrams** (`component`, `database`, `queue`, `cloud`, `node`, `[Component]`, labeled solid/dashed edges)
  - **Activity Flowcharts** (`start`, `stop`, `:Action;`, `if (...) then (...) else (...) endif`, `partition`)
  - **State Machines** (`[*] --> State`, transitions, state descriptions)
  - **MindMaps** (`@startmindmap` hierarchical trees)
- **Syntax-Highlighted Editor** (`src/components/PlantUmlEditor.tsx`): Synchronized line-numbered code editor with live PlantUML tokenization, line-accurate error/warning diagnostics, Tab indentation, and snippet quick-inserts.
- **Interactive Preview Canvas** (`src/components/PlantUmlCanvas.tsx`): Drag-to-pan, zoom controls, blueprint dot grid, theme switcher (`editorial`, `blueprint`, `slate`), and direct **SVG** and **PNG** exports.

### 2. Wordcraft Living Document Composer
- Inspired by [storytold/wordcraft](https://github.com/storytold/wordcraft), **Wordcraft Docs** (`src/components/WordcraftStudio.tsx`) composes structured engineering specifications alongside live-synced PlantUML diagrams:
  - **Structured Blocks**: Headings (`H1`–`H3`), Prose paragraphs, **Live PlantUML Figure Embeds** (`diagramSlug` + figure caption), Syntax-labeled Code blocks, Callouts (`Note`, `Decision`, `Warning`), Editable Spec Tables, and Checklists.
  - **Live Synchronization**: Editing any diagram in the PlantUML Studio immediately updates every Wordcraft document that embeds it across all connected collaborators.
  - **Real-Time Outline & Reading Modes**: Auto-generated Table of Contents outline with `Split`, `Write`, and `Preview` views.
  - **Publication Exports** (`src/lib/exporters.ts`):
    - **Markdown (`.md`)**: Compiles YAML frontmatter, structured sections, tables, and fenced ```` ```plantuml ```` blocks.
    - **PDF (`.pdf`)**: Generates multi-page A4 PDF documents with rasterized high-DPI PlantUML diagrams, captions, tables, and page numbers via `jsPDF`.

### 3. Real-Time Multi-User Collaboration & RBAC
- **Server-Authoritative WebSocket Hub** (`server.ts` on `/ws`): Broadcasts live presence (who is connected, active tab, active diagram/doc, editor cursor line) and real-time mutations (`diagram:created`, `diagram:updated`, `diagram:deleted`, `document:updated`, `rbac:updated`).
- **Four-Tier RBAC Matrix**:

| Role | View & Export | Approve Doc Status | Edit Diagrams & Docs | Issue CLI Tokens | Manage Roles & 2FA Policy |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Owner** | Yes | Yes | Yes | Any role | Yes |
| **Editor** | Yes | Yes | Yes | Up to Editor | No |
| **Reviewer** | Yes | Yes | No | No | No |
| **Viewer** | Yes | No | No | No | No |

### 4. Multi-User Two-Factor Authentication (TOTP 2FA) & Invite Onboarding
- **RFC 6238 TOTP Standard** (`src/server/totp.ts`): Compatible with Google Authenticator, Microsoft Authenticator, Authy, 1Password, and Bitwarden (30-second step, 6 digits, ±1 window clock-skew tolerance, formatted 4-char grouped Base32 manual setup keys).
- **Owner-Issued 2FA Invite Codes & Activation Links**:
  - The workspace **Owner** can invite teammates (`POST /api/rbac/invite`) with a chosen RBAC role (`editor`, `reviewer`, `viewer`), generating a one-time 12-character ambiguity-free invite code (`XXXX-XXXX-XXXX`, 7-day expiry, stored only as a SHA-256 hash) and a direct activation link (`/?activate=XXXX-XXXX-XXXX&email=...`).
  - Opening an activation link automatically pre-fills the **Invite 2FA** onboarding wizard and immediately scrubs the invite code from the browser URL via `window.history.replaceState`.
- **5-Step Self-Service Onboarding & Login Flow**:
  1. **Invite Activation Start** (`POST /api/auth/enroll/start`): Validates email + invite code + personal password (min 8 chars) and returns a 15-minute scoped `enrollmentToken` with QR code & manual Base32 key.
  2. **QR Pairing & Confirm** (`POST /api/auth/enroll/confirm`): Verifies the first 6-digit TOTP code, atomically activates the account + AES-256-GCM encrypted TOTP secret, and issues **6 ambiguity-free salted backup recovery codes** (`XXXX-XXXX`) displayed once before entering the workspace.
  3. **Two-Stage Sign-In** (`POST /api/auth/login` → `POST /api/auth/login/verify-2fa`): Verifies `scrypt` password hash, issues a 5-minute HMAC `challengeToken`, and verifies either a fresh 6-digit TOTP code or a single-use backup recovery code while reporting remaining backup codes.
- **Hardened Crypto, Rate Limiting & Session Revocation**:
  - **Replay Protection**: Distinguishes already-used TOTP time-steps (`replayed: true`) from invalid codes so a 6-digit code cannot be replayed.
  - **Sliding-Window Rate Limiting**: Enforces 6 attempts per 5 minutes (HTTP `429` + `Retry-After`) on sign-in, 2FA verification, and invite enrollment endpoints.
  - **Instant Session Revocation & Password Rotation**: Each account tracks `passwordVersion` (`pv`) and a 5-password anti-reuse history. Admin **Reset 2FA** (`POST /api/rbac/users/:id/reset-2fa`), member **Revoke** (`DELETE /api/rbac/users/:id`), or password rotation (`POST /api/auth/password/change`) immediately invalidates prior sessions.
- **Workspace-Wide Enforcement**: The workspace **Owner** can toggle **Require 2FA for Editors & Owners** (`PATCH /api/rbac/security-policy`), blocking un-enrolled interactive editors from mutating REST or WebSocket resources and restricting passwordless guest sessions to read-only `viewer` mode.

### 5. Developer CLI & Agentic Workflows
- Built-in terminal (**CLI & Agents** tab) and HTTP endpoint (`POST /api/cli/execute`) allow developers and autonomous coding agents to inspect, validate, query, and automate workflows using scoped `rgm_...` Bearer API tokens:

```bash
# List diagrams or documents in JSON
runguml diagrams list --json
runguml docs list --json

# Create and validate PlantUML diagrams
runguml diagrams create --name "Payment Auth" --type sequence
runguml diagrams validate realtime-collab-sequence

# Embed a diagram into a Wordcraft doc & export Markdown
runguml docs embed doc-arch-spec realtime-collab-sequence --caption "Figure 2"
runguml docs export doc-arch-spec --format md

# Query JSONB metadata fields
runguml query --collection diagrams --path "metadata.tags=rbac"

# Run declarative agentic pipelines
runguml workflow run validate-all-diagrams
runguml workflow run sync-architecture-spec
runguml workflow run release-doc-bundle

# Manage RBAC roles (Owner token required)
runguml rbac list
runguml rbac grant architect@company.dev editor
```

Invoke remotely via `curl` or the bundled Go CLI (`go-backend/cmd/runguml-cli/main.go`):

```bash
curl -X POST http://localhost:3000/api/cli/execute \
  -H "Authorization: Bearer $RUNGUML_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"command": "runguml workflow run validate-all-diagrams"}'
```

---

## Architecture & Project Layout

```text
.
├── server.ts                         # Node.js Express + WebSocket collaborative server (port 3000)
├── src/
│   ├── App.tsx                       # Main 3-zone workspace shell, WebSocket client & in-memory auth
│   ├── types/rungum.ts               # Shared TypeScript domain models (Diagrams, Docs, RBAC, 2FA)
│   ├── lib/
│   │   ├── plantuml/
│   │   │   ├── parser.ts             # 6-family PlantUML parser & line diagnostics
│   │   │   ├── highlighter.ts        # Syntax tokenizer for the editor
│   │   │   └── renderer.ts           # Deterministic SVG layout & theme engine
│   │   └── exporters.ts              # Markdown, SVG, PNG, and multi-page jsPDF exporters
│   ├── server/
│   │   ├── auth.ts                   # scrypt password hashing, HMAC session & 2FA challenge tokens
│   │   ├── totp.ts                   # RFC 6238 TOTP, QR generation, AES-256-GCM encryption & recovery codes
│   │   ├── store.ts                  # Atomic JSONB-structured document store & JSONPath evaluator
│   │   └── cli-engine.ts             # Safe in-process CLI command parser & workflow runner
│   └── components/
│       ├── DiagramStudio.tsx         # PlantUML catalog, templates, split editor + live preview
│       ├── PlantUmlEditor.tsx        # Syntax-highlighted editor with diagnostics tray
│       ├── PlantUmlCanvas.tsx        # Interactive pan/zoom sandboxed SVG viewport
│       ├── WordcraftStudio.tsx       # Block-based technical document composer & live embeds
│       ├── AgentCliConsole.tsx       # Interactive CLI runner & Go/Postgres reference viewer
│       ├── AccessStoragePanel.tsx    # 2FA setup/policy, live presence, RBAC, tokens & JSONB inspector
│       └── AuthModal.tsx             # Live session, owner claim, login & 2FA verification modal
└── go-backend/                       # Self-hosted Golang + PostgreSQL 16 JSONB reference stack
    ├── go.mod
    ├── main.go                       # Go net/http + gorilla/websocket + pgxpool service
    ├── migrations/001_init.sql       # PostgreSQL 16 schema with JSONB, GIN indexes & 2FA columns
    └── cmd/runguml-cli/main.go       # Standalone Go CLI client for developer terminals & CI
```

---

## Getting Started

### Running Locally (Node.js + Vite Full-Stack Runtime)
```bash
npm install
npm run dev
```
Open `http://localhost:3000`:
1. Click **Sign In → Claim Owner** to create the initial password-protected Owner account.
2. Open **Access & Storage → Two-Factor Authentication (TOTP 2FA)** to scan the QR code with an authenticator app, activate 2FA, and save your 8 backup recovery codes.
3. Optionally enable **Require 2FA for Editors & Owners** to enforce multi-user 2FA across the workspace.
4. Open a second browser window or tab to verify real-time WebSocket presence, diagram editing, and RBAC boundaries.

### Docker Deployment (Frontend + Backend + PostgreSQL with JSONB, TimescaleDB & pgvector)
See **[INSTALL.md](./INSTALL.md)** for full step-by-step instructions on **Ubuntu (22.04 / 24.04 LTS)** and **AlmaLinux 10**, including Docker Engine setup, firewall/SELinux rules, and extension verification:
```bash
cp .env.example .env
# Edit .env to set strong POSTGRES_PASSWORD, SESSION_SECRET, CROWDSEC_BOUNCER_KEY, and NGROK_AUTHTOKEN values
docker compose up -d --build
```

### Self-Hosting with Golang + PostgreSQL 16 JSONB
```bash
psql "$POSTGRES_DSN" -f go-backend/migrations/001_init.sql
cd go-backend
POSTGRES_DSN="postgres://user:pass@localhost:5432/runguml" go run .
```

### Environment Variables
See `.env.example`:
- `PORT`: HTTP/WebSocket port (defaults to `3000`).
- `SESSION_SECRET` *(optional)*: 32+ character secret used for HMAC session signing and AES-256-GCM TOTP secret encryption across restarts. When omitted, an ephemeral cryptographic key is generated in memory at boot.

---

## Security Design Summary
- **No `localStorage` tokens**: Session Bearer tokens remain strictly in React memory; API tokens are SHA-256 hashed on the server.
- **Zero raw HTML injection**: Syntax highlighting uses tokenized React elements and PlantUML SVGs render inside sandboxed Blob URL `<img>` elements.
- **Zero shell execution**: The developer CLI runs via a strict in-process parser and structured command dispatcher with RBAC checks—never invoking `exec` or `spawn`.
- **Parameterized queries**: The PostgreSQL Go backend uses `$1..$N` parameterized queries via `pgxpool` with JSONB GIN indexes.
