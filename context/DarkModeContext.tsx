// @/context/DarkModeContext.tsx
'use client';

import { createContext, useContext, useState, useEffect } from 'react';

type DarkModeContextType = {
  darkMode: boolean;
  toggleDarkMode: () => void;
};

const DarkModeContext = createContext<DarkModeContextType | undefined>(undefined);

export function DarkModeProvider({ children }: { children: React.ReactNode }) {
  const [darkMode, setDarkMode] = useState<boolean>(false);

  // Effect to read dark mode preference from localStorage on mount
  useEffect(() => {
    // Check if window is defined to ensure this runs only in the browser
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('darkMode');
      // If a preference is stored, use it. Otherwise, default to system preference (optional)
      if (stored !== null) {
        setDarkMode(stored === 'true');
      } else {
        // Optional: Check system preference for initial theme
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        setDarkMode(prefersDark);
      }
    }
  }, []); // Empty dependency array means this runs once on mount

  // Effect to apply the 'data-theme' attribute and save preference to localStorage
  useEffect(() => {
    if (typeof window !== 'undefined') {
      // Apply data-theme attribute to the body
      document.body.setAttribute('data-theme', darkMode ? 'dark' : 'light');
      // Save current dark mode state to localStorage
      localStorage.setItem('darkMode', String(darkMode));
    }
  }, [darkMode]); // Rerun this effect whenever darkMode state changes

  const toggleDarkMode = () => {
    setDarkMode(prev => !prev);
  };

  return (
    <DarkModeContext.Provider value={{ darkMode, toggleDarkMode }}>
      {children}
    </DarkModeContext.Provider>
  );
}

export function useDarkMode() {
  const context = useContext(DarkModeContext);
  if (!context) {
    // This error helps ensure the hook is used correctly
    throw new Error('useDarkMode must be used within a DarkModeProvider');
  }
  return context;
}