import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AccountStatus,
  ApiTokenRecord,
  AuditEntry,
  DiagramDocument,
  DiagramType,
  Role,
  WordcraftDocument,
  WorkspaceState,
  WorkspaceUser,
} from '../types/rungum.ts';
import { PASSWORD_HISTORY_LIMIT } from './auth.ts';
import type { HashedRecoveryCode } from './totp.ts';

export interface StoredUser extends WorkspaceUser {
  passwordHash?: string;
  passwordHistory?: string[];
  totpSecretEnc?: string;
  totpPendingSecretEnc?: string;
  totpLastStep?: number;
  recoveryCodes?: HashedRecoveryCode[];
  inviteTokenHash?: string | null;
}

export interface StoredToken extends ApiTokenRecord {
  tokenHash: string;
}

interface PersistedDatabase {
  workspaceName: string;
  ownerClaimed: boolean;
  securityPolicy: {
    require2faForEditors: boolean;
  };
  diagrams: DiagramDocument[];
  documents: WordcraftDocument[];
  users: StoredUser[];
  tokens: StoredToken[];
  auditLog: AuditEntry[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.resolve(DATA_DIR, 'runguml-store.json');

const USER_PALETTE = ['#2563EB', '#0D9488', '#D97706', '#7C3AED', '#DC2626', '#059669'];

export function pickUserColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return USER_PALETTE[hash % USER_PALETTE.length];
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `item-${crypto.randomBytes(3).toString('hex')}`
  );
}

function createInitialSeed(): PersistedDatabase {
  const now = new Date().toISOString();

  const diagrams: DiagramDocument[] = [
    {
      id: 'diag-seq-collab',
      slug: 'realtime-collab-sequence',
      name: 'Real-Time Collaboration & RBAC Flow',
      type: 'sequence',
      source: `@startuml
title rungUML Real-Time Collaboration & RBAC Sync
autonumber

actor "Author (React)" as Client
participant "Go / API Gateway" as API
participant "RBAC Policy Guard" as RBAC
participant "WebSocket Hub" as Hub
database "PostgreSQL JSONB" as PG

== Session Handshake & Role Check ==
Client -> API : POST /api/diagrams/diag-seq-collab (Bearer Token)
API -> RBAC : VerifyRole(uid, "editor")
alt Authorized (Owner or Editor)
  RBAC --> API : 200 OK (Role: editor)
  API -> PG : UPDATE diagrams SET payload = $1::jsonb, version = version + 1
  PG --> API : Returning updated JSONB row
  API -> Hub : Broadcast("diagram:updated", delta)
  Hub --> Client : Push live AST & SVG update
else Insufficient Permissions (Viewer)
  RBAC --> API : 403 Forbidden
  API --> Client : Read-only session notice
end

note over Hub, PG : Optimistic UI reconciles with server-authoritative version
@enduml`,
      metadata: {
        tags: ['architecture', 'websocket', 'rbac'],
        theme: 'editorial',
        autonumber: true,
        description: 'End-to-end mutation path from React client through RBAC enforcement into PostgreSQL JSONB and WebSocket fanout.',
      },
      version: 3,
      createdBy: 'system@runguml.dev',
      updatedBy: 'system@runguml.dev',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'diag-class-jsonb',
      slug: 'postgresql-jsonb-schema',
      name: 'PostgreSQL JSONB Document Model',
      type: 'class',
      source: `@startuml
title rungUML PostgreSQL JSONB Domain Schema

entity "workspaces" as WS <<table >> {
  + id : uuid PK
  + slug : text UNIQUE
  + settings : jsonb
  + created_at : timestamptz
}

entity "diagrams" as DG <<jsonb>> {
  + id : uuid PK
  + workspace_id : uuid FK
  + slug : text UNIQUE
  + diagram_type : text
  + source_puml : text
  + metadata : jsonb (GIN)
  + version : integer
}

entity "wordcraft_docs" as DOC <<jsonb>> {
  + id : uuid PK
  + workspace_id : uuid FK
  + title : text
  + status : text
  + blocks : jsonb (GIN)
  + metadata : jsonb
  + version : integer
}

entity "rbac_memberships" as RBAC <<policy>> {
  + user_id : uuid FK
  + role : enum(owner, editor, reviewer, viewer)
  + token_hash : text
  + verifyAccess(scope)
}

WS "1" *-- "*" DG : stores
WS "1" *-- "*" DOC : authors
WS "1" *-- "*" RBAC : enforces
DOC "*" ..> "*" DG : embeds {{diagram:slug}}
@enduml`,
      metadata: {
        tags: ['database', 'postgresql', 'jsonb'],
        theme: 'blueprint',
        description: 'Relational + JSONB hybrid document schema with GIN indexes for diagrams, Wordcraft blocks, and RBAC memberships.',
      },
      version: 2,
      createdBy: 'system@runguml.dev',
      updatedBy: 'system@runguml.dev',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'diag-comp-arch',
      slug: 'runguml-go-architecture',
      name: 'rungUML Golang + React System Architecture',
      type: 'component',
      source: `@startuml
title rungUML Core Services & Agentic CLI Topology

component "React 19 Studio" as UI <<SPA>>
component "Wordcraft Composer" as WC <<Docs>>
component "Go HTTP & WS Core" as GO <<Golang>>
component "Agentic CLI Runner" as CLI <<runguml-cli>>
database "PostgreSQL 16" as PG <<JSONB>>
queue "Session Event Bus" as BUS <<PubSub>>

UI --> GO : HTTPS / WebSocket
WC --> UI : Live {{diagram}} Embeds
CLI --> GO : Bearer API Token (JSON)
GO --> PG : Parameterized JSONB Queries
GO --> BUS : Delta Broadcast
BUS --> UI : Real-Time Presence & Sync
@enduml`,
      metadata: {
        tags: ['golang', 'react', 'topology'],
        theme: 'editorial',
        description: 'Service topology linking React Studio, Wordcraft composer, Go core server, Agentic CLI, and PostgreSQL JSONB.',
      },
      version: 1,
      createdBy: 'system@runguml.dev',
      updatedBy: 'system@runguml.dev',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'diag-act-cli',
      slug: 'agentic-cli-pipeline',
      name: 'Agentic Developer CLI Automation Pipeline',
      type: 'activity',
      source: `@startuml
title Agentic CLI Diagram & Document Release Flow
start
:Developer or Agent invokes runguml CLI;
:Authenticate Bearer Token & Resolve RBAC;
if (PlantUML Syntax Valid?) then (valid)
  :Persist JSONB Revision & Emit WS Delta;
  :Compile Wordcraft Doc with Embedded Diagrams;
  :Export Markdown & PDF Release Artifacts;
else (errors)
  :Return Line-Accurate JSON Diagnostics;
endif
stop
@enduml`,
      metadata: {
        tags: ['cli', 'agents', 'ci-cd'],
        theme: 'editorial',
        description: 'Automated validation, sync, and multi-format export pipeline triggered by developers or coding agents.',
      },
      version: 1,
      createdBy: 'system@runguml.dev',
      updatedBy: 'system@runguml.dev',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const documents: WordcraftDocument[] = [
    {
      id: 'doc-arch-spec',
      slug: 'runguml-platform-specification',
      title: 'rungUML Platform Architecture & Specification',
      subtitle: 'Unified PlantUML diagram authoring, Wordcraft living documents, real-time collaboration, and PostgreSQL JSONB storage.',
      status: 'in_review',
      blocks: [
        {
          id: 'blk-1',
          type: 'heading',
          level: 1,
          content: '1. Architectural Overview',
        },
        {
          id: 'blk-2',
          type: 'paragraph',
          content:
            'rungUML pairs an interactive PlantUML diagram studio with a Wordcraft-inspired structured document composer. Every diagram in the workspace is addressed by a stable slug and rendered live inside technical specifications, ensuring documentation never drifts from system architecture.',
        },
        {
          id: 'blk-3',
          type: 'diagram',
          content: '',
          diagramSlug: 'runguml-go-architecture',
          caption: 'Figure 1 — Core service topology bridging the React workspace, Golang/Node API core, Agentic CLI, and PostgreSQL JSONB.',
        },
        {
          id: 'blk-4',
          type: 'heading',
          level: 2,
          content: '2. Real-Time Multi-User Collaboration & RBAC',
        },
        {
          id: 'blk-5',
          type: 'paragraph',
          content:
            'All edits flow through the server-authoritative WebSocket hub and REST endpoints. Role-Based Access Control distinguishes Owners, Editors, Reviewers, and Viewers so architectural specs remain auditable under concurrent team editing.',
        },
        {
          id: 'blk-6',
          type: 'diagram',
          content: '',
          diagramSlug: 'realtime-collab-sequence',
          caption: 'Figure 2 — Optimistic mutation and server-verified RBAC sequence across connected collaborators.',
        },
        {
          id: 'blk-7',
          type: 'table',
          content: 'Role Capability Matrix',
          tableHeaders: ['Role', 'Edit Diagrams & Docs', 'Approve Spec Status', 'Run Agentic CLI', 'Manage RBAC & Tokens'],
          tableRows: [
            ['Owner', 'Full Read/Write', 'Yes', 'All Commands', 'Yes'],
            ['Editor', 'Full Read/Write', 'No', 'Read + Authoring', 'Own Tokens'],
            ['Reviewer', 'Read + Export', 'Yes', 'Read + Validate', 'No'],
            ['Viewer', 'Read + Export', 'No', 'Read Only', 'No'],
          ],
        },
        {
          id: 'blk-8',
          type: 'heading',
          level: 2,
          content: '3. Document Persistence with PostgreSQL JSONB',
        },
        {
          id: 'blk-9',
          type: 'diagram',
          content: '',
          diagramSlug: 'postgresql-jsonb-schema',
          caption: 'Figure 3 — Hybrid relational + JSONB entity schema supporting GIN path indexing and versioned block arrays.',
        },
        {
          id: 'blk-10',
          type: 'callout',
          calloutTone: 'decision',
          content:
            'Design Decision: Wordcraft document blocks and diagram metadata are stored as structured JSONB documents. This allows atomic block reordering, JSONPath queries from the developer CLI, and zero-migration schema evolution.',
        },
        {
          id: 'blk-11',
          type: 'code',
          language: 'sql',
          content: `CREATE INDEX idx_wordcraft_blocks_gin ON wordcraft_docs USING GIN (blocks jsonb_path_ops);
SELECT slug, title, jsonb_array_length(blocks) AS block_count
FROM wordcraft_docs
WHERE metadata @> '{"tags": ["architecture"]}';`,
        },
        {
          id: 'blk-12',
          type: 'checklist',
          content: 'Release Readiness Checklist',
          checklistItems: [
            { id: 'chk-1', text: 'Validate all embedded PlantUML diagrams with zero syntax errors', checked: true },
            { id: 'chk-2', text: 'Verify RBAC enforcement on REST and WebSocket mutation routes', checked: true },
            { id: 'chk-3', text: 'Generate Markdown and PDF release artifacts via Wordcraft Exporter', checked: false },
          ],
        },
      ],
      metadata: {
        tags: ['architecture', 'specification', 'golang', 'postgresql'],
        authors: ['Platform Architecture Team'],
        revisionNote: 'Baseline v1.0 specification with live PlantUML embeds.',
      },
      version: 2,
      createdBy: 'system@runguml.dev',
      updatedBy: 'system@runguml.dev',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'doc-cli-runbook',
      slug: 'agentic-cli-automation-runbook',
      title: 'Agentic Developer CLI & Workflow Runbook',
      subtitle: 'Automating diagram validation, JSONB document queries, and spec publishing from CI pipelines and coding agents.',
      status: 'approved',
      blocks: [
        {
          id: 'rblk-1',
          type: 'heading',
          level: 1,
          content: 'Programmatic Automation with runguml CLI',
        },
        {
          id: 'rblk-2',
          type: 'paragraph',
          content:
            'Developers and autonomous coding agents can inspect diagrams, validate PlantUML syntax, query JSONB metadata, embed new architecture views into Wordcraft documents, and export release bundles directly from the CLI console or HTTP API.',
        },
        {
          id: 'rblk-3',
          type: 'diagram',
          content: '',
          diagramSlug: 'agentic-cli-pipeline',
          caption: 'Figure 1 — Automated validation and publication workflow executed by runguml-cli.',
        },
        {
          id: 'rblk-4',
          type: 'code',
          language: 'bash',
          content: `# Validate every diagram and export specification bundle
runguml diagrams list --json
runguml workflow run validate-all-diagrams
runguml docs export doc-arch-spec --format md`,
        },
      ],
      metadata: {
        tags: ['cli', 'automation', 'agents'],
        authors: ['Developer Experience'],
        revisionNote: 'Approved for developer and CI agent automation.',
      },
      version: 1,
      createdBy: 'system@runguml.dev',
      updatedBy: 'system@runguml.dev',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const auditLog: AuditEntry[] = [
    {
      id: 'aud-init',
      actorEmail: 'system@runguml.dev',
      actorRole: 'owner',
      action: 'workspace.initialized',
      resourceType: 'document',
      resourceId: 'doc-arch-spec',
      summary: 'Initialized rungUML workspace with 4 PlantUML diagrams and 2 Wordcraft specifications.',
      timestamp: now,
    },
  ];

  return {
    workspaceName: 'rungUML Workspace',
    ownerClaimed: false,
    securityPolicy: {
      require2faForEditors: false,
    },
    diagrams,
    documents,
    users: [],
    tokens: [],
    auditLog,
  };
}

class DocumentStore {
  private data: PersistedDatabase;

  constructor() {
    this.data = this.load();
  }

  private load(): PersistedDatabase {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as PersistedDatabase;
        if (parsed && Array.isArray(parsed.diagrams) && Array.isArray(parsed.documents)) {
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed to read local JSONB store, seeding fresh workspace:', err);
    }
    const seeded = createInitialSeed();
    this.saveData(seeded);
    return seeded;
  }

  private saveData(target: PersistedDatabase): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmpPath = path.resolve(DATA_DIR, `runguml-store.${process.pid}.tmp`);
      if (!tmpPath.startsWith(DATA_DIR + path.sep)) {
        throw new Error('Invalid store path');
      }
      fs.writeFileSync(tmpPath, JSON.stringify(target, null, 2), 'utf8');
      fs.renameSync(tmpPath, STORE_PATH);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }

  private persist(): void {
    this.saveData(this.data);
  }

  public isOwnerClaimed(): boolean {
    return this.data.ownerClaimed;
  }

  public toPublicUser(u: StoredUser): WorkspaceUser {
    const accountStatus: AccountStatus = u.accountStatus === 'pending_enrollment' ? 'pending_enrollment' : 'active';
    const inviteExpiresAt = u.inviteExpiresAt ?? null;
    const inviteExpired = Boolean(
      accountStatus === 'pending_enrollment' && inviteExpiresAt && Date.parse(inviteExpiresAt) <= Date.now(),
    );
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      color: u.color,
      accountStatus,
      twoFactorEnabled: Boolean(u.twoFactorEnabled && u.totpSecretEnc),
      totpEnrolledAt: u.totpEnrolledAt ?? null,
      recoveryCodesRemaining: Array.isArray(u.recoveryCodes) ? u.recoveryCodes.length : 0,
      inviteExpiresAt,
      inviteExpired,
      hasPasswordAccount: Boolean(u.passwordHash),
      loginCount: typeof u.loginCount === 'number' ? u.loginCount : 0,
      firstLoginAt: u.firstLoginAt ?? null,
      passwordVersion: typeof u.passwordVersion === 'number' ? u.passwordVersion : 1,
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt,
    };
  }

  public getSecurityPolicy(): { require2faForEditors: boolean } {
    if (!this.data.securityPolicy) {
      this.data.securityPolicy = { require2faForEditors: false };
    }
    return this.data.securityPolicy;
  }

  public setSecurityPolicy(patch: { require2faForEditors: boolean }): { require2faForEditors: boolean } {
    this.data.securityPolicy = {
      require2faForEditors: Boolean(patch.require2faForEditors),
    };
    this.persist();
    return this.data.securityPolicy;
  }

  public getPublicState(): WorkspaceState {
    return {
      workspaceName: this.data.workspaceName,
      securityPolicy: this.getSecurityPolicy(),
      diagrams: this.data.diagrams,
      documents: this.data.documents,
      users: this.data.users.map((u) => this.toPublicUser(u)),
      tokens: this.data.tokens.map(({ tokenHash: _th, ...t }) => t),
      auditLog: this.data.auditLog.slice(0, 60),
    };
  }

  public appendAudit(entry: Omit<AuditEntry, 'id' | 'timestamp'>): AuditEntry {
    const full: AuditEntry = {
      ...entry,
      id: `aud-${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
    };
    this.data.auditLog.unshift(full);
    if (this.data.auditLog.length > 200) {
      this.data.auditLog.length = 200;
    }
    this.persist();
    return full;
  }

  // Users & RBAC
  public findUserByEmail(email: string): StoredUser | undefined {
    const lower = email.trim().toLowerCase();
    return this.data.users.find((u) => u.email.toLowerCase() === lower);
  }

  public findUserById(id: string): StoredUser | undefined {
    return this.data.users.find((u) => u.id === id);
  }

  public createUser(params: { email: string; name: string; role: Role; passwordHash?: string; claimOwner?: boolean }): StoredUser {
    const now = new Date().toISOString();
    const user: StoredUser = {
      id: `usr-${crypto.randomBytes(5).toString('hex')}`,
      email: params.email.trim().toLowerCase(),
      name: params.name.trim(),
      role: params.role,
      color: pickUserColor(params.email),
      accountStatus: 'active',
      twoFactorEnabled: false,
      totpEnrolledAt: null,
      recoveryCodesRemaining: 0,
      inviteExpiresAt: null,
      inviteExpired: false,
      hasPasswordAccount: Boolean(params.passwordHash),
      loginCount: 1,
      firstLoginAt: now,
      passwordVersion: 1,
      createdAt: now,
      lastActiveAt: now,
      passwordHash: params.passwordHash,
      passwordHistory: [],
      recoveryCodes: [],
      inviteTokenHash: null,
    };
    this.data.users.push(user);
    if (params.claimOwner) {
      this.data.ownerClaimed = true;
    }
    this.persist();
    return user;
  }

  public inviteMember(params: {
    email: string;
    name?: string;
    role: Role;
    inviteTokenHash: string;
    inviteExpiresAt: string;
  }): StoredUser {
    const cleanEmail = params.email.trim().toLowerCase();
    const now = new Date().toISOString();
    const existing = this.findUserByEmail(cleanEmail);
    const derivedName =
      params.name?.trim() ||
      existing?.name ||
      cleanEmail
        .split('@')[0]
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

    if (existing) {
      existing.name = derivedName;
      existing.role = params.role;
      existing.accountStatus = 'pending_enrollment';
      existing.inviteTokenHash = params.inviteTokenHash;
      existing.inviteExpiresAt = params.inviteExpiresAt;
      existing.inviteExpired = false;
      existing.twoFactorEnabled = false;
      existing.totpSecretEnc = undefined;
      existing.totpPendingSecretEnc = undefined;
      existing.totpEnrolledAt = null;
      existing.totpLastStep = undefined;
      existing.recoveryCodes = [];
      existing.recoveryCodesRemaining = 0;
      existing.passwordVersion = (existing.passwordVersion ?? 1) + 1;
      existing.lastActiveAt = now;
      this.persist();
      return existing;
    }

    const user: StoredUser = {
      id: `usr-${crypto.randomBytes(5).toString('hex')}`,
      email: cleanEmail,
      name: derivedName,
      role: params.role,
      color: pickUserColor(cleanEmail),
      accountStatus: 'pending_enrollment',
      twoFactorEnabled: false,
      totpEnrolledAt: null,
      recoveryCodesRemaining: 0,
      inviteExpiresAt: params.inviteExpiresAt,
      inviteExpired: false,
      hasPasswordAccount: false,
      loginCount: 0,
      firstLoginAt: null,
      passwordVersion: 1,
      createdAt: now,
      lastActiveAt: now,
      passwordHash: undefined,
      passwordHistory: [],
      recoveryCodes: [],
      inviteTokenHash: params.inviteTokenHash,
    };
    this.data.users.push(user);
    this.persist();
    return user;
  }

  public completeMemberEnrollment(params: {
    userId: string;
    name?: string;
    passwordHash: string;
    totpSecretEnc: string;
    matchedStep: number;
    recoveryCodes: HashedRecoveryCode[];
  }): StoredUser | null {
    const u = this.findUserById(params.userId);
    if (!u) return null;
    const now = new Date().toISOString();
    if (params.name?.trim()) {
      u.name = params.name.trim();
    }
    if (u.passwordHash) {
      u.passwordHistory = [u.passwordHash, ...(u.passwordHistory ?? [])].slice(0, PASSWORD_HISTORY_LIMIT);
    }
    u.passwordHash = params.passwordHash;
    u.hasPasswordAccount = true;
    u.passwordVersion = (u.passwordVersion ?? 1) + 1;
    u.accountStatus = 'active';
    u.inviteTokenHash = null;
    u.inviteExpiresAt = null;
    u.inviteExpired = false;
    u.totpSecretEnc = params.totpSecretEnc;
    u.totpPendingSecretEnc = undefined;
    u.twoFactorEnabled = true;
    u.totpEnrolledAt = now;
    u.totpLastStep = params.matchedStep;
    u.recoveryCodes = params.recoveryCodes;
    u.recoveryCodesRemaining = params.recoveryCodes.length;
    u.firstLoginAt = u.firstLoginAt ?? now;
    u.loginCount = (u.loginCount ?? 0) + 1;
    u.lastActiveAt = now;
    this.persist();
    return u;
  }

  public resetMemberTwoFactor(params: {
    userId: string;
    inviteTokenHash: string;
    inviteExpiresAt: string;
  }): StoredUser | null {
    const u = this.findUserById(params.userId);
    if (!u) return null;
    u.accountStatus = 'pending_enrollment';
    u.twoFactorEnabled = false;
    u.totpSecretEnc = undefined;
    u.totpPendingSecretEnc = undefined;
    u.totpEnrolledAt = null;
    u.totpLastStep = undefined;
    u.recoveryCodes = [];
    u.recoveryCodesRemaining = 0;
    u.inviteTokenHash = params.inviteTokenHash;
    u.inviteExpiresAt = params.inviteExpiresAt;
    u.inviteExpired = false;
    u.passwordVersion = (u.passwordVersion ?? 1) + 1; // Immediately revokes existing sessions
    this.persist();
    return u;
  }

  public removeMember(userId: string): StoredUser | null {
    const idx = this.data.users.findIndex((u) => u.id === userId);
    if (idx === -1) return null;
    const [removed] = this.data.users.splice(idx, 1);
    this.persist();
    return removed;
  }

  public activateTwoFactor(
    userId: string,
    encryptedSecret: string,
    matchedStep: number,
    recoveryCodes: HashedRecoveryCode[],
  ): WorkspaceUser | null {
    const u = this.findUserById(userId);
    if (!u) return null;
    const now = new Date().toISOString();
    u.totpSecretEnc = encryptedSecret;
    u.totpPendingSecretEnc = undefined;
    u.twoFactorEnabled = true;
    u.totpEnrolledAt = now;
    u.totpLastStep = matchedStep;
    u.recoveryCodes = recoveryCodes;
    u.recoveryCodesRemaining = recoveryCodes.length;
    this.persist();
    return this.toPublicUser(u);
  }

  public recordTotpStep(userId: string, step: number): void {
    const u = this.findUserById(userId);
    if (!u) return;
    u.totpLastStep = step;
    this.persist();
  }

  public setRemainingRecoveryCodes(userId: string, remaining: HashedRecoveryCode[]): void {
    const u = this.findUserById(userId);
    if (!u) return;
    u.recoveryCodes = remaining;
    u.recoveryCodesRemaining = remaining.length;
    this.persist();
  }

  public disableTwoFactor(userId: string): WorkspaceUser | null {
    const u = this.findUserById(userId);
    if (!u) return null;
    u.twoFactorEnabled = false;
    u.totpSecretEnc = undefined;
    u.totpPendingSecretEnc = undefined;
    u.totpEnrolledAt = null;
    u.totpLastStep = undefined;
    u.recoveryCodes = [];
    u.recoveryCodesRemaining = 0;
    this.persist();
    return this.toPublicUser(u);
  }

  public updatePassword(userId: string, nextPasswordHash: string): StoredUser | null {
    const u = this.findUserById(userId);
    if (!u) return null;
    if (u.passwordHash) {
      u.passwordHistory = [u.passwordHash, ...(u.passwordHistory ?? [])].slice(0, PASSWORD_HISTORY_LIMIT);
    }
    u.passwordHash = nextPasswordHash;
    u.hasPasswordAccount = true;
    u.passwordVersion = (u.passwordVersion ?? 1) + 1;
    u.lastActiveAt = new Date().toISOString();
    this.persist();
    return u;
  }

  public recordLogin(userId: string): StoredUser | null {
    const u = this.findUserById(userId);
    if (!u) return null;
    const now = new Date().toISOString();
    u.firstLoginAt = u.firstLoginAt ?? now;
    u.loginCount = (u.loginCount ?? 0) + 1;
    u.lastActiveAt = now;
    this.persist();
    return u;
  }

  public touchUser(id: string): void {
    const u = this.findUserById(id);
    if (u) {
      u.lastActiveAt = new Date().toISOString();
      this.persist();
    }
  }

  public updateUserRole(userId: string, role: Role): WorkspaceUser | null {
    const u = this.findUserById(userId);
    if (!u) return null;
    u.role = role;
    this.persist();
    return this.toPublicUser(u);
  }

  // API Tokens
  public createToken(record: StoredToken): ApiTokenRecord {
    this.data.tokens.unshift(record);
    this.persist();
    const { tokenHash: _th, ...pub } = record;
    return pub;
  }

  public findTokenByHash(hash: string): StoredToken | undefined {
    const found = this.data.tokens.find((t) => t.tokenHash === hash);
    if (found) {
      found.lastUsedAt = new Date().toISOString();
      this.persist();
    }
    return found;
  }

  public deleteToken(id: string): boolean {
    const idx = this.data.tokens.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    this.data.tokens.splice(idx, 1);
    this.persist();
    return true;
  }

  // Diagrams
  public listDiagrams(): DiagramDocument[] {
    return this.data.diagrams;
  }

  public findDiagram(idOrSlug: string): DiagramDocument | undefined {
    return this.data.diagrams.find((d) => d.id === idOrSlug || d.slug === idOrSlug);
  }

  public createDiagram(input: {
    name: string;
    type: DiagramType;
    source: string;
    tags?: string[];
    description?: string;
    theme?: 'editorial' | 'blueprint' | 'slate';
    actorEmail: string;
  }): DiagramDocument {
    const now = new Date().toISOString();
    let baseSlug = slugify(input.name);
    if (this.data.diagrams.some((d) => d.slug === baseSlug)) {
      baseSlug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const diagram: DiagramDocument = {
      id: `diag-${crypto.randomBytes(4).toString('hex')}`,
      slug: baseSlug,
      name: input.name.trim(),
      type: input.type,
      source: input.source,
      metadata: {
        tags: input.tags ?? [input.type],
        theme: input.theme ?? 'editorial',
        description: input.description ?? '',
      },
      version: 1,
      createdBy: input.actorEmail,
      updatedBy: input.actorEmail,
      createdAt: now,
      updatedAt: now,
    };
    this.data.diagrams.unshift(diagram);
    this.persist();
    return diagram;
  }

  public updateDiagram(
    id: string,
    patch: Partial<Pick<DiagramDocument, 'name' | 'type' | 'source' | 'metadata'>>,
    actorEmail: string,
  ): DiagramDocument | null {
    const existing = this.data.diagrams.find((d) => d.id === id);
    if (!existing) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) existing.name = patch.name.trim();
    if (patch.type) existing.type = patch.type;
    if (typeof patch.source === 'string') existing.source = patch.source;
    if (patch.metadata) existing.metadata = { ...existing.metadata, ...patch.metadata };
    existing.version += 1;
    existing.updatedBy = actorEmail;
    existing.updatedAt = new Date().toISOString();
    this.persist();
    return existing;
  }

  public deleteDiagram(id: string): boolean {
    const idx = this.data.diagrams.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    this.data.diagrams.splice(idx, 1);
    this.persist();
    return true;
  }

  // Wordcraft Documents
  public listDocuments(): WordcraftDocument[] {
    return this.data.documents;
  }

  public findDocument(idOrSlug: string): WordcraftDocument | undefined {
    return this.data.documents.find((d) => d.id === idOrSlug || d.slug === idOrSlug);
  }

  public createDocument(input: {
    title: string;
    subtitle?: string;
    actorEmail: string;
    actorName: string;
  }): WordcraftDocument {
    const now = new Date().toISOString();
    let baseSlug = slugify(input.title);
    if (this.data.documents.some((d) => d.slug === baseSlug)) {
      baseSlug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const doc: WordcraftDocument = {
      id: `doc-${crypto.randomBytes(4).toString('hex')}`,
      slug: baseSlug,
      title: input.title.trim(),
      subtitle: input.subtitle?.trim() || 'Technical architecture specification',
      status: 'draft',
      blocks: [
        {
          id: `blk-${crypto.randomBytes(3).toString('hex')}`,
          type: 'heading',
          level: 1,
          content: '1. Context & Objectives',
        },
        {
          id: `blk-${crypto.randomBytes(3).toString('hex')}`,
          type: 'paragraph',
          content: 'Describe the system goals, constraints, and embed live PlantUML diagrams below.',
        },
      ],
      metadata: {
        tags: ['spec'],
        authors: [input.actorName],
        revisionNote: 'Initial draft',
      },
      version: 1,
      createdBy: input.actorEmail,
      updatedBy: input.actorEmail,
      createdAt: now,
      updatedAt: now,
    };
    this.data.documents.unshift(doc);
    this.persist();
    return doc;
  }

  public updateDocument(
    id: string,
    patch: Partial<Pick<WordcraftDocument, 'title' | 'subtitle' | 'status' | 'blocks' | 'metadata'>>,
    actorEmail: string,
  ): WordcraftDocument | null {
    const existing = this.data.documents.find((d) => d.id === id);
    if (!existing) return null;
    if (typeof patch.title === 'string' && patch.title.trim()) existing.title = patch.title.trim();
    if (typeof patch.subtitle === 'string') existing.subtitle = patch.subtitle;
    if (patch.status) existing.status = patch.status;
    if (Array.isArray(patch.blocks)) existing.blocks = patch.blocks;
    if (patch.metadata) existing.metadata = { ...existing.metadata, ...patch.metadata };
    existing.version += 1;
    existing.updatedBy = actorEmail;
    existing.updatedAt = new Date().toISOString();
    this.persist();
    return existing;
  }

  public deleteDocument(id: string): boolean {
    const idx = this.data.documents.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    this.data.documents.splice(idx, 1);
    this.persist();
    return true;
  }

  // Safe JSONB-style path query (no eval)
  public queryJsonb(collection: 'diagrams' | 'documents', expr: string): unknown[] {
    const rows = collection === 'diagrams' ? this.data.diagrams : this.data.documents;
    const trimmed = expr.trim();
    if (!trimmed || trimmed === '*') return rows;

    const eqIdx = trimmed.indexOf('=');
    const getPathValue = (obj: unknown, dotPath: string): unknown => {
      return dotPath.split('.').reduce<unknown>((acc, key) => {
        if (acc && typeof acc === 'object' && !Array.isArray(acc) && Object.prototype.hasOwnProperty.call(acc, key)) {
          return (acc as Record<string, unknown>)[key];
        }
        return undefined;
      }, obj);
    };

    if (eqIdx > 0) {
      const keyPath = trimmed.slice(0, eqIdx).trim();
      const targetVal = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '').toLowerCase();
      return rows.filter((row) => {
        const val = getPathValue(row, keyPath);
        if (Array.isArray(val)) {
          return val.some((item) => String(item).toLowerCase() === targetVal);
        }
        return val !== undefined && String(val).toLowerCase().includes(targetVal);
      });
    }

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      value: getPathValue(row, trimmed),
    }));
  }
}

export const store = new DocumentStore();
