import React, { useEffect, useRef, useState } from 'react';
import { Check, Code2, Copy, Play, Terminal, Trash2 } from 'lucide-react';
import type { CliExecutionResult, Role } from '../types/rungum.ts';

interface AgentCliConsoleProps {
  authToken: string | null;
  userRole: Role | null;
  onRefreshWorkspace: () => Promise<void>;
}

interface GoReferenceFile {
  path: string;
  language: string;
  content: string;
}

const PRESET_COMMANDS = [
  { label: 'Validate All Diagrams', cmd: 'runguml workflow run validate-all-diagrams', desc: 'Parse every PlantUML diagram and return JSON diagnostics' },
  { label: 'Sync Architecture Spec', cmd: 'runguml workflow run sync-architecture-spec', desc: 'Audit which workspace diagrams are embedded in the primary doc' },
  { label: 'Release Doc Bundle', cmd: 'runguml workflow run release-doc-bundle', desc: 'Compile release artifact telemetry for all Wordcraft specs' },
  { label: 'Query JSONB (RBAC)', cmd: 'runguml query --collection diagrams --path "metadata.tags=rbac"', desc: 'Query JSONB metadata tags across stored diagrams' },
  { label: 'List Diagrams JSON', cmd: 'runguml diagrams list --json', desc: 'Machine-readable catalog for coding agents' },
  { label: 'Create Agent Diagram', cmd: 'runguml diagrams create --name "Event Worker Flow" --type sequence', desc: 'Requires Editor role — creates and syncs via WebSocket' },
  { label: 'Export Spec Markdown', cmd: 'runguml docs export doc-arch-spec --format md', desc: 'Compile Wordcraft document with embedded PlantUML blocks' },
  { label: 'CLI Help Reference', cmd: 'runguml help', desc: 'Display all supported commands and flags' },
];

export const AgentCliConsole: React.FC<AgentCliConsoleProps> = ({
  authToken,
  userRole,
  onRefreshWorkspace,
}) => {
  const [subTab, setSubTab] = useState<'terminal' | 'go-reference'>('terminal');
  const [input, setInput] = useState('runguml workflow run validate-all-diagrams');
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<CliExecutionResult[]>([]);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [goFiles, setGoFiles] = useState<GoReferenceFile[]>([]);
  const [activeGoFile, setActiveGoFile] = useState<string>('go-backend/main.go');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const outputEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch('/api/go-reference')
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then((data: { files?: GoReferenceFile[] }) => {
        if (data.files && data.files.length > 0) {
          setGoFiles(data.files);
          setActiveGoFile(data.files[0].path);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    outputEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history]);

  const runCommand = async (rawCmd: string) => {
    const trimmed = rawCmd.trim();
    if (!trimmed || running) return;
    setRunning(true);
    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 30)]);
    setHistoryIdx(-1);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/cli/execute', {
        method: 'POST',
        headers,
        body: JSON.stringify({ command: trimmed }),
      });
      const result = (await res.json()) as CliExecutionResult;
      setHistory((prev) => [...prev, result]);
      if (result.ok && /(create|embed|grant)/.test(trimmed)) {
        await onRefreshWorkspace();
      }
    } catch {
      setHistory((prev) => [
        ...prev,
        {
          ok: false,
          command: trimmed,
          exitCode: 1,
          output: 'Failed to reach rungUML CLI endpoint.',
          durationMs: 1,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runCommand(input);
    setInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
      e.preventDefault();
      const nextIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setInput(cmdHistory[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInput(cmdHistory[nextIdx]);
      }
    }
  };

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const selectedGoFile = goFiles.find((f) => f.path === activeGoFile) ?? goFiles[0];
  const curlExample = `curl -X POST ${window.location.origin}/api/cli/execute \\
  -H "Authorization: Bearer $RUNGUML_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"command": "runguml workflow run validate-all-diagrams"}'`;

  return (
    <div className="flex flex-1 min-h-0 h-full overflow-hidden">
      {/* Left Sidebar: Agentic Presets & Recipes */}
      <aside className="w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#0E131D] flex flex-col min-h-0">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Developer CLI &amp; Agents</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Execute deterministic commands and JSON workflows with your active RBAC role ({userRole ?? 'viewer'}).
          </p>
          <div className="flex items-center bg-slate-200/70 dark:bg-slate-800 rounded-md p-0.5 pt-0.5">
            <button
              type="button"
              onClick={() => setSubTab('terminal')}
              className={`flex-1 px-2.5 py-1.5 text-xs rounded transition-colors whitespace-nowrap ${
                subTab === 'terminal'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Interactive CLI
            </button>
            <button
              type="button"
              onClick={() => setSubTab('go-reference')}
              className={`flex-1 px-2.5 py-1.5 text-xs rounded transition-colors whitespace-nowrap ${
                subTab === 'go-reference'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Go + Postgres Ref
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/80">
          {PRESET_COMMANDS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setSubTab('terminal');
                setInput(preset.cmd);
                void runCommand(preset.cmd);
              }}
              className="w-full text-left px-4 py-3 hover:bg-white dark:hover:bg-[#151C2C] transition-colors group"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                  {preset.label}
                </span>
                <Play className="w-3 h-3 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {preset.cmd}
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{preset.desc}</p>
            </button>
          ))}
        </div>
      </aside>

      {/* Main Content */}
      {subTab === 'terminal' ? (
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-[#0B0F17]">
          {/* Terminal Top Bar */}
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#111827] shrink-0">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span className="font-medium text-slate-900 dark:text-slate-100">rungUML Agentic Command Runner</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-500">POST /api/cli/execute</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText('curl', curlExample)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {copiedId === 'curl' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'curl' ? 'Copied curl' : 'Copy Agent curl'}
              </button>
              <button
                type="button"
                onClick={() => setHistory([])}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            </div>
          </div>

          {/* Output Stream */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 font-mono text-xs bg-[#0F172A] text-slate-100">
            {history.length === 0 ? (
              <div className="space-y-3 text-slate-400 max-w-2xl">
                <p className="text-slate-200 font-medium">
                  Ready for structured CLI commands and automated workflows.
                </p>
                <p className="leading-relaxed">
                  Type a command below or select a workflow preset on the left. All commands execute server-side with full RBAC validation and return deterministic JSON or Markdown output suitable for developer scripts and coding agents.
                </p>
                <pre className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 overflow-x-auto">
                  {curlExample}
                </pre>
              </div>
            ) : (
              history.map((item, idx) => (
                <div key={idx} className="rounded-lg border border-slate-800 bg-slate-900/70 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-900 border-b border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-blue-400 select-none">$</span>
                      <span className="text-slate-100 truncate">{item.command}</span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] tabular-nums shrink-0">
                      <span className={item.ok ? 'text-emerald-400' : 'text-red-400'}>
                        exit {item.exitCode}
                      </span>
                      <span className="text-slate-500">{item.durationMs}ms</span>
                      <button
                        type="button"
                        onClick={() => copyText(`out-${idx}`, item.output)}
                        className="text-slate-400 hover:text-white"
                        title="Copy output"
                      >
                        {copiedId === `out-${idx}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <pre className="p-3.5 overflow-x-auto text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {item.output}
                  </pre>
                </div>
              ))
            )}
            <div ref={outputEndRef} />
          </div>

          {/* Command Prompt Input */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 px-4 py-3 border-t border-slate-800 bg-[#0B0F17] shrink-0"
          >
            <span className="font-mono text-sm font-semibold text-blue-400 select-none">runguml $</span>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder='Enter command (e.g. "runguml diagrams list --json" or "runguml help")'
              className="flex-1 bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={running}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {running ? 'Running…' : 'Execute'}
            </button>
          </form>
        </div>
      ) : (
        /* Go Backend + PostgreSQL JSONB Reference Viewer */
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-[#0B0F17]">
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#111827] shrink-0 overflow-x-auto">
            <div className="flex items-center gap-1.5">
              {goFiles.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setActiveGoFile(f.path)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedGoFile?.path === f.path
                      ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 font-medium'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  {f.path.replace('go-backend/', '')}
                </button>
              ))}
            </div>
            {selectedGoFile && (
              <button
                type="button"
                onClick={() => copyText('go-file', selectedGoFile.content)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {copiedId === 'go-file' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'go-file' ? 'Copied' : 'Copy Source'}
              </button>
            )}
          </div>

          <div className="flex-1 overflow-auto p-6 bg-[#0F172A] text-slate-100">
            <div className="max-w-4xl space-y-4">
              <div className="text-xs text-slate-400 leading-relaxed">
                Included Golang core service (`net/http` + `gorilla/websocket` + `pgxpool`), PostgreSQL 16 JSONB migration with GIN indexes, and standalone `runguml-cli` Go binary source for self-hosted deployments.
              </div>
              {selectedGoFile ? (
                <pre className="p-4 rounded-lg border border-slate-800 bg-slate-950 font-mono text-xs leading-relaxed overflow-x-auto text-slate-200">
                  <code>{selectedGoFile.content}</code>
                </pre>
              ) : (
                <div className="text-xs text-slate-500">Loading Go backend reference files…</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
