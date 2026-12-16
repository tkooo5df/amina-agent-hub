'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, Cpu, Eye, EyeOff, Globe, Lock, ShieldCheck, Sparkles } from 'lucide-react';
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
    <div dir={dir} className="min-h-screen flex flex-col justify-between hub-mesh-bg px-4 py-8">
      <div className="max-w-lg w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-[#0B1B3B] via-[#133163] to-[#0D7490] text-white flex items-center justify-center shadow-[var(--sh-2)]">
            <Bot className="w-5 h-5" strokeWidth={1.8} />
          </div>
          <div>
            <p className="text-sm font-bold text-[var(--brand-navy)] tracking-tight">{t.brandName}</p>
            <p className="text-[11px] font-medium text-[var(--ink-3)]">{t.brandSub}</p>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-full bg-white/90 backdrop-blur border border-[var(--line)] p-1 shadow-sm">
          {(['ar', 'fr', 'en'] as const).map((loc) => (
            <button
              key={loc}
              type="button"
              onClick={() => setLocale(loc)}
              className={`px-3 py-1 text-xs font-semibold rounded-full transition-all ${
                locale === loc
                  ? 'bg-gradient-to-r from-[#0B1B3B] to-[#0D7490] text-white shadow-sm'
                  : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
              }`}
            >
              {loc.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <main className="max-w-lg w-full mx-auto my-auto py-8">
        <div className="bg-white/95 backdrop-blur-md border border-[var(--line)] rounded-3xl p-7 sm:p-9 shadow-[var(--sh-2)] relative overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#0B1B3B] via-[#0EA5A4] to-[#D97706]" />

          <div className="flex items-center justify-between gap-3 mb-6">
            <div className="h-13 w-13 rounded-2xl bg-gradient-to-br from-[var(--brand-teal-soft)] to-[#CCFBF1] text-[var(--brand-teal-strong)] flex items-center justify-center border border-[#0EA5A4]/20">
              <ShieldCheck className="w-7 h-7" strokeWidth={1.75} />
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--canvas-2)] border border-[var(--line)] text-[11px] font-semibold text-[var(--brand-navy)]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--brand-teal)]" />
              <span>AI Orchestrator Console</span>
            </div>
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-[var(--brand-navy)] mb-2 tracking-tight">
            {t.loginTitle}
          </h1>
          <p className="text-sm text-[var(--ink-2)] leading-relaxed mb-6">{t.loginSubtitle}</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="hub-passcode"
                className="block text-xs font-semibold text-[var(--brand-navy)] mb-2 text-start uppercase tracking-wide"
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
                  className="w-full h-12 ps-10 pe-11 rounded-2xl border border-[var(--line-strong)] bg-[var(--canvas-2)]/60 focus:bg-white text-sm text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-teal)]/30 focus:border-[var(--brand-teal-strong)] transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label="Toggle visibility"
                  className="absolute top-1/2 -translate-y-1/2 end-3 text-[var(--ink-2)] hover:text-[var(--ink)] p-1.5 rounded-lg hover:bg-[var(--canvas-2)]"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p className="text-sm text-[var(--danger)] bg-red-50 border border-red-200 rounded-2xl px-4 py-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || !passcode.trim()}
              className="w-full h-12 rounded-2xl bg-gradient-to-r from-[#0B1B3B] via-[#133163] to-[#0D7490] hover:opacity-95 text-white font-semibold text-sm shadow-md transition-all disabled:opacity-50"
            >
              {loading ? t.loggingIn : t.loginButton}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-[var(--line)] grid grid-cols-2 gap-2.5 text-[11px] text-[var(--ink-2)]">
            <div className="flex items-center gap-2 rounded-xl bg-[var(--canvas-2)] px-3 py-2">
              <Cpu className="w-3.5 h-3.5 text-[var(--brand-teal)] shrink-0" />
              <span className="truncate">Multi-Agent & Auto-Recovery</span>
            </div>
            <div className="flex items-center gap-2 rounded-xl bg-[var(--canvas-2)] px-3 py-2">
              <Globe className="w-3.5 h-3.5 text-[var(--brand-navy)] shrink-0" />
              <span className="truncate">FB · IG · TikTok · Tourism</span>
            </div>
          </div>
        </div>
      </main>

      <footer className="text-center text-xs text-[var(--ink-3)] font-medium">
        AMINA AGENT HUB · Standalone Multi-Project AI Operations Console
      </footer>
    </div>
  );
}
