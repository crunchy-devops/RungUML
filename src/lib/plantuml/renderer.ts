import type { ParsedDiagram, ActivityStep, MindMapNode } from './parser.ts';

export type DiagramTheme = 'editorial' | 'blueprint' | 'slate';

interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  accent: string;
  accentSoft: string;
  text: string;
  muted: string;
  line: string;
  noteBg: string;
  noteBorder: string;
}

export function getDiagramPalette(theme: DiagramTheme): Palette {
  if (theme === 'slate') {
    return {
      bg: '#0F172A',
      surface: '#1E293B',
      surfaceAlt: '#172033',
      border: '#334155',
      accent: '#3B82F6',
      accentSoft: '#1D4ED8',
      text: '#F1F5F9',
      muted: '#94A3B8',
      line: '#64748B',
      noteBg: '#1E293B',
      noteBorder: '#3B82F6',
    };
  }
  if (theme === 'blueprint') {
    return {
      bg: '#F8FAFC',
      surface: '#EFF6FF',
      surfaceAlt: '#FFFFFF',
      border: '#2563EB',
      accent: '#1D4ED8',
      accentSoft: '#DBEAFE',
      text: '#0F172A',
      muted: '#475569',
      line: '#1E40AF',
      noteBg: '#FEFCE8',
      noteBorder: '#CA8A04',
    };
  }
  return {
    bg: '#FFFFFF',
    surface: '#F8FAFC',
    surfaceAlt: '#FFFFFF',
    border: '#CBD5E1',
    accent: '#2563EB',
    accentSoft: '#EFF6FF',
    text: '#0F172A',
    muted: '#64748B',
    line: '#334155',
    noteBg: '#FFFBEB',
    noteBorder: '#D97706',
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(str: string, max: number): string {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

export interface RenderedSvg {
  svg: string;
  width: number;
  height: number;
}

/**
 * Generates clean, self-contained XML SVG markup for export (SVG / PNG / PDF)
 * and renders deterministically for all 6 PlantUML diagram families.
 */
export function renderDiagramToSvg(parsed: ParsedDiagram, theme: DiagramTheme = 'editorial'): RenderedSvg {
  const p = getDiagramPalette(theme);
  if (parsed.detectedType === 'sequence' && parsed.sequence) {
    return renderSequenceSvg(parsed, p);
  }
  if (parsed.detectedType === 'class' && parsed.classDiagram) {
    return renderClassSvg(parsed, p);
  }
  if (parsed.detectedType === 'component' && parsed.componentDiagram) {
    return renderComponentSvg(parsed, p);
  }
  if (parsed.detectedType === 'activity' && parsed.activityDiagram) {
    return renderActivitySvg(parsed, p);
  }
  if (parsed.detectedType === 'state' && parsed.stateDiagram) {
    return renderStateSvg(parsed, p);
  }
  if (parsed.detectedType === 'mindmap' && parsed.mindmap) {
    return renderMindMapSvg(parsed, p);
  }
  return {
    width: 600,
    height: 200,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200" viewBox="0 0 600 200"><rect width="600" height="200" fill="${p.bg}"/><text x="300" y="105" text-anchor="middle" fill="${p.muted}" font-family="DM Sans, sans-serif" font-size="14">No diagram elements detected</text></svg>`,
  };
}

function svgHeader(width: number, height: number, p: Palette, title?: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <marker id="arrow-solid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="${p.line}" />
    </marker>
    <marker id="arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="${p.line}" stroke-width="1.5" />
    </marker>
    <marker id="arrow-inherit" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
      <path d="M 1 1.5 L 11 6 L 1 10.5 z" fill="${p.bg}" stroke="${p.line}" stroke-width="1.4" />
    </marker>
    <marker id="diamond-filled" viewBox="0 0 14 10" refX="13" refY="5" markerWidth="10" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 5 L 7 1 L 13 5 L 7 9 z" fill="${p.line}" />
    </marker>
    <marker id="diamond-open" viewBox="0 0 14 10" refX="13" refY="5" markerWidth="10" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 5 L 7 1 L 13 5 L 7 9 z" fill="${p.bg}" stroke="${p.line}" stroke-width="1.4" />
    </marker>
  </defs>
  <rect width="${width}" height="${height}" fill="${p.bg}" rx="8" />
  ${title ? `<text x="${width / 2}" y="32" text-anchor="middle" fill="${p.text}" font-family="Bricolage Grotesque, DM Sans, sans-serif" font-size="16" font-weight="600">${escapeXml(title)}</text>` : ''}`;
}

function renderSequenceSvg(parsed: ParsedDiagram, p: Palette): RenderedSvg {
  const { participants, items } = parsed.sequence!;
  const colSpacing = 178;
  const padX = 92;
  const topOffset = parsed.title ? 62 : 34;
  const headH = 44;
  const rowStep = 46;

  const pX = new Map<string, number>();
  participants.forEach((pt, idx) => pX.set(pt.id, padX + idx * colSpacing));

  const visibleRows = items.filter((i) => i.kind !== 'activate' && i.kind !== 'deactivate');
  const width = Math.max(540, padX * 2 + Math.max(0, participants.length - 1) * colSpacing);
  const bodyHeight = Math.max(120, visibleRows.length * rowStep + 48);
  const bottomY = topOffset + headH + bodyHeight;
  const height = bottomY + headH + 28;

  const parts: string[] = [svgHeader(width, height, p, parsed.title)];

  // Lifelines
  participants.forEach((pt) => {
    const cx = pX.get(pt.id)!;
    parts.push(`<line x1="${cx}" y1="${topOffset + headH}" x2="${cx}" y2="${bottomY}" stroke="${p.border}" stroke-width="1.5" stroke-dasharray="5 4" />`);
  });

  // Group boxes pre-pass
  let curY = topOffset + headH + 34;
  const groupStack: { startY: number; kind: string; label: string; elseYs: { y: number; label: string }[] }[] = [];
  const finishedGroups: { startY: number; endY: number; kind: string; label: string; elseYs: { y: number; label: string }[] }[] = [];

  visibleRows.forEach((item) => {
    if (item.kind === 'group_start') {
      groupStack.push({ startY: curY - 14, kind: item.groupKind || 'group', label: item.label, elseYs: [] });
      curY += 28;
    } else if (item.kind === 'group_else') {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1].elseYs.push({ y: curY - 10, label: item.label });
      }
      curY += 24;
    } else if (item.kind === 'group_end') {
      const g = groupStack.pop();
      if (g) finishedGroups.push({ ...g, endY: curY - 6 });
      curY += 22;
    } else {
      curY += rowStep;
    }
  });

  finishedGroups.forEach((g) => {
    const gx = 32;
    const gw = width - 64;
    const gh = Math.max(36, g.endY - g.startY);
    parts.push(`<rect x="${gx}" y="${g.startY}" width="${gw}" height="${gh}" rx="6" fill="${p.accentSoft}" fill-opacity="0.22" stroke="${p.accent}" stroke-width="1.2" />`);
    parts.push(`<path d="M ${gx} ${g.startY} H ${gx + 68} L ${gx + 58} ${g.startY + 20} H ${gx} Z" fill="${p.accent}" />`);
    parts.push(`<text x="${gx + 10}" y="${g.startY + 14}" fill="#FFFFFF" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="600">${escapeXml(g.kind)}</text>`);
    if (g.label) {
      parts.push(`<text x="${gx + 76}" y="${g.startY + 14}" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11.5" font-weight="500">[${escapeXml(g.label)}]</text>`);
    }
    g.elseYs.forEach((ey) => {
      parts.push(`<line x1="${gx}" y1="${ey.y}" x2="${gx + gw}" y2="${ey.y}" stroke="${p.accent}" stroke-width="1" stroke-dasharray="4 3" />`);
      if (ey.label) {
        parts.push(`<text x="${gx + 12}" y="${ey.y + 14}" fill="${p.muted}" font-family="DM Sans, sans-serif" font-size="11">[${escapeXml(ey.label)}]</text>`);
      }
    });
  });

  // Render rows
  curY = topOffset + headH + 34;
  visibleRows.forEach((item) => {
    if (item.kind === 'group_start') {
      curY += 28;
      return;
    }
    if (item.kind === 'group_else') {
      curY += 24;
      return;
    }
    if (item.kind === 'group_end') {
      curY += 22;
      return;
    }
    if (item.kind === 'divider') {
      parts.push(`<line x1="36" y1="${curY}" x2="${width - 36}" y2="${curY}" stroke="${p.border}" stroke-width="1.5" />`);
      const labelW = Math.max(120, item.label.length * 7.2 + 28);
      parts.push(`<rect x="${width / 2 - labelW / 2}" y="${curY - 11}" width="${labelW}" height="22" rx="4" fill="${p.surface}" stroke="${p.border}" />`);
      parts.push(`<text x="${width / 2}" y="${curY + 4}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11.5" font-weight="600">${escapeXml(item.label)}</text>`);
      curY += rowStep;
      return;
    }
    if (item.kind === 'note') {
      const fx = pX.get(item.from!) ?? padX;
      const tx = pX.get(item.to!) ?? fx;
      const nw = Math.min(220, Math.max(130, item.label.length * 6.8 + 24));
      let nx = (fx + tx) / 2 - nw / 2;
      if (item.notePosition === 'right') nx = fx + 14;
      if (item.notePosition === 'left') nx = fx - nw - 14;
      nx = Math.max(16, Math.min(width - nw - 16, nx));
      parts.push(`<rect x="${nx}" y="${curY - 16}" width="${nw}" height="30" rx="4" fill="${p.noteBg}" stroke="${p.noteBorder}" stroke-width="1.2" />`);
      parts.push(`<text x="${nx + nw / 2}" y="${curY + 3}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11">${escapeXml(truncateText(item.label, 34))}</text>`);
      curY += rowStep;
      return;
    }
    if (item.kind === 'message') {
      const fx = pX.get(item.from!) ?? padX;
      const tx = pX.get(item.to!) ?? padX;
      const dashed = item.arrow?.includes('--') ? 'stroke-dasharray="5 4"' : '';
      const marker = item.arrow?.endsWith('>>') ? 'url(#arrow-open)' : 'url(#arrow-solid)';
      const fullLabel = item.number ? `${item.number}. ${item.label}` : item.label;

      if (fx === tx) {
        parts.push(`<path d="M ${fx} ${curY - 8} H ${fx + 42} V ${curY + 12} H ${fx + 2}" fill="none" stroke="${p.line}" stroke-width="1.5" ${dashed} marker-end="${marker}" />`);
        parts.push(`<text x="${fx + 48}" y="${curY + 4}" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11.5">${escapeXml(truncateText(fullLabel, 36))}</text>`);
      } else {
        parts.push(`<line x1="${fx}" y1="${curY}" x2="${tx}" y2="${curY}" stroke="${p.line}" stroke-width="1.5" ${dashed} marker-end="${marker}" />`);
        const midX = (fx + tx) / 2;
        if (fullLabel) {
          parts.push(`<text x="${midX}" y="${curY - 8}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11.5" font-weight="500">${escapeXml(truncateText(fullLabel, 44))}</text>`);
        }
      }
      curY += rowStep;
    }
  });

  // Participant headers (top and bottom)
  const drawParticipantBox = (pt: typeof participants[number], y: number) => {
    const cx = pX.get(pt.id)!;
    const bw = Math.min(156, Math.max(96, pt.label.length * 7.6 + 28));
    const bx = cx - bw / 2;
    const accent = pt.color || p.border;
    if (pt.kind === 'database') {
      parts.push(`<rect x="${bx}" y="${y + 4}" width="${bw}" height="${headH - 8}" rx="4" fill="${p.surface}" stroke="${accent}" stroke-width="1.5" />`);
      parts.push(`<ellipse cx="${cx}" cy="${y + 6}" rx="${bw / 2}" ry="6" fill="${p.surfaceAlt}" stroke="${accent}" stroke-width="1.5" />`);
      parts.push(`<text x="${cx}" y="${y + 27}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="12" font-weight="600">${escapeXml(truncateText(pt.label, 20))}</text>`);
    } else if (pt.kind === 'actor') {
      parts.push(`<circle cx="${cx}" cy="${y + 10}" r="6" fill="${p.surface}" stroke="${accent}" stroke-width="1.5" />`);
      parts.push(`<path d="M ${cx} ${y + 16} V ${y + 28} M ${cx - 9} ${y + 20} H ${cx + 9} M ${cx} ${y + 28} L ${cx - 7} ${y + 36} M ${cx} ${y + 28} L ${cx + 7} ${y + 36}" stroke="${accent}" stroke-width="1.5" fill="none" />`);
      parts.push(`<text x="${cx}" y="${y + headH + 2}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11.5" font-weight="600">${escapeXml(truncateText(pt.label, 20))}</text>`);
    } else {
      parts.push(`<rect x="${bx}" y="${y}" width="${bw}" height="${headH}" rx="6" fill="${p.surface}" stroke="${accent}" stroke-width="1.5" />`);
      parts.push(`<text x="${cx}" y="${y + 26}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="12" font-weight="600">${escapeXml(truncateText(pt.label, 20))}</text>`);
    }
  };

  participants.forEach((pt) => {
    drawParticipantBox(pt, topOffset);
    drawParticipantBox(pt, bottomY);
  });

  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}

function renderClassSvg(parsed: ParsedDiagram, p: Palette): RenderedSvg {
  const { entities, relations } = parsed.classDiagram!;
  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(entities.length))));
  const cardW = 228;
  const gapX = 58;
  const gapY = 56;
  const padX = 44;
  const topY = parsed.title ? 62 : 34;

  const boxes = entities.map((e, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const headerH = e.stereotype || e.kind !== 'class' ? 46 : 34;
    const bodyH = Math.max(24, e.members.length * 20 + 14);
    const h = headerH + bodyH;
    return { entity: e, col, row, x: padX + col * (cardW + gapX), y: 0, w: cardW, h, headerH };
  });

  // Compute row heights cleanly
  const rowCount = Math.ceil(entities.length / cols);
  const rowYOffsets: number[] = [];
  let runningY = topY;
  for (let r = 0; r < rowCount; r++) {
    rowYOffsets.push(runningY);
    const maxH = Math.max(96, ...boxes.filter((b) => b.row === r).map((b) => b.h));
    runningY += maxH + gapY;
  }
  boxes.forEach((b) => {
    b.y = rowYOffsets[b.row];
  });

  const width = Math.max(540, padX * 2 + cols * cardW + Math.max(0, cols - 1) * gapX);
  const height = Math.max(260, runningY + 12);
  const bMap = new Map(boxes.map((b) => [b.entity.id, b]));

  const parts: string[] = [svgHeader(width, height, p, parsed.title)];

  // Relations underneath cards
  relations.forEach((rel) => {
    const a = bMap.get(rel.from);
    const b = bMap.get(rel.to);
    if (!a || !b) return;
    const ax = a.x + a.w / 2;
    const ay = a.y + a.h / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;

    const dx = bx - ax;
    const dy = by - ay;
    const startX = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? a.x + a.w : a.x) : ax;
    const startY = Math.abs(dx) > Math.abs(dy) ? ay : (dy > 0 ? a.y + a.h : a.y);
    const endX = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? b.x : b.x + b.w) : bx;
    const endY = Math.abs(dx) > Math.abs(dy) ? by : (dy > 0 ? b.y : b.y + b.h);

    const dashed = rel.type === 'depend' ? 'stroke-dasharray="5 4"' : '';
    let markerEnd = 'url(#arrow-solid)';
    let markerStart = '';
    if (rel.type === 'inherit') markerEnd = 'url(#arrow-inherit)';
    else if (rel.type === 'compose') {
      markerStart = 'url(#diamond-filled)';
      markerEnd = '';
    } else if (rel.type === 'aggregate') {
      markerStart = 'url(#diamond-open)';
      markerEnd = '';
    } else if (rel.type === 'link') markerEnd = '';

    const midX = (startX + endX) / 2;
    const midY = (startY + endY) / 2;
    parts.push(`<path d="M ${startX} ${startY} L ${endX} ${endY}" fill="none" stroke="${p.line}" stroke-width="1.5" ${dashed} ${markerStart ? `marker-start="${markerStart}"` : ''} ${markerEnd ? `marker-end="${markerEnd}"` : ''} />`);
    if (rel.label) {
      const lw = Math.max(48, rel.label.length * 6.5 + 14);
      parts.push(`<rect x="${midX - lw / 2}" y="${midY - 10}" width="${lw}" height="18" rx="3" fill="${p.bg}" />`);
      parts.push(`<text x="${midX}" y="${midY + 3}" text-anchor="middle" fill="${p.muted}" font-family="DM Sans, sans-serif" font-size="10.5">${escapeXml(truncateText(rel.label, 24))}</text>`);
    }
    if (rel.fromCard) {
      parts.push(`<text x="${startX + (dx >= 0 ? 12 : -12)}" y="${startY - 6}" text-anchor="middle" fill="${p.accent}" font-family="JetBrains Mono, monospace" font-size="10">${escapeXml(rel.fromCard)}</text>`);
    }
    if (rel.toCard) {
      parts.push(`<text x="${endX + (dx >= 0 ? -14 : 14)}" y="${endY - 6}" text-anchor="middle" fill="${p.accent}" font-family="JetBrains Mono, monospace" font-size="10">${escapeXml(rel.toCard)}</text>`);
    }
  });

  // Entity cards
  boxes.forEach((b) => {
    const e = b.entity;
    const badge = e.stereotype ? `«${e.stereotype}»` : e.kind !== 'class' ? `«${e.kind}»` : '';
    parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="6" fill="${p.surfaceAlt}" stroke="${p.border}" stroke-width="1.5" />`);
    parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.headerH}" rx="6" fill="${p.surface}" />`);
    parts.push(`<line x1="${b.x}" y1="${b.y + b.headerH}" x2="${b.x + b.w}" y2="${b.y + b.headerH}" stroke="${p.border}" stroke-width="1" />`);
    if (badge) {
      parts.push(`<text x="${b.x + b.w / 2}" y="${b.y + 16}" text-anchor="middle" fill="${p.accent}" font-family="JetBrains Mono, monospace" font-size="10">${escapeXml(badge)}</text>`);
      parts.push(`<text x="${b.x + b.w / 2}" y="${b.y + 34}" text-anchor="middle" fill="${p.text}" font-family="Bricolage Grotesque, DM Sans, sans-serif" font-size="13" font-weight="600">${escapeXml(truncateText(e.name, 26))}</text>`);
    } else {
      parts.push(`<text x="${b.x + b.w / 2}" y="${b.y + 22}" text-anchor="middle" fill="${p.text}" font-family="Bricolage Grotesque, DM Sans, sans-serif" font-size="13" font-weight="600">${escapeXml(truncateText(e.name, 26))}</text>`);
    }

    e.members.forEach((m, mIdx) => {
      const my = b.y + b.headerH + 20 + mIdx * 20;
      const prefix = m.visibility ? `${m.visibility} ` : '';
      parts.push(`<text x="${b.x + 12}" y="${my}" fill="${m.isMethod ? p.accent : p.text}" font-family="JetBrains Mono, monospace" font-size="11">${escapeXml(truncateText(prefix + m.text, 28))}</text>`);
    });
  });

  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}

function renderComponentSvg(parsed: ParsedDiagram, p: Palette): RenderedSvg {
  const { nodes, edges } = parsed.componentDiagram!;
  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(nodes.length))));
  const nodeW = 190;
  const nodeH = 62;
  const gapX = 72;
  const gapY = 66;
  const padX = 52;
  const topY = parsed.title ? 68 : 40;

  const placed = nodes.map((n, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return { node: n, x: padX + col * (nodeW + gapX), y: topY + row * (nodeH + gapY), w: nodeW, h: nodeH };
  });

  const rows = Math.max(1, Math.ceil(nodes.length / cols));
  const width = Math.max(540, padX * 2 + cols * nodeW + Math.max(0, cols - 1) * gapX);
  const height = Math.max(240, topY + rows * nodeH + Math.max(0, rows - 1) * gapY + 42);
  const pMap = new Map(placed.map((pl) => [pl.node.id, pl]));

  const parts: string[] = [svgHeader(width, height, p, parsed.title)];

  // Edges
  edges.forEach((ed) => {
    const a = pMap.get(ed.from);
    const b = pMap.get(ed.to);
    if (!a || !b) return;
    const ax = a.x + a.w / 2;
    const ay = a.y + a.h / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;
    const dx = bx - ax;
    const dy = by - ay;
    const sx = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? a.x + a.w : a.x) : ax;
    const sy = Math.abs(dx) > Math.abs(dy) ? ay : (dy > 0 ? a.y + a.h : a.y);
    const ex = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? b.x : b.x + b.w) : bx;
    const ey = Math.abs(dx) > Math.abs(dy) ? by : (dy > 0 ? b.y : b.y + b.h);
    const dashed = ed.dashed ? 'stroke-dasharray="5 4"' : '';

    parts.push(`<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="${p.line}" stroke-width="1.5" ${dashed} marker-end="url(#arrow-solid)" />`);
    if (ed.label) {
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      const lw = Math.max(46, ed.label.length * 6.4 + 12);
      parts.push(`<rect x="${mx - lw / 2}" y="${my - 10}" width="${lw}" height="18" rx="3" fill="${p.bg}" />`);
      parts.push(`<text x="${mx}" y="${my + 3}" text-anchor="middle" fill="${p.muted}" font-family="DM Sans, sans-serif" font-size="10.5">${escapeXml(truncateText(ed.label, 24))}</text>`);
    }
  });

  // Nodes
  placed.forEach((pl) => {
    const { node, x, y, w, h } = pl;
    if (node.kind === 'database') {
      parts.push(`<rect x="${x}" y="${y + 8}" width="${w}" height="${h - 14}" rx="6" fill="${p.surface}" stroke="${p.accent}" stroke-width="1.5" />`);
      parts.push(`<ellipse cx="${x + w / 2}" cy="${y + 10}" rx="${w / 2}" ry="8" fill="${p.surfaceAlt}" stroke="${p.accent}" stroke-width="1.5" />`);
    } else if (node.kind === 'queue') {
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="28" fill="${p.surface}" stroke="${p.border}" stroke-width="1.5" />`);
    } else {
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${p.surface}" stroke="${p.border}" stroke-width="1.5" />`);
      // UML component icon tab
      parts.push(`<rect x="${x + w - 22}" y="${y + 8}" width="12" height="14" rx="1.5" fill="${p.bg}" stroke="${p.muted}" stroke-width="1" />`);
      parts.push(`<rect x="${x + w - 25}" y="${y + 11}" width="5" height="3" fill="${p.bg}" stroke="${p.muted}" stroke-width="1" />`);
      parts.push(`<rect x="${x + w - 25}" y="${y + 16}" width="5" height="3" fill="${p.bg}" stroke="${p.muted}" stroke-width="1" />`);
    }

    const sub = node.stereotype ? `«${node.stereotype}»` : node.group ? node.group : `«${node.kind}»`;
    parts.push(`<text x="${x + w / 2}" y="${y + 24}" text-anchor="middle" fill="${p.accent}" font-family="JetBrains Mono, monospace" font-size="10">${escapeXml(truncateText(sub, 22))}</text>`);
    parts.push(`<text x="${x + w / 2}" y="${y + 44}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="12.5" font-weight="600">${escapeXml(truncateText(node.label, 24))}</text>`);
  });

  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}

function renderActivitySvg(parsed: ParsedDiagram, p: Palette): RenderedSvg {
  const { steps } = parsed.activityDiagram!;
  const width = 680;
  const cx = width / 2;
  let curY = parsed.title ? 66 : 36;
  const parts: string[] = [];

  const renderFlow = (list: ActivityStep[], x: number, startY: number): number => {
    let y = startY;
    list.forEach((step, idx) => {
      if (idx > 0) {
        parts.push(`<line x1="${x}" y1="${y - 18}" x2="${x}" y2="${y}" stroke="${p.line}" stroke-width="1.5" marker-end="url(#arrow-solid)" />`);
      }
      if (step.kind === 'start') {
        parts.push(`<circle cx="${x}" cy="${y + 11}" r="10" fill="${p.accent}" />`);
        y += 42;
      } else if (step.kind === 'stop') {
        parts.push(`<circle cx="${x}" cy="${y + 12}" r="11" fill="${p.bg}" stroke="${p.accent}" stroke-width="2" />`);
        parts.push(`<circle cx="${x}" cy="${y + 12}" r="6" fill="${p.accent}" />`);
        y += 42;
      } else if (step.kind === 'partition') {
        parts.push(`<text x="${x}" y="${y + 12}" text-anchor="middle" fill="${p.muted}" font-family="JetBrains Mono, monospace" font-size="11" font-weight="600">${escapeXml(step.label)}</text>`);
        y += 32;
      } else if (step.kind === 'action') {
        const bw = Math.min(250, Math.max(130, step.label.length * 7 + 28));
        parts.push(`<rect x="${x - bw / 2}" y="${y}" width="${bw}" height="36" rx="18" fill="${p.surface}" stroke="${p.border}" stroke-width="1.5" />`);
        parts.push(`<text x="${x}" y="${y + 22}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="12" font-weight="500">${escapeXml(truncateText(step.label, 34))}</text>`);
        y += 56;
      } else if (step.kind === 'decision') {
        const dw = 156;
        const dh = 46;
        parts.push(`<polygon points="${x},${y} ${x + dw / 2},${y + dh / 2} ${x},${y + dh} ${x - dw / 2},${y + dh / 2}" fill="${p.accentSoft}" stroke="${p.accent}" stroke-width="1.5" />`);
        parts.push(`<text x="${x}" y="${y + dh / 2 + 4}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="11.5" font-weight="600">${escapeXml(truncateText(step.label, 22))}</text>`);

        const leftX = x - 150;
        const rightX = x + 150;
        const branchStart = y + dh + 24;

        parts.push(`<path d="M ${x - dw / 2} ${y + dh / 2} H ${leftX} V ${branchStart}" fill="none" stroke="${p.line}" stroke-width="1.4" marker-end="url(#arrow-solid)" />`);
        parts.push(`<text x="${x - dw / 2 - 12}" y="${y + dh / 2 - 6}" text-anchor="end" fill="${p.accent}" font-family="JetBrains Mono, monospace" font-size="10">${escapeXml(step.yesLabel || 'yes')}</text>`);

        parts.push(`<path d="M ${x + dw / 2} ${y + dh / 2} H ${rightX} V ${branchStart}" fill="none" stroke="${p.line}" stroke-width="1.4" marker-end="url(#arrow-solid)" />`);
        parts.push(`<text x="${x + dw / 2 + 12}" y="${y + dh / 2 - 6}" text-anchor="start" fill="${p.muted}" font-family="JetBrains Mono, monospace" font-size="10">${escapeXml(step.noLabel || 'no')}</text>`);

        const endLeft = renderFlow(step.branchYes ?? [], leftX, branchStart);
        const endRight = renderFlow(step.branchNo ?? [], rightX, branchStart);
        const mergeY = Math.max(endLeft, endRight) + 8;

        parts.push(`<path d="M ${leftX} ${endLeft - 18} V ${mergeY} H ${x}" fill="none" stroke="${p.line}" stroke-width="1.4" />`);
        parts.push(`<path d="M ${rightX} ${endRight - 18} V ${mergeY} H ${x}" fill="none" stroke="${p.line}" stroke-width="1.4" />`);
        parts.push(`<circle cx="${x}" cy="${mergeY}" r="5" fill="${p.bg}" stroke="${p.line}" stroke-width="1.5" />`);
        y = mergeY + 28;
      }
    });
    return y;
  };

  curY = renderFlow(steps, cx, curY);
  const height = Math.max(240, curY + 24);
  return { svg: [svgHeader(width, height, p, parsed.title), ...parts, '</svg>'].join('\n'), width, height };
}

function renderStateSvg(parsed: ParsedDiagram, p: Palette): RenderedSvg {
  const { states, transitions } = parsed.stateDiagram!;
  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(states.length))));
  const nodeW = 176;
  const gapX = 74;
  const gapY = 70;
  const padX = 52;
  const topY = parsed.title ? 66 : 38;

  const placed = states.map((s, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const h = s.isStart || s.isEnd ? 32 : 44 + s.descriptions.length * 18;
    const w = s.isStart || s.isEnd ? 32 : nodeW;
    return {
      state: s,
      x: padX + col * (nodeW + gapX) + (s.isStart || s.isEnd ? (nodeW - w) / 2 : 0),
      y: topY + row * (72 + gapY),
      w,
      h,
    };
  });

  const rows = Math.max(1, Math.ceil(states.length / cols));
  const width = Math.max(540, padX * 2 + cols * nodeW + Math.max(0, cols - 1) * gapX);
  const height = Math.max(240, topY + rows * (72 + gapY) + 28);
  const sMap = new Map(placed.map((pl) => [pl.state.id, pl]));
  const parts: string[] = [svgHeader(width, height, p, parsed.title)];

  transitions.forEach((tr) => {
    const a = sMap.get(tr.from);
    const b = sMap.get(tr.to);
    if (!a || !b) return;
    const ax = a.x + a.w / 2;
    const ay = a.y + a.h / 2;
    const bx = b.x + b.w / 2;
    const by = b.y + b.h / 2;
    const dx = bx - ax;
    const dy = by - ay;
    const sx = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? a.x + a.w : a.x) : ax;
    const sy = Math.abs(dx) > Math.abs(dy) ? ay : (dy > 0 ? a.y + a.h : a.y);
    const ex = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? b.x : b.x + b.w) : bx;
    const ey = Math.abs(dx) > Math.abs(dy) ? by : (dy > 0 ? b.y : b.y + b.h);

    parts.push(`<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="${p.line}" stroke-width="1.5" marker-end="url(#arrow-solid)" />`);
    if (tr.label) {
      const mx = (sx + ex) / 2;
      const my = (sy + ey) / 2;
      const lw = Math.max(44, tr.label.length * 6.4 + 12);
      parts.push(`<rect x="${mx - lw / 2}" y="${my - 10}" width="${lw}" height="18" rx="3" fill="${p.bg}" />`);
      parts.push(`<text x="${mx}" y="${my + 3}" text-anchor="middle" fill="${p.muted}" font-family="DM Sans, sans-serif" font-size="10.5">${escapeXml(truncateText(tr.label, 24))}</text>`);
    }
  });

  placed.forEach((pl) => {
    const s = pl.state;
    if (s.isStart) {
      parts.push(`<circle cx="${pl.x + 16}" cy="${pl.y + 16}" r="11" fill="${p.accent}" />`);
    } else if (s.isEnd) {
      parts.push(`<circle cx="${pl.x + 16}" cy="${pl.y + 16}" r="12" fill="${p.bg}" stroke="${p.accent}" stroke-width="2" />`);
      parts.push(`<circle cx="${pl.x + 16}" cy="${pl.y + 16}" r="6.5" fill="${p.accent}" />`);
    } else {
      parts.push(`<rect x="${pl.x}" y="${pl.y}" width="${pl.w}" height="${pl.h}" rx="12" fill="${p.surface}" stroke="${p.border}" stroke-width="1.5" />`);
      parts.push(`<text x="${pl.x + pl.w / 2}" y="${pl.y + 24}" text-anchor="middle" fill="${p.text}" font-family="DM Sans, sans-serif" font-size="12.5" font-weight="600">${escapeXml(truncateText(s.label, 22))}</text>`);
      if (s.descriptions.length > 0) {
        parts.push(`<line x1="${pl.x}" y1="${pl.y + 34}" x2="${pl.x + pl.w}" y2="${pl.y + 34}" stroke="${p.border}" stroke-width="1" />`);
        s.descriptions.forEach((d, dIdx) => {
          parts.push(`<text x="${pl.x + 12}" y="${pl.y + 50 + dIdx * 18}" fill="${p.muted}" font-family="JetBrains Mono, monospace" font-size="10.5">${escapeXml(truncateText(d, 24))}</text>`);
        });
      }
    }
  });

  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}

function renderMindMapSvg(parsed: ParsedDiagram, p: Palette): RenderedSvg {
  const { root } = parsed.mindmap!;
  const width = 760;
  const leafGap = 44;

  const countLeaves = (node: MindMapNode): number =>
    node.children.length === 0 ? 1 : node.children.reduce((s, c) => s + countLeaves(c), 0);

  const totalLeaves = Math.max(2, countLeaves(root));
  const height = Math.max(280, totalLeaves * leafGap + 88);
  const parts: string[] = [svgHeader(width, height, p, parsed.title)];

  const drawNode = (node: MindMapNode, x: number, yTop: number, yBot: number, depth: number) => {
    const cy = (yTop + yBot) / 2;
    const bw = Math.min(180, Math.max(96, node.label.length * 7.2 + 24));
    const bh = 32;

    if (node.children.length > 0) {
      let cur = yTop;
      const total = countLeaves(node);
      node.children.forEach((child) => {
        const weight = countLeaves(child);
        const span = ((yBot - yTop) * weight) / total;
        const childX = x + bw + 56;
        const childCy = cur + span / 2;
        parts.push(`<path d="M ${x + bw} ${cy} C ${x + bw + 28} ${cy}, ${childX - 28} ${childCy}, ${childX} ${childCy}" fill="none" stroke="${p.border}" stroke-width="1.5" />`);
        drawNode(child, childX, cur, cur + span, depth + 1);
        cur += span;
      });
    }

    const fill = depth === 0 ? p.accent : depth === 1 ? p.accentSoft : p.surface;
    const stroke = depth === 0 ? p.accent : p.border;
    const textFill = depth === 0 ? '#FFFFFF' : p.text;
    parts.push(`<rect x="${x}" y="${cy - bh / 2}" width="${bw}" height="${bh}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`);
    parts.push(`<text x="${x + bw / 2}" y="${cy + 4}" text-anchor="middle" fill="${textFill}" font-family="DM Sans, sans-serif" font-size="12" font-weight="${depth <= 1 ? '600' : '500'}">${escapeXml(truncateText(node.label, 24))}</text>`);
  };

  drawNode(root, 40, parsed.title ? 58 : 30, height - 24, 0);
  parts.push('</svg>');
  return { svg: parts.join('\n'), width, height };
}
