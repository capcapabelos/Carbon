// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ServiceLocatorPicker.tsx — Fase 5.9
//
// Picker genérico de locators del servicio. Lee `adapter.locators`
// declarativos, ordena por dependencia parent→child, y renderea
// dropdowns dependientes con loading / error / cascade reset.
//
// Servicio-agnóstico: el componente nunca sabe que existe Airtable.
// Cada adapter aporta solo `buildFetchUrl` + `parseResponse`.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import s from '../BindingSourceEditor.module.css';
import type {
  LocatorDescriptor,
  LocatorOption,
} from '@/lib/handshake/ui/adapters/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';
import {
  buildFetchContext,
  extractLocatorValue,
  isLocatorReady,
  topologicalOrder,
  writeLocatorValue,
} from './ServiceLocatorPicker.helpers';

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

export interface ServiceLocatorPickerProps {
  locators:     ReadonlyArray<LocatorDescriptor>;
  credentialId: string | null;
  value:        AdapterDiscoveryParams;
  onChange:     (next: AdapterDiscoveryParams) => void;
  disabled?:    boolean;
}

export default function ServiceLocatorPicker({
  locators, credentialId, value, onChange, disabled = false,
}: ServiceLocatorPickerProps) {
  const ordered = useMemo(() => {
    try {
      return topologicalOrder(locators);
    } catch (e: unknown) {
      // Validación dura — un adapter mal configurado se ve aquí.
      // eslint-disable-next-line no-console
      console.error('[ServiceLocatorPicker]', e);
      return [];
    }
  }, [locators]);

  if (ordered.length === 0) {
    return (
      <div className={s.bindingEditor}>
        <span className={s.help}>No locators configured for this service.</span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {ordered.map((locator) => (
        <LocatorRow
          key={locator.id}
          locator={locator}
          locators={ordered}
          credentialId={credentialId}
          params={value}
          onChange={onChange}
          disabled={disabled}
        />
      ))}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// LocatorRow — un dropdown con su fetch + estados
// ──────────────────────────────────────────────────────────────────

interface LocatorRowProps {
  locator:      LocatorDescriptor;
  locators:     ReadonlyArray<LocatorDescriptor>;
  credentialId: string | null;
  params:       AdapterDiscoveryParams;
  onChange:     (next: AdapterDiscoveryParams) => void;
  disabled:     boolean;
}

interface FetchState {
  options: LocatorOption[] | null;
  loading: boolean;
  error:   string | null;
  url:     string | null;
}

function LocatorRow({
  locator, locators, credentialId, params, onChange, disabled,
}: LocatorRowProps) {
  const value = extractLocatorValue(params, locator.id);

  const parentValues = useMemo(() => {
    const acc: Record<string, string> = {};
    if (locator.parentLocatorId !== undefined) {
      const v = extractLocatorValue(params, locator.parentLocatorId);
      if (v) acc[locator.parentLocatorId] = v;
    }
    return acc;
  }, [locator.parentLocatorId, params]);

  const ready = isLocatorReady({ locator, credentialId, parentValues });

  const fetchUrl = useMemo(() => {
    if (!ready || !credentialId) return null;
    const ctx = buildFetchContext({
      locator,
      credentialId,
      params,
      locators,
    });
    return locator.buildFetchUrl(ctx);
  }, [ready, credentialId, locator, params, locators]);

  const [state, setState] = useState<FetchState>({
    options: null, loading: false, error: null, url: null,
  });

  useEffect(() => {
    if (!fetchUrl) {
      setState({ options: null, loading: false, error: null, url: null });
      return;
    }

    let aborted = false;
    setState((prev) => ({ ...prev, loading: true, error: null, url: fetchUrl }));

    fetch(fetchUrl)
      .then(async (res) => {
        const text = await res.text();
        let json: unknown;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          throw new Error(`Invalid JSON from ${fetchUrl}`);
        }
        if (!res.ok) {
          const msg =
            (json && typeof json === 'object' && 'error' in json &&
              typeof (json as { error: unknown }).error === 'string')
              ? (json as { error: string }).error
              : `HTTP ${res.status}`;
          throw new Error(msg);
        }
        return json;
      })
      .then((json) => {
        if (aborted) return;
        try {
          const opts = locator.parseResponse(json);
          setState({ options: opts, loading: false, error: null, url: fetchUrl });
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : 'Parse error';
          setState({ options: null, loading: false, error: msg, url: fetchUrl });
        }
      })
      .catch((e: unknown) => {
        if (aborted) return;
        const msg = e instanceof Error ? e.message : 'Fetch failed';
        setState({ options: null, loading: false, error: msg, url: fetchUrl });
      });

    return () => { aborted = true; };
  }, [fetchUrl, locator]);

  const handleChange = (next: string) => {
    onChange(writeLocatorValue({
      params, locatorId: locator.id, value: next, locators,
    }));
  };

  const isDisabled =
    disabled || !ready || state.loading || (!!state.error && !state.options);

  const placeholder =
    !credentialId    ? '— select a credential first —' :
    !ready           ? `— select ${locator.parentLocatorId ?? 'parent'} first —` :
    state.loading    ? 'Loading…' :
    state.error      ? `Error: ${state.error}` :
    locator.placeholder ?? `— select ${locator.label.toLowerCase()} —`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div className={s.nestedLabel}>{locator.label}</div>
      <select
        className={s.select}
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        disabled={isDisabled}
      >
        <option value="">{placeholder}</option>
        {state.options?.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
      {locator.hint && !state.error && (
        <span className={s.help} style={{ fontSize: 10 }}>{locator.hint}</span>
      )}
      {state.error && (
        <span className={s.help} style={{ fontSize: 10, color: '#c0392b' }}>
          {state.error}
        </span>
      )}
    </div>
  );
}
