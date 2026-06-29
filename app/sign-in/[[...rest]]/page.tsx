'use client';

import { SignIn } from '@clerk/nextjs';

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
      <div
        style={{
          marginBottom: '2rem',
          position: 'relative',
          zIndex: 1,
          width: 28,
          height: 28,
          color: '#fff',
        }}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 100 100"
          fill="currentColor"
          aria-label="Logo"
          role="img"
          style={{ width: '100%', height: '100%' }}
        >
          <polygon points="100,0 0,100 100,100" />
        </svg>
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