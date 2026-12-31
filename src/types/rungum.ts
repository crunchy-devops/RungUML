export type Role = 'owner' | 'editor' | 'reviewer' | 'viewer';

export type AccountStatus = 'active' | 'pending_enrollment';

export type DiagramType =
  | 'sequence'
  | 'class'
  | 'component'
  | 'activity'
  | 'state'
  | 'mindmap';

export interface DiagramMetadata {
  tags: string[];
  theme: 'editorial' | 'blueprint' | 'slate';
  autonumber?: boolean;
  description?: string;
}

export interface DiagramDocument {
  id: string;
  slug: string;
  name: string;
  type: DiagramType;
  source: string;
  metadata: DiagramMetadata; // Mirrors PostgreSQL JSONB payload
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export type WordcraftBlockType =
  | 'heading'
  | 'paragraph'
  | 'diagram'
  | 'code'
  | 'callout'
  | 'table'
  | 'checklist';

export interface WordcraftBlock {
  id: string;
  type: WordcraftBlockType;
  content: string;
  level?: 1 | 2 | 3; // heading
  diagramSlug?: string; // diagram embed
  caption?: string; // diagram caption
  language?: string; // code block
  calloutTone?: 'note' | 'decision' | 'warning';
  tableHeaders?: string[];
  tableRows?: string[][];
  checklistItems?: { id: string; text: string; checked: boolean }[];
}

export interface WordcraftDocument {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  status: 'draft' | 'in_review' | 'approved';
  blocks: WordcraftBlock[]; // Mirrors PostgreSQL JSONB content column
  metadata: {
    tags: string[];
    authors: string[];
    revisionNote: string;
  };
  version: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  color: string;
  accountStatus: AccountStatus;
  twoFactorEnabled: boolean;
  totpEnrolledAt: string | null;
  recoveryCodesRemaining: number;
  inviteExpiresAt: string | null;
  inviteExpired: boolean;
  hasPasswordAccount: boolean;
  loginCount: number;
  firstLoginAt: string | null;
  passwordVersion: number;
  createdAt: string;
  lastActiveAt: string;
}

export interface PresenceMember {
  clientId: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  color: string;
  activeTab: string;
  activeResourceId: string | null;
  cursorLine?: number;
  joinedAt: string;
}

export interface ApiTokenRecord {
  id: string;
  name: string;
  prefix: string;
  role: Role;
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AuditEntry {
  id: string;
  actorEmail: string;
  actorRole: Role;
  action: string;
  resourceType: 'diagram' | 'document' | 'rbac' | 'cli' | 'token';
  resourceId: string;
  summary: string;
  timestamp: string;
}

export interface CliExecutionResult {
  ok: boolean;
  command: string;
  exitCode: number;
  output: string;
  data?: unknown;
  durationMs: number;
  timestamp: string;
}

export interface WorkspaceSecurityPolicy {
  require2faForEditors: boolean;
}

export interface WorkspaceState {
  workspaceName: string;
  securityPolicy: WorkspaceSecurityPolicy;
  diagrams: DiagramDocument[];
  documents: WordcraftDocument[];
  users: WorkspaceUser[];
  tokens: ApiTokenRecord[];
  auditLog: AuditEntry[];
}
