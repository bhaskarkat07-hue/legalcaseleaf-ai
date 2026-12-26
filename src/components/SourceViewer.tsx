import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Save,
  X,
} from 'lucide-react';
import { apiFetch, formatTimestamp } from '../lib/api';
import type { LegalSource, SourcePage, VerifiedCitation } from '../types';

interface Props {
  sourceId: string | null;
  activeCitation: VerifiedCitation | null;
  onClose: () => void;
  onSourceUpdated: () => void;
}

function HighlightedText({ text, quote }: { text: string; quote?: string }) {
  if (!quote || quote.trim().length < 6) {
    return <div className="whitespace-pre-wrap text-[13.5px] leading-[1.68] text-[#1B2420]">{text}</div>;
  }

  const idx = text.toLowerCase().indexOf(quote.trim().slice(0, 60).toLowerCase());
  if (idx < 0) {
    return <div className="whitespace-pre-wrap text-[13.5px] leading-[1.68] text-[#1B2420]">{text}</div>;
  }
  const end = Math.min(text.length, idx + quote.trim().length);
  return (
    <div className="whitespace-pre-wrap text-[13.5px] leading-[1.68] text-[#1B2420]">
      {text.slice(0, idx)}
      <mark className="rounded bg-[#F5E7B8] px-0.5 text-[#143628] underline decoration-[#9E7B2F] decoration-1 underline-offset-2">
        {text.slice(idx, end)}
      </mark>
      {text.slice(end)}
    </div>
  );
}

export const SourceViewer: React.FC<Props> = ({ sourceId, activeCitation, onClose, onSourceUpdated }) => {
  const [source, setSource] = useState<LegalSource | null>(null);
  const [pages, setPages] = useState<SourcePage[]>([]);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [tab, setTab] = useState<'cleaned' | 'raw' | 'pdf'>('cleaned');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfRenderNote, setPdfRenderNote] = useState<string | null>(null);
  const [highlightBoxes, setHighlightBoxes] = useState<Array<{ x: number; y: number; w: number; h: number }>>([]);

  useEffect(() => {
    if (!sourceId) {
      setSource(null);
      setPages([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEditing(false);
    setSaveNotice(null);

    apiFetch<{
      source: LegalSource;
      pages: SourcePage[];
      downloadUrl: string | null;
    }>(`/api/sources/${sourceId}/detail`)
      .then((res) => {
        if (cancelled) return;
        setSource(res.source);
        setPages(res.pages);
        setDownloadUrl(res.downloadUrl);
        const targetPage = activeCitation?.sourceId === sourceId ? activeCitation.pageNumber : 1;
        setPageNumber(Math.max(1, Math.min(targetPage, Math.max(1, res.pages.length))));
        if (res.downloadUrl && res.source.mimeType === 'application/pdf') {
          setTab('pdf');
        } else {
          setTab('cleaned');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err?.message || 'Unable to load source.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sourceId, activeCitation?.chunkId]);

  const currentPage = pages.find((p) => p.pageNumber === pageNumber) || pages[0] || null;

  // Render original PDF page with PDF.js when viewing PDF tab
  useEffect(() => {
    if (tab !== 'pdf' || !downloadUrl || source?.mimeType !== 'application/pdf') return;
    let cancelled = false;
    setPdfRenderNote(null);

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
        const loadingTask = pdfjs.getDocument({ url: downloadUrl });
        const doc = await loadingTask.promise;
        const safeNum = Math.max(1, Math.min(pageNumber, doc.numPages));
        const page = await doc.getPage(safeNum);
        const viewport = page.getViewport({ scale: 1.25 });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;

        // Compute highlight boxes matching active citation quote if region boxes exist
        const quote = activeCitation?.sourceId === source.id ? activeCitation.quote.toLowerCase() : '';
        if (quote && currentPage?.coordinatesAvailable && currentPage.regionBoxes.length > 0) {
          const words = new Set(quote.split(/\s+/).filter((w) => w.length >= 4));
          const hits = currentPage.regionBoxes.filter((b) =>
            b.text
              .toLowerCase()
              .split(/\s+/)
              .some((tok) => words.has(tok.replace(/[^a-z0-9]/g, '')))
          );
          setHighlightBoxes(hits.slice(0, 24));
          if (hits.length === 0) {
            setPdfRenderNote('Page rendered. Exact bounding-box coordinates for that quote are unavailable; compare with the Cleaned Text tab.');
          }
        } else {
          setHighlightBoxes([]);
          setPdfRenderNote(
            currentPage?.coordinatesAvailable
              ? null
              : 'Exact scanned region coordinates are unavailable for this page; inspect the Cleaned Text tab for exact wording.'
          );
        }
      } catch (err: any) {
        if (!cancelled) {
          setPdfRenderNote(`PDF preview unavailable in this browser (${err?.message || 'load error'}). Switch to Cleaned Text or download the original.`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tab, downloadUrl, pageNumber, source?.id, activeCitation?.quote]);

  const handleSaveCorrection = async () => {
    if (!source || !currentPage || !draftText.trim()) return;
    setSaving(true);
    setSaveNotice(null);
    try {
      const res = await apiFetch<{ source: LegalSource; page: SourcePage }>(
        `/api/sources/${source.id}/pages/${currentPage.pageNumber}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ cleanedText: draftText }),
        }
      );
      setSource(res.source);
      setPages((prev) => prev.map((p) => (p.pageNumber === res.page.pageNumber ? res.page : p)));
      setEditing(false);
      setSaveNotice(`Saved as version ${res.source.version} and re-indexed.`);
      onSourceUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to save correction.');
    } finally {
      setSaving(false);
    }
  };

  if (!sourceId) {
    return (
      <aside className="flex h-full flex-col border-l border-[#DCE3DE] bg-white">
        <div className="flex items-center justify-between border-b border-[#DCE3DE] px-4 py-3">
          <span className="font-display text-sm font-semibold text-[#143628]">Source Viewer</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source viewer"
            className="rounded p-1 text-[#586760] hover:bg-[#ECF2EE] hover:text-[#143628] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <FileText className="mb-3 h-7 w-7 text-[#98A89F]" strokeWidth={1.4} />
          <p className="text-sm font-medium text-[#2F4038]">No source open</p>
          <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-[#6B7A72]">
            Click any citation marker <span className="font-mono">[1]</span> in an answer or select a document from the Knowledge Base to inspect the original page and quote here.
          </p>
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex h-full flex-col border-l border-[#DCE3DE] bg-white">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[#DCE3DE] px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate font-display text-sm font-semibold text-[#143628]">
            {source?.title || 'Loading source…'}
          </h3>
          {source && (
            <p className="mt-0.5 text-[11px] text-[#586760]">
              <span className="font-mono tabular-nums">v{source.version}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>{source.docType.replace('_', ' ')}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>{source.signedStatus === 'unsigned' ? 'Unsigned draft' : source.signedStatus === 'signed' ? 'Signed' : 'Signature unknown'}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source viewer"
          className="rounded p-1 text-[#586760] hover:bg-[#ECF2EE] hover:text-[#143628] cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Active citation quote summary */}
      {activeCitation && source && activeCitation.sourceId === source.id && (
        <div className="border-b border-[#E7E0CC] bg-[#FAF6EB] px-4 py-2.5 text-xs">
          <div className="flex items-center justify-between text-[#7A5E21]">
            <span className="font-medium">
              Citation <span className="font-mono">[{activeCitation.index}]</span> · {activeCitation.clauseLabel} · p.{activeCitation.pageNumber}
            </span>
            {activeCitation.timestampStartSec != null && (
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Clock className="h-3 w-3" />
                {formatTimestamp(activeCitation.timestampStartSec)}
              </span>
            )}
          </div>
          <p className="mt-1 line-clamp-3 italic leading-relaxed text-[#3D3520]">“{activeCitation.quote}”</p>
          <p className="mt-1 text-[11px] text-[#7A6B46]">{activeCitation.precisionNote}</p>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#EAEFEA] px-4 py-2">
        <div className="flex items-center gap-1 rounded-md bg-[#F2F6F3] p-0.5 text-xs">
          {source?.mimeType === 'application/pdf' && downloadUrl && (
            <button
              type="button"
              onClick={() => setTab('pdf')}
              className={`rounded px-2 py-1 font-medium cursor-pointer ${
                tab === 'pdf' ? 'bg-white text-[#143628] shadow-xs' : 'text-[#586760]'
              }`}
            >
              PDF Page
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('cleaned')}
            className={`rounded px-2 py-1 font-medium cursor-pointer ${
              tab === 'cleaned' ? 'bg-white text-[#143628] shadow-xs' : 'text-[#586760]'
            }`}
          >
            Cleaned Text
          </button>
          <button
            type="button"
            onClick={() => setTab('raw')}
            className={`rounded px-2 py-1 font-medium cursor-pointer ${
              tab === 'raw' ? 'bg-white text-[#143628] shadow-xs' : 'text-[#586760]'
            }`}
          >
            Original OCR
          </button>
        </div>

        <div className="flex items-center gap-1">
          {source?.webUrl && (
            <a
              href={source.webUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open original web page"
              className="rounded p-1.5 text-[#586760] hover:bg-[#ECF2EE] hover:text-[#143628]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {downloadUrl && (
            <a
              href={downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open expiring private download"
              className="rounded p-1.5 text-[#586760] hover:bg-[#ECF2EE] hover:text-[#143628]"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
          )}
          {currentPage && !editing && (
            <button
              type="button"
              onClick={() => {
                setDraftText(currentPage.cleanedText);
                setEditing(true);
                setTab('cleaned');
              }}
              title="Correct extracted text"
              className="rounded p-1.5 text-[#586760] hover:bg-[#ECF2EE] hover:text-[#143628] cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="leaf-scroll flex-1 overflow-y-auto px-4 py-4">
        {loading && <p className="text-sm text-[#586760]">Loading original record…</p>}
        {error && (
          <div className="rounded-lg border border-[#DFB7B4] bg-[#FBF2F1] p-3 text-xs text-[#7A231E]">
            {error}
          </div>
        )}
        {saveNotice && (
          <div className="mb-3 flex items-center gap-1.5 rounded-lg border border-[#C8D8CE] bg-[#F2F6F3] px-3 py-2 text-xs text-[#143628]">
            <Check className="h-3.5 w-3.5" />
            {saveNotice}
          </div>
        )}

        {/* Uncertain OCR / missing price flags */}
        {currentPage && currentPage.uncertainItems.length > 0 && (
          <div className="mb-4 rounded-lg border border-[#E5D8B0] bg-[#FAF6EB] p-3 text-xs text-[#5E4919]">
            <div className="mb-1 flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5 text-[#9E7B2F]" />
              Review flags on page {currentPage.pageNumber}
            </div>
            <ul className="space-y-1 pl-5 list-disc">
              {currentPage.uncertainItems.map((u, idx) => (
                <li key={idx}>
                  <span className="font-medium">{u.field}:</span> {u.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        {!loading && currentPage && tab === 'pdf' && (
          <div className="space-y-2">
            {pdfRenderNote && (
              <p className="rounded bg-[#F2F6F3] px-2.5 py-1.5 text-[11px] text-[#4D5E56]">{pdfRenderNote}</p>
            )}
            <div className="relative overflow-hidden rounded border border-[#DCE3DE] bg-[#FAFBF9]">
              <canvas ref={canvasRef} className="block h-auto w-full" />
              {highlightBoxes.map((b, idx) => (
                <div
                  key={idx}
                  style={{
                    left: `${Math.max(0, b.x * 100)}%`,
                    top: `${Math.max(0, b.y * 100)}%`,
                    width: `${Math.min(100, b.w * 100)}%`,
                    height: `${Math.min(100, Math.max(2, b.h * 100))}%`,
                  }}
                  className="pointer-events-none absolute bg-[#D9B95B]/35 ring-1 ring-[#9E7B2F]/60"
                />
              ))}
            </div>
          </div>
        )}

        {!loading && currentPage && tab === 'cleaned' && (
          editing ? (
            <div className="space-y-3">
              <textarea
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                rows={16}
                className="w-full rounded-lg border border-[#CFD8D2] bg-white p-3 font-mono text-xs leading-relaxed text-[#1B2420]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-md border border-[#CFD8D2] px-3 py-1.5 text-xs font-medium text-[#4D5E56] hover:bg-[#F2F6F3] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveCorrection}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#143628] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving…' : 'Save & Re-index'}
                </button>
              </div>
            </div>
          ) : (
            <HighlightedText
              text={currentPage.cleanedText}
              quote={activeCitation?.sourceId === source?.id ? activeCitation?.quote : undefined}
            />
          )
        )}

        {!loading && currentPage && tab === 'raw' && (
          <div className="space-y-2">
            <p className="text-[11px] text-[#6B7A72]">
              Preserved original extraction before watermark suppression and cleanup. Method: {currentPage.ocrMethod}.
            </p>
            <div className="whitespace-pre-wrap rounded-lg border border-[#E4EAE6] bg-[#FAFBF9] p-3 font-mono text-[12px] leading-relaxed text-[#384740]">
              {currentPage.rawText || '(No original raw text available.)'}
            </div>
          </div>
        )}
      </div>

      {/* Pagination Footer */}
      {pages.length > 1 && (
        <div className="flex items-center justify-between border-t border-[#DCE3DE] px-4 py-2 text-xs text-[#4D5E56]">
          <button
            type="button"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-[#ECF2EE] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Prev
          </button>
          <span className="font-mono tabular-nums">
            Page {pageNumber} / {pages.length}
          </span>
          <button
            type="button"
            disabled={pageNumber >= pages.length}
            onClick={() => setPageNumber((p) => Math.min(pages.length, p + 1))}
            className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-[#ECF2EE] disabled:opacity-40 cursor-pointer"
          >
            Next <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </aside>
  );
};
