// components/workspace/tabs/jupyter/side-panel/_ml/snippets/training.ts
//
// buildMLTrainingSnippet() produces a runnable Python cell that:
//   1. Starts a Run via `Run.start(...)` (context manager)
//   2. Trains a framework-specific model in the run body
//   3. Logs hyperparameters + evaluation metrics
//   4. Publishes the result to the registry via `publish(...)` —
//      inline, so the run captures lineage to the registered version
//
// The Foundry-elegance comes from: one context, one publish call,
// no orphan steps, no manual finalize. If the cell raises, the Run
// context exits as 'failed' automatically via Run.__exit__.

import type { MLFramework } from '../wizard/useMLWizardState';
import { toClassName, toVarName } from './adapters';

interface TrainingSnippetInput {
  modelName: string;
  framework: MLFramework;
  adapterFilePath: string;
  datasetName?: string;
  experimentName?: string;
}

// ─────────────────────────────────────────────────────────────────
// Framework-specific training body
// ─────────────────────────────────────────────────────────────────
//
// Each body returns the lines that live *inside* the `with Run.start(...):`
// block — already indented one level. The shared boilerplate handles
// imports, the run context wrapper, and the inline publish at the end.

interface BodyContext {
  varName: string;       // the trained-model variable
  modelName: string;     // original (kebab-case) registry name
  className: string;     // PascalCase adapter class
}

function sklearnBody({ varName }: BodyContext): string[] {
  return [
    `# Train`,
    `${varName} = Pipeline([`,
    `    # ('scaler', StandardScaler()),`,
    `    ('clf', RandomForestClassifier(n_estimators=200, random_state=42)),`,
    `])`,
    `${varName}.fit(X_train, y_train)  # TODO: supply X_train / y_train`,
    ``,
    `# Hyperparameters`,
    `run.log_param("n_estimators", 200)`,
    `run.log_param("estimator", "RandomForestClassifier")`,
    ``,
    `# Evaluation`,
    `score = ${varName}.score(X_test, y_test)`,
    `run.log_metric("score", score)`,
  ];
}

function pytorchBody({ varName }: BodyContext): string[] {
  return [
    `# Train`,
    `${varName} = nn.Linear(10, 1)  # TODO: replace with your nn.Module`,
    `optimizer = torch.optim.Adam(${varName}.parameters(), lr=1e-3)`,
    `criterion = nn.MSELoss()`,
    `for epoch in range(num_epochs):  # TODO: define num_epochs, X_batch, y_batch`,
    `    pred = ${varName}(X_batch)`,
    `    loss = criterion(pred, y_batch)`,
    `    optimizer.zero_grad(); loss.backward(); optimizer.step()`,
    ``,
    `# Hyperparameters`,
    `run.log_param("lr", 1e-3)`,
    `run.log_param("num_epochs", num_epochs)`,
    ``,
    `# Evaluation`,
    `score = float(loss.item())`,
    `run.log_metric("final_loss", score)`,
  ];
}

function xgboostBody({ varName }: BodyContext): string[] {
  return [
    `# Train`,
    `dtrain = xgb.DMatrix(X_train, label=y_train)  # TODO: supply X_train / y_train`,
    `params = {"max_depth": 6, "eta": 0.1, "objective": "binary:logistic"}`,
    `${varName} = xgb.train(params, dtrain, num_boost_round=100)`,
    ``,
    `# Hyperparameters`,
    `run.log_params(params)`,
    `run.log_param("num_boost_round", 100)`,
    ``,
    `# Evaluation`,
    `dtest = xgb.DMatrix(X_test, label=y_test)`,
    `preds = ${varName}.predict(dtest)`,
    `score = float((preds.round() == y_test).mean())`,
    `run.log_metric("accuracy", score)`,
  ];
}

function customBody({ varName }: BodyContext): string[] {
  return [
    `# Train your model`,
    `${varName} = None  # TODO: assign your trained model object`,
    ``,
    `# Log whatever matters`,
    `run.log_param("note", "custom-framework run")`,
    `score = 0.0  # TODO: compute your evaluation metric`,
    `run.log_metric("score", score)`,
  ];
}

const TRAINING_BODIES: Record<MLFramework, (ctx: BodyContext) => string[]> = {
  sklearn: sklearnBody,
  pytorch: pytorchBody,
  xgboost: xgboostBody,
  custom: customBody,
};

// ─────────────────────────────────────────────────────────────────
// Framework-specific imports
// ─────────────────────────────────────────────────────────────────

function frameworkImports(framework: MLFramework): string[] {
  switch (framework) {
    case 'sklearn':
      return [
        `from sklearn.pipeline import Pipeline`,
        `from sklearn.ensemble import RandomForestClassifier  # TODO: pick your estimator`,
      ];
    case 'pytorch':
      return [`import torch`, `import torch.nn as nn`];
    case 'xgboost':
      return [`import xgboost as xgb`];
    case 'custom':
      return [`# TODO: import your framework`];
  }
}

// ─────────────────────────────────────────────────────────────────
// Snippet builder
// ─────────────────────────────────────────────────────────────────

export function buildMLTrainingSnippet({
  modelName,
  framework,
  adapterFilePath,
  datasetName,
  experimentName,
}: TrainingSnippetInput): string {
  const className = toClassName(modelName);
  const varName = toVarName(modelName);
  const adapterMod = adapterFilePath.replace(/\.py$/, '').replace(/[/\\]/g, '.');

  const runStartArgs: string[] = [];
  if (experimentName) runStartArgs.push(`experiment="${experimentName}"`);
  runStartArgs.push(`name="${modelName}-run"`);

  const publishKwargs: string[] = [
    `name="${modelName}"`,
    `run_id=run.id,`.replace(',', ','),
    `evaluation_metrics={"score": score}`,
  ];

  const lines: string[] = [
    `"""Train and publish: ${modelName}."""`,
    `from node.ml import Run, publish`,
    ...frameworkImports(framework),
    ``,
    `from ${adapterMod} import ${className}`,
    ``,
  ];

  if (datasetName) {
    lines.push(
      `# Load training data`,
      `from node.transforms import Dataset`,
      `${varName}_ds = Dataset.get("${datasetName}").read_table()`,
      `# TODO: split into X_train, X_test, y_train, y_test`,
      ``,
    );
  } else {
    lines.push(`# TODO: load X_train, X_test, y_train, y_test`, ``);
  }

  lines.push(`with Run.start(${runStartArgs.join(', ')}) as run:`);

  // Indent the framework body one level.
  for (const bodyLine of TRAINING_BODIES[framework]({ varName, modelName, className })) {
    lines.push(bodyLine ? `    ${bodyLine}` : '');
  }

  lines.push(
    ``,
    `    # Publish to the Node ML registry — inline so the run`,
    `    # captures lineage to the registered version.`,
    `    version = publish(`,
    `        ${className}(${varName}),`,
    `        name="${modelName}",`,
    `        run_id=run.id,`,
    `        evaluation_metrics={"score": score},`,
    `    )`,
    `    print(f"✓ Published v{version.version}: {version.id}")`,
  );

  return lines.join('\n');
}
