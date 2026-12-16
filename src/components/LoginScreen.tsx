'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { HUB_MESSAGES, type HubLocale } from '@/lib/hub/i18n';

export function LoginScreen({ initialLocale = 'ar' }: { initialLocale?: HubLocale }) {
  const router = useRouter();
  const [locale, setLocale] = useState<HubLocale>(initialLocale);
  const [passcode, setPasscode] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const t = HUB_MESSAGES[locale];
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode })
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(res.status === 401 ? t.invalidPasscode : body.error || t.invalidPasscode);
        return;
      }
      router.refresh();
    } catch {
      setError(t.invalidPasscode);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div dir={dir} className="min-h-screen flex flex-col justify-between bg-[var(--canvas-2)] px-4 py-8">
      <div className="max-w-md w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="h-10 w-10 rounded-xl bg-[var(--brand-navy)] text-white flex items-center justify-center">
            <Bot className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div>
            <p className="text-sm font-semibold text-[var(--brand-navy)]">{t.brandName}</p>
            <p className="text-xs text-[var(--ink-2)]">{t.brandSub}</p>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-full bg-[var(--canvas)] border border-[var(--line)] p-1">
          {(['ar', 'fr', 'en'] as const).map((loc) => (
            <button
              key={loc}
              type="button"
              onClick={() => setLocale(loc)}
              className={`px-2.5 py-1 text-xs font-medium rounded-full transition-colors ${
                locale === loc
                  ? 'bg-[var(--brand-navy)] text-white'
                  : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {loc.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <main className="max-w-md w-full mx-auto my-auto py-8">
        <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 sm:p-8 shadow-[var(--sh-2)]">
          <div className="h-12 w-12 rounded-2xl bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)] flex items-center justify-center mb-5">
            <ShieldCheck className="w-6 h-6" strokeWidth={1.75} />
          </div>

          <h1 className="text-2xl font-semibold text-[var(--brand-navy)] mb-2">{t.loginTitle}</h1>
          <p className="text-sm text-[var(--ink-2)] leading-relaxed mb-6">{t.loginSubtitle}</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="hub-passcode"
                className="block text-sm font-medium text-[var(--ink)] mb-1.5 text-start"
              >
                {t.passcodeLabel}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--ink-3)] absolute top-1/2 -translate-y-1/2 start-3.5" />
                <input
                  id="hub-passcode"
                  type={showPass ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={t.passcodePlaceholder}
                  autoComplete="current-password"
                  required
                  className="w-full h-12 ps-10 pe-11 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-sm text-[var(--ink)] focus:outline-none focus:border-2 focus:border-[var(--ink)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label="Toggle visibility"
                  className="absolute top-1/2 -translate-y-1/2 end-3 text-[var(--ink-2)] hover:text-[var(--ink)] p-1"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p className="text-sm text-[var(--danger)] bg-[var(--canvas-2)] border border-[var(--danger)]/30 rounded-xl px-3 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || !passcode.trim()}
              className="w-full h-12 rounded-xl bg-[var(--brand-teal-strong)] hover:bg-[var(--brand-navy)] text-white font-semibold text-sm transition-colors disabled:opacity-50"
            >
              {loading ? t.loggingIn : t.loginButton}
            </button>
          </form>
        </div>
      </main>

      <footer className="text-center text-xs text-[var(--ink-3)]">
        GHAEXPLORE · Standalone AI Operations Hub
      </footer>
    </div>
  );
}
