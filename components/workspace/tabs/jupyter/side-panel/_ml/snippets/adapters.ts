// components/workspace/tabs/jupyter/side-panel/_ml/snippets/adapters.ts
//
// Adapter scaffold templates. buildAdapterScaffold() returns the
// Python file content for a model adapter, ready to drop into the
// user's JupyterLab workspace.
//
// Design — Foundry-style minimal boilerplate:
//
//   • For sklearn / xgboost / pytorch, the file is a 5-line module
//     that subclasses the built-in adapter under a project-friendly
//     name. The user only edits if they need to override schema()
//     or wrap predict(); the default behaviour Just Works.
//
//   • For custom, the file scaffolds a CustomAdapter factory with
//     serialize / deserialize / predict callbacks the user fills in.
//
// The training cell always imports `<ClassName>` from this module and
// instantiates it with the trained model — same call site shape
// across all four frameworks.

import type { MLFramework } from '../wizard/useMLWizardState';

interface AdapterScaffoldInput {
  framework: MLFramework;
  modelName: string;
}

// ─────────────────────────────────────────────────────────────────
// Name helpers
// ─────────────────────────────────────────────────────────────────

/** Convert a user-supplied model name to a PascalCase Python class. */
function toClassName(name: string): string {
  return (
    name
      .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
      .replace(/^[a-z]/, (c) => c.toUpperCase())
      .replace(/[^a-zA-Z0-9]/g, '') || 'MyModel'
  );
}

/** Convert a model name to a snake_case Python variable. */
function toVarName(name: string): string {
  return (
    name
      .replace(/([A-Z])/g, '_$1')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'model'
  );
}

// ─────────────────────────────────────────────────────────────────
// Built-in adapter map
// ─────────────────────────────────────────────────────────────────

/** Maps each built-in framework to its node.ml adapter class. */
const BUILTIN_ADAPTER: Record<Exclude<MLFramework, 'custom'>, string> = {
  sklearn: 'SklearnAdapter',
  pytorch: 'PyTorchAdapter',
  xgboost: 'XGBoostAdapter',
};

// ─────────────────────────────────────────────────────────────────
// Templates
// ─────────────────────────────────────────────────────────────────

/** Five-line subclass of a built-in adapter, ready to customise. */
function builtinTemplate(
  className: string,
  builtinClass: string,
  frameworkLabel: string,
): string {
  return `"""
${className} — ${frameworkLabel}-backed model adapter for the Node ML registry.

This module aliases the built-in \`${builtinClass}\` from \`node.ml\` under a
project-friendly class name. The training cell imports \`${className}\` from
here and instantiates it with the trained model.

Edit this file to customise:
  • schema()        return {"input": {...}, "output": {...}} to override
                    the auto-inferred schema (feature_names / classes_).
  • predict(input)  transform input or output before/after the underlying
                    model's predict() — useful for calibration, scaling, etc.

Otherwise the defaults Just Work.
"""
from node.ml import ${builtinClass}


class ${className}(${builtinClass}):
    """${frameworkLabel}-backed adapter for the ${className} model."""
    pass
`;
}

/** CustomAdapter factory scaffold for the "bring your own" path. */
function customTemplate(className: string): string {
  return `"""
${className} — custom adapter for the Node ML registry.

Wraps a user-provided model in a \`CustomAdapter\` with the serialize /
deserialize / predict callbacks defined below. The training cell imports
\`${className}\` from this module and instantiates it with the trained model.

Fill in the TODO blocks before training.
"""
import pickle
from typing import Any

from node.ml import CustomAdapter


def _serialize(model: Any) -> bytes:
    """Convert the in-memory model to bytes for storage."""
    # TODO: replace with your serialiser (joblib.dump, torch.save, …).
    return pickle.dumps(model)


def _deserialize(data: bytes) -> Any:
    """Restore an in-memory model from bytes — mirror of _serialize."""
    # TODO: replace with your deserialiser.
    return pickle.loads(data)


def _predict(model_input: Any) -> Any:
    """Inference logic. \`model_input\` is whatever the caller passes
    to \`mv.predict(...)\` at serving time — a dict of features, a tensor,
    a list of records, etc.
    """
    # TODO: implement.
    raise NotImplementedError("predict() not implemented yet")


def ${className}(model: Any = None) -> CustomAdapter:
    """Factory — wraps \`model\` in a CustomAdapter with the callbacks above."""
    return CustomAdapter(
        model=model,
        serialize_fn=_serialize,
        deserialize_fn=_deserialize,
        predict_fn=_predict,
    )
`;
}

// ─────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────

const FRAMEWORK_LABEL: Record<MLFramework, string> = {
  sklearn: 'scikit-learn',
  pytorch: 'PyTorch',
  xgboost: 'XGBoost',
  custom: 'custom',
};

export function buildAdapterScaffold({
  framework,
  modelName,
}: AdapterScaffoldInput): string {
  const className = toClassName(modelName);

  if (framework === 'custom') {
    return customTemplate(className);
  }

  return builtinTemplate(
    className,
    BUILTIN_ADAPTER[framework],
    FRAMEWORK_LABEL[framework],
  );
}

export { toClassName, toVarName };
