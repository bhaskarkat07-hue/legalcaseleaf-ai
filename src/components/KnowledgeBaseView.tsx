import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  FilePlus2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, formatBytes } from '../lib/api';
import type { LegalCase, LegalSource } from '../types';

interface Props {
  activeCase: LegalCase | null;
  sources: LegalSource[];
  selectedSourceIds: string[];
  onToggleSource: (id: string) => void;
  onRefresh: () => void;
  onInspectSource: (sourceId: string) => void;
}

export const KnowledgeBaseView: React.FC<Props> = ({
  activeCase,
  sources,
  selectedSourceIds,
  onToggleSource,
  onRefresh,
  onInspectSource,
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('all');

  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteCollection, setPasteCollection] = useState('Pasted Notes');
  const [pasteTags, setPasteTags] = useState('');
  const [pasteText, setPasteText] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);

  const collections = useMemo(() => {
    const set = new Set(sources.map((s) => s.collectionName || 'General'));
    return ['all', ...Array.from(set)];
  }, [sources]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sources.filter((s) => {
      if (collectionFilter !== 'all' && s.collectionName !== collectionFilter) return false;
      if (!q) return true;
      return `${s.title} ${s.filename} ${s.tags.join(' ')} ${s.docType}`.toLowerCase().includes(q);
    });
  }, [sources, query, collectionFilter]);

  const uploadFiles = async (fileList: FileList | null) => {
    if (!activeCase || !fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);

    try {
      const messages: string[] = [];
      for (const file of Array.from(fileList)) {
        const form = new FormData();
        form.append('file', file);
        form.append('title', file.name.replace(/\.[^.]+$/, ''));
        form.append('collectionName', 'Case Uploads');
        const res = await apiFetch<{ source: LegalSource; duplicateWarning: string | null }>(
          `/api/cases/${activeCase.id}/sources/upload`,
          { method: 'POST', body: form }
        );
        if (res.duplicateWarning) {
          messages.push(`"${file.name}" matches existing content ("${res.duplicateWarning}").`);
        } else {
          messages.push(`"${file.name}" indexed (${res.source.pageCount} page${res.source.pageCount === 1 ? '' : 's'}).`);
        }
      }
      setNotice(messages.join(' '));
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setError(null);
    setNotice(null);
    setUploading(true);
    try {
      const res = await apiFetch<{ source: LegalSource; duplicateWarning: string | null }>(
        `/api/cases/${activeCase.id}/sources/paste`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: pasteTitle,
            collectionName: pasteCollection,
            tags: pasteTags,
            text: pasteText,
          }),
        }
      );
      setNotice(
        res.duplicateWarning
          ? `Saved, though identical text already exists in "${res.duplicateWarning}".`
          : `Added "${res.source.title}" and indexed into Knowledge Base.`
      );
      setShowPasteModal(false);
      setPasteTitle('');
      setPasteTags('');
      setPasteText('');
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Could not index pasted text.');
    } finally {
      setUploading(false);
    }
  };

  const handleReprocess = async (sourceId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/sources/${sourceId}/reprocess`, { method: 'POST' });
      setNotice('Document reprocessed and re-indexed.');
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Reprocess failed.');
    }
  };

  const handleToggleApproved = async (src: LegalSource) => {
    try {
      await apiFetch(`/api/sources/${src.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ approved: !src.approved }),
      });
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Update failed.');
    }
  };

  const handleDelete = async (src: LegalSource) => {
    try {
      await apiFetch(`/api/sources/${src.id}`, { method: 'DELETE' });
      setNotice(`"${src.title}" disabled immediately and derived text/indexes purged.`);
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Delete failed.');
    }
  };

  return (
    <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#143628]">Knowledge Base</h1>
            <p className="mt-1 text-sm text-[#586760]">
              Upload PDFs, scanned documents, DOCX, spreadsheets, images, audio/video, or pasted notes. Originals are stored separately from cleaned text.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPasteModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFD8D2] bg-white px-3.5 py-2 text-xs font-medium text-[#143628] hover:bg-[#F2F6F3] cursor-pointer"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Paste text
            </button>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#143628] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1D4C38] disabled:opacity-50 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? 'Processing…' : 'Upload files'}
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.markdown,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.mp4,.webm"
              className="hidden"
              onChange={(e) => uploadFiles(e.target.files)}
            />
          </div>
        </div>

        {/* Drag and Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            uploadFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border border-dashed px-6 py-7 text-center transition-colors ${
            dragActive
              ? 'border-[#143628] bg-[#ECF2EE]'
              : 'border-[#C6D1C9] bg-white'
          }`}
        >
          <Upload className="mx-auto mb-2 h-5 w-5 text-[#586760]" />
          <p className="text-sm font-medium text-[#1B2420]">
            Drag and drop case documents here (max 25 MB per file)
          </p>
          <p className="mt-1 text-xs text-[#6B7A72]">
            PDF, scanned PDF, DOCX, TXT, Markdown, CSV, XLSX, PNG/JPG/WEBP, MP3/WAV/M4A, MP4/WEBM · Duplicates checked by SHA-256 hash
          </p>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-[#DFB7B4] bg-[#FBF2F1] px-4 py-2.5 text-sm text-[#7A231E]">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-lg border border-[#C8D8CE] bg-[#F2F6F3] px-4 py-2.5 text-sm text-[#143628]">
            {notice}
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#ECF2EE] p-1">
            {collections.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setCollectionFilter(col)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                  collectionFilter === col
                    ? 'bg-white text-[#143628] shadow-xs'
                    : 'text-[#4D5E56] hover:text-[#143628]'
                }`}
              >
                {col === 'all' ? `All (${sources.length})` : col}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#6B7A72]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter title, type or tag…"
              className="w-full rounded-lg border border-[#CFD8D2] bg-white py-1.5 pr-3 pl-8 text-xs text-[#1B2420]"
            />
          </div>
        </div>

        {/* Clean High-Density Source Table */}
        <div className="overflow-x-auto rounded-xl border border-[#DCE3DE] bg-white">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#DCE3DE] bg-[#F5F8F6] text-xs font-semibold text-[#384740]">
                <th className="w-10 px-3 py-2.5 text-center">Use</th>
                <th className="px-4 py-2.5">Source &amp; Details</th>
                <th className="px-3 py-2.5">Status / Job</th>
                <th className="px-3 py-2.5">Approved</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2EF]">
              {filtered.map((src) => {
                const inScope = selectedSourceIds.length === 0 || selectedSourceIds.includes(src.id);
                return (
                  <tr key={src.id} className="hover:bg-[#FAFBF9]">
                    <td className="px-3 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        aria-label={`Select ${src.title}`}
                        checked={inScope}
                        onChange={() => onToggleSource(src.id)}
                        className="mt-1 accent-[#143628]"
                      />
                    </td>
                    <td className="px-4 py-3 align-top">
                      <button
                        type="button"
                        onClick={() => onInspectSource(src.id)}
                        className="text-left font-medium text-[#143628] hover:underline cursor-pointer"
                      >
                        {src.title}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[#586760]">
                        <span>{src.docType.replace('_', ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">v{src.version}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{src.pageCount}p</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatBytes(src.byteSize)}</span>
                        {src.signedStatus === 'unsigned' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[#8B4B20]">Unsigned draft</span>
                          </>
                        )}
                        {src.duplicateOfId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[#7A5E21]">Duplicate hash</span>
                          </>
                        )}
                      </div>
                      {src.uncertainFlags.length > 0 && (
                        <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#7A5E21]">
                          <AlertTriangle className="h-3 w-3" />
                          {src.uncertainFlags.length} review flag{src.uncertainFlags.length === 1 ? '' : 's'} (missing price / noisy OCR)
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top text-xs">
                      <div className={`font-medium capitalize ${
                        src.status === 'ready'
                          ? 'text-[#143628]'
                          : src.status === 'failed'
                            ? 'text-[#7A231E]'
                            : 'text-[#7A5E21]'
                      }`}>
                        {src.status === 'ready' ? 'Ready (indexed)' : src.status}
                      </div>
                      {src.job && src.job.stage !== 'ready' && (
                        <div className="mt-1 h-1.5 w-24 overflow-hidden rounded bg-[#E4EAE6]">
                          <div className="h-full bg-[#143628]" style={{ width: `${src.job.progress}%` }} />
                        </div>
                      )}
                      {src.errorMessage && (
                        <p className="mt-0.5 max-w-[180px] text-[11px] text-[#7A231E]">{src.errorMessage}</p>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top text-xs">
                      <button
                        type="button"
                        onClick={() => handleToggleApproved(src)}
                        className="font-medium text-[#143628] underline decoration-[#C4A24D] underline-offset-2 cursor-pointer"
                      >
                        {src.approved ? 'Approved' : 'Excluded'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right align-top">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectSource(src.id)}
                          title="Preview and correct text"
                          className="rounded p-1.5 text-[#4D5E56] hover:bg-[#ECF2EE] hover:text-[#143628] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReprocess(src.id)}
                          title="Reprocess and re-index"
                          className="rounded p-1.5 text-[#4D5E56] hover:bg-[#ECF2EE] hover:text-[#143628] cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(src)}
                          title="Disable immediately and purge derived data"
                          className="rounded p-1.5 text-[#4D5E56] hover:bg-[#FBF2F1] hover:text-[#7A231E] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#6B7A72]">
                    No sources match your current filter. Upload a document or paste legal text above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paste Text Modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
          <form
            onSubmit={handlePasteSubmit}
            className="w-full max-w-xl space-y-4 rounded-xl border border-[#DCE3DE] bg-white p-6 shadow-xl"
          >
            <h2 className="font-display text-xl font-semibold text-[#143628]">Add pasted legal text</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="text"
                required
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder="Document title"
                className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={pasteCollection}
                onChange={(e) => setPasteCollection(e.target.value)}
                placeholder="Collection name"
                className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
              />
            </div>
            <input
              type="text"
              value={pasteTags}
              onChange={(e) => setPasteTags(e.target.value)}
              placeholder="Tags (comma-separated, e.g. judgment, s.73, contract)"
              className="w-full rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
            />
            <textarea
              required
              rows={8}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Paste clause text, statute excerpt, email, or transcript…"
              className="w-full rounded-lg border border-[#CFD8D2] p-3 text-sm leading-relaxed"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="rounded-lg border border-[#CFD8D2] px-4 py-2 text-xs font-medium text-[#4D5E56] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                className="rounded-lg bg-[#143628] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
              >
                {uploading ? 'Indexing…' : 'Save & index'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
