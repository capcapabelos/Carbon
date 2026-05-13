// components/workspace/tabs/jupyter/side-panel/_ml/wizard/useMLWizardState.ts
//
// useMLWizardState — state machine for the 4-step ML training wizard.
//
// ┌──────────────────────────────────────────────────────────────┐
// │  Step 0  Define      name, framework, dataset (optional)     │
// │  Step 1  Scaffold    preview adapter file, create it         │
// │  Step 2  Train       preview training snippet, insert cell   │
// │  Step 3  Publish     preview publish snippet, insert cell    │
// └──────────────────────────────────────────────────────────────┘
//
// State is persisted to localStorage keyed by notebookId so that
// the wizard survives panel close/reopen and page refreshes.
//
// usePersistentState is implemented inline — no external dep needed.

'use client';

import { useState, useCallback, useEffect } from 'react';

// ─────────────────────────────────────────────────────────────────
// Supported ML frameworks
// ─────────────────────────────────────────────────────────────────

export type MLFramework = 'sklearn' | 'pytorch' | 'xgboost' | 'custom';

export const ML_FRAMEWORKS: { value: MLFramework; label: string; hint: string }[] = [
  { value: 'sklearn',  label: 'scikit-learn', hint: 'Pipeline / estimator'  },
  { value: 'pytorch',  label: 'PyTorch',      hint: 'nn.Module'             },
  { value: 'xgboost',  label: 'XGBoost',      hint: 'XGBClassifier / XGBRegressor' },
  { value: 'custom',   label: 'Custom',        hint: 'Any Python class'      },
];

// ─────────────────────────────────────────────────────────────────
// Wizard state shape
// ─────────────────────────────────────────────────────────────────

export interface MLWizardFields {
  /** Current wizard step index (0-3). */
  step: 0 | 1 | 2 | 3;
  // Step 0 — Define
  modelName: string;
  framework: MLFramework | '';
  datasetName: string;   // optional
  experimentName: string; // optional
  // Step 1 — Scaffold
  /** Path where the adapter file will be created (relative to notebook root). */
  adapterFilePath: string;
  /** Whether the user confirmed overwriting an existing adapter file. */
  overwriteConfirmed: boolean;
  /** True once the adapter file has been successfully written. */
  scaffoldDone: boolean;
  // Step 2 — Train
  /** True once the training snippet has been inserted into a cell. */
  trainSnippetInserted: boolean;
  // Step 3 — Publish
  /** True once the publish snippet has been inserted into a cell. */
  publishSnippetInserted: boolean;
}

// ─────────────────────────────────────────────────────────────────
// Validation: can the user advance from the current step?
// ─────────────────────────────────────────────────────────────────

export function canAdvance(fields: MLWizardFields): boolean {
  switch (fields.step) {
    case 0:
      // Model name must be non-empty and framework must be selected.
      return fields.modelName.trim().length >= 2 && fields.framework !== '';
    case 1:
      // Scaffold must be done (file created or overwrite confirmed).
      return fields.scaffoldDone;
    case 2:
      // Training snippet must have been inserted.
      return fields.trainSnippetInserted;
    case 3:
      // Step 3 is the last step — "Finish" replaces "Next".
      return true;
    default:
      return false;
  }
}

// ─────────────────────────────────────────────────────────────────
// Derive the default adapter file path from the model name.
// Follows Python snake_case convention.
// e.g. "My Churn Model" → "adapters/my_churn_model_adapter.py"
// ─────────────────────────────────────────────────────────────────

export function deriveAdapterPath(modelName: string): string {
  const slug = modelName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'model';
  return `adapters/${slug}_adapter.py`;
}

// ─────────────────────────────────────────────────────────────────
// Default (empty) wizard state
// ─────────────────────────────────────────────────────────────────

function defaultFields(): MLWizardFields {
  return {
    step: 0,
    modelName: '',
    framework: '',
    datasetName: '',
    experimentName: '',
    adapterFilePath: '',
    overwriteConfirmed: false,
    scaffoldDone: false,
    trainSnippetInserted: false,
    publishSnippetInserted: false,
  };
}

// ─────────────────────────────────────────────────────────────────
// usePersistentState — localStorage-backed useState.
// Reads the stored JSON on first mount; subsequent writes are
// synchronous and survive panel close/reopen.
// ─────────────────────────────────────────────────────────────────

function usePersistentState<T>(
  key: string,
  initial: T,
): [T, (updater: T | ((prev: T) => T)) => void, () => void] {
  const [state, setStateRaw] = useState<T>(() => {
    if (typeof window === 'undefined') return initial;
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });

  const setState = useCallback(
    (updater: T | ((prev: T) => T)) => {
      setStateRaw((prev) => {
        const next = typeof updater === 'function'
          ? (updater as (p: T) => T)(prev)
          : updater;
        try {
          window.localStorage.setItem(key, JSON.stringify(next));
        } catch { /* quota exceeded — continue without persistence */ }
        return next;
      });
    },
    [key],
  );

  const clear = useCallback(() => {
    try { window.localStorage.removeItem(key); } catch { /* ignore */ }
    setStateRaw(initial);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return [state, setState, clear];
}

// ─────────────────────────────────────────────────────────────────
// Public hook
// ─────────────────────────────────────────────────────────────────

export interface MLWizardActions {
  fields: MLWizardFields;
  /** True when "Next" button should be enabled. */
  canAdvance: boolean;
  /** Move to the next step. No-op if already on step 3. */
  next: () => void;
  /** Move to the previous step. No-op if already on step 0. */
  previous: () => void;
  /** Update one or more fields in the wizard state. */
  update: (partial: Partial<Omit<MLWizardFields, 'step'>>) => void;
  /**
   * Cancel the wizard and clear persisted state.
   * The caller is responsible for unmounting the wizard.
   */
  cancel: () => void;
  /**
   * Complete the wizard and clear persisted state.
   * The caller is responsible for unmounting the wizard.
   */
  finish: () => void;
}

export function useMLWizardState(notebookId: string): MLWizardActions {
  const storageKey = `ml_wizard_${notebookId}`;
  const [fields, setFields, clearFields] = usePersistentState<MLWizardFields>(
    storageKey,
    defaultFields(),
  );

  // Auto-derive the adapter file path when the model name changes
  // and the user hasn't manually edited it yet.
  useEffect(() => {
    if (fields.modelName && !fields.adapterFilePath) {
      setFields((prev) => ({
        ...prev,
        adapterFilePath: deriveAdapterPath(fields.modelName),
      }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields.modelName]);

  const next = useCallback(() => {
    setFields((prev) => {
      if (prev.step >= 3) return prev;
      return { ...prev, step: (prev.step + 1) as MLWizardFields['step'] };
    });
  }, [setFields]);

  const previous = useCallback(() => {
    setFields((prev) => {
      if (prev.step <= 0) return prev;
      return { ...prev, step: (prev.step - 1) as MLWizardFields['step'] };
    });
  }, [setFields]);

  const update = useCallback(
    (partial: Partial<Omit<MLWizardFields, 'step'>>) => {
      setFields((prev) => ({ ...prev, ...partial }));
    },
    [setFields],
  );

  const cancel = useCallback(() => {
    clearFields();
  }, [clearFields]);

  const finish = useCallback(() => {
    clearFields();
  }, [clearFields]);

  return {
    fields,
    canAdvance: canAdvance(fields),
    next,
    previous,
    update,
    cancel,
    finish,
  };
}
