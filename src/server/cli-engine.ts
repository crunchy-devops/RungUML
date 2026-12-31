import crypto from 'node:crypto';
import type { CliExecutionResult, DiagramType, Role } from '../types/rungum.ts';
import { parsePlantUML } from '../lib/plantuml/parser.ts';
import { hasRequiredRole } from './auth.ts';
import { store } from './store.ts';

interface CliContext {
  actorEmail: string;
  actorName: string;
  actorRole: Role;
  onMutate: (eventType: string, payload: unknown) => void;
}

function tokenizeArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function readFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

export function compileDocumentMarkdown(docIdOrSlug: string): string | null {
  const doc = store.findDocument(docIdOrSlug);
  if (!doc) return null;
  const diagrams = store.listDiagrams();
  const dMap = new Map(diagrams.map((d) => [d.slug, d]));

  const lines: string[] = [
    '---',
    `title: "${doc.title.replace(/"/g, '\\"')}"`,
    `slug: "${doc.slug}"`,
    `status: "${doc.status}"`,
    `version: ${doc.version}`,
    `updated_at: "${doc.updatedAt}"`,
    '---',
    '',
    `# ${doc.title}`,
    '',
    `> ${doc.subtitle}`,
    '',
  ];

  for (const blk of doc.blocks) {
    if (blk.type === 'heading') {
      const prefix = '#'.repeat(Math.min(3, Math.max(1, blk.level ?? 2)));
      lines.push(`${prefix} ${blk.content}`, '');
    } else if (blk.type === 'paragraph') {
      lines.push(blk.content, '');
    } else if (blk.type === 'callout') {
      const tone = (blk.calloutTone ?? 'note').toUpperCase();
      lines.push(`> **${tone}:** ${blk.content}`, '');
    } else if (blk.type === 'code') {
      lines.push(`\`\`\`${blk.language ?? ''}`, blk.content, '```', '');
    } else if (blk.type === 'diagram') {
      const diag = blk.diagramSlug ? dMap.get(blk.diagramSlug) : undefined;
      if (diag) {
        lines.push(`<!-- diagram:${diag.slug} (v${diag.version}) -->`, '```plantuml', diag.source, '```');
        if (blk.caption) lines.push(`*${blk.caption}*`);
        lines.push('');
      } else {
        lines.push(`<!-- Missing diagram embed: ${blk.diagramSlug ?? 'unset'} -->`, '');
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

const HELP_TEXT = `rungUML Developer & Agentic CLI
Usage: runguml <resource> <action> [options]

Diagrams:
  runguml diagrams list [--type sequence|class|component|activity|state|mindmap] [--json]
  runguml diagrams create --name "Payment Auth" --type sequence
  runguml diagrams validate <id|slug>

Wordcraft Documents:
  runguml docs list [--json]
  runguml docs create --title "Service Design Spec"
  runguml docs embed <docId|slug> <diagramSlug> [--caption "Figure caption"]
  runguml docs export <docId|slug> --format md|json

PostgreSQL JSONB Query Engine:
  runguml query --collection diagrams|documents --path "metadata.tags=rbac"

RBAC & Governance:
  runguml rbac list
  runguml rbac grant <email> <owner|editor|reviewer|viewer>

Agentic Workflows:
  runguml workflow run validate-all-diagrams
  runguml workflow run sync-architecture-spec
  runguml workflow run release-doc-bundle`;

export function executeCliCommand(rawCommand: string, ctx: CliContext): CliExecutionResult {
  const started = Date.now();
  const trimmed = rawCommand.trim();
  const tokens = tokenizeArgs(trimmed);
  const done = (ok: boolean, exitCode: number, output: string, data?: unknown): CliExecutionResult => ({
    ok,
    command: trimmed,
    exitCode,
    output,
    data,
    durationMs: Math.max(1, Date.now() - started),
    timestamp: new Date().toISOString(),
  });

  if (tokens.length === 0) {
    return done(false, 1, 'Empty command. Run "runguml help" for usage.');
  }

  const firstToken = tokens[0].toLowerCase();
  const args = firstToken === 'runguml' || firstToken === 'rungum' ? tokens.slice(1) : tokens;
  const cmd = (args[0] ?? 'help').toLowerCase();
  const sub = (args[1] ?? '').toLowerCase();
  const asJson = args.includes('--json');

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    return done(true, 0, HELP_TEXT);
  }

  // DIAGRAMS
  if (cmd === 'diagrams') {
    if (sub === 'list') {
      const typeFilter = readFlag(args, '--type');
      const items = store
        .listDiagrams()
        .filter((d) => (!typeFilter ? true : d.type === typeFilter));
      if (asJson) {
        return done(true, 0, JSON.stringify(items, null, 2), items);
      }
      const rows = items.map(
        (d) => `${d.id.padEnd(18)} ${d.slug.padEnd(28)} ${d.type.padEnd(11)} v${String(d.version).padEnd(4)} ${d.name}`,
      );
      return done(
        true,
        0,
        [`ID                 SLUG                         TYPE        VER  NAME`, ...rows].join('\n'),
        items,
      );
    }

    if (sub === 'create') {
      if (!hasRequiredRole(ctx.actorRole, 'editor')) {
        return done(false, 403, `Permission denied: role "${ctx.actorRole}" requires "editor" or higher to create diagrams.`);
      }
      const name = readFlag(args, '--name') || 'Untitled Agent Diagram';
      const type = (readFlag(args, '--type') || 'sequence') as DiagramType;
      const customSource = readFlag(args, '--source');
      const defaultSource =
        customSource ||
        `@startuml\ntitle ${name}\nparticipant "Agent" as A\nparticipant "rungUML API" as B\nA -> B : Automate workflow\nB --> A : 200 OK (JSONB saved)\n@enduml`;
      const created = store.createDiagram({
        name,
        type,
        source: defaultSource,
        tags: [type, 'cli-generated'],
        actorEmail: ctx.actorEmail,
      });
      store.appendAudit({
        actorEmail: ctx.actorEmail,
        actorRole: ctx.actorRole,
        action: 'cli.diagram.create',
        resourceType: 'diagram',
        resourceId: created.id,
        summary: `CLI created diagram "${created.name}" (${created.slug})`,
      });
      ctx.onMutate('diagram:created', created);
      return done(true, 0, JSON.stringify({ created: created.id, slug: created.slug, version: created.version }, null, 2), created);
    }

    if (sub === 'validate') {
      const target = args[2];
      if (!target) return done(false, 2, 'Usage: runguml diagrams validate <id|slug>');
      const diag = store.findDiagram(target);
      if (!diag) return done(false, 404, `Diagram not found: ${target}`);
      const parsed = parsePlantUML(diag.source, diag.type);
      const report = {
        id: diag.id,
        slug: diag.slug,
        detectedType: parsed.detectedType,
        valid: parsed.diagnostics.filter((d) => d.severity === 'error').length === 0,
        stats: parsed.stats,
        diagnostics: parsed.diagnostics,
      };
      return done(report.valid, report.valid ? 0 : 1, JSON.stringify(report, null, 2), report);
    }

    return done(false, 2, `Unknown diagrams subcommand "${sub}". Try: list, create, validate.`);
  }

  // DOCS
  if (cmd === 'docs') {
    if (sub === 'list') {
      const docs = store.listDocuments();
      if (asJson) return done(true, 0, JSON.stringify(docs, null, 2), docs);
      const rows = docs.map(
        (d) =>
          `${d.id.padEnd(16)} ${d.slug.padEnd(32)} ${d.status.padEnd(11)} ${String(d.blocks.length).padEnd(7)} ${d.title}`,
      );
      return done(true, 0, [`ID               SLUG                             STATUS      BLOCKS  TITLE`, ...rows].join('\n'), docs);
    }

    if (sub === 'create') {
      if (!hasRequiredRole(ctx.actorRole, 'editor')) {
        return done(false, 403, `Permission denied: role "${ctx.actorRole}" requires "editor" to create Wordcraft docs.`);
      }
      const title = readFlag(args, '--title') || 'Automated System Specification';
      const subtitle = readFlag(args, '--subtitle');
      const created = store.createDocument({
        title,
        subtitle,
        actorEmail: ctx.actorEmail,
        actorName: ctx.actorName,
      });
      store.appendAudit({
        actorEmail: ctx.actorEmail,
        actorRole: ctx.actorRole,
        action: 'cli.doc.create',
        resourceType: 'document',
        resourceId: created.id,
        summary: `CLI created Wordcraft doc "${created.title}"`,
      });
      ctx.onMutate('document:created', created);
      return done(true, 0, JSON.stringify({ id: created.id, slug: created.slug, version: created.version }, null, 2), created);
    }

    if (sub === 'embed') {
      if (!hasRequiredRole(ctx.actorRole, 'editor')) {
        return done(false, 403, `Permission denied: role "${ctx.actorRole}" requires "editor" to embed diagrams.`);
      }
      const docRef = args[2];
      const diagRef = args[3];
      if (!docRef || !diagRef) {
        return done(false, 2, 'Usage: runguml docs embed <docId|slug> <diagramSlug> [--caption "..."]');
      }
      const doc = store.findDocument(docRef);
      const diag = store.findDiagram(diagRef);
      if (!doc) return done(false, 404, `Document not found: ${docRef}`);
      if (!diag) return done(false, 404, `Diagram not found: ${diagRef}`);
      const caption = readFlag(args, '--caption') || `Embedded diagram: ${diag.name}`;
      const nextBlocks = [
        ...doc.blocks,
        {
          id: `blk-${crypto.randomBytes(3).toString('hex')}`,
          type: 'diagram' as const,
          content: '',
          diagramSlug: diag.slug,
          caption,
        },
      ];
      const updated = store.updateDocument(doc.id, { blocks: nextBlocks }, ctx.actorEmail);
      store.appendAudit({
        actorEmail: ctx.actorEmail,
        actorRole: ctx.actorRole,
        action: 'cli.doc.embed',
        resourceType: 'document',
        resourceId: doc.id,
        summary: `CLI embedded diagram "${diag.slug}" into "${doc.title}"`,
      });
      ctx.onMutate('document:updated', updated);
      return done(true, 0, `Embedded diagram "${diag.slug}" into "${doc.title}" (now v${updated?.version}, ${nextBlocks.length} blocks).`, updated);
    }

    if (sub === 'export') {
      const docRef = args[2];
      const format = (readFlag(args, '--format') || 'md').toLowerCase();
      if (!docRef) return done(false, 2, 'Usage: runguml docs export <docId|slug> --format md|json');
      const doc = store.findDocument(docRef);
      if (!doc) return done(false, 404, `Document not found: ${docRef}`);
      if (format === 'json') {
        return done(true, 0, JSON.stringify(doc, null, 2), doc);
      }
      const md = compileDocumentMarkdown(doc.id) ?? '';
      return done(true, 0, md, { format: 'md', slug: doc.slug, bytes: md.length });
    }

    return done(false, 2, `Unknown docs subcommand "${sub}". Try: list, create, embed, export.`);
  }

  // JSONB QUERY
  if (cmd === 'query') {
    const collection = (readFlag(args, '--collection') || 'diagrams') as 'diagrams' | 'documents';
    const expr = readFlag(args, '--path') || '*';
    if (collection !== 'diagrams' && collection !== 'documents') {
      return done(false, 2, '--collection must be "diagrams" or "documents".');
    }
    const results = store.queryJsonb(collection, expr);
    return done(true, 0, JSON.stringify({ collection, query: expr, count: results.length, results }, null, 2), results);
  }

  // RBAC
  if (cmd === 'rbac') {
    if (sub === 'list') {
      const users = store.getPublicState().users;
      if (asJson) return done(true, 0, JSON.stringify(users, null, 2), users);
      if (users.length === 0) {
        return done(true, 0, 'No registered workspace members yet. Sign in or claim ownership in Access & Storage.');
      }
      const rows = users.map((u) => `${u.email.padEnd(28)} ${u.role.padEnd(10)} ${u.name}`);
      return done(true, 0, [`EMAIL                        ROLE       NAME`, ...rows].join('\n'), users);
    }

    if (sub === 'grant') {
      if (!hasRequiredRole(ctx.actorRole, 'owner')) {
        return done(false, 403, `Permission denied: only workspace "owner" can grant RBAC roles (current: ${ctx.actorRole}).`);
      }
      const email = args[2];
      const role = args[3] as Role;
      if (!email || !['owner', 'editor', 'reviewer', 'viewer'].includes(role)) {
        return done(false, 2, 'Usage: runguml rbac grant <email> <owner|editor|reviewer|viewer>');
      }
      const user = store.findUserByEmail(email);
      if (!user) return done(false, 404, `User not found: ${email}`);
      const updated = store.updateUserRole(user.id, role);
      store.appendAudit({
        actorEmail: ctx.actorEmail,
        actorRole: ctx.actorRole,
        action: 'cli.rbac.grant',
        resourceType: 'rbac',
        resourceId: user.id,
        summary: `Granted role "${role}" to ${user.email}`,
      });
      ctx.onMutate('rbac:updated', updated);
      return done(true, 0, `Updated ${user.email} role -> ${role}`, updated);
    }

    return done(false, 2, `Unknown rbac subcommand "${sub}". Try: list, grant.`);
  }

  // WORKFLOWS
  if (cmd === 'workflow' && sub === 'run') {
    const pipeline = args[2] || '';
    if (pipeline === 'validate-all-diagrams') {
      const results = store.listDiagrams().map((d) => {
        const parsed = parsePlantUML(d.source, d.type);
        const errors = parsed.diagnostics.filter((x) => x.severity === 'error');
        return {
          slug: d.slug,
          type: parsed.detectedType,
          nodes: parsed.stats.nodes,
          edges: parsed.stats.edges,
          errors: errors.length,
          warnings: parsed.diagnostics.length - errors.length,
          status: errors.length === 0 ? 'PASS' : 'FAIL',
        };
      });
      const allPass = results.every((r) => r.status === 'PASS');
      return done(allPass, allPass ? 0 : 1, JSON.stringify({ pipeline, status: allPass ? 'PASS' : 'FAIL', diagrams: results }, null, 2), results);
    }

    if (pipeline === 'sync-architecture-spec') {
      const doc = store.listDocuments()[0];
      const diagrams = store.listDiagrams();
      const embeddedSlugs = new Set(doc?.blocks.filter((b) => b.type === 'diagram').map((b) => b.diagramSlug));
      const missing = diagrams.filter((d) => !embeddedSlugs.has(d.slug)).map((d) => d.slug);
      return done(
        true,
        0,
        JSON.stringify(
          {
            pipeline,
            targetDoc: doc?.slug,
            embeddedCount: embeddedSlugs.size,
            unlinkedDiagrams: missing,
            recommendation:
              missing.length > 0
                ? `Run: runguml docs embed ${doc?.slug} ${missing[0]}`
                : 'All workspace diagrams are linked in the primary specification.',
          },
          null,
          2,
        ),
      );
    }

    if (pipeline === 'release-doc-bundle') {
      const bundle = store.listDocuments().map((d) => {
        const md = compileDocumentMarkdown(d.id) ?? '';
        return {
          id: d.id,
          slug: d.slug,
          status: d.status,
          version: d.version,
          markdownBytes: Buffer.byteLength(md, 'utf8'),
          embeddedDiagrams: d.blocks.filter((b) => b.type === 'diagram').length,
        };
      });
      return done(true, 0, JSON.stringify({ pipeline, generatedAt: new Date().toISOString(), artifacts: bundle }, null, 2), bundle);
    }

    return done(
      false,
      2,
      `Unknown workflow "${pipeline}". Available: validate-all-diagrams, sync-architecture-spec, release-doc-bundle`,
    );
  }

  return done(false, 127, `Unknown command "${cmd}". Run "runguml help" to view available commands.`);
}
