import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  Copy,
  Edit3,
  FileSearch,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import { SafeLegalMarkdown } from '../lib/markdown';
import type {
  ChatMessage,
  LanguageMode,
  LegalCase,
  LegalSource,
  ResearchToolMode,
  RuntimeConfig,
  VerifiedCitation,
} from '../types';

interface Props {
  activeCase: LegalCase | null;
  config: RuntimeConfig;
  sources: LegalSource[];
  selectedSourceIds: string[];
  onToggleSource: (id: string) => void;
  messages: ChatMessage[];
  sending: boolean;
  language: LanguageMode;
  onLanguageChange: (lang: LanguageMode) => void;
  toolMode: ResearchToolMode;
  onToolModeChange: (mode: ResearchToolMode) => void;
  engine: 'gemini' | 'local_search';
  onEngineChange: (eng: 'gemini' | 'local_search') => void;
  onSend: (question: string) => Promise<void>;
  onSelectCitation: (citation: VerifiedCitation) => void;
  onSaveAnswer: (msg: ChatMessage) => void;
  onDeleteMessage: (id: string) => void;
  onEditMessage: (id: string, content: string) => void;
  onRetryFromMessage: (question: string) => void;
  composerPrefill?: string;
  onClearPrefill?: () => void;
}

const TOOL_LABELS: Array<{ id: ResearchToolMode; label: string }> = [
  { id: 'general', label: 'Research' },
  { id: 'agreement_review', label: 'Agreement Review' },
  { id: 'legal_risks', label: 'Legal Risks' },
  { id: 'student_explainer', label: 'Student Guide' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'opposing_arguments', label: 'Opposing View' },
];

export const ResearchChat: React.FC<Props> = ({
  activeCase,
  config,
  sources,
  selectedSourceIds,
  onToggleSource,
  messages,
  sending,
  language,
  onLanguageChange,
  toolMode,
  onToolModeChange,
  engine,
  onEngineChange,
  onSend,
  onSelectCitation,
  onSaveAnswer,
  onDeleteMessage,
  onEditMessage,
  onRetryFromMessage,
  composerPrefill,
  onClearPrefill,
}) => {
  const [draft, setDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (composerPrefill) {
      setDraft(composerPrefill);
      onClearPrefill?.();
    }
  }, [composerPrefill]);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  const readySources = sources.filter((s) => s.status === 'ready' && s.approved);

  const suggestions = useMemo(() => {
    const active = readySources.filter((s) => selectedSourceIds.length === 0 || selectedSourceIds.includes(s.id));
    const names = active.map((s) => s.title.toLowerCase()).join(' ');
    const list: string[] = [];
    if (names.includes('addendum') || names.includes('agreement')) {
      list.push('Compare the executed agreement against Draft Addendum No. 1. Which price is missing and is the addendum signed?');
      list.push('Does the 30-day or 90-day termination notice apply right now, and what contrary evidence exists?');
    }
    if (names.includes('notice') || names.includes('ledger')) {
      list.push('Build a timeline distinguishing proved ledger records from allegations in the legal notice.');
      list.push('Present Claimant vs Respondent opposing arguments on Force Majeure and Rs. 14,25,000.');
    }
    if (names.includes('statut') || names.includes('arbitration')) {
      list.push('Explain Section 7 of the Arbitration Act and Section 73 damages in simple Hinglish for an LLB student.');
    }
    if (list.length === 0) {
      list.push('Summarize the key obligations, exceptions, dates, and unresolved uncertainties across the selected sources.');
      list.push('Flag any missing amounts, unsigned drafts, or contradictory statements in this matter.');
      list.push('Build a chronological timeline strictly from the approved evidence.');
    }
    return list.slice(0, 4);
  }, [readySources, selectedSourceIds]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = draft.trim();
    if (!q || sending) return;
    setDraft('');
    await onSend(q);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="flex h-full flex-col bg-[#FAFBF9]">
      {/* Scrollable Conversation Area */}
      <div className="leaf-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-3xl space-y-6">
          {messages.length === 0 ? (
            <div className="py-8 sm:py-12">
              <p className="text-xs font-medium text-[#7A5E21]">
                {activeCase?.matterNumber || 'Active legal matter'} · {activeCase?.jurisdiction || 'India'}
              </p>
              <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#143628] text-balance sm:text-[34px]">
                Good day. What would you like to verify in this file?
              </h1>
              <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-[#4D5E56]">
                Every answer draws only from your approved sources in this case, keeps allegations separate from findings, and links directly to exact quotes in the source viewer.
              </p>

              {!config.geminiConfigured && (
                <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-[#E5D8B0] bg-[#FAF6EB] px-4 py-3 text-sm text-[#5E4919]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#9E7B2F]" />
                  <div>
                    <span className="font-medium">Gemini is not configured on this server yet.</span> Switch the composer toggle below to{' '}
                    <button
                      type="button"
                      onClick={() => onEngineChange('local_search')}
                      className="font-semibold underline decoration-[#9E7B2F] underline-offset-2 cursor-pointer"
                    >
                      Local Search
                    </button>{' '}
                    to inspect exact indexed excerpts without an API key.
                  </div>
                </div>
              )}

              <div className="mt-7 grid gap-2.5 sm:grid-cols-2">
                {suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onSend(q)}
                    className="rounded-lg border border-[#DCE3DE] bg-white p-3.5 text-left text-[13.5px] leading-snug text-[#1B2420] transition-colors hover:border-[#143628] hover:bg-[#F2F6F3] cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prevUserQuestion =
                msg.role === 'assistant'
                  ? messages.slice(0, idx).reverse().find((m) => m.role === 'user')?.content || ''
                  : msg.content;

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] space-y-1.5 rounded-xl bg-[#143628] px-4 py-3 text-[15px] leading-relaxed text-white">
                      {editingId === msg.id ? (
                        <div className="space-y-2">
                          <textarea
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            rows={3}
                            className="w-full min-w-[260px] rounded bg-white/10 p-2 text-sm text-white placeholder:text-white/60"
                          />
                          <div className="flex justify-end gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded px-2 py-1 text-white/80 hover:bg-white/10 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onEditMessage(msg.id, editText);
                                setEditingId(null);
                              }}
                              className="rounded bg-[#C4A24D] px-2.5 py-1 font-medium text-[#143628] cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      )}
                      <div className="flex items-center justify-end gap-2 pt-0.5 text-[11px] text-[#B7C9BF]">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(msg.id);
                            setEditText(msg.content);
                          }}
                          className="hover:text-white cursor-pointer"
                          title="Edit question"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMessage(msg.id)}
                          className="hover:text-white cursor-pointer"
                          title="Delete message"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <article
                  key={msg.id}
                  className="rounded-xl border border-[#DCE3DE] bg-white p-5 sm:p-6"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2EF] pb-2.5 text-xs text-[#586760]">
                    <span>
                      <strong className="font-semibold text-[#143628]">
                        {msg.engineUsed === 'local_search'
                          ? 'Local Search Excerpts'
                          : msg.engineUsed === 'error'
                            ? 'Model Unavailable'
                            : 'AI Agent for Legal Case Leaf'}
                      </strong>
                      {msg.modelUsed && (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono text-[11px]">{msg.modelUsed}</span>
                        </>
                      )}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>{msg.citations.length} verified citation{msg.citations.length === 1 ? '' : 's'}</span>
                    </span>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        title="Copy answer"
                        className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-[#F2F6F3] hover:text-[#143628] cursor-pointer"
                      >
                        {copiedId === msg.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span className="hidden sm:inline">{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSaveAnswer(msg);
                          setSavedId(msg.id);
                          setTimeout(() => setSavedId(null), 1500);
                        }}
                        title="Save answer"
                        className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-[#F2F6F3] hover:text-[#143628] cursor-pointer"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">{savedId === msg.id ? 'Saved' : 'Save'}</span>
                      </button>
                      {prevUserQuestion && (
                        <button
                          type="button"
                          onClick={() => onRetryFromMessage(prevUserQuestion)}
                          title="Retry question"
                          className="inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-[#F2F6F3] hover:text-[#143628] cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        title="Delete answer"
                        className="inline-flex items-center rounded px-2 py-1 hover:bg-[#FBF2F1] hover:text-[#7A231E] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <SafeLegalMarkdown
                    content={msg.content}
                    citations={msg.citations}
                    onSelectCitation={onSelectCitation}
                  />

                  {/* Clickable Verified Citations Strip */}
                  {msg.citations.length > 0 && (
                    <div className="mt-4 border-t border-[#EEF2EF] pt-3">
                      <p className="mb-2 text-[11px] font-semibold text-[#586760]">
                        Verified references (click to open &amp; highlight)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {msg.citations.map((cit) => (
                          <button
                            key={cit.chunkId + cit.index}
                            type="button"
                            onClick={() => onSelectCitation(cit)}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[#DCE3DE] bg-[#FAFBF9] px-2.5 py-1.5 text-left text-xs text-[#1B2420] transition-colors hover:border-[#9E7B2F] hover:bg-[#FAF6EB] cursor-pointer"
                          >
                            <span className="font-mono font-semibold text-[#7A5E21]">[{cit.index}]</span>
                            <span className="truncate max-w-[200px]">{cit.sourceTitle}</span>
                            <span className="font-mono text-[11px] text-[#6B7A72] tabular-nums">p.{cit.pageNumber}</span>
                            {cit.contrary && (
                              <span className="text-[10px] font-medium text-[#8B4B20]">· contrary</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Unresolved gaps / omitted unsupported claims */}
                  {msg.gaps && msg.gaps.length > 0 && (
                    <div className="mt-3 rounded-lg bg-[#FAF6EB] px-3 py-2 text-xs text-[#5E4919]">
                      <span className="font-semibold">Gaps &amp; review notes: </span>
                      {msg.gaps.join(' ')}
                    </div>
                  )}
                </article>
              );
            })
          )}

          {sending && (
            <div className="rounded-xl border border-[#DCE3DE] bg-white px-5 py-4 text-sm text-[#4D5E56]">
              Searching approved case sources and verifying quotes…
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      {/* Bottom Composer */}
      <div className="border-t border-[#DCE3DE] bg-white px-4 py-3 sm:px-8">
        <div className="mx-auto max-w-3xl space-y-2.5">
          {/* Compact controls row */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1">
              {TOOL_LABELS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onToolModeChange(t.id)}
                  className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    toolMode === t.id
                      ? 'bg-[#143628] text-white'
                      : 'text-[#4D5E56] hover:bg-[#ECF2EE] hover:text-[#143628]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {/* Language Selector */}
              <select
                aria-label="Response language"
                value={language}
                onChange={(e) => onLanguageChange(e.target.value as LanguageMode)}
                className="rounded-md border border-[#CFD8D2] bg-white px-2 py-1 text-xs font-medium text-[#1B2420]"
              >
                <option value="en">English</option>
                <option value="hi">हिंदी</option>
                <option value="hinglish">Hinglish</option>
              </select>

              {/* Engine Switch */}
              <div className="flex rounded-md bg-[#ECF2EE] p-0.5">
                <button
                  type="button"
                  onClick={() => onEngineChange('gemini')}
                  className={`rounded px-2 py-0.5 font-medium whitespace-nowrap cursor-pointer ${
                    engine === 'gemini' ? 'bg-white text-[#143628] shadow-xs' : 'text-[#586760]'
                  }`}
                >
                  Gemini
                </button>
                <button
                  type="button"
                  onClick={() => onEngineChange('local_search')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium whitespace-nowrap cursor-pointer ${
                    engine === 'local_search' ? 'bg-white text-[#143628] shadow-xs' : 'text-[#586760]'
                  }`}
                >
                  <FileSearch className="h-3 w-3" />
                  Local
                </button>
              </div>
            </div>
          </div>

          {/* Selected Sources Picker */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowSourcePicker((v) => !v)}
              className="text-xs text-[#4D5E56] hover:text-[#143628] cursor-pointer"
            >
              Sources scope:{' '}
              <span className="font-semibold text-[#143628]">
                {selectedSourceIds.length === 0
                  ? `All ${readySources.length} approved sources`
                  : `${selectedSourceIds.length} of ${readySources.length} selected`}
              </span>
            </button>

            {showSourcePicker && (
              <div className="absolute bottom-7 left-0 z-20 w-full max-w-md rounded-lg border border-[#CFD8D2] bg-white p-2 shadow-lg">
                <div className="mb-1.5 flex items-center justify-between px-2 text-xs text-[#586760]">
                  <span>Choose sources for retrieval</span>
                  <button
                    type="button"
                    onClick={() => setShowSourcePicker(false)}
                    className="font-medium text-[#143628] cursor-pointer"
                  >
                    Done
                  </button>
                </div>
                <div className="leaf-scroll max-h-48 space-y-1 overflow-y-auto">
                  {readySources.map((src) => {
                    const checked = selectedSourceIds.length === 0 || selectedSourceIds.includes(src.id);
                    return (
                      <label
                        key={src.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[#F2F6F3]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleSource(src.id)}
                          className="accent-[#143628]"
                        />
                        <span className="truncate font-medium text-[#1B2420]">{src.title}</span>
                        <span className="ml-auto text-[11px] text-[#6B7A72] tabular-nums">p.{src.pageCount}</span>
                      </label>
                    );
                  })}
                  {readySources.length === 0 && (
                    <p className="px-2 py-2 text-xs text-[#6B7A72]">No ready approved sources yet.</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Input Form */}
          <form onSubmit={handleSubmit} className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              rows={2}
              placeholder={
                engine === 'local_search'
                  ? 'Search exact terms in approved sources (works without Gemini)…'
                  : 'Ask about obligations, conflicting notices, missing prices, or student explanations…'
              }
              className="flex-1 resize-none rounded-lg border border-[#CFD8D2] bg-[#FAFBF9] px-3.5 py-2.5 text-sm leading-relaxed text-[#1B2420] placeholder:text-[#7D8D84] focus:border-[#143628] focus:bg-white"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="inline-flex h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#143628] px-4 text-sm font-medium text-white transition-colors hover:bg-[#1D4C38] disabled:opacity-45 cursor-pointer"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">{engine === 'local_search' ? 'Search' : 'Ask'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
