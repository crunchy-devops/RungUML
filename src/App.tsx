import { useCallback, useEffect, useRef, useState } from 'react';
import { LogOut, Users } from 'lucide-react';
import type {
  DiagramDocument,
  DiagramType,
  PresenceMember,
  Role,
  WordcraftDocument,
  WorkspaceState,
} from './types/rungum.ts';
import type { DiagramTheme } from './lib/plantuml/renderer.ts';
import { exportDocumentAsPdf } from './lib/exporters.ts';
import { DiagramStudio } from './components/DiagramStudio.tsx';
import { WordcraftStudio } from './components/WordcraftStudio.tsx';
import { AgentCliConsole } from './components/AgentCliConsole.tsx';
import { AccessStoragePanel } from './components/AccessStoragePanel.tsx';
import { AuthModal, type AuthenticatedUser } from './components/AuthModal.tsx';

type NavTab = 'diagrams' | 'documents' | 'cli' | 'access';
type ScreenTheme = 'white' | 'warm' | 'dark';

const SCREEN_THEME_STORAGE_KEY = 'runguml-screen-theme';

function loadInitialScreenTheme(): ScreenTheme {
  try {
    const saved = window.localStorage.getItem(SCREEN_THEME_STORAGE_KEY);
    if (saved === 'white' || saved === 'warm' || saved === 'dark') {
      return saved;
    }
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return 'white';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('diagrams');
  const [screenTheme, setScreenTheme] = useState<ScreenTheme>(loadInitialScreenTheme);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<WorkspaceState>({
    workspaceName: 'rungUML Workspace',
    securityPolicy: { require2faForEditors: false },
    diagrams: [],
    documents: [],
    users: [],
    tokens: [],
    auditLog: [],
  });
  const [ownerClaimed, setOwnerClaimed] = useState<boolean>(false);
  const [presence, setPresence] = useState<PresenceMember[]>([]);
  const [selectedDiagramId, setSelectedDiagramId] = useState<string | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

  // Session Bearer token lives strictly in React memory (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [pendingActivation, setPendingActivation] = useState<{ email: string; code: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Auto-detect ?activate=XXXX-XXXX-XXXX&email=... invite links and immediately scrub URL query params
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const activateCode = params.get('activate')?.trim();
    const activateEmail = params.get('email')?.trim() ?? '';
    if (activateCode) {
      setPendingActivation({ email: activateEmail, code: activateCode });
      setAuthModalOpen(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Sync screen color theme classes (.warm / .dark) on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', screenTheme === 'dark');
    root.classList.toggle('warm', screenTheme === 'warm');
    try {
      window.localStorage.setItem(SCREEN_THEME_STORAGE_KEY, screenTheme);
    } catch {
      // Ignore storage access errors in restricted iframes
    }
  }, [screenTheme]);

  const fetchWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace');
      if (!res.ok) throw new Error('Failed to load workspace');
      const data = (await res.json()) as WorkspaceState & {
        ownerClaimed?: boolean;
        presence?: PresenceMember[];
      };
      setWorkspace({
        workspaceName: data.workspaceName,
        securityPolicy: data.securityPolicy ?? { require2faForEditors: false },
        diagrams: data.diagrams,
        documents: data.documents,
        users: data.users,
        tokens: data.tokens,
        auditLog: data.auditLog,
      });
      setOwnerClaimed(Boolean(data.ownerClaimed));
      if (Array.isArray(data.presence)) setPresence(data.presence);
      setSelectedDiagramId((prev) => prev ?? data.diagrams[0]?.id ?? null);
      setSelectedDocId((prev) => prev ?? data.documents[0]?.id ?? null);
      setErrorBanner(null);
    } catch {
      setErrorBanner('Unable to synchronize workspace data from server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchWorkspace();
  }, [fetchWorkspace]);

  // Real-time WebSocket connection with automatic reconnection & idempotent handlers
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (authToken) {
          socket.send(JSON.stringify({ type: 'auth', payload: { token: authToken } }));
        }
        socket.send(
          JSON.stringify({
            type: 'presence:update',
            payload: { activeTab, activeResourceId: activeTab === 'diagrams' ? selectedDiagramId : selectedDocId },
          }),
        );
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as { type: string; payload: unknown };
          if (msg.type === 'init') {
            const p = msg.payload as { workspace: WorkspaceState; presence: PresenceMember[] };
            setWorkspace(p.workspace);
            setPresence(p.presence);
          } else if (msg.type === 'presence:sync') {
            setPresence(msg.payload as PresenceMember[]);
          } else if (msg.type === 'diagram:created') {
            const created = msg.payload as DiagramDocument;
            setWorkspace((prev) =>
              prev.diagrams.some((d) => d.id === created.id)
                ? prev
                : { ...prev, diagrams: [created, ...prev.diagrams] },
            );
          } else if (msg.type === 'diagram:updated') {
            const updated = msg.payload as DiagramDocument;
            setWorkspace((prev) => ({
              ...prev,
              diagrams: prev.diagrams.map((d) => (d.id === updated.id ? updated : d)),
            }));
          } else if (msg.type === 'diagram:deleted') {
            const { id } = msg.payload as { id: string };
            setWorkspace((prev) => ({
              ...prev,
              diagrams: prev.diagrams.filter((d) => d.id !== id),
            }));
          } else if (msg.type === 'document:created') {
            const created = msg.payload as WordcraftDocument;
            setWorkspace((prev) =>
              prev.documents.some((d) => d.id === created.id)
                ? prev
                : { ...prev, documents: [created, ...prev.documents] },
            );
          } else if (msg.type === 'document:updated') {
            const updated = msg.payload as WordcraftDocument;
            setWorkspace((prev) => ({
              ...prev,
              documents: prev.documents.map((d) => (d.id === updated.id ? updated : d)),
            }));
          } else if (msg.type === 'document:deleted') {
            const { id } = msg.payload as { id: string };
            setWorkspace((prev) => ({
              ...prev,
              documents: prev.documents.filter((d) => d.id !== id),
            }));
          } else if (msg.type === 'rbac:updated') {
            void fetchWorkspace();
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      socket.onclose = () => {
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
    // Re-authenticate socket in separate effect when token changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push auth & presence updates over live WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && authToken) {
      ws.send(JSON.stringify({ type: 'auth', payload: { token: authToken } }));
    }
  }, [authToken]);

  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'presence:update',
          payload: {
            activeTab,
            activeResourceId: activeTab === 'diagrams' ? selectedDiagramId : activeTab === 'documents' ? selectedDocId : null,
          },
        }),
      );
    }
  }, [activeTab, selectedDiagramId, selectedDocId]);

  const requires2faEnrollment =
    Boolean(workspace.securityPolicy.require2faForEditors) &&
    Boolean(currentUser) &&
    (currentUser?.role === 'owner' || currentUser?.role === 'editor') &&
    !currentUser?.twoFactorEnabled;

  const canEdit =
    (currentUser?.role === 'owner' || currentUser?.role === 'editor') && !requires2faEnrollment;

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }, [authToken]);

  const handleCreateDiagram = async (input: { name: string; type: DiagramType; source: string }) => {
    if (!authToken) {
      setAuthModalOpen(true);
      return;
    }
    const res = await fetch('/api/diagrams', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as { diagram?: DiagramDocument; error?: string };
    if (!res.ok || !body.diagram) {
      setErrorBanner(body.error || 'Unable to create diagram.');
      return;
    }
    setWorkspace((prev) =>
      prev.diagrams.some((d) => d.id === body.diagram!.id)
        ? prev
        : { ...prev, diagrams: [body.diagram!, ...prev.diagrams] },
    );
    setSelectedDiagramId(body.diagram.id);
  };

  const handleUpdateDiagram = (
    id: string,
    patch: { name?: string; source?: string; theme?: DiagramTheme },
    liveOnly = false,
  ) => {
    if (!canEdit || !authToken) return;
    setWorkspace((prev) => ({
      ...prev,
      diagrams: prev.diagrams.map((d) =>
        d.id === id
          ? {
              ...d,
              name: patch.name ?? d.name,
              source: patch.source ?? d.source,
              metadata: patch.theme ? { ...d.metadata, theme: patch.theme } : d.metadata,
            }
          : d,
      ),
    }));

    if (liveOnly && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'diagram:patch',
          payload: { id, source: patch.source, name: patch.name },
        }),
      );
      return;
    }

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      const target = workspace.diagrams.find((d) => d.id === id);
      const res = await fetch(`/api/diagrams/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          name: patch.name,
          source: patch.source,
          metadata: patch.theme && target ? { ...target.metadata, theme: patch.theme } : undefined,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorBanner(body.error || 'Failed to save diagram changes.');
      }
    }, 350);
  };

  const handleDeleteDiagram = async (id: string) => {
    if (!authToken) return;
    const res = await fetch(`/api/diagrams/${id}`, { method: 'DELETE', headers: authHeaders() });
    if (res.ok) {
      setWorkspace((prev) => {
        const remaining = prev.diagrams.filter((d) => d.id !== id);
        if (selectedDiagramId === id) setSelectedDiagramId(remaining[0]?.id ?? null);
        return { ...prev, diagrams: remaining };
      });
    }
  };

  const handleCreateDocument = async (title: string, subtitle: string) => {
    if (!authToken) {
      setAuthModalOpen(true);
      return;
    }
    const res = await fetch('/api/documents', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ title, subtitle }),
    });
    const body = (await res.json().catch(() => ({}))) as { document?: WordcraftDocument; error?: string };
    if (!res.ok || !body.document) {
      setErrorBanner(body.error || 'Failed to create Wordcraft document.');
      return;
    }
    setWorkspace((prev) =>
      prev.documents.some((d) => d.id === body.document!.id)
        ? prev
        : { ...prev, documents: [body.document!, ...prev.documents] },
    );
    setSelectedDocId(body.document.id);
  };

  const handleUpdateDocument = (
    id: string,
    patch: Partial<Pick<WordcraftDocument, 'title' | 'subtitle' | 'status' | 'blocks'>>,
  ) => {
    if (!authToken) return;
    setWorkspace((prev) => ({
      ...prev,
      documents: prev.documents.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    }));

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      const res = await fetch(`/api/documents/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorBanner(body.error || 'Unable to save document changes.');
      }
    }, 300);
  };

  const handleDeleteDocument = async (id: string) => {
    if (!authToken) return;
    const res = await fetch(`/api/documents/${id}`, { method: 'DELETE', headers: authHeaders() });
    if (res.ok) {
      setWorkspace((prev) => {
        const remaining = prev.documents.filter((d) => d.id !== id);
        if (selectedDocId === id) setSelectedDocId(remaining[0]?.id ?? null);
        return { ...prev, documents: remaining };
      });
    }
  };

  const handleEmbedInDocument = async (docId: string, diagram: DiagramDocument) => {
    const doc = workspace.documents.find((d) => d.id === docId);
    if (!doc || !authToken) return;
    const nextBlocks = [
      ...doc.blocks,
      {
        id: `blk-${Math.random().toString(36).slice(2, 8)}`,
        type: 'diagram' as const,
        content: '',
        diagramSlug: diagram.slug,
        caption: `Figure — ${diagram.name}`,
      },
    ];
    handleUpdateDocument(docId, { blocks: nextBlocks });
  };

  const handleCursorLineChange = (line: number) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'presence:update', payload: { cursorLine: line } }));
    }
  };

  const handlePrimaryHeaderAction = () => {
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }
    const doc = workspace.documents.find((d) => d.id === selectedDocId) ?? workspace.documents[0];
    if (doc) {
      void exportDocumentAsPdf(doc, workspace.diagrams);
    }
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setCurrentUser(null);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#F8F9FA] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 flex items-center justify-between gap-8 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
        {/* Zone 1: Single-line Wordmark */}
        <a
          href="#diagrams"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('diagrams');
          }}
          className="text-lg font-bold font-display tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          rungUML
        </a>

        {/* Zone 2: 4 Single-line Navigation Links */}
        <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
          {[
            { id: 'diagrams' as const, label: 'Diagrams' },
            { id: 'documents' as const, label: 'Wordcraft Docs' },
            { id: 'cli' as const, label: 'CLI & Agents' },
            { id: 'access' as const, label: 'Access & Storage' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-4 -my-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'border-blue-600 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: 1 Primary CTA Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={handlePrimaryHeaderAction}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {currentUser ? 'Export PDF' : 'Sign In'}
          </button>
        </div>
      </header>

      {/* Workspace Sub-Toolbar: Context, Presence, Theme & Active Session */}
      <div className="h-10 shrink-0 flex items-center justify-between gap-4 px-6 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#111827] text-xs">
        <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 min-w-0 truncate">
          <span>Workspace</span>
          <span aria-hidden="true">/</span>
          <span className="text-slate-800 dark:text-slate-200 font-medium capitalize">
            {activeTab === 'diagrams'
              ? 'Diagram Studio'
              : activeTab === 'documents'
              ? 'Wordcraft Composer'
              : activeTab === 'cli'
              ? 'Developer CLI'
              : 'RBAC & JSONB Store'}
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('access')}
            className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap tabular-nums"
          >
            <Users className="w-3.5 h-3.5" />
            <span>{presence.length} live</span>
          </button>

          <div
            role="radiogroup"
            aria-label="Screen color theme"
            className="inline-flex items-center p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800/90 shrink-0"
          >
            {[
              { id: 'white' as const, label: 'White', swatchClass: 'bg-[#FFFFFF] border-slate-300' },
              { id: 'warm' as const, label: 'Yellowish', swatchClass: 'bg-[#F5E7B8] border-amber-400/80' },
              { id: 'dark' as const, label: 'Dark', swatchClass: 'bg-[#0F172A] border-slate-500' },
            ].map((opt) => {
              const selected = screenTheme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setScreenTheme(opt.id)}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selected
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-2.5 h-2.5 rounded-full border shrink-0 ${opt.swatchClass}`}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {currentUser ? (
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-700">
              <span className="text-slate-800 dark:text-slate-100 font-medium whitespace-nowrap">
                {currentUser.name}
              </span>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className="text-slate-500 dark:text-slate-400 capitalize whitespace-nowrap">
                {currentUser.role}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                title="Sign out"
                className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="pl-2 border-l border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 font-medium hover:underline whitespace-nowrap"
            >
              Join collaborative session
            </button>
          )}
        </div>
      </div>

      {/* Workspace 2FA Enrollment Notice */}
      {requires2faEnrollment && (
        <div className="flex items-center justify-between px-6 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 shrink-0">
          <span>
            Workspace security policy requires Two-Factor Authentication (2FA) before editing diagrams or Wordcraft documents.
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('access')}
            className="font-medium underline whitespace-nowrap shrink-0 ml-4"
          >
            Enroll 2FA now
          </button>
        </div>
      )}

      {/* Inline Error Banner */}
      {errorBanner && (
        <div className="flex items-center justify-between px-6 py-2 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 shrink-0">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="font-medium underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Workspace Viewport */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        {loading ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            Loading rungUML workspace…
          </div>
        ) : activeTab === 'diagrams' ? (
          <DiagramStudio
            diagrams={workspace.diagrams}
            documents={workspace.documents}
            selectedId={selectedDiagramId}
            onSelect={setSelectedDiagramId}
            canEdit={canEdit}
            presence={presence}
            onCreateDiagram={handleCreateDiagram}
            onUpdateDiagram={handleUpdateDiagram}
            onDeleteDiagram={handleDeleteDiagram}
            onEmbedInDocument={handleEmbedInDocument}
            onRequestSignIn={() => setAuthModalOpen(true)}
            onCursorLineChange={handleCursorLineChange}
          />
        ) : activeTab === 'documents' ? (
          <WordcraftStudio
            documents={workspace.documents}
            diagrams={workspace.diagrams}
            selectedId={selectedDocId}
            onSelect={setSelectedDocId}
            userRole={currentUser?.role ?? null}
            onCreateDocument={handleCreateDocument}
            onUpdateDocument={handleUpdateDocument}
            onDeleteDocument={handleDeleteDocument}
            onJumpToDiagram={(diagId) => {
              setSelectedDiagramId(diagId);
              setActiveTab('diagrams');
            }}
            onRequestSignIn={() => setAuthModalOpen(true)}
          />
        ) : activeTab === 'cli' ? (
          <AgentCliConsole
            authToken={authToken}
            userRole={currentUser?.role ?? null}
            onRefreshWorkspace={fetchWorkspace}
          />
        ) : (
          <AccessStoragePanel
            currentUser={currentUser}
            authToken={authToken}
            securityPolicy={workspace.securityPolicy}
            users={workspace.users}
            presence={presence}
            tokens={workspace.tokens}
            auditLog={workspace.auditLog}
            diagrams={workspace.diagrams}
            documents={workspace.documents}
            onRefreshWorkspace={fetchWorkspace}
            onCurrentUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
            onTokenUpdated={(nextToken, updatedUser) => {
              setAuthToken(nextToken);
              setCurrentUser(updatedUser);
              void fetchWorkspace();
            }}
            onRequestSignIn={() => setAuthModalOpen(true)}
          />
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        ownerClaimed={ownerClaimed}
        require2faForEditors={workspace.securityPolicy.require2faForEditors}
        initialActivation={pendingActivation}
        onConsumeInitialActivation={() => setPendingActivation(null)}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token, user) => {
          setAuthToken(token);
          setCurrentUser(user);
          void fetchWorkspace();
        }}
      />
    </div>
  );
}
