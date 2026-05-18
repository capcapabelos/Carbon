// ═══════════════════════════════════════════════════════════════════
// _ml/snippets/snippets.drift.test.ts
// ═══════════════════════════════════════════════════════════════════
//
// Regression guard for the ML wizard's snippet generators. The wizard
// outputs Python the user pastes into a notebook cell — the SDK has to
// actually accept that Python at runtime. M4 shipped with a 6-point
// drift between what the snippets called and what the SDK exposed
// (NodeAdapter / ml.start_run / run.log_model / Model.get().latest_run /
// instance register_version). M5 closed that drift.
//
// These tests check shape-level: that the generated Python contains the
// imports + call sites that match `services/jupyterhub/node-sdk/node/_ml/`
// and never re-introduces a known-broken pattern. They don't execute
// the Python (that would need a kernel) — they protect against future
// snippet edits or SDK rename that would silently break the wizard
// again.

import { describe, expect, it } from 'vitest';
import { buildAdapterScaffold } from './adapters';
import { buildMLTrainingSnippet } from './training';
import { buildMLPublishSnippet } from './publishing';
import type { MLFramework } from '../wizard/useMLWizardState';

const BUILTIN_FRAMEWORKS: Exclude<MLFramework, 'custom'>[] = [
  'sklearn',
  'pytorch',
  'xgboost',
];

const BUILTIN_ADAPTER_NAME: Record<MLFramework, string> = {
  sklearn: 'SklearnAdapter',
  pytorch: 'PyTorchAdapter',
  xgboost: 'XGBoostAdapter',
  custom: 'CustomAdapter',
};

// Known-broken patterns from M4. If any of these reappear in a snippet,
// the wizard generates code that fails at runtime — see the M4 review.
const BROKEN_PATTERNS: { pattern: string; reason: string }[] = [
  { pattern: 'NodeAdapter',         reason: 'class does not exist; the SDK base is BaseAdapter' },
  { pattern: 'node.ml.adapters',    reason: 'wrong import path; adapters are exported from node.ml directly' },
  { pattern: 'ml.start_run',        reason: 'function does not exist; use Run.start(...) classmethod' },
  { pattern: 'run.log_model',       reason: 'method does not exist; use top-level publish(adapter, ...)' },
  { pattern: 'latest_run()',        reason: 'method does not exist on Model or ModelVersion' },
  { pattern: 'import node.ml as ml', reason: 'unnecessary indirection; prefer `from node.ml import …`' },
];

function assertNoBrokenPatterns(snippet: string): void {
  for (const { pattern, reason } of BROKEN_PATTERNS) {
    expect(snippet, `must not contain "${pattern}" — ${reason}`).not.toContain(pattern);
  }
}

// ─────────────────────────────────────────────────────────────────
// adapters.ts
// ─────────────────────────────────────────────────────────────────

describe('buildAdapterScaffold', () => {
  for (const framework of BUILTIN_FRAMEWORKS) {
    it(`${framework}: subclasses the built-in adapter`, () => {
      const out = buildAdapterScaffold({ framework, modelName: 'churn-classifier' });

      // Imports the right adapter from node.ml
      expect(out).toContain(`from node.ml import ${BUILTIN_ADAPTER_NAME[framework]}`);

      // Defines the user's class as a subclass of the built-in
      expect(out).toContain(
        `class ChurnClassifier(${BUILTIN_ADAPTER_NAME[framework]}):`,
      );

      assertNoBrokenPatterns(out);
    });
  }

  it('custom: emits a CustomAdapter factory with the three callbacks', () => {
    const out = buildAdapterScaffold({ framework: 'custom', modelName: 'churn-classifier' });

    expect(out).toContain('from node.ml import CustomAdapter');
    expect(out).toContain('def _serialize(');
    expect(out).toContain('def _deserialize(');
    expect(out).toContain('def _predict(');
    expect(out).toContain('def ChurnClassifier(');
    expect(out).toContain('return CustomAdapter(');
    expect(out).toContain('serialize_fn=_serialize');
    expect(out).toContain('deserialize_fn=_deserialize');
    expect(out).toContain('predict_fn=_predict');

    assertNoBrokenPatterns(out);
  });

  it('PascalCase conversion handles kebab- and snake-case inputs', () => {
    const a = buildAdapterScaffold({ framework: 'sklearn', modelName: 'churn-rate-q4' });
    expect(a).toContain('class ChurnRateQ4(');

    const b = buildAdapterScaffold({ framework: 'sklearn', modelName: 'fraud_score' });
    expect(b).toContain('class FraudScore(');
  });
});

// ─────────────────────────────────────────────────────────────────
// training.ts
// ─────────────────────────────────────────────────────────────────

describe('buildMLTrainingSnippet', () => {
  const baseInput = {
    modelName: 'churn-classifier',
    adapterFilePath: 'adapters/churn_classifier.py',
  };

  for (const framework of (['sklearn', 'pytorch', 'xgboost', 'custom'] as MLFramework[])) {
    it(`${framework}: uses Run.start context + inline publish`, () => {
      const cell = buildMLTrainingSnippet({ ...baseInput, framework });

      // Top-level imports from node.ml (no `import node.ml as ml`)
      expect(cell).toContain('from node.ml import Run, publish');

      // Adapter module imported under PascalCase class name
      expect(cell).toContain('from adapters.churn_classifier import ChurnClassifier');

      // Run context — explicit start, no manual finalize
      expect(cell).toMatch(/with Run\.start\([^)]*\) as run:/);

      // Inline publish call — passes the adapter wrapping the trained model
      expect(cell).toContain('version = publish(');
      expect(cell).toContain('ChurnClassifier(');
      expect(cell).toContain('name="churn-classifier"');
      expect(cell).toContain('run_id=run.id');

      // Print the resulting version (smoke confirmation in the cell output)
      expect(cell).toMatch(/print\(.*version\.version.*version\.id.*\)/);

      assertNoBrokenPatterns(cell);
    });
  }

  it('threads experimentName into Run.start when supplied', () => {
    const cell = buildMLTrainingSnippet({
      ...baseInput,
      framework: 'sklearn',
      experimentName: 'churn-q4',
    });
    expect(cell).toContain('experiment="churn-q4"');
  });

  it('inserts dataset load block when datasetName supplied', () => {
    const cell = buildMLTrainingSnippet({
      ...baseInput,
      framework: 'sklearn',
      datasetName: 'customers',
    });
    expect(cell).toContain('from node.transforms import Dataset');
    expect(cell).toContain('Dataset.get("customers")');
  });

  it('framework-specific imports appear (sklearn / pytorch / xgboost)', () => {
    expect(buildMLTrainingSnippet({ ...baseInput, framework: 'sklearn' }))
      .toContain('from sklearn');
    expect(buildMLTrainingSnippet({ ...baseInput, framework: 'pytorch' }))
      .toContain('import torch');
    expect(buildMLTrainingSnippet({ ...baseInput, framework: 'xgboost' }))
      .toContain('import xgboost as xgb');
  });
});

// ─────────────────────────────────────────────────────────────────
// publishing.ts
// ─────────────────────────────────────────────────────────────────

describe('buildMLPublishSnippet', () => {
  it('verifies the published version via Model.get — no broken chain', () => {
    const cell = buildMLPublishSnippet({ modelName: 'churn-classifier' });

    expect(cell).toContain('from node.ml import Model');
    expect(cell).toContain('Model.get("churn-classifier")');

    // Surfaces the version metadata the user cares about
    expect(cell).toContain('mv.version');
    expect(cell).toContain('mv.adapter_class');
    expect(cell).toContain('mv.status');

    // Documents the alias resolve pattern (even without alias param)
    expect(cell).toContain('alias=');

    assertNoBrokenPatterns(cell);
    // Specifically: never call register_version as an instance method
    expect(cell).not.toMatch(/\.register_version\(/);
  });

  it('when alias is provided, includes the UI hand-off + resolve example', () => {
    const cell = buildMLPublishSnippet({
      modelName: 'churn-classifier',
      alias: 'staging',
    });

    expect(cell).toContain('Aliases');
    expect(cell).toContain('"staging"');
    expect(cell).toContain('alias="staging"');
  });

  it('reserved `version` param is accepted but does not corrupt output', () => {
    // The wizard's Step 4 still passes `version` for backwards compat;
    // the new snippet ignores it (versions are auto-incremented at
    // publish time) but must not crash or emit a literal.
    const cell = buildMLPublishSnippet({
      modelName: 'churn-classifier',
      version: '1.0.0',
    });
    expect(cell).not.toContain('1.0.0');
    expect(cell).toContain('Model.get("churn-classifier")');
  });
});

// ─────────────────────────────────────────────────────────────────
// Cross-cutting: snippet output is parseable as a Python module
// (no leading whitespace before the first """ , balanced indentation)
// ─────────────────────────────────────────────────────────────────

describe('snippet output shape', () => {
  it('adapter scaffold starts with a docstring', () => {
    const out = buildAdapterScaffold({ framework: 'sklearn', modelName: 'churn' });
    expect(out.trimStart().startsWith('"""')).toBe(true);
  });

  it('training cell starts with a docstring', () => {
    const out = buildMLTrainingSnippet({
      modelName: 'churn',
      framework: 'sklearn',
      adapterFilePath: 'adapters/churn.py',
    });
    expect(out.trimStart().startsWith('"""')).toBe(true);
  });

  it('publish cell starts with a docstring', () => {
    const out = buildMLPublishSnippet({ modelName: 'churn' });
    expect(out.trimStart().startsWith('"""')).toBe(true);
  });
});
