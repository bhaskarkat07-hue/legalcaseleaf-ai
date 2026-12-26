import React, { useEffect, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { SafeLegalMarkdown } from '../lib/markdown';
import type {
  ChatThread,
  LegalCase,
  ResearchTemplate,
  RuntimeConfig,
  SavedAnswer,
  SelfCheckResult,
  UserProfile,
  VerifiedCitation,
  WebSource,
} from '../types';

/* ==================== HISTORY VIEW ==================== */
export const HistoryView: React.FC<{
  threads: ChatThread[];
  onSearch: (q: string) => void;
  onOpenThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
}> = ({ threads, onSearch, onOpenThread, onDeleteThread }) => {
  const [q, setQ] = useState('');
  return (
    <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#143628]">Research History</h1>
            <p className="text-sm text-[#586760]">Search threads within the active case only.</p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#6B7A72]" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                onSearch(e.target.value);
              }}
              placeholder="Search questions or answers…"
              className="w-full rounded-lg border border-[#CFD8D2] bg-white py-2 pr-3 pl-9 text-sm"
            />
          </div>
        </div>

        <div className="divide-y divide-[#EAEFEA] rounded-xl border border-[#DCE3DE] bg-white">
          {threads.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-[#FAFBF9]">
              <button
                type="button"
                onClick={() => onOpenThread(t.id)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
              >
                <MessageSquare className="h-4 w-4 shrink-0 text-[#586760]" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[#143628]">{t.title}</div>
                  <div className="text-xs text-[#6B7A72] tabular-nums">
                    {t.messageCount ?? 0} messages · Updated {new Date(t.updatedAt).toLocaleDateString('en-IN')}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onDeleteThread(t.id)}
                aria-label="Delete thread"
                className="rounded p-1.5 text-[#6B7A72] hover:bg-[#FBF2F1] hover:text-[#7A231E] cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          {threads.length === 0 && (
            <p className="px-4 py-10 text-center text-sm text-[#6B7A72]">No matching research threads found.</p>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== SAVED ANSWERS VIEW ==================== */
export const SavedAnswersView: React.FC<{
  savedAnswers: SavedAnswer[];
  onDelete: (id: string) => void;
  onSelectCitation: (c: VerifiedCitation) => void;
  onExport: (format: 'pdf' | 'docx', title: string, body: string, citations: VerifiedCitation[]) => void;
}> = ({ savedAnswers, onDelete, onSelectCitation, onExport }) => (
  <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[#143628]">Saved Answers</h1>
        <p className="text-sm text-[#586760]">Bookmarked memos and citations from this case ready for PDF or DOCX export.</p>
      </div>
      <div className="space-y-4">
        {savedAnswers.map((sa) => (
          <article key={sa.id} className="rounded-xl border border-[#DCE3DE] bg-white p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-[#EEF2EF] pb-2">
              <div>
                <h2 className="font-display text-base font-semibold text-[#143628]">{sa.title}</h2>
                <p className="text-xs text-[#6B7A72] tabular-nums">
                  {new Date(sa.createdAt).toLocaleString('en-IN')} · {sa.citations.length} citations
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => onExport('pdf', sa.title, sa.content, sa.citations)}
                  className="inline-flex items-center gap-1 rounded border border-[#CFD8D2] px-2.5 py-1 hover:bg-[#F2F6F3] cursor-pointer"
                >
                  <Download className="h-3 w-3" /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => onExport('docx', sa.title, sa.content, sa.citations)}
                  className="inline-flex items-center gap-1 rounded border border-[#CFD8D2] px-2.5 py-1 hover:bg-[#F2F6F3] cursor-pointer"
                >
                  <Download className="h-3 w-3" /> DOCX
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(sa.id)}
                  className="rounded p-1.5 text-[#6B7A72] hover:bg-[#FBF2F1] hover:text-[#7A231E] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <SafeLegalMarkdown content={sa.content} citations={sa.citations} onSelectCitation={onSelectCitation} />
          </article>
        ))}
        {savedAnswers.length === 0 && (
          <div className="rounded-xl border border-[#DCE3DE] bg-white p-10 text-center text-sm text-[#6B7A72]">
            No saved answers yet. Click “Save” on any research answer to keep it here for reporting.
          </div>
        )}
      </div>
    </div>
  </div>
);

/* ==================== CASES VIEW ==================== */
export const CasesView: React.FC<{
  cases: LegalCase[];
  activeCaseId: string | null;
  onSelectCase: (id: string) => void;
  onRefresh: () => void;
}> = ({ cases, activeCaseId, onSelectCase, onRefresh }) => {
  const [title, setTitle] = useState('');
  const [matterNumber, setMatterNumber] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India — Commercial / Civil');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await apiFetch<{ caseItem: LegalCase }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({ title, matterNumber, jurisdiction, description }),
      });
      setTitle('');
      setMatterNumber('');
      setDescription('');
      onRefresh();
      onSelectCase(res.caseItem.id);
    } catch (err: any) {
      setError(err?.message || 'Could not create case.');
    } finally {
      setCreating(false);
    }
  };

  const handleArchive = async (c: LegalCase) => {
    await apiFetch(`/api/cases/${c.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: !c.archived }),
    });
    onRefresh();
  };

  return (
    <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#143628]">Cases &amp; Matters</h1>
          <p className="text-sm text-[#586760]">Each matter keeps its documents, citations, history, and exports completely isolated.</p>
        </div>

        <form onSubmit={handleCreate} className="space-y-3 rounded-xl border border-[#DCE3DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#143628]">Open a new matter</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Case or client title"
              className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm sm:col-span-2"
            />
            <input
              value={matterNumber}
              onChange={(e) => setMatterNumber(e.target.value)}
              placeholder="Matter number (optional)"
              className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
              placeholder="Jurisdiction"
              className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief summary of dispute or issue"
              className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
            />
          </div>
          {error && <p className="text-xs text-[#7A231E]">{error}</p>}
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#143628] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {creating ? 'Creating…' : 'Create case'}
          </button>
        </form>

        <div className="space-y-3">
          {cases.map((c) => (
            <div
              key={c.id}
              className={`flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-white p-5 ${
                c.id === activeCaseId ? 'border-[#143628]' : 'border-[#DCE3DE]'
              }`}
            >
              <div className="max-w-2xl space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectCase(c.id)}
                    className="font-display text-lg font-semibold text-[#143628] hover:underline cursor-pointer"
                  >
                    {c.title}
                  </button>
                  {c.isSample && (
                    <span className="text-[11px] font-medium text-[#7A5E21]">· Fictional sample</span>
                  )}
                  {c.archived && (
                    <span className="text-[11px] font-medium text-[#6B7A72]">· Archived</span>
                  )}
                </div>
                <p className="text-xs text-[#586760]">
                  {c.matterNumber || 'Unnumbered'} · {c.jurisdiction} {c.courtOrForum ? `· ${c.courtOrForum}` : ''}
                </p>
                {c.description && <p className="text-sm text-[#384740]">{c.description}</p>}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => onSelectCase(c.id)}
                  className={`rounded-lg px-3 py-1.5 font-medium cursor-pointer ${
                    c.id === activeCaseId
                      ? 'bg-[#143628] text-white'
                      : 'border border-[#CFD8D2] text-[#143628] hover:bg-[#F2F6F3]'
                  }`}
                >
                  {c.id === activeCaseId ? 'Active' : 'Open'}
                </button>
                <button
                  type="button"
                  onClick={() => handleArchive(c)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#CFD8D2] px-2.5 py-1.5 text-[#4D5E56] hover:bg-[#F2F6F3] cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {c.archived ? 'Restore' : 'Archive'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ==================== WEBSITE SOURCES VIEW ==================== */
export const WebSourcesView: React.FC<{
  activeCase: LegalCase | null;
  webSources: WebSource[];
  onRefresh: () => void;
}> = ({ activeCase, webSources, onRefresh }) => {
  const [url, setUrl] = useState('');
  const [schedule, setSchedule] = useState<'manual' | 'daily' | 'weekly'>('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCase) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/cases/${activeCase.id}/web-sources/import`, {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), refreshSchedule: schedule }),
      });
      setUrl('');
      setNotice('Public page imported as a snapshot. Review and approve before indexing into chat retrieval.');
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Import blocked or failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (id: string) => {
    setError(null);
    try {
      await apiFetch(`/api/web-sources/${id}/approve`, { method: 'POST' });
      setNotice('Web snapshot approved and indexed into the Knowledge Base.');
      onRefresh();
    } catch (err: any) {
      setError(err?.message || 'Approval failed.');
    }
  };

  return (
    <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#143628]">Website Sources</h1>
          <p className="text-sm text-[#586760]">
            Import authorised public legal pages or judgments with snapshot comparison and approval. Private and local network addresses are strictly blocked.
          </p>
        </div>

        <form onSubmit={handleImport} className="space-y-3 rounded-xl border border-[#DCE3DE] bg-white p-5">
          <div className="flex flex-wrap gap-3">
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.gov.in/act-page"
              className="min-w-[240px] flex-1 rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
            />
            <select
              value={schedule}
              onChange={(e) => setSchedule(e.target.value as any)}
              className="rounded-lg border border-[#CFD8D2] bg-white px-3 py-2 text-sm"
            >
              <option value="manual">Manual refresh</option>
              <option value="daily">Daily refresh</option>
              <option value="weekly">Weekly refresh</option>
            </select>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#143628] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5" />
              {busy ? 'Importing…' : 'Import snapshot'}
            </button>
          </div>
          {error && <p className="text-xs text-[#7A231E]">{error}</p>}
          {notice && <p className="text-xs text-[#143628]">{notice}</p>}
        </form>

        <div className="space-y-3">
          {webSources.map((w) => (
            <div key={w.id} className="rounded-xl border border-[#DCE3DE] bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-[#143628]">{w.title}</span>
                    <span className="text-[11px] font-medium text-[#586760]">
                      · {w.approved ? 'Approved & indexed' : 'Pending approval'}
                    </span>
                  </div>
                  <a
                    href={w.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-0.5 inline-flex items-center gap-1 text-xs text-[#28634A] hover:underline"
                  >
                    {w.url} <ExternalLink className="h-3 w-3" />
                  </a>
                  {w.diffSummary && <p className="mt-1.5 text-xs text-[#586760]">{w.diffSummary}</p>}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  {!w.approved && (
                    <button
                      type="button"
                      onClick={() => handleApprove(w.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-[#143628] px-3 py-1.5 font-medium text-white cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/web-sources/${w.id}`, { method: 'DELETE' });
                      onRefresh();
                    }}
                    className="rounded p-1.5 text-[#6B7A72] hover:bg-[#FBF2F1] hover:text-[#7A231E] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
          {webSources.length === 0 && (
            <div className="rounded-xl border border-[#DCE3DE] bg-white p-10 text-center text-sm text-[#6B7A72]">
              No website snapshots imported for this case yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== REPORTS & TEMPLATES VIEW ==================== */
export const ReportsView: React.FC<{
  activeCase: LegalCase | null;
  savedAnswers: SavedAnswer[];
  templates: ResearchTemplate[];
  onRunTemplate: (tpl: ResearchTemplate) => void;
  onRefreshTemplates: () => void;
}> = ({ activeCase, savedAnswers, templates, onRunTemplate, onRefreshTemplates }) => {
  const [name, setName] = useState('');
  const [promptTemplate, setPromptTemplate] = useState('');
  const [desc, setDesc] = useState('');
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const handleExport = async (format: 'pdf' | 'docx', sa?: SavedAnswer) => {
    if (!activeCase) return;
    setExportMsg(null);
    const bodyMarkdown = sa
      ? sa.content
      : savedAnswers.map((s) => `## ${s.title}\n\n${s.content}`).join('\n\n---\n\n') ||
        `No saved answers yet for ${activeCase.title}. Save any research answer to include full findings in this memorandum.`;
    const citations = sa ? sa.citations : savedAnswers.flatMap((s) => s.citations);
    const title = sa ? sa.title : `${activeCase.title} — Research Memorandum`;

    const res = await fetch(`/api/cases/${activeCase.id}/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
      },
      body: JSON.stringify({ format, title, bodyMarkdown, citations }),
    });
    if (!res.ok) {
      setExportMsg('Export failed. Try again.');
      return;
    }
    const blob = await res.blob();
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = `LegalCaseleaf-${activeCase.title.slice(0, 24).replace(/[^a-z0-9]+/gi, '_')}.${format}`;
    a.click();
    URL.revokeObjectURL(dlUrl);
    setExportMsg(`${format.toUpperCase()} report downloaded with verified citations.`);
  };

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/templates', {
      method: 'POST',
      body: JSON.stringify({ name, description: desc, promptTemplate }),
    });
    setName('');
    setDesc('');
    setPromptTemplate('');
    onRefreshTemplates();
  };

  return (
    <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-[#143628]">Reports, Templates &amp; Exports</h1>
            <p className="text-sm text-[#586760]">Export compiled saved answers to PDF or DOCX with verified citations and uncertainty notes.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#143628] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Export Case PDF
            </button>
            <button
              type="button"
              onClick={() => handleExport('docx')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFD8D2] bg-white px-3.5 py-2 text-xs font-medium text-[#143628] hover:bg-[#F2F6F3] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Export Case DOCX
            </button>
          </div>
        </div>
        {exportMsg && <p className="text-xs font-medium text-[#143628]">{exportMsg}</p>}

        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-[#143628]">Custom Research Templates</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {templates.map((tpl) => (
              <div key={tpl.id} className="flex flex-col justify-between rounded-xl border border-[#DCE3DE] bg-white p-4">
                <div>
                  <h3 className="font-medium text-[#143628]">{tpl.name}</h3>
                  <p className="mt-1 text-xs text-[#586760]">{tpl.description || tpl.promptTemplate.slice(0, 120)}</p>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => onRunTemplate(tpl)}
                    className="text-xs font-semibold text-[#143628] underline decoration-[#C4A24D] underline-offset-2 cursor-pointer"
                  >
                    Use in Research Chat
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/templates/${tpl.id}`, { method: 'DELETE' });
                      onRefreshTemplates();
                    }}
                    className="text-[#6B7A72] hover:text-[#7A231E] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddTemplate} className="space-y-3 rounded-xl border border-[#DCE3DE] bg-white p-5">
            <h3 className="text-sm font-semibold text-[#143628]">Create custom template</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Template name (e.g. Bail Grounds Audit)"
                className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
              />
              <input
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="Short description"
                className="rounded-lg border border-[#CFD8D2] px-3 py-2 text-sm"
              />
            </div>
            <textarea
              required
              rows={3}
              value={promptTemplate}
              onChange={(e) => setPromptTemplate(e.target.value)}
              placeholder="Write reusable instructions…"
              className="w-full rounded-lg border border-[#CFD8D2] p-3 text-sm"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#143628] px-4 py-2 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
            >
              Save template
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

/* ==================== SETTINGS & VERIFICATION VIEW ==================== */
export const SettingsView: React.FC<{
  config: RuntimeConfig;
  user: UserProfile;
  onUserUpdated: (u: UserProfile) => void;
}> = ({ config, user, onUserUpdated }) => {
  const [models, setModels] = useState<Array<{ id: string; label: string; tier: string }>>([]);
  const [selectedModel, setSelectedModel] = useState(user.selectedModel || config.defaultModel);
  const [discoverMsg, setDiscoverMsg] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [checks, setChecks] = useState<SelfCheckResult[]>([]);
  const [runningChecks, setRunningChecks] = useState(false);

  const handleDiscover = async () => {
    setDiscovering(true);
    setDiscoverMsg(null);
    try {
      const res = await apiFetch<{
        connected: boolean;
        models: Array<{ id: string; label: string; tier: string }>;
        error?: string;
      }>('/api/gemini/models');
      setModels(res.models);
      setDiscoverMsg(res.connected ? `Discovered ${res.models.length} compatible models.` : res.error || 'Gemini not connected.');
    } catch (err: any) {
      setDiscoverMsg(err?.message || 'Discovery failed.');
    } finally {
      setDiscovering(false);
    }
  };

  useEffect(() => {
    handleDiscover();
  }, []);

  const handleSaveModel = async (newModel: string) => {
    setSelectedModel(newModel);
    const res = await apiFetch<{ user: UserProfile }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ selectedModel: newModel }),
    });
    onUserUpdated(res.user);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/gemini/test', {
        method: 'POST',
        body: JSON.stringify({ model: selectedModel }),
      });
      setTestResult({ ok: res.ok, message: res.message });
    } catch (err: any) {
      setTestResult({ ok: false, message: err?.message || 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleRunChecks = async () => {
    setRunningChecks(true);
    try {
      const res = await apiFetch<{ results: SelfCheckResult[] }>('/api/diagnostics/self-check');
      setChecks(res.results);
    } finally {
      setRunningChecks(false);
    }
  };

  return (
    <div className="leaf-scroll h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#143628]">Settings &amp; Verification</h1>
          <p className="text-sm text-[#586760]">
            Model selection, live connection checks, and verification results separating simulated from live tests. Keys stay strictly server-side.
          </p>
        </div>

        {/* Read-only Environment Connection Status */}
        <section className="space-y-3 rounded-xl border border-[#DCE3DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#143628]">Server Connection Summary</h2>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-[#EAEFEA] bg-[#FAFBF9] p-3">
              <div className="font-medium text-[#143628]">Supabase Auth &amp; Storage</div>
              <p className="mt-1 text-xs text-[#586760]">
                {config.supabaseConfigured
                  ? 'Public Supabase configuration detected.'
                  : 'Not configured — running in isolated Local Workspace mode.'}
              </p>
            </div>
            <div className="rounded-lg border border-[#EAEFEA] bg-[#FAFBF9] p-3">
              <div className="font-medium text-[#143628]">Gemini Research Engine</div>
              <p className="mt-1 text-xs text-[#586760]">
                {config.geminiConfigured
                  ? 'Server API key detected. Run Connection Test below to verify.'
                  : 'GEMINI_API_KEY not configured. Local Search remains available.'}
              </p>
            </div>
          </div>
          <p className="text-xs text-[#6B7A72]">
            Required hosting variables (in order):{' '}
            <span className="font-mono text-[#1B2420]">
              NEXT_PUBLIC_SUPABASE_URL · NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY · SUPABASE_SECRET_KEY · GEMINI_API_KEY
            </span>
          </p>
        </section>

        {/* Gemini Model Discovery & Test */}
        <section className="space-y-4 rounded-xl border border-[#DCE3DE] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#143628]">Gemini Model Selection</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDiscover}
                disabled={discovering}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFD8D2] px-3 py-1.5 text-xs font-medium text-[#143628] hover:bg-[#F2F6F3] cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
                Discover Models
              </button>
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="rounded-lg bg-[#143628] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1D4C38] cursor-pointer"
              >
                {testing ? 'Testing…' : 'Test Connection'}
              </button>
            </div>
          </div>

          <select
            value={selectedModel}
            onChange={(e) => handleSaveModel(e.target.value)}
            className="w-full rounded-lg border border-[#CFD8D2] bg-white px-3 py-2 text-sm"
          >
            {models.length === 0 ? (
              <option value={selectedModel}>{selectedModel}</option>
            ) : (
              models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.id}) {m.tier === 'paid' ? '— Paid tier' : ''}
                </option>
              ))
            )}
          </select>

          {discoverMsg && (
            <p className="text-xs text-[#586760]">{discoverMsg}</p>
          )}
          {testResult && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                testResult.ok
                  ? 'border-[#C8D8CE] bg-[#F2F6F3] text-[#143628]'
                  : 'border-[#DFB7B4] bg-[#FBF2F1] text-[#7A231E]'
              }`}
            >
              {testResult.message}
            </div>
          )}
        </section>

        {/* Built-In Verification Suite */}
        <section className="space-y-3 rounded-xl border border-[#DCE3DE] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#143628]">Self-Verification Suite</h2>
              <p className="text-xs text-[#586760]">
                Clearly separates <strong>Simulated</strong> local pipeline checks from <strong>Live</strong> service checks.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunChecks}
              disabled={runningChecks}
              className="rounded-lg border border-[#143628] px-3 py-1.5 text-xs font-medium text-[#143628] hover:bg-[#F2F6F3] cursor-pointer"
            >
              {runningChecks ? 'Running…' : 'Run Verification'}
            </button>
          </div>

          {checks.length > 0 && (
            <div className="divide-y divide-[#EEF2EF] rounded-lg border border-[#EAEFEA]">
              {checks.map((ck) => (
                <div key={ck.id} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
                  <div className="flex items-start gap-2">
                    {ck.passed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#143628]" />
                    ) : ck.mode === 'live' ? (
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#9E7B2F]" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#7A231E]" />
                    )}
                    <div>
                      <div className="font-medium text-[#1B2420]">{ck.label}</div>
                      <div className="text-[#586760]">{ck.detail}</div>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] uppercase text-[#6B7A72]">
                    {ck.mode}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
