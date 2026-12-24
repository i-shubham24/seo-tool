'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';
import { CheckCircle2, Compass } from 'lucide-react';

export default function AcceptInvitePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const [status, setStatus] = useState<'idle' | 'loading' | 'accepted' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleAccept() {
    setStatus('loading');
    setErrorMessage(null);
    try {
      const res = await authClient.organization.acceptInvitation({
        invitationId: id,
      });
      if (res.error) {
        setStatus('error');
        setErrorMessage(
          res.error.message ??
            'Unable to accept invitation. Ensure you are signed in with the invited email.'
        );
        return;
      }
      setStatus('accepted');
      setTimeout(() => {
        router.push('/');
        router.refresh();
      }, 1000);
    } catch {
      setStatus('error');
      setErrorMessage('Unexpected error accepting invitation.');
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F6F7F9] px-4">
      <div className="w-full max-w-md bg-white border border-[#E6E8EC] rounded-2xl p-8">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-[#111827]">
              Organization Invitation
            </h1>
            <p className="text-xs text-[#6B7280] tabular-nums">
              Invite ID: {id}
            </p>
          </div>
        </div>

        {status === 'accepted' ? (
          <div className="flex items-center gap-2 text-sm text-[#059669] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl p-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Invitation accepted! Redirecting to your workspace...</span>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[#4B5563]">
              Accept this invitation to join the organization workspace. If you
              are not signed in yet, please sign in first with the invited email
              address.
            </p>

            {errorMessage && (
              <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
                {errorMessage}
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleAccept}
                disabled={status === 'loading'}
                className="flex-1 py-2.5 px-4 rounded-xl text-sm font-medium text-white bg-[#4361EE] hover:bg-[#3651D4] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {status === 'loading' ? 'Accepting...' : 'Accept Invitation'}
              </button>
              <Link
                href="/login"
                className="py-2.5 px-4 rounded-xl text-sm font-medium text-[#374151] bg-white border border-[#E6E8EC] hover:bg-[#F9FAFB] transition-colors"
              >
                Sign In
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
