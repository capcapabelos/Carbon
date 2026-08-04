'use client';

import { SignIn } from '@clerk/nextjs';
import { AuthShell } from '@/components/auth/AuthShell';
import { authAppearance } from '@/components/auth/authAppearance';

export default function SignInPage() {
  return (
    <AuthShell>
      <SignIn
        fallbackRedirectUrl="/dashboard"
        signUpUrl="/sign-up"
        appearance={authAppearance}
      />
    </AuthShell>
  );
}
