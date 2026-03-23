// hooks/useLoadOptions.ts
// ============================================================================
// Hook for dynamically loading options (tables, columns, etc.) from services
// Used by NodeSettings OptionsField when a property has typeOptions.loadOptionsMethod
// ============================================================================

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@clerk/nextjs';

export interface LoadedOption {
  name: string;
  value: string;
  description?: string;
}

interface UseLoadOptionsParams {
  nodeType: string;
  method: string | undefined;
  dependencyValues: Record<string, any>;
  enabled?: boolean;
}

interface UseLoadOptionsReturn {
  options: LoadedOption[];
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useLoadOptions({
  nodeType,
  method,
  dependencyValues,
  enabled = true,
}: UseLoadOptionsParams): UseLoadOptionsReturn {
  const { userId } = useAuth();
  const [options, setOptions] = useState<LoadedOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchKey = useRef<string>('');

  const fetchOptions = useCallback(async () => {
    if (!method || !nodeType || !userId || !enabled) return;

    // Build a cache key from dependencies to avoid redundant fetches
    const fetchKey = `${nodeType}:${method}:${JSON.stringify(dependencyValues)}`;
    if (fetchKey === lastFetchKey.current && options.length > 0) return;

    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/integrations/load-options', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify({
          nodeType,
          method,
          dependencyValues,
        }),
      });

      const data = await res.json();

      if (data.success) {
        setOptions(data.options || []);
        lastFetchKey.current = fetchKey;
      } else {
        setError(data.error || 'Failed to load options');
        setOptions([]);
      }
    } catch (err: any) {
      setError(err.message || 'Network error');
      setOptions([]);
    } finally {
      setIsLoading(false);
    }
  }, [nodeType, method, dependencyValues, userId, enabled, options.length]);

  // Auto-fetch when dependencies change
  useEffect(() => {
    if (!method || !enabled) return;

    const fetchKey = `${nodeType}:${method}:${JSON.stringify(dependencyValues)}`;
    if (fetchKey === lastFetchKey.current && options.length > 0) return;

    fetchOptions();
  }, [nodeType, method, JSON.stringify(dependencyValues), enabled]);

  return {
    options,
    isLoading,
    error,
    refetch: fetchOptions,
  };
}

export default useLoadOptions;
