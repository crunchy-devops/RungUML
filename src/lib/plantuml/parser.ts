import type { DiagramType } from '../../types/rungum.ts';

export interface ParseDiagnostic {
  line: number;
  severity: 'error' | 'warning';
  message: string;
}

// Sequence diagram AST
export interface SequenceParticipant {
  id: string;
  label: string;
  kind: 'participant' | 'actor' | 'database' | 'boundary' | 'control' | 'entity' | 'queue';
  color?: string;
}

export interface SequenceMessage {
  kind: 'message' | 'note' | 'divider' | 'group_start' | 'group_else' | 'group_end' | 'activate' | 'deactivate';
  line: number;
  from?: string;
  to?: string;
  label: string;
  arrow?: '->' | '-->' | '->>' | '-->>' | '<-' | '<--';
  notePosition?: 'left' | 'right' | 'over';
  groupKind?: 'alt' | 'opt' | 'loop' | 'par' | 'group' | 'critical';
  number?: number;
}

// Class / ER diagram AST
export interface ClassMember {
  visibility: '+' | '-' | '#' | '~' | '';
  text: string;
  isMethod: boolean;
}

export interface ClassEntity {
  id: string;
  name: string;
  kind: 'class' | 'interface' | 'abstract' | 'enum' | 'entity';
  stereotype?: string;
  members: ClassMember[];
  packageName?: string;
}

export interface ClassRelation {
  from: string;
  to: string;
  type: 'inherit' | 'compose' | 'aggregate' | 'associate' | 'depend' | 'link' | 'er_one_many';
  label?: string;
  fromCard?: string;
  toCard?: string;
}

// Component / Deployment diagram AST
export interface ComponentNode {
  id: string;
  label: string;
  kind: 'component' | 'database' | 'node' | 'cloud' | 'queue' | 'actor' | 'usecase' | 'storage';
  group?: string;
  stereotype?: string;
}

export interface ComponentEdge {
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
}

// Activity diagram AST
export interface ActivityStep {
  id: string;
  kind: 'start' | 'stop' | 'action' | 'decision' | 'merge' | 'note' | 'partition';
  label: string;
  branchYes?: ActivityStep[];
  branchNo?: ActivityStep[];
  yesLabel?: string;
  noLabel?: string;
  line: number;
}

// State diagram AST
export interface StateNode {
  id: string;
  label: string;
  descriptions: string[];
  isStart?: boolean;
  isEnd?: boolean;
}

export interface StateTransition {
  from: string;
  to: string;
  label?: string;
}

// Mindmap AST
export interface MindMapNode {
  id: string;
  label: string;
  depth: number;
  side?: 'left' | 'right';
  children: MindMapNode[];
}

export interface ParsedDiagram {
  detectedType: DiagramType;
  title?: string;
  autonumber: boolean;
  diagnostics: ParseDiagnostic[];
  stats: {
    lines: number;
    nodes: number;
    edges: number;
  };
  sequence?: {
    participants: SequenceParticipant[];
    items: SequenceMessage[];
  };
  classDiagram?: {
    entities: ClassEntity[];
    relations: ClassRelation[];
  };
  componentDiagram?: {
    nodes: ComponentNode[];
    edges: ComponentEdge[];
  };
  activityDiagram?: {
    steps: ActivityStep[];
  };
  stateDiagram?: {
    states: StateNode[];
    transitions: StateTransition[];
  };
  mindmap?: {
    root: MindMapNode;
  };
}

function stripQuotes(val: string): string {
  const trimmed = val.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function detectDiagramType(lines: string[], preferred?: DiagramType): DiagramType {
  const joined = lines.join('\n');
  if (/^\s*@startmindmap/m.test(joined)) return 'mindmap';
  if (/^\s*(class|interface|abstract\s+class|enum|entity)\s+/m.test(joined) || /<\|--|\*--|o--|\|\|--o\{/.test(joined)) {
    return 'class';
  }
  if (/^\s*\[\*\]\s*-->|^\s*state\s+/m.test(joined)) return 'state';
  if (/^\s*start\s*$/m.test(joined) && /^\s*:[^;]+;/m.test(joined)) return 'activity';
  if (/^\s*(component|node|cloud|storage|package\s+.*\{|\[[^\]]+\]\s*-+>?)/m.test(joined) && !/^\s*(participant|actor)\s+/m.test(joined)) {
    return 'component';
  }
  if (/^\s*(participant|actor|boundary|control|entity|database|queue)\s+/m.test(joined) || /->|-->|->>/.test(joined)) {
    // Distinguish component vs sequence when arrows appear
    if (/^\s*\[[^\]]+\]\s*[-.]+>?/m.test(joined) || /^\s*(component|cloud|node|database)\s+"[^"]+"\s+as/m.test(joined)) {
      if (!/^\s*participant\s+/m.test(joined) && !/^\s*autonumber/m.test(joined)) {
        return 'component';
      }
    }
    return 'sequence';
  }
  return preferred ?? 'sequence';
}

export function parsePlantUML(source: string, preferredType?: DiagramType): ParsedDiagram {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const diagnostics: ParseDiagnostic[] = [];
  let title: string | undefined;
  let autonumber = false;

  const trimmedNonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  if (trimmedNonEmpty.length === 0) {
    diagnostics.push({ line: 1, severity: 'warning', message: 'Diagram source is empty. Start with @startuml.' });
  } else {
    const first = trimmedNonEmpty[0];
    const last = trimmedNonEmpty[trimmedNonEmpty.length - 1];
    if (!first.startsWith('@startuml') && !first.startsWith('@startmindmap')) {
      diagnostics.push({ line: 1, severity: 'warning', message: 'Missing @startuml or @startmindmap header.' });
    }
    if (!last.startsWith('@enduml') && !last.startsWith('@endmindmap')) {
      diagnostics.push({
        line: rawLines.length,
        severity: 'warning',
        message: 'Missing @enduml or @endmindmap closing directive.',
      });
    }
  }

  for (const raw of rawLines) {
    const t = raw.trim();
    const titleMatch = t.match(/^title\s+(.+)$/i);
    if (titleMatch) title = stripQuotes(titleMatch[1]);
    if (/^autonumber\b/i.test(t)) autonumber = true;
  }

  const detectedType = detectDiagramType(rawLines, preferredType);

  if (detectedType === 'mindmap') {
    return parseMindMap(rawLines, title, autonumber, diagnostics);
  }
  if (detectedType === 'class') {
    return parseClassDiagram(rawLines, title, autonumber, diagnostics);
  }
  if (detectedType === 'component') {
    return parseComponentDiagram(rawLines, title, autonumber, diagnostics);
  }
  if (detectedType === 'activity') {
    return parseActivityDiagram(rawLines, title, autonumber, diagnostics);
  }
  if (detectedType === 'state') {
    return parseStateDiagram(rawLines, title, autonumber, diagnostics);
  }
  return parseSequenceDiagram(rawLines, title, autonumber, diagnostics);
}

function parseSequenceDiagram(
  rawLines: string[],
  title: string | undefined,
  autonumber: boolean,
  diagnostics: ParseDiagnostic[],
): ParsedDiagram {
  const participants: SequenceParticipant[] = [];
  const pMap = new Map<string, SequenceParticipant>();
  const items: SequenceMessage[] = [];
  let seqNum = 1;
  let openGroups = 0;

  const ensureParticipant = (id: string, label?: string, kind: SequenceParticipant['kind'] = 'participant', color?: string) => {
    const cleanId = stripQuotes(id);
    if (!pMap.has(cleanId)) {
      const p: SequenceParticipant = { id: cleanId, label: label ? stripQuotes(label) : cleanId, kind, color };
      pMap.set(cleanId, p);
      participants.push(p);
    }
  };

  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const t = raw.trim();
    if (!t || t.startsWith("'") || t.startsWith('@') || /^title\s+/i.test(t) || /^autonumber/i.test(t) || /^skinparam/i.test(t) || /^hide\s+/i.test(t)) {
      return;
    }

    // Participant declarations: participant "API Gateway" as GW #2563EB
    const decl = t.match(/^(participant|actor|database|boundary|control|entity|queue)\s+("[^"]+"|\S+)(?:\s+as\s+(\S+))?(?:\s+(#[0-9a-fA-F]{3,6}))?/i);
    if (decl) {
      const kind = decl[1].toLowerCase() as SequenceParticipant['kind'];
      const nameOrLabel = stripQuotes(decl[2]);
      const alias = decl[3] ? stripQuotes(decl[3]) : nameOrLabel;
      ensureParticipant(alias, nameOrLabel, kind, decl[4]);
      return;
    }

    // Divider == Section ==
    const divMatch = t.match(/^==\s*(.+?)\s*==$/);
    if (divMatch) {
      items.push({ kind: 'divider', line: lineNo, label: divMatch[1] });
      return;
    }

    // Group start: alt / opt / loop / par / group / critical
    const groupMatch = t.match(/^(alt|opt|loop|par|group|critical)\s*(.*)$/i);
    if (groupMatch) {
      openGroups += 1;
      items.push({
        kind: 'group_start',
        line: lineNo,
        groupKind: groupMatch[1].toLowerCase() as SequenceMessage['groupKind'],
        label: groupMatch[2].trim(),
      });
      return;
    }

    const elseMatch = t.match(/^else\s*(.*)$/i);
    if (elseMatch) {
      items.push({ kind: 'group_else', line: lineNo, label: elseMatch[1].trim() });
      return;
    }

    if (/^end$/i.test(t)) {
      if (openGroups <= 0) {
        diagnostics.push({ line: lineNo, severity: 'error', message: 'Unexpected "end" without matching alt/loop/opt block.' });
      } else {
        openGroups -= 1;
      }
      items.push({ kind: 'group_end', line: lineNo, label: '' });
      return;
    }

    // Note: note right of A : text  OR  note over A, B : text
    const noteMatch = t.match(/^note\s+(left|right|over)(?:\s+of)?\s+([^:]+):\s*(.+)$/i);
    if (noteMatch) {
      const pos = noteMatch[1].toLowerCase() as 'left' | 'right' | 'over';
      const targets = noteMatch[2].split(',').map((s) => stripQuotes(s));
      targets.forEach((tgt) => ensureParticipant(tgt));
      items.push({
        kind: 'note',
        line: lineNo,
        notePosition: pos,
        from: targets[0],
        to: targets[targets.length - 1],
        label: noteMatch[3].trim(),
      });
      return;
    }

    // Activate / Deactivate
    const actMatch = t.match(/^(activate|deactivate)\s+(\S+)/i);
    if (actMatch) {
      const target = stripQuotes(actMatch[2]);
      ensureParticipant(target);
      items.push({ kind: actMatch[1].toLowerCase() as 'activate' | 'deactivate', line: lineNo, from: target, label: '' });
      return;
    }

    // Message arrows: A -> B : label, A --> B : label, A ->> B : label, A <- B : label
    const msgMatch = t.match(/^("[^"]+"|[^\s<:-]+)\s*(-->>|->>|-->|->|<--|<-)\s*("[^"]+"|[^\s:]+)\s*(?::\s*(.*))?$/);
    if (msgMatch) {
      let from = stripQuotes(msgMatch[1]);
      const rawArrow = msgMatch[2] as SequenceMessage['arrow'];
      let to = stripQuotes(msgMatch[3]);
      const label = (msgMatch[4] ?? '').trim();
      let arrow = rawArrow;
      if (rawArrow === '<-' || rawArrow === '<--') {
        const tmp = from;
        from = to;
        to = tmp;
        arrow = rawArrow === '<--' ? '-->' : '->';
      }
      ensureParticipant(from);
      ensureParticipant(to);
      items.push({
        kind: 'message',
        line: lineNo,
        from,
        to,
        arrow,
        label,
        number: autonumber ? seqNum++ : undefined,
      });
      return;
    }

    diagnostics.push({ line: lineNo, severity: 'warning', message: `Unrecognized sequence syntax: "${t.slice(0, 48)}"` });
  });

  if (openGroups > 0) {
    diagnostics.push({ line: rawLines.length, severity: 'error', message: `${openGroups} unclosed control block(s) — add "end".` });
  }

  return {
    detectedType: 'sequence',
    title,
    autonumber,
    diagnostics,
    stats: {
      lines: rawLines.length,
      nodes: participants.length,
      edges: items.filter((i) => i.kind === 'message').length,
    },
    sequence: { participants, items },
  };
}

function parseClassDiagram(
  rawLines: string[],
  title: string | undefined,
  autonumber: boolean,
  diagnostics: ParseDiagnostic[],
): ParsedDiagram {
  const entities: ClassEntity[] = [];
  const eMap = new Map<string, ClassEntity>();
  const relations: ClassRelation[] = [];

  let activeEntity: ClassEntity | null = null;
  let activePackage: string | undefined;

  const ensureEntity = (id: string, name?: string, kind: ClassEntity['kind'] = 'class', stereotype?: string) => {
    const cleanId = stripQuotes(id);
    if (!eMap.has(cleanId)) {
      const entity: ClassEntity = {
        id: cleanId,
        name: name ? stripQuotes(name) : cleanId,
        kind,
        stereotype,
        members: [],
        packageName: activePackage,
      };
      eMap.set(cleanId, entity);
      entities.push(entity);
    } else if (kind !== 'class') {
      const existing = eMap.get(cleanId)!;
      existing.kind = kind;
      if (stereotype) existing.stereotype = stereotype;
    }
    return eMap.get(cleanId)!;
  };

  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const t = raw.trim();
    if (!t || t.startsWith("'") || t.startsWith('@') || /^title\s+/i.test(t) || /^skinparam/i.test(t) || /^hide\s+/i.test(t) || /^left to right/i.test(t)) {
      return;
    }

    if (t === '}') {
      if (activeEntity) {
        activeEntity = null;
      } else if (activePackage) {
        activePackage = undefined;
      }
      return;
    }

    if (activeEntity) {
      if (t === '--' || t === '==') return;
      const visMatch = t.match(/^([+\-#~])\s*(.+)$/);
      const visibility = (visMatch ? visMatch[1] : '') as ClassMember['visibility'];
      const text = visMatch ? visMatch[2].trim() : t;
      activeEntity.members.push({ visibility, text, isMethod: text.includes('(') });
      return;
    }

    const pkgMatch = t.match(/^(?:package|namespace)\s+("[^"]+"|\S+)\s*\{?$/i);
    if (pkgMatch) {
      activePackage = stripQuotes(pkgMatch[1]);
      return;
    }

    // Class / Interface / Abstract / Enum / Entity declaration
    const classMatch = t.match(/^(abstract\s+class|class|interface|enum|entity)\s+("[^"]+"|\S+)(?:\s+as\s+(\S+))?(?:\s*<<([^>]+)>>)?\s*(\{)?$/i);
    if (classMatch) {
      const rawKind = classMatch[1].toLowerCase();
      const kind: ClassEntity['kind'] = rawKind.startsWith('abstract')
        ? 'abstract'
        : (rawKind as ClassEntity['kind']);
      const name = stripQuotes(classMatch[2]);
      const id = classMatch[3] ? stripQuotes(classMatch[3]) : name;
      const entity = ensureEntity(id, name, kind, classMatch[4]?.trim());
      if (classMatch[5] === '{') {
        activeEntity = entity;
      }
      return;
    }

    // Member shorthand: User : +email: string
    const memberLine = t.match(/^(\w+)\s*:\s*(.+)$/);
    if (memberLine && !t.includes('--') && !t.includes('..')) {
      const entity = ensureEntity(memberLine[1]);
      const text = memberLine[2].trim();
      const visMatch = text.match(/^([+\-#~])\s*(.+)$/);
      entity.members.push({
        visibility: (visMatch ? visMatch[1] : '') as ClassMember['visibility'],
        text: visMatch ? visMatch[2] : text,
        isMethod: text.includes('('),
      });
      return;
    }

    // Relations: A "1" *-- "*" B : contains
    const relMatch = t.match(/^(\S+)(?:\s+"([^"]+)")?\s*(<\|--|--\|>|\*--|o--|\|\|--o\{|\|\|--\|\||\}o--\|\||\.\.>|\.\.\|>|-->|--)\s*(?:"([^"]+)"\s+)?(\S+)(?:\s*:\s*(.+))?$/);
    if (relMatch) {
      let from = stripQuotes(relMatch[1]);
      const fromCard = relMatch[2];
      const op = relMatch[3];
      const toCard = relMatch[4];
      let to = stripQuotes(relMatch[5]);
      const label = relMatch[6]?.trim();

      ensureEntity(from);
      ensureEntity(to);

      let type: ClassRelation['type'] = 'associate';
      if (op === '<|--' || op === '--|>') {
        type = 'inherit';
        if (op === '<|--') {
          const tmp = from;
          from = to;
          to = tmp;
        }
      } else if (op === '*--') type = 'compose';
      else if (op === 'o--') type = 'aggregate';
      else if (op === '..>' || op === '..|>') type = 'depend';
      else if (op === '||--o{' || op === '}o--||' || op === '||--||') type = 'er_one_many';
      else if (op === '--') type = 'link';

      relations.push({ from, to, type, label, fromCard, toCard });
      return;
    }

    diagnostics.push({ line: lineNo, severity: 'warning', message: `Skipped line in class diagram: "${t.slice(0, 48)}"` });
  });

  return {
    detectedType: 'class',
    title,
    autonumber,
    diagnostics,
    stats: { lines: rawLines.length, nodes: entities.length, edges: relations.length },
    classDiagram: { entities, relations },
  };
}

function parseComponentDiagram(
  rawLines: string[],
  title: string | undefined,
  autonumber: boolean,
  diagnostics: ParseDiagnostic[],
): ParsedDiagram {
  const nodes: ComponentNode[] = [];
  const nMap = new Map<string, ComponentNode>();
  const edges: ComponentEdge[] = [];
  let currentGroup: string | undefined;

  const ensureNode = (
    id: string,
    label?: string,
    kind: ComponentNode['kind'] = 'component',
    stereotype?: string,
  ) => {
    const cleanId = stripQuotes(id);
    if (!nMap.has(cleanId)) {
      const node: ComponentNode = {
        id: cleanId,
        label: label ? stripQuotes(label) : cleanId,
        kind,
        group: currentGroup,
        stereotype,
      };
      nMap.set(cleanId, node);
      nodes.push(node);
    }
    return nMap.get(cleanId)!;
  };

  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const t = raw.trim();
    if (!t || t.startsWith("'") || t.startsWith('@') || /^title\s+/i.test(t) || /^skinparam/i.test(t) || /^left to right/i.test(t)) {
      return;
    }
    if (t === '}') {
      currentGroup = undefined;
      return;
    }

    const pkg = t.match(/^(?:package|node|cloud|rectangle|frame)\s+("[^"]+"|\S+)(?:\s+as\s+\S+)?\s*\{$/i);
    if (pkg) {
      currentGroup = stripQuotes(pkg[1]);
      return;
    }

    // Typed declaration: database "PostgreSQL JSONB" as DB <<jsonb>>
    const decl = t.match(/^(component|database|node|cloud|queue|actor|storage|usecase)\s+("[^"]+"|\[[^\]]+\]|\S+)(?:\s+as\s+(\S+))?(?:\s*<<([^>]+)>>)?/i);
    if (decl) {
      const kind = decl[1].toLowerCase() as ComponentNode['kind'];
      const rawLabel = decl[2].replace(/^\[|\]$/g, '');
      const label = stripQuotes(rawLabel);
      const id = decl[3] ? stripQuotes(decl[3]) : label;
      ensureNode(id, label, kind, decl[4]?.trim());
      return;
    }

    // Bracketed component: [API Server] as API
    const bracketDecl = t.match(/^\[([^\]]+)\](?:\s+as\s+(\S+))?$/);
    if (bracketDecl) {
      const label = bracketDecl[1].trim();
      const id = bracketDecl[2] ? stripQuotes(bracketDecl[2]) : label;
      ensureNode(id, label, 'component');
      return;
    }

    // Edges: [Web UI] --> API : HTTPS/WS
    const edgeMatch = t.match(/^(\[[^\]]+\]|"[^"]+"|\S+)\s*(-->|\.\.>|->|--|\.\.)\s*(\[[^\]]+\]|"[^"]+"|\S+)(?:\s*:\s*(.+))?$/);
    if (edgeMatch) {
      const rawFrom = edgeMatch[1];
      const rawTo = edgeMatch[3];
      const from = stripQuotes(rawFrom.replace(/^\[|\]$/g, ''));
      const to = stripQuotes(rawTo.replace(/^\[|\]$/g, ''));
      ensureNode(from, from, 'component');
      ensureNode(to, to, 'component');
      edges.push({
        from,
        to,
        label: edgeMatch[4]?.trim(),
        dashed: edgeMatch[2].includes('.'),
      });
      return;
    }

    diagnostics.push({ line: lineNo, severity: 'warning', message: `Unrecognized component line: "${t.slice(0, 48)}"` });
  });

  return {
    detectedType: 'component',
    title,
    autonumber,
    diagnostics,
    stats: { lines: rawLines.length, nodes: nodes.length, edges: edges.length },
    componentDiagram: { nodes, edges },
  };
}

function parseActivityDiagram(
  rawLines: string[],
  title: string | undefined,
  autonumber: boolean,
  diagnostics: ParseDiagnostic[],
): ParsedDiagram {
  const steps: ActivityStep[] = [];
  const stack: { decision: ActivityStep; branch: 'yes' | 'no' }[] = [];

  const pushStep = (step: ActivityStep) => {
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.branch === 'yes') {
        top.decision.branchYes = top.decision.branchYes ?? [];
        top.decision.branchYes.push(step);
      } else {
        top.decision.branchNo = top.decision.branchNo ?? [];
        top.decision.branchNo.push(step);
      }
    } else {
      steps.push(step);
    }
  };

  let idCounter = 1;
  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const t = raw.trim();
    if (!t || t.startsWith("'") || t.startsWith('@') || /^title\s+/i.test(t) || /^skinparam/i.test(t)) return;

    if (/^start$/i.test(t)) {
      pushStep({ id: `act_${idCounter++}`, kind: 'start', label: 'Start', line: lineNo });
      return;
    }
    if (/^(stop|end)$/i.test(t)) {
      pushStep({ id: `act_${idCounter++}`, kind: 'stop', label: 'Stop', line: lineNo });
      return;
    }
    const actionMatch = t.match(/^:(.+);$/);
    if (actionMatch) {
      pushStep({ id: `act_${idCounter++}`, kind: 'action', label: actionMatch[1].trim(), line: lineNo });
      return;
    }
    const ifMatch = t.match(/^if\s*\((.+?)\)\s*then\s*(?:\(([^)]*)\))?/i);
    if (ifMatch) {
      const dec: ActivityStep = {
        id: `act_${idCounter++}`,
        kind: 'decision',
        label: ifMatch[1].trim(),
        yesLabel: ifMatch[2]?.trim() || 'yes',
        noLabel: 'no',
        branchYes: [],
        branchNo: [],
        line: lineNo,
      };
      pushStep(dec);
      stack.push({ decision: dec, branch: 'yes' });
      return;
    }
    const elseMatch = t.match(/^else\s*(?:\(([^)]*)\))?/i);
    if (elseMatch && stack.length > 0) {
      const top = stack[stack.length - 1];
      top.branch = 'no';
      if (elseMatch[1]) top.decision.noLabel = elseMatch[1].trim();
      return;
    }
    if (/^endif$/i.test(t)) {
      if (stack.length > 0) stack.pop();
      else diagnostics.push({ line: lineNo, severity: 'error', message: 'Unexpected endif without matching if.' });
      return;
    }
    const partMatch = t.match(/^partition\s+("[^"]+"|\S+)\s*\{?$/i);
    if (partMatch) {
      pushStep({ id: `act_${idCounter++}`, kind: 'partition', label: stripQuotes(partMatch[1]), line: lineNo });
      return;
    }
    if (t === '}') return;
  });

  const countSteps = (list: ActivityStep[]): number =>
    list.reduce((acc, s) => acc + 1 + countSteps(s.branchYes ?? []) + countSteps(s.branchNo ?? []), 0);

  const total = countSteps(steps);
  return {
    detectedType: 'activity',
    title,
    autonumber,
    diagnostics,
    stats: { lines: rawLines.length, nodes: total, edges: Math.max(0, total - 1) },
    activityDiagram: { steps },
  };
}

function parseStateDiagram(
  rawLines: string[],
  title: string | undefined,
  autonumber: boolean,
  diagnostics: ParseDiagnostic[],
): ParsedDiagram {
  const states: StateNode[] = [];
  const sMap = new Map<string, StateNode>();
  const transitions: StateTransition[] = [];

  const ensureState = (id: string, label?: string) => {
    const cleanId = id === '[*]' ? '__start_end__' : stripQuotes(id);
    if (id === '[*]') return null;
    if (!sMap.has(cleanId)) {
      const st: StateNode = { id: cleanId, label: label ? stripQuotes(label) : cleanId, descriptions: [] };
      sMap.set(cleanId, st);
      states.push(st);
    }
    return sMap.get(cleanId)!;
  };

  let hasStart = false;
  let hasEnd = false;

  rawLines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const t = raw.trim();
    if (!t || t.startsWith("'") || t.startsWith('@') || /^title\s+/i.test(t) || /^skinparam/i.test(t)) return;

    const stateDecl = t.match(/^state\s+"([^"]+)"\s+as\s+(\S+)/i);
    if (stateDecl) {
      ensureState(stateDecl[2], stateDecl[1]);
      return;
    }

    const trans = t.match(/^(\[\*\]|\S+)\s*-->\s*(\[\*\]|\S+)(?:\s*:\s*(.+))?$/);
    if (trans) {
      const fromRaw = trans[1];
      const toRaw = trans[2];
      const fromId = fromRaw === '[*]' ? '__START__' : stripQuotes(fromRaw);
      const toId = toRaw === '[*]' ? '__END__' : stripQuotes(toRaw);
      if (fromRaw === '[*]') hasStart = true;
      else ensureState(fromId);
      if (toRaw === '[*]') hasEnd = true;
      else ensureState(toId);
      transitions.push({ from: fromId, to: toId, label: trans[3]?.trim() });
      return;
    }

    const desc = t.match(/^(\S+)\s*:\s*(.+)$/);
    if (desc) {
      const st = ensureState(desc[1]);
      if (st) st.descriptions.push(desc[2].trim());
      return;
    }

    diagnostics.push({ line: lineNo, severity: 'warning', message: `Unrecognized state line: "${t.slice(0, 48)}"` });
  });

  if (hasStart) {
    states.unshift({ id: '__START__', label: 'Start', descriptions: [], isStart: true });
  }
  if (hasEnd) {
    states.push({ id: '__END__', label: 'End', descriptions: [], isEnd: true });
  }

  return {
    detectedType: 'state',
    title,
    autonumber,
    diagnostics,
    stats: { lines: rawLines.length, nodes: states.length, edges: transitions.length },
    stateDiagram: { states, transitions },
  };
}

function parseMindMap(
  rawLines: string[],
  title: string | undefined,
  autonumber: boolean,
  diagnostics: ParseDiagnostic[],
): ParsedDiagram {
  const root: MindMapNode = { id: 'mm_root', label: title || 'Root', depth: 0, children: [] };
  const stack: MindMapNode[] = [];
  let count = 0;

  rawLines.forEach((raw) => {
    const t = raw.trim();
    if (!t || t.startsWith("'") || t.startsWith('@') || /^title\s+/i.test(t)) return;
    const match = t.match(/^([*+-]+)\s+(.+)$/);
    if (!match) return;
    const marker = match[1];
    const depth = marker.length;
    const label = match[2].trim();
    count += 1;

    if (depth === 1 && stack.length === 0) {
      root.label = label;
      root.depth = 1;
      stack.push(root);
      return;
    }

    const node: MindMapNode = {
      id: `mm_${count}`,
      label,
      depth,
      side: marker.startsWith('-') ? 'left' : 'right',
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1] : root;
    parent.children.push(node);
    stack.push(node);
  });

  return {
    detectedType: 'mindmap',
    title,
    autonumber,
    diagnostics,
    stats: { lines: rawLines.length, nodes: Math.max(1, count), edges: Math.max(0, count - 1) },
    mindmap: { root },
  };
}
