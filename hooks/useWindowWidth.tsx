// hooks/useWindowWidth.tsx
import { useState, useEffect } from 'react';

export const useWindowWidth = () => {
  // Initialize with 0 for server-side rendering or during initial hydration
  // On the client, useEffect will update it with the actual window.innerWidth
  const [windowWidth, setWindowWidth] = useState(0);

  useEffect(() => {
    // Handler to call on window resize
    const handleResize = () => {
      setWindowWidth(window.innerWidth);
    };

    // Set initial width on mount (client-side only)
    if (typeof window !== 'undefined') {
      handleResize();
    }

    // Add event listener
    window.addEventListener('resize', handleResize);

    // Clean up event listener on component unmount
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []); // Empty dependency array means this effect runs once on mount and cleans up on unmount

  return windowWidth;
};
