// components/workspace/tabs/jupyter/side-panel/_ml/snippets/publishing.ts
//
// Publish snippet template.
//
// buildMLPublishSnippet() produces a Python cell that retrieves
// the latest run for the model, promotes it to a version in the
// Node ML registry, and assigns a semver label + alias.
//
// The snippet is framework-agnostic — publishing happens at the
// run level, not the framework level.

interface PublishSnippetInput {
  modelName: string;
  /** Optional semantic version label, e.g. "1.0.0" */
  version?: string;
  /** Optional alias to assign, e.g. "staging" or "production" */
  alias?: string;
}

export function buildMLPublishSnippet({
  modelName,
  version,
  alias,
}: PublishSnippetInput): string {
  const lines: string[] = [
    'import node.ml as ml',
    '',
    `# Retrieve the latest run for this model and publish it`,
    `model = ml.Model.get("${modelName}")`,
    `latest_run = model.latest_run()`,
    '',
    `published = model.register_version(`,
    `    run_id=latest_run.id,`,
  ];

  if (version) {
    lines.push(`    version="${version}",`);
  }
  if (alias) {
    lines.push(`    aliases=["${alias}"],`);
  }

  lines.push(
    ')',
    '',
    `print(f"Published version {published.version_number} of '${modelName}'")`,
    `print(f"  Registry ID : {published.id}")`,
  );

  if (alias) {
    lines.push(`print(f"  Alias       : ${alias}")`);
  }

  return lines.join('\n');
}
