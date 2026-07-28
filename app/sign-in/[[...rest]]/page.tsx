'use client';

import { SignIn } from '@clerk/nextjs';
import { AuthShell } from '@/components/auth/AuthShell';
import { authAppearance } from '@/components/auth/authAppearance';

export default function SignInPage() {
  return (
    <AuthShell
      taglineLead="Welcome back."
      taglineSub="Sign in to your governed data warehouse — pipelines, models and decisions, in one place."
    >
      <SignIn
        redirectUrl="/dashboard"
        signUpUrl="/sign-up"
        appearance={authAppearance}
      />
    </AuthShell>
  );
}
