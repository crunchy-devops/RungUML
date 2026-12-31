import { jsPDF } from 'jspdf';
import type { DiagramDocument, WordcraftDocument } from '../types/rungum.ts';
import { parsePlantUML } from './plantuml/parser.ts';
import { renderDiagramToSvg } from './plantuml/renderer.ts';

export function buildDocumentMarkdown(doc: WordcraftDocument, diagrams: DiagramDocument[]): string {
  const dMap = new Map(diagrams.map((d) => [d.slug, d]));
  const lines: string[] = [
    '---',
    `title: "${doc.title.replace(/"/g, '\\"')}"`,
    `slug: "${doc.slug}"`,
    `status: "${doc.status}"`,
    `version: ${doc.version}`,
    `updated_at: "${doc.updatedAt}"`,
    `tags: [${doc.metadata.tags.map((t) => `"${t}"`).join(', ')}]`,
    '---',
    '',
    `# ${doc.title}`,
    '',
    `> ${doc.subtitle}`,
    '',
  ];

  for (const blk of doc.blocks) {
    if (blk.type === 'heading') {
      lines.push(`${'#'.repeat(Math.min(3, Math.max(1, blk.level ?? 2)))} ${blk.content}`, '');
    } else if (blk.type === 'paragraph') {
      lines.push(blk.content, '');
    } else if (blk.type === 'callout') {
      lines.push(`> **${(blk.calloutTone ?? 'note').toUpperCase()}:** ${blk.content}`, '');
    } else if (blk.type === 'code') {
      lines.push(`\`\`\`${blk.language ?? ''}`, blk.content, '```', '');
    } else if (blk.type === 'diagram') {
      const diag = blk.diagramSlug ? dMap.get(blk.diagramSlug) : undefined;
      if (diag) {
        lines.push(`<!-- diagram:${diag.slug} (v${diag.version}) -->`, '```plantuml', diag.source, '```');
        if (blk.caption) lines.push(`*${blk.caption}*`);
        lines.push('');
      } else {
        lines.push(`<!-- Missing diagram: ${blk.diagramSlug ?? 'unset'} -->`, '');
      }
    } else if (blk.type === 'table' && blk.tableHeaders) {
      lines.push(`| ${blk.tableHeaders.join(' | ')} |`);
      lines.push(`| ${blk.tableHeaders.map(() => '---').join(' | ')} |`);
      for (const row of blk.tableRows ?? []) {
        lines.push(`| ${row.join(' | ')} |`);
      }
      lines.push('');
    } else if (blk.type === 'checklist') {
      if (blk.content) lines.push(`**${blk.content}**`, '');
      for (const item of blk.checklistItems ?? []) {
        lines.push(`- [${item.checked ? 'x' : ' '}] ${item.text}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

export function triggerFileDownload(filename: string, content: string | Blob, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function svgToPngDataUrl(svgString: string, width: number, height: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const scale = 2;
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/png'));
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to rasterize SVG'));
    };
    img.src = url;
  });
}

export async function exportDiagramAsPng(diagram: DiagramDocument): Promise<void> {
  const parsed = parsePlantUML(diagram.source, diagram.type);
  const rendered = renderDiagramToSvg(parsed, diagram.metadata.theme || 'editorial');
  const dataUrl = await svgToPngDataUrl(rendered.svg, rendered.width, rendered.height);
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  triggerFileDownload(`${diagram.slug}.png`, blob, 'image/png');
}

export async function exportDocumentAsPdf(doc: WordcraftDocument, diagrams: DiagramDocument[]): Promise<void> {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 48;
  const maxW = pageW - margin * 2;
  let y = 56;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 54) {
      pdf.addPage();
      y = 54;
    }
  };

  // Document Title Block
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(20);
  pdf.setTextColor(15, 23, 42);
  const titleLines = pdf.splitTextToSize(doc.title, maxW) as string[];
  pdf.text(titleLines, margin, y);
  y += titleLines.length * 24 + 4;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10.5);
  pdf.setTextColor(71, 85, 105);
  const subLines = pdf.splitTextToSize(doc.subtitle, maxW) as string[];
  pdf.text(subLines, margin, y);
  y += subLines.length * 14 + 8;

  pdf.setFontSize(8.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`rungUML Wordcraft Specification  ·  Status: ${doc.status.replace('_', ' ')}  ·  Version ${doc.version}  ·  ${new Date(doc.updatedAt).toLocaleDateString()}`, margin, y);
  y += 12;
  pdf.setDrawColor(226, 232, 240);
  pdf.line(margin, y, pageW - margin, y);
  y += 22;

  const dMap = new Map(diagrams.map((d) => [d.slug, d]));

  for (const blk of doc.blocks) {
    if (blk.type === 'heading') {
      const size = blk.level === 1 ? 15 : blk.level === 2 ? 13 : 11.5;
      ensureSpace(32);
      y += 6;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(size);
      pdf.setTextColor(15, 23, 42);
      const lines = pdf.splitTextToSize(blk.content, maxW) as string[];
      pdf.text(lines, margin, y);
      y += lines.length * (size + 4) + 6;
    } else if (blk.type === 'paragraph') {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10.5);
      pdf.setTextColor(30, 41, 59);
      const lines = pdf.splitTextToSize(blk.content, maxW) as string[];
      ensureSpace(lines.length * 15 + 12);
      pdf.text(lines, margin, y);
      y += lines.length * 15 + 10;
    } else if (blk.type === 'callout') {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(10);
      const text = `${(blk.calloutTone ?? 'note').toUpperCase()}: ${blk.content}`;
      const lines = pdf.splitTextToSize(text, maxW - 24) as string[];
      const boxH = lines.length * 14 + 20;
      ensureSpace(boxH + 12);
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(203, 213, 225);
      pdf.roundedRect(margin, y - 4, maxW, boxH, 4, 4, 'FD');
      pdf.setTextColor(15, 23, 42);
      pdf.text(lines, margin + 12, y + 12);
      y += boxH + 12;
    } else if (blk.type === 'code') {
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(8.5);
      const lines = pdf.splitTextToSize(blk.content, maxW - 20) as string[];
      const boxH = lines.length * 12 + 18;
      ensureSpace(boxH + 12);
      pdf.setFillColor(241, 245, 249);
      pdf.setDrawColor(226, 232, 240);
      pdf.roundedRect(margin, y - 4, maxW, boxH, 4, 4, 'FD');
      pdf.setTextColor(15, 23, 42);
      pdf.text(lines, margin + 10, y + 10);
      y += boxH + 12;
    } else if (blk.type === 'diagram') {
      const diag = blk.diagramSlug ? dMap.get(blk.diagramSlug) : undefined;
      if (diag) {
        const parsed = parsePlantUML(diag.source, diag.type);
        const rendered = renderDiagramToSvg(parsed, 'editorial');
        try {
          const png = await svgToPngDataUrl(rendered.svg, rendered.width, rendered.height);
          const ratio = Math.min(maxW / rendered.width, 280 / rendered.height, 1);
          const imgW = rendered.width * ratio;
          const imgH = rendered.height * ratio;
          ensureSpace(imgH + 38);
          pdf.setDrawColor(226, 232, 240);
          pdf.roundedRect(margin, y, maxW, imgH + 16, 4, 4, 'S');
          pdf.addImage(png, 'PNG', margin + (maxW - imgW) / 2, y + 8, imgW, imgH);
          y += imgH + 26;
          if (blk.caption) {
            pdf.setFont('helvetica', 'italic');
            pdf.setFontSize(9);
            pdf.setTextColor(100, 116, 139);
            const capLines = pdf.splitTextToSize(blk.caption, maxW) as string[];
            pdf.text(capLines, margin, y);
            y += capLines.length * 12 + 10;
          }
        } catch {
          ensureSpace(24);
          pdf.setFont('helvetica', 'italic');
          pdf.setFontSize(9.5);
          pdf.text(`[Diagram: ${diag.name}]`, margin, y);
          y += 20;
        }
      }
    } else if (blk.type === 'table' && blk.tableHeaders) {
      const rows = [blk.tableHeaders, ...(blk.tableRows ?? [])];
      const colW = maxW / Math.max(1, blk.tableHeaders.length);
      const totalH = rows.length * 22 + 12;
      ensureSpace(totalH);
      rows.forEach((row, rIdx) => {
        if (rIdx === 0) {
          pdf.setFillColor(241, 245, 249);
          pdf.rect(margin, y - 12, maxW, 20, 'F');
          pdf.setFont('helvetica', 'bold');
        } else {
          pdf.setFont('helvetica', 'normal');
        }
        pdf.setFontSize(8.5);
        pdf.setTextColor(15, 23, 42);
        row.forEach((cell, cIdx) => {
          const text = cell.length > 24 ? `${cell.slice(0, 22)}…` : cell;
          pdf.text(text, margin + cIdx * colW + 6, y + 1);
        });
        pdf.setDrawColor(226, 232, 240);
        pdf.line(margin, y + 8, pageW - margin, y + 8);
        y += 22;
      });
      y += 8;
    } else if (blk.type === 'checklist') {
      ensureSpace(24 + (blk.checklistItems?.length ?? 0) * 16);
      if (blk.content) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10.5);
        pdf.setTextColor(15, 23, 42);
        pdf.text(blk.content, margin, y);
        y += 16;
      }
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      for (const item of blk.checklistItems ?? []) {
        pdf.setTextColor(30, 41, 59);
        pdf.text(`${item.checked ? '[x]' : '[ ]'}  ${item.text}`, margin + 8, y);
        y += 16;
      }
      y += 8;
    }
  }

  // Page numbers
  const totalPages = pdf.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(148, 163, 184);
    pdf.text(`rungUML  ·  ${doc.slug}  ·  Page ${i} of ${totalPages}`, margin, pageH - 24);
  }

  pdf.save(`${doc.slug}.pdf`);
}
