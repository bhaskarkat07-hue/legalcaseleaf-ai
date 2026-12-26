import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Briefcase,
  FileText,
  Globe,
  History,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelRight,
  Plus,
  Scale,
  Settings,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { ResearchChat } from './components/ResearchChat';
import { SourceViewer } from './components/SourceViewer';
import {
  CasesView,
  HistoryView,
  ReportsView,
  SavedAnswersView,
  SettingsView,
  WebSourcesView,
} from './components/WorkspaceViews';
import {
  apiFetch,
  getAuthToken,
  getSupabaseBrowser,
  initSupabaseBrowser,
  setAuthToken,
} from './lib/api';
import type {
  ChatMessage,
  ChatThread,
  LanguageMode,
  LegalCase,
  LegalSource,
  NavSection,
  ResearchTemplate,
  ResearchToolMode,
  RuntimeConfig,
  SavedAnswer,
  UserProfile,
  VerifiedCitation,
  WebSource,
} from './types';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'research', label: 'New Research', icon: Plus },
  { id: 'history', label: 'History', icon: History },
  { id: 'saved', label: 'Saved Answers', icon: Bookmark },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'cases', label: 'Cases', icon: Briefcase },
  { id: 'web', label: 'Website Sources', icon: Globe },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [activeNav, setActiveNav] = useState<NavSection>('research');

  const [cases, setCases] = useState<LegalCase[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [sources, setSources] = useState<LegalSource[]>([]);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [webSources, setWebSources] = useState<WebSource[]>([]);
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);

  const [language, setLanguage] = useState<LanguageMode>('en');
  const [toolMode, setToolMode] = useState<ResearchToolMode>('general');
  const [engine, setEngine] = useState<'gemini' | 'local_search'>('gemini');
  const [sending, setSending] = useState(false);
  const [composerPrefill, setComposerPrefill] = useState('');

  const [viewerSourceId, setViewerSourceId] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<VerifiedCitation | null>(null);

  // Boot: load public config and restore Supabase session if configured
  useEffect(() => {
    (async () => {
      try {
        const cfg = await apiFetch<RuntimeConfig>('/api/config');
        setConfig(cfg);
        setEngine(cfg.geminiConfigured ? 'gemini' : 'local_search');
        const supa = initSupabaseBrowser(cfg);
        if (supa) {
          const { data } = await supa.auth.getSession();
          if (data.session?.access_token) {
            setAuthToken(data.session.access_token);
            const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
            setUser(me.user);
            setLanguage(me.user.preferredLanguage || 'en');
          }
        }
      } catch {
        // stay on auth screen
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const loadCasesAndTemplates = useCallback(async () => {
    if (!user) return;
    const [caseRes, tplRes] = await Promise.all([
      apiFetch<{ cases: LegalCase[] }>('/api/cases'),
      apiFetch<{ templates: ResearchTemplate[] }>('/api/templates'),
    ]);
    setCases(caseRes.cases);
    setTemplates(tplRes.templates);
    setActiveCaseId((prev) => {
      if (prev && caseRes.cases.some((c) => c.id === prev)) return prev;
      return caseRes.cases[0]?.id || null;
    });
  }, [user]);

  const loadCaseData = useCallback(async (caseId: string, searchQ = '') => {
    const [srcRes, thrRes, saRes, wsRes] = await Promise.all([
      apiFetch<{ sources: LegalSource[] }>(`/api/cases/${caseId}/sources`),
      apiFetch<{ threads: ChatThread[] }>(`/api/cases/${caseId}/threads${searchQ ? `?q=${encodeURIComponent(searchQ)}` : ''}`),
      apiFetch<{ savedAnswers: SavedAnswer[] }>(`/api/cases/${caseId}/saved-answers`),
      apiFetch<{ webSources: WebSource[] }>(`/api/cases/${caseId}/web-sources`),
    ]);
    setSources(srcRes.sources);
    setThreads(thrRes.threads);
    setSavedAnswers(saRes.savedAnswers);
    setWebSources(wsRes.webSources);
    setActiveThreadId((prev) => {
      if (prev && thrRes.threads.some((t) => t.id === prev)) return prev;
      return thrRes.threads[0]?.id || null;
    });
  }, []);

  useEffect(() => {
    if (user) {
      loadCasesAndTemplates();
    }
  }, [user, loadCasesAndTemplates]);

  useEffect(() => {
    if (user && activeCaseId) {
      setSelectedSourceIds([]);
      loadCaseData(activeCaseId);
    }
  }, [user, activeCaseId, loadCaseData]);

  useEffect(() => {
    if (!activeThreadId) {
      setMessages([]);
      return;
    }
    apiFetch<{ messages: ChatMessage[] }>(`/api/threads/${activeThreadId}/messages`)
      .then((res) => setMessages(res.messages))
      .catch(() => setMessages([]));
  }, [activeThreadId]);

  const activeCase = cases.find((c) => c.id === activeCaseId) || null;

  const handleToggleSource = (id: string) => {
    const readyIds = sources.filter((s) => s.status === 'ready' && s.approved).map((s) => s.id);
    setSelectedSourceIds((prev) => {
      if (prev.length === 0) {
        return readyIds.filter((rid) => rid !== id);
      }
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      return next.length === readyIds.length ? [] : next;
    });
  };

  const handleNewResearch = async () => {
    setActiveNav('research');
    if (!activeCaseId) return;
    const res = await apiFetch<{ thread: ChatThread }>(`/api/cases/${activeCaseId}/threads`, {
      method: 'POST',
      body: JSON.stringify({ title: 'New Legal Research' }),
    });
    setThreads((prev) => [res.thread, ...prev]);
    setActiveThreadId(res.thread.id);
    setMessages([]);
  };

  const handleSend = async (question: string) => {
    if (!activeCaseId) return;
    setSending(true);
    try {
      let threadId = activeThreadId;
      if (!threadId) {
        const thr = await apiFetch<{ thread: ChatThread }>(`/api/cases/${activeCaseId}/threads`, {
          method: 'POST',
          body: JSON.stringify({ title: question.slice(0, 72) }),
        });
        threadId = thr.thread.id;
        setActiveThreadId(threadId);
        setThreads((prev) => [thr.thread, ...prev]);
      }

      const res = await apiFetch<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
        `/api/threads/${threadId}/ask`,
        {
          method: 'POST',
          body: JSON.stringify({
            question,
            language,
            toolMode,
            engine,
            selectedSourceIds,
            model: user?.selectedModel,
          }),
        }
      );
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      loadCaseData(activeCaseId);
    } catch (err: any) {
      if (err?.data?.userMessage && err?.data?.assistantMessage) {
        setMessages((prev) => [...prev, err.data.userMessage, err.data.assistantMessage]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            threadId: activeThreadId || '',
            caseId: activeCaseId,
            role: 'assistant',
            content: err?.message || 'Unable to process request right now.',
            language,
            toolMode,
            selectedSourceIds,
            claims: [],
            citations: [],
            gaps: [],
            engineUsed: 'error',
            createdBy: user?.id || '',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    } finally {
      setSending(false);
    }
  };

  const handleSelectCitation = (cit: VerifiedCitation) => {
    setActiveCitation(cit);
    setViewerSourceId(cit.sourceId);
    setViewerOpen(true);
  };

  const handleInspectSource = (sourceId: string) => {
    setActiveCitation(null);
    setViewerSourceId(sourceId);
    setViewerOpen(true);
  };

  const handleSaveAnswer = async (msg: ChatMessage) => {
    if (!activeCaseId) return;
    const title = msg.content.replace(/[#*`]/g, '').slice(0, 70).trim() || 'Saved Legal Answer';
    const res = await apiFetch<{ savedAnswer: SavedAnswer }>(`/api/cases/${activeCaseId}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        messageId: msg.id,
        title,
        content: msg.content,
        citations: msg.citations,
      }),
    });
    setSavedAnswers((prev) => [res.savedAnswer, ...prev]);
  };

  const handleDeleteMessage = async (id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
    await apiFetch(`/api/messages/${id}`, { method: 'DELETE' }).catch(() => {});
  };

  const handleEditMessage = async (id: string, content: string) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, content } : m)));
    await apiFetch(`/api/messages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    }).catch(() => {});
  };

  const handleExportReport = async (
    format: 'pdf' | 'docx',
    title: string,
    bodyMarkdown: string,
    citations: VerifiedCitation[]
  ) => {
    if (!activeCaseId) return;
    const res = await fetch(`/api/cases/${activeCaseId}/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
      },
      body: JSON.stringify({ format, title, bodyMarkdown, citations }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LegalCaseleaf-${title.slice(0, 24).replace(/[^a-z0-9]+/gi, '_')}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSignOut = async () => {
    const supa = getSupabaseBrowser();
    if (supa) await supa.auth.signOut().catch(() => {});
    setAuthToken(null);
    setUser(null);
    setCases([]);
    setActiveCaseId(null);
    setSources([]);
    setMessages([]);
    setViewerOpen(false);
    setViewerSourceId(null);
  };

  if (booting || !config) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#FAFBF9] text-sm text-[#4D5E56]">
        Loading AI Agent for Legal Case Leaf…
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        config={config}
        onAuthenticated={(u) => {
          setUser(u);
          setLanguage(u.preferredLanguage || 'en');
        }}
      />
    );
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#FAFBF9] text-[#1B2420]">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/25 lg:hidden"
        />
      )}

      {/* Left Collapsible Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'translate-x-0 w-[264px]' : '-translate-x-full lg:hidden w-0'
        } fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col border-r border-[#DCE3DE] bg-[#143628] text-white transition-transform duration-200 lg:static lg:translate-x-0`}
      >
        <div className="flex h-[52px] items-center justify-between border-b border-white/12 px-4">
          <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
            <Scale className="h-4 w-4 shrink-0 text-[#C4A24D]" strokeWidth={1.7} />
            <span className="font-display text-[13.5px] leading-tight font-semibold tracking-tight truncate">AI Agent for Legal Case Leaf</span>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Collapse sidebar"
            className="rounded p-1 text-white/75 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Case Switcher */}
        <div className="border-b border-white/12 p-3">
          <label htmlFor="case-switcher" className="mb-1 block text-[11px] font-medium text-[#A8BCB1]">
            Active matter
          </label>
          <select
            id="case-switcher"
            value={activeCaseId || ''}
            onChange={(e) => setActiveCaseId(e.target.value)}
            className="w-full rounded-lg border border-white/20 bg-[#0F2A1F] px-2.5 py-2 text-xs font-medium text-white"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        {/* Navigation Links */}
        <nav className="leaf-scroll flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'research') {
                    handleNewResearch();
                  } else {
                    setActiveNav(item.id);
                  }
                  if (window.innerWidth < 1024) setSidebarOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-white/14 text-white'
                    : 'text-[#C8D8CE] hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0 text-[#C4A24D]" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="border-t border-white/12 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">{user.fullName}</div>
              <div className="truncate text-[11px] text-[#A8BCB1]">
                {user.authMode === 'supabase' ? 'Supabase Auth' : 'Local Workspace'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              className="rounded p-1.5 text-[#C8D8CE] hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Center Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-[#DCE3DE] bg-white px-4">
          <div className="flex min-w-0 items-center gap-3">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
                className="rounded p-1.5 text-[#384740] hover:bg-[#ECF2EE] cursor-pointer"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
            )}
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="truncate font-display font-semibold text-[#143628]">
                {activeCase?.title || 'AI Agent for Legal Case Leaf'}
              </span>
              <span className="hidden text-[#9BA8A0] sm:inline">/</span>
              <span className="hidden text-xs font-medium text-[#586760] whitespace-nowrap sm:inline">
                {NAV_ITEMS.find((n) => n.id === activeNav)?.label}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setViewerOpen((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#CFD8D2] bg-white px-3 py-1.5 text-xs font-medium text-[#143628] whitespace-nowrap hover:bg-[#F2F6F3] cursor-pointer"
          >
            <PanelRight className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{viewerOpen ? 'Hide Source' : 'Source Viewer'}</span>
          </button>
        </header>

        {/* Active View Content */}
        <main className="min-h-0 flex-1">
          {activeNav === 'research' && (
            <ResearchChat
              activeCase={activeCase}
              config={config}
              sources={sources}
              selectedSourceIds={selectedSourceIds}
              onToggleSource={handleToggleSource}
              messages={messages}
              sending={sending}
              language={language}
              onLanguageChange={setLanguage}
              toolMode={toolMode}
              onToolModeChange={setToolMode}
              engine={engine}
              onEngineChange={setEngine}
              onSend={handleSend}
              onSelectCitation={handleSelectCitation}
              onSaveAnswer={handleSaveAnswer}
              onDeleteMessage={handleDeleteMessage}
              onEditMessage={handleEditMessage}
              onRetryFromMessage={handleSend}
              composerPrefill={composerPrefill}
              onClearPrefill={() => setComposerPrefill('')}
            />
          )}

          {activeNav === 'knowledge' && (
            <KnowledgeBaseView
              activeCase={activeCase}
              sources={sources}
              selectedSourceIds={selectedSourceIds}
              onToggleSource={handleToggleSource}
              onRefresh={() => activeCaseId && loadCaseData(activeCaseId)}
              onInspectSource={handleInspectSource}
            />
          )}

          {activeNav === 'history' && (
            <HistoryView
              threads={threads}
              onSearch={(q) => activeCaseId && loadCaseData(activeCaseId, q)}
              onOpenThread={(id) => {
                setActiveThreadId(id);
                setActiveNav('research');
              }}
              onDeleteThread={async (id) => {
                await apiFetch(`/api/threads/${id}`, { method: 'DELETE' });
                if (activeCaseId) loadCaseData(activeCaseId);
              }}
            />
          )}

          {activeNav === 'saved' && (
            <SavedAnswersView
              savedAnswers={savedAnswers}
              onDelete={async (id) => {
                await apiFetch(`/api/saved-answers/${id}`, { method: 'DELETE' });
                if (activeCaseId) loadCaseData(activeCaseId);
              }}
              onSelectCitation={handleSelectCitation}
              onExport={handleExportReport}
            />
          )}

          {activeNav === 'cases' && (
            <CasesView
              cases={cases}
              activeCaseId={activeCaseId}
              onSelectCase={(id) => {
                setActiveCaseId(id);
                setActiveNav('research');
              }}
              onRefresh={loadCasesAndTemplates}
            />
          )}

          {activeNav === 'web' && (
            <WebSourcesView
              activeCase={activeCase}
              webSources={webSources}
              onRefresh={() => activeCaseId && loadCaseData(activeCaseId)}
            />
          )}

          {activeNav === 'reports' && (
            <ReportsView
              activeCase={activeCase}
              savedAnswers={savedAnswers}
              templates={templates}
              onRunTemplate={(tpl) => {
                setToolMode(tpl.toolMode);
                setComposerPrefill(tpl.promptTemplate);
                setActiveNav('research');
              }}
              onRefreshTemplates={loadCasesAndTemplates}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsView
              config={config}
              user={user}
              onUserUpdated={(updated) => setUser(updated)}
            />
          )}
        </main>
      </div>

      {/* Right-Hand Collapsible Source Viewer */}
      {viewerOpen && (
        <>
          <div
            onClick={() => setViewerOpen(false)}
            className="fixed inset-0 z-30 bg-black/25 xl:hidden"
          />
          <div className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] xl:static xl:w-[390px] xl:shrink-0">
            <SourceViewer
              sourceId={viewerSourceId}
              activeCitation={activeCitation}
              onClose={() => setViewerOpen(false)}
              onSourceUpdated={() => activeCaseId && loadCaseData(activeCaseId)}
            />
          </div>
        </>
      )}
    </div>
  );
}
