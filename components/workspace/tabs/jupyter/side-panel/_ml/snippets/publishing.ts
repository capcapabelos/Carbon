// components/workspace/tabs/jupyter/side-panel/_ml/snippets/publishing.ts
//
// buildMLPublishSnippet() produces a "verify the published version"
// cell. The actual publish happens inline in the training cell (Step 3
// — see training.ts), so Step 4 is about confirming the version was
// registered and showing the user how to resolve / predict against it.
//
// Foundry pattern: the publish is captured atomically inside the Run
// context. Step 4 is a separate concern (introspection + handoff to
// downstream services), not a re-publish.
//
// Alias assignment is intentionally NOT done in code yet: the SDK does
// not expose a typed `set_alias` method (only the `/api/ml/.../aliases`
// HTTP route does). Until that lands, users assign aliases in the Node
// UI; the snippet calls that out with a comment and shows the resolve
// pattern they'll use once an alias exists.

interface PublishSnippetInput {
  modelName: string;
  /** Reserved — versions are auto-incremented at publish time. */
  version?: string;
  /** If provided, the snippet includes a usage example resolving by alias. */
  alias?: string;
}

export function buildMLPublishSnippet({
  modelName,
  alias,
}: PublishSnippetInput): string {
  const aliasLine = alias?.trim() || undefined;

  const lines: string[] = [
    `"""Verify the published version: ${modelName}."""`,
    `from node.ml import Model`,
    ``,
    `# Resolve the latest published version of this model.`,
    `mv = Model.get("${modelName}")`,
    `print(f"Model:    ${modelName}")`,
    `print(f"Version:  v{mv.version}")`,
    `print(f"Adapter:  {mv.adapter_class}")`,
    `print(f"Status:   {mv.status}")`,
    ``,
    `# Schema preview (auto-inferred by the adapter at publish time).`,
    `if mv.schema_input:`,
    `    print("\\nExpected inputs:")`,
    `    for k, v in mv.schema_input.items():`,
    `        print(f"  {k}: {v}")`,
    ``,
    `# Sample prediction — uncomment and supply your real features.`,
    `# result = mv.predict({"feature_1": 0.5, "feature_2": 1.2})`,
    `# print(f"\\nPrediction: {result}")`,
  ];

  if (aliasLine) {
    lines.push(
      ``,
      `# ─────────────────────────────────────────────────────────`,
      `# Alias "${aliasLine}" — assign in the Node UI:`,
      `#   Models  →  ${modelName}  →  Aliases  →  add "${aliasLine}"`,
      `# Once assigned, resolve by alias:`,
      `#   mv = Model.get("${modelName}", alias="${aliasLine}")`,
      `# ─────────────────────────────────────────────────────────`,
    );
  } else {
    lines.push(
      ``,
      `# Tip: assign aliases (staging, production, …) in the Node UI:`,
      `#   Models  →  ${modelName}  →  Aliases panel`,
      `# Then resolve by alias from code:`,
      `#   mv = Model.get("${modelName}", alias="staging")`,
    );
  }

  return lines.join('\n');
}
