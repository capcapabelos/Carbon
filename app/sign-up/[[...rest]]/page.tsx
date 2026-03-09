'use client';

import { SignIn } from '@clerk/nextjs';
import Image from 'next/image';

export default function SignInPage() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        background: '#13151a',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Subtle radial glow behind card */}
      <div
        style={{
          position: 'absolute',
          top: '40%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: '600px',
          height: '600px',
          background: 'radial-gradient(circle, rgba(75, 131, 240, 0.04) 0%, transparent 70%)',
          pointerEvents: 'none',
        }}
      />

      {/* Logo */}
      <div style={{ marginBottom: '2rem', position: 'relative', zIndex: 1 }}>
        <Image
          src="/icons/node.png"
          alt="Logo"
          width={48}
          height={48}
          style={{ borderRadius: '12px' }}
          priority
        />
      </div>

      {/* Clerk SignIn widget */}
      <div style={{ position: 'relative', zIndex: 1 }}>
        <SignIn
          redirectUrl="/dashboard"
          appearance={{
            elements: {
              rootBox: {
                width: '100%',
                maxWidth: '420px',
              },
            },
          }}
        />
      </div>

      {/* Subtle footer */}
      <p
        style={{
          position: 'absolute',
          bottom: '1.5rem',
          color: '#475569',
          fontSize: '0.75rem',
          zIndex: 1,
        }}
      >
        Secured with end-to-end encryption
      </p>
    </div>
  );
}