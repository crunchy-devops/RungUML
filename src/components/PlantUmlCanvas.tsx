import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Grid, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { DiagramType } from '../types/rungum.ts';
import { parsePlantUML } from '../lib/plantuml/parser.ts';
import { renderDiagramToSvg, type DiagramTheme } from '../lib/plantuml/renderer.ts';
import { triggerFileDownload } from '../lib/exporters.ts';

interface PlantUmlCanvasProps {
  source: string;
  type?: DiagramType;
  slug?: string;
  theme?: DiagramTheme;
  compact?: boolean;
  onThemeChange?: (theme: DiagramTheme) => void;
  onExportPng?: () => void;
}

export const PlantUmlCanvas: React.FC<PlantUmlCanvasProps> = ({
  source,
  type,
  slug = 'diagram',
  theme = 'editorial',
  compact = false,
  onThemeChange,
  onExportPng,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [showGrid, setShowGrid] = useState<boolean>(!compact);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const parsed = useMemo(() => parsePlantUML(source, type), [source, type]);
  const rendered = useMemo(() => renderDiagramToSvg(parsed, theme), [parsed, theme]);

  // Render SVG through a Blob URL inside <img> so vector rendering is 100% sandboxed with zero dangerouslySetInnerHTML
  const [blobUrl, setBlobUrl] = useState<string>('');
  useEffect(() => {
    const blob = new Blob([rendered.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [rendered.svg]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (compact) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleDownloadSvg = () => {
    triggerFileDownload(`${slug}.svg`, rendered.svg, 'image/svg+xml;charset=utf-8');
  };

  if (compact) {
    return (
      <div className="w-full overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 flex justify-center">
        {blobUrl ? (
          <img
            src={blobUrl}
            alt={parsed.title || slug}
            className="max-w-full h-auto select-none warm:sepia-[0.12] warm:brightness-[0.985]"
            style={{ maxHeight: 420 }}
          />
        ) : (
          <div className="py-12 text-xs text-slate-500">Rendering diagram…</div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#0F172A]">
      {/* Canvas Controls Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-[#F8F9FA] dark:bg-[#111827] shrink-0">
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums min-w-0 truncate">
          <span className="font-medium text-slate-700 dark:text-slate-200 capitalize">{parsed.detectedType}</span>
          <span aria-hidden="true">·</span>
          <span>{parsed.stats.nodes} nodes</span>
          <span aria-hidden="true">·</span>
          <span>{parsed.stats.edges} edges</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onThemeChange && (
            <div className="flex items-center bg-slate-200/70 dark:bg-slate-800 rounded-md p-0.5 mr-1">
              {(['editorial', 'blueprint', 'slate'] as DiagramTheme[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onThemeChange(t)}
                  className={`px-2 py-1 text-xs rounded transition-colors capitalize whitespace-nowrap shrink-0 ${
                    theme === t
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white font-medium shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
            title="Zoom out"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 w-10 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            title="Zoom in"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleResetView}
            title="Reset zoom and pan"
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            title="Toggle architectural grid"
            className={`p-1.5 rounded-md transition-colors ${
              showGrid
                ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={handleDownloadSvg}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            SVG
          </button>
          {onExportPng && (
            <button
              type="button"
              onClick={onExportPng}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              PNG
            </button>
          )}
        </div>
      </div>

      {/* Interactive Viewport */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={`flex-1 min-h-0 overflow-hidden relative flex items-center justify-center cursor-grab active:cursor-grabbing select-none ${
          showGrid ? 'canvas-grid-light warm:canvas-grid-warm dark:canvas-grid-dark' : ''
        }`}
      >
        <div
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: dragRef.current.active ? 'none' : 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
          className="p-6"
        >
          {blobUrl ? (
            <img
              src={blobUrl}
              alt={parsed.title || slug}
              draggable={false}
              className="max-w-none shadow-sm rounded-lg border border-slate-200/80 warm:border-[#D9C89A] dark:border-slate-800 warm:sepia-[0.14] warm:brightness-[0.985]"
              style={{ width: rendered.width, height: rendered.height }}
            />
          ) : (
            <div className="text-sm text-slate-500">Preparing diagram preview…</div>
          )}
        </div>
      </div>
    </div>
  );
};
