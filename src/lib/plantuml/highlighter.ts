export type TokenKind =
  | 'directive'
  | 'keyword'
  | 'arrow'
  | 'string'
  | 'comment'
  | 'stereotype'
  | 'color'
  | 'label'
  | 'plain';

export interface HighlightToken {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set([
  'participant', 'actor', 'database', 'boundary', 'control', 'entity', 'queue',
  'class', 'interface', 'abstract', 'enum', 'package', 'namespace',
  'component', 'node', 'cloud', 'storage', 'usecase', 'rectangle', 'frame',
  'state', 'partition', 'start', 'stop', 'end', 'if', 'then', 'else', 'endif',
  'while', 'endwhile', 'fork', 'again', 'alt', 'opt', 'loop', 'par', 'group',
  'critical', 'note', 'left', 'right', 'over', 'of', 'as', 'activate',
  'deactivate', 'title', 'autonumber', 'skinparam', 'hide', 'show', 'to', 'direction',
]);

export function tokenizePlantUmlLine(line: string): HighlightToken[] {
  const trimmed = line.trim();
  if (trimmed.startsWith("'")) {
    return [{ kind: 'comment', text: line }];
  }
  if (/^\s*@(startuml|enduml|startmindmap|endmindmap)\b/i.test(line)) {
    return [{ kind: 'directive', text: line }];
  }

  const tokens: HighlightToken[] = [];
  const regex = /("[^"]*"|<<[^>]+>>|#[0-9a-fA-F]{3,6}|<\|--|--\|>|\*--|o--|\|\|--o\{|\}o--\|\||\|\|--\|\||-->>|->>|-->|->|<--|<-|\.\.>|\.\.\|>|==.*?==|\[[^\]]+\]|\b[A-Za-z_][A-Za-z0-9_]*\b|:\s*.*$)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: line.slice(lastIndex, match.index) });
    }
    const val = match[0];
    if (val.startsWith('"')) {
      tokens.push({ kind: 'string', text: val });
    } else if (val.startsWith('<<')) {
      tokens.push({ kind: 'stereotype', text: val });
    } else if (val.startsWith('#')) {
      tokens.push({ kind: 'color', text: val });
    } else if (val.startsWith(':')) {
      tokens.push({ kind: 'label', text: val });
    } else if (val.startsWith('==')) {
      tokens.push({ kind: 'directive', text: val });
    } else if (val.startsWith('[')) {
      tokens.push({ kind: 'string', text: val });
    } else if (/^[-.<*o|>]/.test(val)) {
      tokens.push({ kind: 'arrow', text: val });
    } else if (KEYWORDS.has(val.toLowerCase())) {
      tokens.push({ kind: 'keyword', text: val });
    } else {
      tokens.push({ kind: 'plain', text: val });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) });
  }

  if (tokens.length === 0) {
    tokens.push({ kind: 'plain', text: line });
  }
  return tokens;
}

export function tokenClassName(kind: TokenKind): string {
  switch (kind) {
    case 'directive':
      return 'text-blue-600 dark:text-blue-400 font-semibold';
    case 'keyword':
      return 'text-indigo-700 dark:text-indigo-300 font-medium';
    case 'arrow':
      return 'text-amber-600 dark:text-amber-400 font-semibold';
    case 'string':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'comment':
      return 'text-slate-400 dark:text-slate-500 italic';
    case 'stereotype':
      return 'text-teal-700 dark:text-teal-300';
    case 'color':
      return 'text-rose-600 dark:text-rose-400';
    case 'label':
      return 'text-slate-700 dark:text-slate-200';
    default:
      return 'text-slate-800 dark:text-slate-100';
  }
}
