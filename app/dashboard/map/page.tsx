// app/dashboard/map/page.tsx
'use client';
import { useEffect } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import DataMap from '@/components/dashboard/map/Datamap';

export default function DataMapPage() {
  const { userId, isLoaded } = useAuth();
  const { darkMode } = useDarkMode();

  useEffect(() => { document.title = 'Nerve Center — StorelyAI'; return () => { document.title = 'StorelyAI'; }; }, []);

  if (!isLoaded || !userId) return (
    <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: darkMode ? '#666' : '#999' }}>
      {!isLoaded ? 'Loading…' : 'Sign in to continue'}
    </div>
  );

  return <DataMap darkMode={darkMode} userId={userId} />;
}