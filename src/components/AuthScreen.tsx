import React, { useState } from 'react';
import { ArrowRight, BookOpenCheck, Scale, ShieldCheck } from 'lucide-react';
import { apiFetch, getSupabaseBrowser, setAuthToken } from '../lib/api';
import type { RuntimeConfig, UserProfile } from '../types';

interface Props {
  config: RuntimeConfig;
  onAuthenticated: (user: UserProfile) => void;
}

type Mode = 'signin' | 'register' | 'reset';

export const AuthScreen: React.FC<Props> = ({ config, onAuthenticated }) => {
  const [mode, setMode] = useState<Mode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleResendConfirmation = async () => {
    const supabase = getSupabaseBrowser();
    if (!supabase || !email.trim()) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin },
      });
      if (resendErr) throw new Error(resendErr.message);
      setNotice('Confirmation email sent again. Check your inbox (and spam folder), click the link, then sign in.');
    } catch (err: any) {
      setError(err?.message || 'Could not resend confirmation email.');
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);

    try {
      const supabase = getSupabaseBrowser();

      if (mode === 'reset') {
        if (supabase) {
          const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email.trim(), {
            redirectTo: window.location.origin,
          });
          if (resetErr) throw new Error(resetErr.message);
          setNotice('Password reset instructions have been emailed using your configured Supabase Site URL.');
        } else {
          const res = await apiFetch<{ message: string }>('/api/auth/reset-request', {
            method: 'POST',
            body: JSON.stringify({ email: email.trim() }),
          });
          setNotice(res.message);
        }
        return;
      }

      if (supabase) {
        if (mode === 'register') {
          const { data, error: signUpErr } = await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
              emailRedirectTo: window.location.origin,
              data: { full_name: fullName.trim() || email.split('@')[0] },
            },
          });
          if (signUpErr) throw new Error(signUpErr.message);
          if (!data.session) {
            setNotice('Account created. Check your inbox and confirm your email address before signing in.');
            setMode('signin');
            return;
          }
          setAuthToken(data.session.access_token);
          const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
          onAuthenticated(me.user);
        } else {
          const { data, error: signInErr } = await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          });
          if (signInErr) throw new Error(signInErr.message);
          if (!data.session) throw new Error('No session returned. Confirm your email first.');
          setAuthToken(data.session.access_token);
          const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
          onAuthenticated(me.user);
        }
        return;
      }

      // Local isolated workspace authentication
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload = mode === 'register' ? { email: email.trim(), password, fullName: fullName.trim() } : { email: email.trim(), password };
      const res = await apiFetch<{ token: string; user: UserProfile }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh w-full bg-[#FAFBF9] lg:grid-cols-2">
      {/* Left Architectural Editorial Panel */}
      <div className="relative hidden overflow-hidden bg-[#143628] lg:flex lg:flex-col lg:justify-between">
        {!imgFailed && (
          <img
            src="/src/assets/images/chambers_editorial_hero_1798291987336.jpg"
            alt="Quiet Indian legal research library with forest green bookshelves and warm brass lamp"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0C2118] via-[#143628]/75 to-[#0C2118]/65" />

        <div className="relative z-10 flex items-center gap-2.5 p-10 text-white">
          <Scale className="h-6 w-6 text-[#C4A24D]" strokeWidth={1.6} />
          <span className="font-display text-xl font-semibold tracking-tight">AI Agent for Legal Case Leaf</span>
        </div>

        <div className="relative z-10 max-w-lg space-y-6 p-10 pb-12 text-white">
          <h1 className="font-display text-4xl leading-[1.15] font-semibold tracking-tight text-balance">
            Verified legal research built for Indian chambers and law classrooms.
          </h1>
          <p className="text-base leading-relaxed text-[#DDE7E1]">
            Keep every matter separate, inspect difficult scans beside the cleaned text, and trace every cited answer back to its exact page, clause, and quote.
          </p>
          <div className="grid gap-4 border-t border-white/20 pt-6 text-sm text-[#E5ECE8]">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#C4A24D]" />
              <span>Private per-case membership isolation with expiring document links.</span>
            </div>
            <div className="flex items-start gap-3">
              <BookOpenCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#C4A24D]" />
              <span>Answers grounded only in approved records, flagging unsigned drafts and missing prices.</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="flex flex-col items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-[420px]">
          <div className="mb-8 flex items-center gap-2 text-[#143628] lg:hidden">
            <Scale className="h-5 w-5 text-[#9E7B2F]" />
            <span className="font-display text-xl font-semibold">AI Agent for Legal Case Leaf</span>
          </div>

          <div className="mb-6 space-y-1.5">
            <h2 className="font-display text-3xl font-semibold tracking-tight text-[#143628]">
              {mode === 'signin' && 'Sign in to your workspace'}
              {mode === 'register' && 'Create your account'}
              {mode === 'reset' && 'Reset your password'}
            </h2>
            <p className="text-sm text-[#586760]">
              {config.authMode === 'supabase'
                ? 'Connected to Supabase Auth. Email confirmation and password resets use your configured Site URL.'
                : 'Running in Local Workspace mode — create an isolated account to explore the sample Indian arbitration case immediately.'}
            </p>
          </div>

          {/* Mode Tabs */}
          <div className="mb-6 flex gap-1 rounded-lg bg-[#ECF2EE] p-1">
            {([
              ['signin', 'Sign In'],
              ['register', 'Register'],
              ['reset', 'Reset Password'],
            ] as Array<[Mode, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMode(id);
                  setError(null);
                  setNotice(null);
                }}
                className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  mode === id
                    ? 'bg-white text-[#143628] shadow-sm'
                    : 'text-[#4D5E56] hover:text-[#143628]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="full-name" className="mb-1.5 block text-xs font-medium text-[#2F4038]">
                  Full name
                </label>
                <input
                  id="full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Adv. Ananya Kulkarni"
                  className="w-full rounded-lg border border-[#CFD8D2] bg-white px-3.5 py-2.5 text-sm text-[#1B2420] placeholder:text-[#86968E] focus:border-[#143628]"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-[#2F4038]">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@chambers.in"
                className="w-full rounded-lg border border-[#CFD8D2] bg-white px-3.5 py-2.5 text-sm text-[#1B2420] placeholder:text-[#86968E] focus:border-[#143628]"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="mb-1.5 block text-xs font-medium text-[#2F4038]">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full rounded-lg border border-[#CFD8D2] bg-white px-3.5 py-2.5 text-sm text-[#1B2420] placeholder:text-[#86968E] focus:border-[#143628]"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="space-y-2 rounded-lg border border-[#DFB7B4] bg-[#FBF2F1] px-3.5 py-2.5 text-sm text-[#7A231E]">
                <p>{error}</p>
                {error.toLowerCase().includes('not confirmed') && getSupabaseBrowser() && email.trim() && (
                  <button
                    type="button"
                    disabled={resending}
                    onClick={handleResendConfirmation}
                    className="text-xs font-semibold underline decoration-[#7A231E] underline-offset-2 disabled:opacity-60 cursor-pointer"
                  >
                    {resending ? 'Sending confirmation email…' : 'Resend confirmation email'}
                  </button>
                )}
              </div>
            )}

            {notice && (
              <div role="status" className="rounded-lg border border-[#C8D8CE] bg-[#F2F6F3] px-3.5 py-2.5 text-sm text-[#143628]">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#143628] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1D4C38] disabled:opacity-60 cursor-pointer"
            >
              <span>
                {busy
                  ? 'Please wait…'
                  : mode === 'signin'
                    ? 'Sign in'
                    : mode === 'register'
                      ? 'Create account & load sample case'
                      : 'Send reset link'}
              </span>
              {!busy && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-[#6B7A72]">
            {config.geminiConfigured
              ? 'Gemini research engine is available on the server.'
              : 'Gemini is not yet configured; Local Search and the full sample case are ready to inspect.'}
          </p>
        </div>
      </div>
    </div>
  );
};
