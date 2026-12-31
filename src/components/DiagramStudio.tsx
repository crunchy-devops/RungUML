import React, { useMemo, useState } from 'react';
import { Check, Copy, FilePlus2, Plus, Search, Trash2 } from 'lucide-react';
import type { DiagramDocument, DiagramType, PresenceMember, WordcraftDocument } from '../types/rungum.ts';
import { parsePlantUML } from '../lib/plantuml/parser.ts';
import type { DiagramTheme } from '../lib/plantuml/renderer.ts';
import { exportDiagramAsPng } from '../lib/exporters.ts';
import { PlantUmlEditor } from './PlantUmlEditor.tsx';
import { PlantUmlCanvas } from './PlantUmlCanvas.tsx';

interface DiagramStudioProps {
  diagrams: DiagramDocument[];
  documents: WordcraftDocument[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  canEdit: boolean;
  presence: PresenceMember[];
  onCreateDiagram: (input: { name: string; type: DiagramType; source: string }) => Promise<void>;
  onUpdateDiagram: (id: string, patch: { name?: string; source?: string; theme?: DiagramTheme }, liveOnly?: boolean) => void;
  onDeleteDiagram: (id: string) => Promise<void>;
  onEmbedInDocument: (docId: string, diagram: DiagramDocument) => Promise<void>;
  onRequestSignIn: () => void;
  onCursorLineChange: (line: number) => void;
}

const TEMPLATES: Record<DiagramType, string> = {
  sequence: `@startuml
title API Request Sequence
autonumber
actor "Client" as C
participant "Go Gateway" as GW
database "PostgreSQL JSONB" as DB
C -> GW : POST /api/v1/resource
GW -> DB : INSERT INTO records (payload)
DB --> GW : 201 Created
GW --> C : JSON response
@enduml`,
  class: `@startuml
title Domain Entity Model
class "Workspace" as WS {
  + id : uuid
  + slug : text
  + settings : jsonb
}
class "Specification" as Spec {
  + id : uuid
  + title : text
  + blocks : jsonb
  + publish()
}
WS "1" *-- "*" Spec : owns
@enduml`,
  component: `@startuml
title Microservice Topology
component "React Studio" as Web <<SPA>>
component "Golang Core" as API <<Service>>
queue "Event Bus" as Bus <<WebSocket>>
database "PostgreSQL 16" as PG <<JSONB>>
Web --> API : HTTPS
API --> PG : pgxpool
API --> Bus : Publish delta
@enduml`,
  activity: `@startuml
title Release Validation Flow
start
:Parse PlantUML Source;
if (Syntax Valid?) then (yes)
  :Render Vector SVG;
  :Publish Wordcraft Bundle;
else (no)
  :Emit Line Diagnostics;
endif
stop
@enduml`,
  state: `@startuml
title Specification Lifecycle
[*] --> Draft
Draft --> InReview : Submit PR
InReview --> Approved : Reviewer sign-off
InReview --> Draft : Request revisions
Approved --> [*]
@enduml`,
  mindmap: `@startmindmap
* rungUML Platform
** PlantUML Engine
*** Sequence & Class
*** Component & Activity
** Wordcraft Docs
*** Live Diagram Embeds
*** PDF & Markdown Export
** Developer CLI
*** Agentic Workflows
*** JSONB Queries
@endmindmap`,
};

const DIAGRAM_TYPES: { id: 'all' | DiagramType; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'sequence', label: 'Sequence' },
  { id: 'class', label: 'Class' },
  { id: 'component', label: 'Component' },
  { id: 'activity', label: 'Activity' },
  { id: 'state', label: 'State' },
  { id: 'mindmap', label: 'MindMap' },
];

export const DiagramStudio: React.FC<DiagramStudioProps> = ({
  diagrams,
  documents,
  selectedId,
  onSelect,
  canEdit,
  presence,
  onCreateDiagram,
  onUpdateDiagram,
  onDeleteDiagram,
  onEmbedInDocument,
  onRequestSignIn,
  onCursorLineChange,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | DiagramType>('all');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<DiagramType>('sequence');
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [embedMenuOpen, setEmbedMenuOpen] = useState(false);
  const [embedFeedback, setEmbedFeedback] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return diagrams.filter((d) => {
      if (typeFilter !== 'all' && d.type !== typeFilter) return false;
      if (!q) return true;
      return d.name.toLowerCase().includes(q) || d.slug.toLowerCase().includes(q) || d.metadata.tags.some((t) => t.toLowerCase().includes(q));
    });
  }, [diagrams, search, typeFilter]);

  const active = useMemo(
    () => diagrams.find((d) => d.id === selectedId) ?? diagrams[0] ?? null,
    [diagrams, selectedId],
  );

  const parsed = useMemo(
    () => (active ? parsePlantUML(active.source, active.type) : null),
    [active],
  );

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    await onCreateDiagram({
      name: newName.trim(),
      type: newType,
      source: TEMPLATES[newType].replace(/title .+/, `title ${newName.trim()}`),
    });
    setNewName('');
    setCreating(false);
  };

  const handleCopyEmbedToken = async () => {
    if (!active) return;
    await navigator.clipboard.writeText(`{{diagram:${active.slug}}}`);
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 1800);
  };

  const handleEmbedSelect = async (docId: string) => {
    if (!active) return;
    setEmbedMenuOpen(false);
    await onEmbedInDocument(docId, active);
    setEmbedFeedback('Embedded into Wordcraft document');
    setTimeout(() => setEmbedFeedback(null), 2600);
  };

  return (
    <div className="flex flex-1 min-h-0 h-full overflow-hidden">
      {/* Left Sidebar: Diagram Catalog */}
      <aside className="w-64 lg:w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0E131D] flex flex-col min-h-0">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Diagrams</h2>
            <button
              type="button"
              onClick={() => (canEdit ? setCreating((v) => !v) : onRequestSignIn())}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter diagrams…"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {DIAGRAM_TYPES.map((dt) => (
              <button
                key={dt.id}
                type="button"
                onClick={() => setTypeFilter(dt.id)}
                className={`px-2 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === dt.id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {dt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Inline New Diagram Form */}
        {creating && (
          <form onSubmit={handleCreateSubmit} className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2.5">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Diagram name…"
              autoFocus
              className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as DiagramType)}
              className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="sequence">Sequence Diagram</option>
              <option value="class">Class / ER Diagram</option>
              <option value="component">Component Diagram</option>
              <option value="activity">Activity Flowchart</option>
              <option value="state">State Machine</option>
              <option value="mindmap">MindMap</option>
            </select>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
              >
                Create
              </button>
            </div>
          </form>
        )}

        {/* Diagram List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No diagrams match this filter.</div>
          ) : (
            filtered.map((d) => {
              const isSelected = active?.id === d.id;
              const activeHere = presence.filter((p) => p.activeResourceId === d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onSelect(d.id)}
                  className={`w-full text-left px-3.5 py-3 transition-colors ${
                    isSelected
                      ? 'bg-white dark:bg-[#151C2C]'
                      : 'hover:bg-slate-100/80 dark:hover:bg-[#111827]/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-sm font-medium truncate ${
                        isSelected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {d.name}
                    </span>
                    {activeHere.length > 0 && (
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                        {activeHere.length} live
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="capitalize">{d.type}</span>
                    <span aria-hidden="true">·</span>
                    <span>v{d.version}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono truncate">{d.slug}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Editor + Live Preview Split */}
      {active ? (
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Diagram Action Toolbar */}
          <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <input
                type="text"
                value={active.name}
                readOnly={!canEdit}
                onChange={(e) => onUpdateDiagram(active.id, { name: e.target.value })}
                aria-label="Diagram name"
                className="text-base font-semibold font-display bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600 rounded px-1 -ml-1 min-w-[180px] truncate"
              />
              <span className="hidden xl:inline text-xs text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
                v{active.version} · updated by {active.updatedBy}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 relative">
              {embedFeedback && (
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                  {embedFeedback}
                </span>
              )}

              <button
                type="button"
                onClick={handleCopyEmbedToken}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                title="Copy Wordcraft embed tag"
              >
                {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSlug ? 'Copied slug' : active.slug}
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => (canEdit ? setEmbedMenuOpen((o) => !o) : onRequestSignIn())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Embed in Doc
                </button>
                {embedMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-lg py-1 z-30">
                    <div className="px-3 py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                      Insert live figure into Wordcraft doc
                    </div>
                    {documents.map((doc) => (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => handleEmbedSelect(doc.id)}
                        className="w-full text-left px-3 py-2 text-xs text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 truncate"
                      >
                        {doc.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {canEdit && diagrams.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeleteDiagram(active.id)}
                  title="Delete diagram"
                  className="p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* 50/50 Editor & Real-Time Preview Split */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
            <PlantUmlEditor
              value={active.source}
              onChange={(next) => onUpdateDiagram(active.id, { source: next }, true)}
              diagnostics={parsed?.diagnostics ?? []}
              readOnly={!canEdit}
              onRequestSignIn={onRequestSignIn}
              onCursorLineChange={onCursorLineChange}
            />
            <PlantUmlCanvas
              source={active.source}
              type={active.type}
              slug={active.slug}
              theme={active.metadata.theme || 'editorial'}
              onThemeChange={(theme) => canEdit && onUpdateDiagram(active.id, { theme })}
              onExportPng={() => exportDiagramAsPng(active)}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
          Create your first PlantUML diagram to start authoring.
        </div>
      )}
    </div>
  );
};
