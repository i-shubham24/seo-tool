'use client';

import { useState } from 'react';
import { PasswordInput } from '@/components/ui/PasswordInput';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';
import { ArrowUpRight, Compass, Lock, Mail } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await authClient.signIn.email({
        email,
        password,
      });
      if (res.error) {
        setError(
          (res.error.status ?? 0) >= 500
            ? 'Sign-in service is unavailable right now. Please try again shortly.'
            : res.error.message ?? 'Invalid credentials'
        );
        setLoading(false);
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setError('Unable to sign in. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F6F7F9] px-4">
      <div className="w-full max-w-md bg-white border border-[#E6E8EC] rounded-2xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#111827]">
              AssignXperts SEO
            </h1>
            <p className="text-xs text-[#6B7280]">
              Agency workspace &amp; client portal
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="email"
              className="block text-xs font-medium text-[#374151] mb-1.5"
            >
              Work Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@agency.com"
                className="w-full pl-9 pr-3 py-2 text-sm bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl focus:outline-none focus:border-[#4361EE] focus:bg-white transition-colors"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-xs font-medium text-[#374151] mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <PasswordInput
                id="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-9 pr-3 py-2 text-sm bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl focus:outline-none focus:border-[#4361EE] focus:bg-white transition-colors"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-medium text-white bg-[#4361EE] hover:bg-[#3651D4] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <span>{loading ? 'Signing in...' : 'Sign In'}</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-[#E6E8EC] flex items-center justify-between text-[11px] text-[#6B7280]">
          <span>Protected by multi-tenant RBAC</span>
          <Link
            href="/privacy"
            className="font-medium text-[#374151] hover:text-[#111827] hover:underline"
          >
            Privacy Policy
          </Link>
        </div>
      </div>
    </div>
  );
}
