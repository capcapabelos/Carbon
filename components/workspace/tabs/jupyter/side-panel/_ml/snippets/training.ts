// components/workspace/tabs/jupyter/side-panel/_ml/snippets/training.ts
//
// Training snippet template registry.
//
// buildMLTrainingSnippet() produces a runnable Python cell that
// initialises the Node ML client, creates a run, trains the model,
// and logs the artefact to the registry.
//
// Each framework gets a tailored body; shared boilerplate (run
// context, artefact upload) is the same for all.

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
// Framework-specific training bodies
// ─────────────────────────────────────────────────────────────────

function sklearnBody(varName: string, className: string): string {
  return `from sklearn.pipeline import Pipeline
# TODO: replace with your actual pipeline / estimator
${varName} = Pipeline(steps=[])  # e.g. Pipeline([('scaler', StandardScaler()), ('clf', LogisticRegression())])
${varName}.fit(X_train, y_train)   # TODO: supply X_train, y_train`;
}

function pytorchBody(varName: string, className: string): string {
  return `import torch
import torch.nn as nn
# TODO: replace with your model architecture
${varName} = nn.Linear(10, 1)       # example: 10-feature linear model
optimizer = torch.optim.Adam(${varName}.parameters())
# TODO: implement your training loop
# for epoch in range(num_epochs):
#     outputs = ${varName}(X_batch)
#     loss    = criterion(outputs, y_batch)
#     loss.backward()
#     optimizer.step()`;
}

function xgboostBody(varName: string, className: string): string {
  return `import xgboost as xgb
dtrain = xgb.DMatrix(X_train, label=y_train)  # TODO: supply X_train, y_train
params = {"max_depth": 6, "eta": 0.1, "objective": "binary:logistic"}
${varName} = xgb.train(params, dtrain, num_boost_round=100)`;
}

function customBody(varName: string, className: string): string {
  return `# TODO: train your custom model
${varName} = None  # replace with your trained model object`;
}

const TRAINING_BODIES: Record<MLFramework, (v: string, c: string) => string> = {
  sklearn:  sklearnBody,
  pytorch:  pytorchBody,
  xgboost:  xgboostBody,
  custom:   customBody,
};

// ─────────────────────────────────────────────────────────────────
// Shared boilerplate
// ─────────────────────────────────────────────────────────────────

export function buildMLTrainingSnippet({
  modelName,
  framework,
  adapterFilePath,
  datasetName,
  experimentName,
}: TrainingSnippetInput): string {
  const className  = toClassName(modelName);
  const varName    = toVarName(modelName);
  const adapterMod = adapterFilePath.replace(/\.py$/, '').replace(/\//g, '.');

  const lines: string[] = [
    'import node.ml as ml',
    `from ${adapterMod} import ${className}`,
    '',
  ];

  if (datasetName) {
    lines.push(`from node.transforms import Dataset`);
    lines.push(`${varName}_ds = Dataset.get("${datasetName}").read_table()`);
    lines.push('# TODO: split into X_train, y_train');
    lines.push('');
  }

  lines.push(
    `# ── Run context ─────────────────────────────────────────`,
    `with ml.start_run(${experimentName ? `experiment="${experimentName}", ` : ''}model="${modelName}") as run:`,
    '',
  );

  // Indented training body
  const body = TRAINING_BODIES[framework](varName, className);
  body.split('\n').forEach((line) => lines.push(`    ${line}`));

  lines.push(
    '',
    '    # ── Register artefact ───────────────────────────────────',
    `    adapter = ${className}()`,
    `    adapter.model = ${varName}`,
    `    run.log_model(adapter, name="${modelName}")`,
    '',
    '    print(f"Run {run.id} complete — model logged as \\"${modelName}\\"")',
  );

  return lines.join('\n');
}
