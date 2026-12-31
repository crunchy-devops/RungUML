import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Code2,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Heading,
  Layers,
  Lock,
  MessageSquareText,
  Plus,
  Table2,
  Trash2,
} from 'lucide-react';
import type { DiagramDocument, Role, WordcraftBlock, WordcraftBlockType, WordcraftDocument } from '../types/rungum.ts';
import { buildDocumentMarkdown, exportDocumentAsPdf, triggerFileDownload } from '../lib/exporters.ts';
import { PlantUmlCanvas } from './PlantUmlCanvas.tsx';

interface WordcraftStudioProps {
  documents: WordcraftDocument[];
  diagrams: DiagramDocument[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  userRole: Role | null;
  onCreateDocument: (title: string, subtitle: string) => Promise<void>;
  onUpdateDocument: (
    id: string,
    patch: Partial<Pick<WordcraftDocument, 'title' | 'subtitle' | 'status' | 'blocks'>>,
  ) => void;
  onDeleteDocument: (id: string) => Promise<void>;
  onJumpToDiagram: (diagramId: string) => void;
  onRequestSignIn: () => void;
}

type ViewMode = 'split' | 'write' | 'preview';

export const WordcraftStudio: React.FC<WordcraftStudioProps> = ({
  documents,
  diagrams,
  selectedId,
  onSelect,
  userRole,
  onCreateDocument,
  onUpdateDocument,
  onDeleteDocument,
  onJumpToDiagram,
  onRequestSignIn,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);

  const canEdit = userRole === 'owner' || userRole === 'editor';
  const canReview = canEdit || userRole === 'reviewer';

  const active = useMemo(
    () => documents.find((d) => d.id === selectedId) ?? documents[0] ?? null,
    [documents, selectedId],
  );

  const diagramBySlug = useMemo(
    () => new Map(diagrams.map((d) => [d.slug, d])),
    [diagrams],
  );

  const toc = useMemo(
    () => (active ? active.blocks.filter((b) => b.type === 'heading') : []),
    [active],
  );

  const wordCount = useMemo(() => {
    if (!active) return 0;
    const text = active.blocks.map((b) => b.content).join(' ').trim();
    return text ? text.split(/\s+/).length : 0;
  }, [active]);

  const handleCreateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await onCreateDocument(newTitle.trim(), newSubtitle.trim());
    setNewTitle('');
    setNewSubtitle('');
    setCreating(false);
  };

  const updateBlocks = (nextBlocks: WordcraftBlock[]) => {
    if (!active || !canEdit) return;
    onUpdateDocument(active.id, { blocks: nextBlocks });
  };

  const addBlock = (type: WordcraftBlockType) => {
    if (!active || !canEdit) return;
    const id = `blk-${Math.random().toString(36).slice(2, 8)}`;
    const base: WordcraftBlock =
      type === 'heading'
        ? { id, type: 'heading', level: 2, content: 'New Section Heading' }
        : type === 'paragraph'
        ? { id, type: 'paragraph', content: 'Write technical context, design rationale, or operational invariants here.' }
        : type === 'diagram'
        ? {
            id,
            type: 'diagram',
            content: '',
            diagramSlug: diagrams[0]?.slug ?? '',
            caption: diagrams[0] ? `Figure — ${diagrams[0].name}` : 'Embedded PlantUML Figure',
          }
        : type === 'code'
        ? { id, type: 'code', language: 'go', content: '// Paste Go, SQL, or CLI snippet' }
        : type === 'callout'
        ? { id, type: 'callout', calloutTone: 'decision', content: 'Document an architectural decision or constraint.' }
        : type === 'table'
        ? {
            id,
            type: 'table',
            content: 'Specification Matrix',
            tableHeaders: ['Component', 'Owner', 'Contract'],
            tableRows: [
              ['API Core', 'Backend', 'REST + WebSocket'],
              ['PostgreSQL', 'Data', 'JSONB + GIN'],
            ],
          }
        : {
            id,
            type: 'checklist',
            content: 'Verification Steps',
            checklistItems: [
              { id: `chk-${Date.now()}`, text: 'Verify diagram syntax and export bundle', checked: false },
            ],
          };

    updateBlocks([...active.blocks, base]);
  };

  const updateBlock = (blockId: string, patch: Partial<WordcraftBlock>) => {
    if (!active || !canEdit) return;
    updateBlocks(active.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)));
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    if (!active || !canEdit) return;
    const target = index + delta;
    if (target < 0 || target >= active.blocks.length) return;
    const copy = [...active.blocks];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    updateBlocks(copy);
  };

  const removeBlock = (blockId: string) => {
    if (!active || !canEdit) return;
    updateBlocks(active.blocks.filter((b) => b.id !== blockId));
  };

  const handleExportMd = () => {
    if (!active) return;
    const md = buildDocumentMarkdown(active, diagrams);
    triggerFileDownload(`${active.slug}.md`, md, 'text/markdown;charset=utf-8');
  };

  const handleExportPdf = async () => {
    if (!active) return;
    setExportingPdf(true);
    try {
      await exportDocumentAsPdf(active, diagrams);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="flex flex-1 min-h-0 h-full overflow-hidden">
      {/* Left Sidebar: Documents & Outline */}
      <aside className="w-64 lg:w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0E131D] flex flex-col min-h-0">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Wordcraft Docs</h2>
          <button
            type="button"
            onClick={() => (canEdit ? setCreating((c) => !c) : onRequestSignIn())}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Doc
          </button>
        </div>

        {creating && (
          <form onSubmit={handleCreateDoc} className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-2">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Document title…"
              autoFocus
              className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={newSubtitle}
              onChange={(e) => setNewSubtitle(e.target.value)}
              placeholder="Brief subtitle…"
              className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreating(false)} className="px-2 py-1 text-xs text-slate-500">
                Cancel
              </button>
              <button type="submit" className="px-3 py-1 text-xs font-medium text-white bg-blue-600 rounded-md">
                Create
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80 overflow-y-auto max-h-64">
          {documents.map((doc) => {
            const selected = active?.id === doc.id;
            const diagCount = doc.blocks.filter((b) => b.type === 'diagram').length;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => onSelect(doc.id)}
                className={`w-full text-left px-3.5 py-3 transition-colors ${
                  selected ? 'bg-white dark:bg-[#151C2C]' : 'hover:bg-slate-100/80 dark:hover:bg-[#111827]/70'
                }`}
              >
                <div className={`text-sm font-medium truncate ${selected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                  {doc.title}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="capitalize">{doc.status.replace('_', ' ')}</span>
                  <span aria-hidden="true">·</span>
                  <span>v{doc.version}</span>
                  <span aria-hidden="true">·</span>
                  <span>{diagCount} fig{diagCount === 1 ? '' : 's'}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Document Outline */}
        <div className="flex-1 min-h-0 overflow-y-auto border-t border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">Document Outline</div>
          {toc.length === 0 ? (
            <p className="text-xs text-slate-400">Add heading blocks to generate an outline.</p>
          ) : (
            <ul className="space-y-1.5">
              {toc.map((h) => (
                <li key={h.id} style={{ paddingLeft: ((h.level ?? 1) - 1) * 10 }}>
                  <a
                    href={`#preview-${h.id}`}
                    className="block text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 truncate"
                  >
                    {h.content}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Main Wordcraft Workspace */}
      {active ? (
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shrink-0">
            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-md p-0.5">
                {(['split', 'write', 'preview'] as ViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setViewMode(mode)}
                    className={`px-2.5 py-1 text-xs rounded capitalize transition-colors whitespace-nowrap shrink-0 ${
                      viewMode === mode
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <span className="hidden sm:inline">{wordCount} words</span>
              <span className="hidden sm:inline" aria-hidden="true">·</span>
              <span className="hidden sm:inline">{active.blocks.length} blocks</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <select
                value={active.status}
                disabled={!canReview}
                onChange={(e) =>
                  onUpdateDocument(active.id, { status: e.target.value as WordcraftDocument['status'] })
                }
                aria-label="Document review status"
                className="px-2.5 py-1.5 text-xs font-medium bg-[#F8F9FA] dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200 disabled:opacity-60"
              >
                <option value="draft">Draft</option>
                <option value="in_review">In Review</option>
                <option value="approved">Approved</option>
              </select>

              <button
                type="button"
                onClick={handleExportMd}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                Export Markdown
              </button>

              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingPdf ? 'Generating PDF…' : 'Export PDF'}
              </button>

              {canEdit && documents.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeleteDocument(active.id)}
                  title="Delete document"
                  className="p-1.5 text-slate-500 hover:text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {!canEdit && (
            <div className="flex items-center justify-between gap-3 px-4 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 shrink-0">
              <span className="inline-flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-slate-500" />
                {userRole === 'reviewer'
                  ? 'Reviewer session: you can update document approval status and export Markdown/PDF.'
                  : 'Read-only view. Sign in as an Editor or Owner to author Wordcraft document blocks.'}
              </span>
              {!userRole && (
                <button type="button" onClick={onRequestSignIn} className="text-blue-600 dark:text-blue-400 font-medium hover:underline">
                  Sign in to edit
                </button>
              )}
            </div>
          )}

          {/* Split / Write / Preview Area */}
          <div
            className={`flex-1 min-h-0 grid ${
              viewMode === 'split' ? 'grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200 dark:divide-slate-800' : 'grid-cols-1'
            }`}
          >
            {/* Block Editor Pane */}
            {viewMode !== 'preview' && (
              <div className="overflow-y-auto p-6 space-y-5 bg-[#F8F9FA] dark:bg-[#0B0F17]">
                <div className="space-y-2 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <input
                    type="text"
                    value={active.title}
                    readOnly={!canEdit}
                    onChange={(e) => onUpdateDocument(active.id, { title: e.target.value })}
                    className="w-full text-2xl font-bold font-display bg-transparent text-slate-900 dark:text-white focus:outline-none"
                    placeholder="Specification Title"
                  />
                  <input
                    type="text"
                    value={active.subtitle}
                    readOnly={!canEdit}
                    onChange={(e) => onUpdateDocument(active.id, { subtitle: e.target.value })}
                    className="w-full text-sm bg-transparent text-slate-600 dark:text-slate-400 focus:outline-none"
                    placeholder="Subtitle or executive summary"
                  />
                </div>

                {/* Structured Blocks */}
                <div className="space-y-4">
                  {active.blocks.map((blk, idx) => (
                    <div
                      key={blk.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium capitalize">{blk.type} block</span>
                        {canEdit && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => moveBlock(idx, -1)}
                              disabled={idx === 0}
                              className="p-1 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                              title="Move up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveBlock(idx, 1)}
                              disabled={idx === active.blocks.length - 1}
                              className="p-1 hover:text-slate-900 dark:hover:text-white disabled:opacity-30"
                              title="Move down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeBlock(blk.id)}
                              className="p-1 hover:text-red-600 dark:hover:text-red-400"
                              title="Remove block"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {blk.type === 'heading' && (
                        <div className="flex items-center gap-2">
                          <select
                            value={blk.level ?? 2}
                            disabled={!canEdit}
                            onChange={(e) => updateBlock(blk.id, { level: Number(e.target.value) as 1 | 2 | 3 })}
                            className="px-2 py-1 text-xs font-mono bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
                          >
                            <option value={1}>H1</option>
                            <option value={2}>H2</option>
                            <option value={3}>H3</option>
                          </select>
                          <input
                            type="text"
                            value={blk.content}
                            readOnly={!canEdit}
                            onChange={(e) => updateBlock(blk.id, { content: e.target.value })}
                            className="flex-1 text-base font-semibold bg-transparent text-slate-900 dark:text-white focus:outline-none"
                          />
                        </div>
                      )}

                      {blk.type === 'paragraph' && (
                        <textarea
                          value={blk.content}
                          readOnly={!canEdit}
                          rows={3}
                          onChange={(e) => updateBlock(blk.id, { content: e.target.value })}
                          className="w-full text-sm leading-relaxed bg-transparent text-slate-800 dark:text-slate-200 focus:outline-none resize-y"
                        />
                      )}

                      {blk.type === 'diagram' && (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={blk.diagramSlug ?? ''}
                              disabled={!canEdit}
                              onChange={(e) => updateBlock(blk.id, { diagramSlug: e.target.value })}
                              className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                            >
                              {diagrams.map((d) => (
                                <option key={d.id} value={d.slug}>
                                  {d.name} ({d.slug})
                                </option>
                              ))}
                            </select>
                            {blk.diagramSlug && diagramBySlug.get(blk.diagramSlug) && (
                              <button
                                type="button"
                                onClick={() => onJumpToDiagram(diagramBySlug.get(blk.diagramSlug!)!.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Edit Diagram
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            value={blk.caption ?? ''}
                            readOnly={!canEdit}
                            onChange={(e) => updateBlock(blk.id, { caption: e.target.value })}
                            placeholder="Figure caption…"
                            className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300"
                          />
                        </div>
                      )}

                      {blk.type === 'code' && (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={blk.language ?? 'go'}
                            readOnly={!canEdit}
                            onChange={(e) => updateBlock(blk.id, { language: e.target.value })}
                            placeholder="Language (go, sql, bash)"
                            className="w-36 px-2 py-1 text-xs font-mono bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
                          />
                          <textarea
                            value={blk.content}
                            readOnly={!canEdit}
                            rows={4}
                            onChange={(e) => updateBlock(blk.id, { content: e.target.value })}
                            className="w-full p-2.5 font-mono text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 focus:outline-none"
                          />
                        </div>
                      )}

                      {blk.type === 'callout' && (
                        <div className="space-y-2">
                          <select
                            value={blk.calloutTone ?? 'note'}
                            disabled={!canEdit}
                            onChange={(e) =>
                              updateBlock(blk.id, { calloutTone: e.target.value as 'note' | 'decision' | 'warning' })
                            }
                            className="px-2 py-1 text-xs bg-[#F8F9FA] dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
                          >
                            <option value="note">Note</option>
                            <option value="decision">Architectural Decision</option>
                            <option value="warning">Operational Warning</option>
                          </select>
                          <textarea
                            value={blk.content}
                            readOnly={!canEdit}
                            rows={2}
                            onChange={(e) => updateBlock(blk.id, { content: e.target.value })}
                            className="w-full text-sm bg-transparent text-slate-800 dark:text-slate-200 focus:outline-none"
                          />
                        </div>
                      )}

                      {blk.type === 'table' && blk.tableHeaders && (
                        <div className="space-y-2 overflow-x-auto">
                          <table className="w-full text-xs border-collapse">
                            <thead>
                              <tr>
                                {blk.tableHeaders.map((h, hIdx) => (
                                  <th key={hIdx} className="border border-slate-200 dark:border-slate-700 p-1.5 text-left bg-slate-50 dark:bg-slate-800/60">
                                    <input
                                      type="text"
                                      value={h}
                                      readOnly={!canEdit}
                                      onChange={(e) => {
                                        const nextHeaders = [...blk.tableHeaders!];
                                        nextHeaders[hIdx] = e.target.value;
                                        updateBlock(blk.id, { tableHeaders: nextHeaders });
                                      }}
                                      className="w-full bg-transparent font-semibold text-slate-800 dark:text-slate-100 focus:outline-none"
                                    />
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(blk.tableRows ?? []).map((row, rIdx) => (
                                <tr key={rIdx}>
                                  {row.map((cell, cIdx) => (
                                    <td key={cIdx} className="border border-slate-200 dark:border-slate-700 p-1.5">
                                      <input
                                        type="text"
                                        value={cell}
                                        readOnly={!canEdit}
                                        onChange={(e) => {
                                          const nextRows = (blk.tableRows ?? []).map((r) => [...r]);
                                          nextRows[rIdx][cIdx] = e.target.value;
                                          updateBlock(blk.id, { tableRows: nextRows });
                                        }}
                                        className="w-full bg-transparent text-slate-700 dark:text-slate-300 focus:outline-none"
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                updateBlock(blk.id, {
                                  tableRows: [...(blk.tableRows ?? []), blk.tableHeaders!.map(() => '')],
                                })
                              }
                              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              + Add row
                            </button>
                          )}
                        </div>
                      )}

                      {blk.type === 'checklist' && (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={blk.content}
                            readOnly={!canEdit}
                            onChange={(e) => updateBlock(blk.id, { content: e.target.value })}
                            className="w-full text-sm font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          {(blk.checklistItems ?? []).map((item, iIdx) => (
                            <div key={item.id} className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={item.checked}
                                disabled={!canEdit}
                                onChange={(e) => {
                                  const next = (blk.checklistItems ?? []).map((it, idx2) =>
                                    idx2 === iIdx ? { ...it, checked: e.target.checked } : it,
                                  );
                                  updateBlock(blk.id, { checklistItems: next });
                                }}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                              />
                              <input
                                type="text"
                                value={item.text}
                                readOnly={!canEdit}
                                onChange={(e) => {
                                  const next = (blk.checklistItems ?? []).map((it, idx2) =>
                                    idx2 === iIdx ? { ...it, text: e.target.value } : it,
                                  );
                                  updateBlock(blk.id, { checklistItems: next });
                                }}
                                className="flex-1 text-xs bg-transparent text-slate-700 dark:text-slate-200 focus:outline-none"
                              />
                            </div>
                          ))}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                updateBlock(blk.id, {
                                  checklistItems: [
                                    ...(blk.checklistItems ?? []),
                                    { id: `chk-${Date.now()}`, text: 'New milestone', checked: false },
                                  ],
                                })
                              }
                              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              + Add item
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Add Block Palette */}
                {canEdit && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-xs text-slate-500 dark:text-slate-400 mb-2">Append block</div>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { type: 'heading' as const, label: 'Heading', icon: Heading },
                        { type: 'paragraph' as const, label: 'Paragraph', icon: FileText },
                        { type: 'diagram' as const, label: 'PlantUML Figure', icon: Layers },
                        { type: 'code' as const, label: 'Code', icon: Code2 },
                        { type: 'callout' as const, label: 'Callout', icon: MessageSquareText },
                        { type: 'table' as const, label: 'Spec Table', icon: Table2 },
                        { type: 'checklist' as const, label: 'Checklist', icon: CheckSquare },
                      ].map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.type}
                            type="button"
                            onClick={() => addBlock(item.type)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-md hover:border-blue-600 dark:hover:border-blue-500 transition-colors whitespace-nowrap shrink-0"
                          >
                            <Icon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Live Editorial Reader Preview Pane */}
            {viewMode !== 'write' && (
              <div className="overflow-y-auto bg-white dark:bg-[#0F172A] p-8 lg:p-10">
                <article className="max-w-3xl mx-auto space-y-6">
                  <header className="pb-6 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="capitalize font-medium text-slate-700 dark:text-slate-300">
                        {active.status.replace('_', ' ')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Version {active.version}</span>
                      <span aria-hidden="true">·</span>
                      <span>Updated {new Date(active.updatedAt).toLocaleDateString()}</span>
                    </div>
                    <h1 className="text-3xl font-bold font-display tracking-tight text-slate-900 dark:text-white text-balance">
                      {active.title}
                    </h1>
                    <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                      {active.subtitle}
                    </p>
                  </header>

                  {active.blocks.map((blk) => {
                    if (blk.type === 'heading') {
                      if (blk.level === 1) {
                        return (
                          <h2
                            key={blk.id}
                            id={`preview-${blk.id}`}
                            className="text-xl font-bold font-display text-slate-900 dark:text-white pt-4"
                          >
                            {blk.content}
                          </h2>
                        );
                      }
                      if (blk.level === 3) {
                        return (
                          <h4
                            key={blk.id}
                            id={`preview-${blk.id}`}
                            className="text-base font-semibold text-slate-900 dark:text-white pt-2"
                          >
                            {blk.content}
                          </h4>
                        );
                      }
                      return (
                        <h3
                          key={blk.id}
                          id={`preview-${blk.id}`}
                          className="text-lg font-semibold font-display text-slate-900 dark:text-white pt-3"
                        >
                          {blk.content}
                        </h3>
                      );
                    }

                    if (blk.type === 'paragraph') {
                      return (
                        <p key={blk.id} className="text-[15px] leading-[1.7] text-slate-700 dark:text-slate-300">
                          {blk.content}
                        </p>
                      );
                    }

                    if (blk.type === 'diagram') {
                      const diag = blk.diagramSlug ? diagramBySlug.get(blk.diagramSlug) : undefined;
                      return (
                        <figure key={blk.id} className="space-y-2.5 py-2">
                          {diag ? (
                            <PlantUmlCanvas
                              source={diag.source}
                              type={diag.type}
                              slug={diag.slug}
                              theme={diag.metadata.theme || 'editorial'}
                              compact
                            />
                          ) : (
                            <div className="p-6 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 text-center">
                              Diagram "{blk.diagramSlug || 'none'}" not found in workspace.
                            </div>
                          )}
                          {blk.caption && (
                            <figcaption className="text-xs text-slate-500 dark:text-slate-400 text-center">
                              {blk.caption}
                            </figcaption>
                          )}
                        </figure>
                      );
                    }

                    if (blk.type === 'callout') {
                      return (
                        <div
                          key={blk.id}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F8F9FA] dark:bg-[#151C2C] p-4 space-y-1"
                        >
                          <div className="text-xs font-semibold text-blue-700 dark:text-blue-400 capitalize">
                            {blk.calloutTone === 'decision'
                              ? 'Architectural Decision'
                              : blk.calloutTone === 'warning'
                              ? 'Operational Warning'
                              : 'Note'}
                          </div>
                          <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{blk.content}</p>
                        </div>
                      );
                    }

                    if (blk.type === 'code') {
                      return (
                        <div key={blk.id} className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                          <div className="px-3.5 py-1.5 text-xs font-mono text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800">
                            {blk.language || 'code'}
                          </div>
                          <pre className="p-4 text-xs font-mono overflow-x-auto bg-white dark:bg-[#0B0F17] text-slate-800 dark:text-slate-200 leading-relaxed">
                            <code>{blk.content}</code>
                          </pre>
                        </div>
                      );
                    }

                    if (blk.type === 'table' && blk.tableHeaders) {
                      return (
                        <div key={blk.id} className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                          <table className="w-full text-sm text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-50 dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800">
                                {blk.tableHeaders.map((h, hIdx) => (
                                  <th key={hIdx} className="px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                              {(blk.tableRows ?? []).map((row, rIdx) => (
                                <tr key={rIdx}>
                                  {row.map((cell, cIdx) => (
                                    <td key={cIdx} className="px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300">
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    }

                    if (blk.type === 'checklist') {
                      return (
                        <div key={blk.id} className="space-y-2">
                          {blk.content && (
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{blk.content}</div>
                          )}
                          <ul className="space-y-1.5">
                            {(blk.checklistItems ?? []).map((it) => (
                              <li key={it.id} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                                <span className="font-mono text-xs mt-0.5 text-blue-600 dark:text-blue-400">
                                  {it.checked ? '[x]' : '[ ]'}
                                </span>
                                <span className={it.checked ? 'line-through text-slate-400 dark:text-slate-500' : ''}>
                                  {it.text}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    }
                    return null;
                  })}
                </article>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
          Create a Wordcraft document to compose living architectural specifications.
        </div>
      )}
    </div>
  );
};
