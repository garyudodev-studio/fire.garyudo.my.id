'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseClient } from '@/app/lib/supabaseClient';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
} from '@/app/components/ui/icons';

function ShieldIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3 4 6v6c0 4.4 3.2 7.7 8 9 4.8-1.3 8-4.6 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

const HIGHLIGHTS = [
  'Equipment masterlist with QR tags',
  'Weekly inspections with live photos',
  'Reports, CAPA, and public dashboards',
];

export default function LandingPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const supabase = getSupabaseClient();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { data: authData, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    if (authData.user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', authData.user.id)
        .single();

      setLoading(false);

      if (profile?.role === 'inspector') {
        router.push('/dashboard/inspections');
      } else {
        router.push('/dashboard');
      }
    } else {
      setLoading(false);
    }
  };

  const handleGuestEntry = () => {
    router.push('/guest');
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-2">
      {/* Brand panel */}
      <section className="relative hidden lg:flex flex-col justify-between p-12 xl:p-16 border-r border-line overflow-hidden">
        <div
          className="pointer-events-none absolute -top-40 right-0 h-[28rem] w-[28rem] rounded-full blur-3xl opacity-60"
          style={{ background: 'radial-gradient(circle, rgba(230,70,60,0.12), transparent 70%)' }}
          aria-hidden="true"
        />

        <div className="relative flex items-center gap-3">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-ember-600/15 text-ember-400 border border-ember-900/50">
            <ShieldIcon />
          </span>
          <span className="font-semibold text-ink-100 tracking-tight">System Hub</span>
        </div>

        <div className="relative max-w-md animate-rise">
          <p className="eyebrow mb-4">Fire Safety Operations</p>
          <h1 className="text-4xl xl:text-5xl font-semibold leading-[1.08] text-ink-100">
            Every extinguisher,
            <br />
            accounted for.
          </h1>
          <p className="mt-5 text-sm text-ink-400 leading-relaxed max-w-sm">
            One place to manage fire safety equipment, run weekly inspections, and keep audit
            reports ready when you need them.
          </p>

          <ul className="mt-8 space-y-3">
            {HIGHLIGHTS.map((item) => (
              <li key={item} className="flex items-center gap-3 text-sm text-ink-300">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-900/50">
                  <CheckIcon size={12} />
                </span>
                {item}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-[11px] text-ink-600">
          PT Yongjin Javasuka Garment · Internal use only
        </p>
      </section>

      {/* Auth panel */}
      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm animate-rise">
          {/* Mobile brand */}
          <div className="lg:hidden mb-10 flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-ember-600/15 text-ember-400 border border-ember-900/50">
              <ShieldIcon />
            </span>
            <span className="font-semibold text-ink-100 tracking-tight">System Hub</span>
          </div>

          <h2 className="page-title">Sign in</h2>
          <p className="page-subtitle mt-1.5 mb-7">
            Use your company account to manage equipment and inspections.
          </p>

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs leading-relaxed tone-rose"
            >
              <AlertTriangleIcon size={15} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="field-label">Email</label>
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input"
                placeholder="you@company.com"
                autoComplete="email"
                required
              />
            </div>

            <div>
              <label htmlFor="login-password" className="field-label">Password</label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input pr-11"
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-ink-500 hover:text-ink-200 hover:bg-white/[0.04] transition-colors"
                >
                  {showPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn btn-primary w-full">
              {loading ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Signing in…
                </>
              ) : (
                'Sign in'
              )}
            </button>
          </form>

          <div className="my-6 flex items-center gap-3 text-[11px] uppercase tracking-wider text-ink-600">
            <span className="h-px flex-1 bg-line" />
            or
            <span className="h-px flex-1 bg-line" />
          </div>

          <button onClick={handleGuestEntry} className="btn btn-ghost w-full justify-between">
            Continue as guest
            <ArrowRightIcon size={15} />
          </button>

          <p className="text-center text-[11px] text-ink-600 mt-8">
            Protected area. Authorized personnel only.
          </p>
        </div>
      </section>
    </div>
  );
}
