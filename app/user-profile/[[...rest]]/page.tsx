// app/user-profile/[[...rest]]/page.tsx
'use client';

import { UserProfile } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';

export default function UserProfilePage() {
  const { darkMode } = useDarkMode();

  return (
    <div style={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'flex-start',
      minHeight: 'calc(100vh - var(--header-height, 0px) - var(--footer-height, 0px))',
      padding: '2rem 1rem',
      backgroundColor: darkMode ? '#1a1a1a' : '#f9f9f9',
    }}>
      {/* Es crucial que el 'path' sea la ruta base, no la ruta del archivo */}
      <UserProfile path="/user-profile" routing="path" />
    </div>
  );
}