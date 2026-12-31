import React, { useMemo, useRef } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Lock } from 'lucide-react';
import type { ParseDiagnostic } from '../lib/plantuml/parser.ts';
import { tokenizePlantUmlLine, tokenClassName } from '../lib/plantuml/highlighter.ts';

interface PlantUmlEditorProps {
  value: string;
  onChange: (next: string) => void;
  diagnostics: ParseDiagnostic[];
  readOnly: boolean;
  onRequestSignIn: () => void;
  onCursorLineChange?: (line: number) => void;
}

const SNIPPETS = [
  { label: 'Participant', text: '\nparticipant "Service" as Svc' },
  { label: 'Arrow', text: '\nClient -> Svc : Request payload' },
  { label: 'Alt / Else', text: '\nalt Success\n  Svc --> Client : 200 OK\nelse Error\n  Svc --> Client : 400 Bad Request\nend' },
  { label: 'Class', text: '\nclass "Record" as Rec {\n  + id : uuid\n  + data : jsonb\n}' },
  { label: 'Note', text: '\nnote right of Svc : Persisted in PostgreSQL JSONB' },
];

export const PlantUmlEditor: React.FC<PlantUmlEditorProps> = ({
  value,
  onChange,
  diagnostics,
  readOnly,
  onRequestSignIn,
  onCursorLineChange,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLDivElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lines = useMemo(() => value.split('\n'), [value]);
  const diagByLine = useMemo(() => {
    const map = new Map<number, ParseDiagnostic>();
    diagnostics.forEach((d) => {
      if (!map.has(d.line) || d.severity === 'error') {
        map.set(d.line, d);
      }
    });
    return map;
  }, [diagnostics]);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 2;
      });
    }
  };

  const handleSelect = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    if (!onCursorLineChange) return;
    const pos = e.currentTarget.selectionStart;
    const line = value.slice(0, pos).split('\n').length;
    onCursorLineChange(line);
  };

  const insertSnippet = (snippet: string) => {
    if (readOnly) return;
    const ta = textareaRef.current;
    if (!ta) {
      onChange(value + snippet);
      return;
    }
    const endIdx = value.lastIndexOf('@enduml');
    if (endIdx > 0) {
      const next = `${value.slice(0, endIdx).trimEnd()}${snippet}\n@enduml`;
      onChange(next);
    } else {
      const pos = ta.selectionStart ?? value.length;
      onChange(`${value.slice(0, pos)}${snippet}${value.slice(pos)}`);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#0B0F17]">
      {/* Quick Snippet Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#111827] shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1 whitespace-nowrap">Insert</span>
          {SNIPPETS.map((s) => (
            <button
              key={s.label}
              type="button"
              disabled={readOnly}
              onClick={() => insertSnippet(s.text)}
              className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-white dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {errorCount === 0 && warningCount === 0 ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Valid syntax
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 whitespace-nowrap tabular-nums">
              {errorCount > 0 && (
                <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errorCount} error{errorCount > 1 ? 's' : ''}
                </span>
              )}
              {warningCount > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {warningCount} warning{warningCount > 1 ? 's' : ''}
                </span>
              )}
            </span>
          )}
        </div>
      </div>

      {/* Read-only banner if viewer/signed out */}
      {readOnly && (
        <div className="flex items-center justify-between gap-3 px-4 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 shrink-0">
          <span className="inline-flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-slate-500" />
            Read-only mode. Sign in with an Editor or Owner role to edit diagrams collaboratively.
          </span>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="text-blue-600 dark:text-blue-400 font-medium hover:underline whitespace-nowrap shrink-0"
          >
            Sign in to edit
          </button>
        </div>
      )}

      {/* Synchronized Highlighted Code Editor */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden font-mono text-[13px] leading-[1.6]">
        {/* Line Numbers Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="w-12 shrink-0 overflow-hidden bg-[#F8F9FA] dark:bg-[#0F141F] border-r border-slate-200 dark:border-slate-800 py-3 text-right pr-3 select-none text-slate-400 dark:text-slate-500 tabular-nums"
        >
          {lines.map((_, idx) => {
            const lineNo = idx + 1;
            const diag = diagByLine.get(lineNo);
            return (
              <div
                key={lineNo}
                className={
                  diag?.severity === 'error'
                    ? 'text-red-600 dark:text-red-400 font-semibold'
                    : diag?.severity === 'warning'
                    ? 'text-amber-600 dark:text-amber-400 font-medium'
                    : ''
                }
              >
                {lineNo}
              </div>
            );
          })}
        </div>

        {/* Highlight Layer + Interactive Textarea */}
        <div className="flex-1 relative min-w-0 overflow-hidden">
          <div
            ref={preRef}
            aria-hidden="true"
            className="absolute inset-0 p-3 overflow-hidden whitespace-pre pointer-events-none"
          >
            {lines.map((line, idx) => {
              const lineNo = idx + 1;
              const diag = diagByLine.get(lineNo);
              const tokens = tokenizePlantUmlLine(line);
              return (
                <div
                  key={idx}
                  className={`min-h-[1.6em] ${
                    diag?.severity === 'error'
                      ? 'bg-red-500/10'
                      : diag?.severity === 'warning'
                      ? 'bg-amber-500/10'
                      : ''
                  }`}
                >
                  {tokens.map((tok, tIdx) => (
                    <span key={tIdx} className={tokenClassName(tok.kind)}>
                      {tok.text}
                    </span>
                  ))}
                  {line.length === 0 ? ' ' : null}
                </div>
              );
            })}
          </div>

          <textarea
            ref={textareaRef}
            value={value}
            readOnly={readOnly}
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
            onKeyDown={handleKeyDown}
            onClick={handleSelect}
            onKeyUp={handleSelect}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label="PlantUML diagram source editor"
            className="absolute inset-0 w-full h-full p-3 bg-transparent text-transparent caret-blue-600 dark:caret-blue-400 resize-none outline-none whitespace-pre overflow-auto font-mono text-[13px] leading-[1.6]"
          />
        </div>
      </div>

      {/* Diagnostics Tray */}
      {diagnostics.length > 0 && (
        <div className="max-h-28 overflow-y-auto border-t border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#111827] px-3 py-2 space-y-1 shrink-0">
          {diagnostics.map((d, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              {d.severity === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">Ln {d.line}</span>
              <span className="text-slate-700 dark:text-slate-300 truncate">{d.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
