'use client';

import { SignUp, useAuth, useUser } from '@clerk/nextjs';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { authAppearance } from '@/components/auth/authAppearance';

/**
 * Sign-up page with strict invitation-ticket enforcement.
 *
 * Clerk's default `<SignUp />` will happily accept a signed-in user with
 * a different email as the recipient of an organization invitation —
 * the ticket becomes more of a "claim code" than an email-bound invite.
 * That's unacceptable for B2B tenancy where the invited email IS the
 * identity contract between admin and invitee.
 *
 * This page adds a tiny guard in front of the widget:
 *
 *   1. Pull `__clerk_ticket` from the URL.
 *   2. If there's an active session whose primary email doesn't match
 *      the ticket's target email, sign the user out (preserving the
 *      ticket in the URL) and let them sign up / sign in fresh.
 *   3. Hide the email input via `appearance` — the ticket already
 *      knows the email, so editing it is pointless and error-prone.
 *
 * The ticket's target email is extracted from the JWT payload
 * client-side without verification; enforcement happens downstream
 * (Clerk validates signature on every API call, plus our webhook
 * validates email-match on membership creation as defense-in-depth).
 */

function decodeTicketEmail(ticket: string | null): string | null {
  if (!ticket) return null;
  try {
    const [, payloadB64] = ticket.split('.');
    if (!payloadB64) return null;
    // base64url → base64 padding
    const padded = payloadB64.replace(/-/g, '+').replace(/_/g, '/').padEnd(
      payloadB64.length + ((4 - (payloadB64.length % 4)) % 4),
      '=',
    );
    const json = atob(padded);
    const payload = JSON.parse(json);
    // Clerk tickets typically carry the email under `sid` or `email`
    // depending on the ticket type. Cover both.
    return (payload?.email as string | undefined)
        ?? (payload?.email_address as string | undefined)
        ?? null;
  } catch {
    return null;
  }
}

export default function SignUpPage() {
  const searchParams = useSearchParams();
  const { isSignedIn, signOut, isLoaded: authLoaded } = useAuth();
  const { user, isLoaded: userLoaded } = useUser();

  const ticket = searchParams.get('__clerk_ticket');
  const ticketEmail = useMemo(() => decodeTicketEmail(ticket), [ticket]);

  const [signingOut, setSigningOut] = useState(false);

  // Guard: active session + ticket for a different email → sign out and
  // bounce back to this same URL so the new user can complete the flow.
  useEffect(() => {
    if (!authLoaded || !userLoaded) return;
    if (!ticket || !ticketEmail) return;
    if (!isSignedIn || !user) return;

    const currentEmails = (user.emailAddresses ?? []).map((e: any) =>
      String(e.emailAddress).toLowerCase(),
    );
    const target = ticketEmail.toLowerCase();
    const matches = currentEmails.includes(target);

    if (!matches && !signingOut) {
      setSigningOut(true);
      // Preserve the ticket across the sign-out redirect so the new
      // session lands right back on this same page with the same ticket.
      const currentPath = `${window.location.pathname}${window.location.search}`;
      signOut({ redirectUrl: currentPath }).catch(() => setSigningOut(false));
    }
  }, [authLoaded, userLoaded, isSignedIn, user, ticket, ticketEmail, signingOut, signOut]);

  // When a ticket is present, Clerk ignores explicit initialValues and uses
  // the ticket's email. We still lock the email input visually so the user
  // doesn't try to edit it — mismatches are rejected by Clerk at submit, but
  // a locked field gives a cleaner UX than an error toast,. Merge this over
  // the shared auth appearance without mutating it.
  const appearance = useMemo(() => {
    if (!ticket) return authAppearance;
    return {
      ...authAppearance,
      elements: {
        ...authAppearance.elements,
        formFieldInput__emailAddress: {
          pointerEvents: 'none',
          opacity: 0.7,
        },
        identityPreviewEditButton: { display: 'none' },
      },
    };
  }, [ticket]);

  return (
    <AuthShell
      ticketEmail={ticketEmail}
      taglineLead="Start building."
      taglineSub=""
    >
      <SignUp
        redirectUrl="/dashboard"
        signInUrl="/sign-in"
        appearance={appearance}
      />
    </AuthShell>
  );
}
