// lib/nodes/langchain-code/transform-legacy-imports.ts

/**
 * List of langchain submodules that moved to @langchain/classic
 * Based on https://www.npmjs.com/package/@langchain/classic exports
 */
const CLASSIC_MODULES = [
  'agents',
  'callbacks',
  'chains',
  'chat_models/universal',
  'document',
  'document_loaders',
  'document_transformers',
  'embeddings/cache_backed',
  'embeddings/fake',
  'evaluation',
  'experimental',
  'hub',
  'indexes',
  'load',
  'memory',
  'output_parsers',
  'retrievers',
  'schema',
  'smith',
  'sql_db',
  'storage',
  'stores',
  'text_splitter',
  'tools',
  'util',
  'vectorstores',
];

/**
 * Transforms old langchain import paths to @langchain/classic for backwards compatibility.
 * Only transforms paths that actually moved to the classic package.
 *
 * @param moduleName - The original module name from the import statement
 * @returns The transformed module name, or the original if no transformation is needed
 * 
 * @example
 * transformLegacyLangchainImport('langchain/chains') // '@langchain/classic/chains'
 * transformLegacyLangchainImport('@langchain/core/prompts') // '@langchain/core/prompts' (unchanged)
 */
export function transformLegacyLangchainImport(moduleName: string): string {
  // Check if this is a langchain/ import (old style)
  if (moduleName.startsWith('langchain/')) {
    const subpath = moduleName.substring('langchain/'.length);

    // Check if this subpath or any parent path is in the classic modules list
    for (const classicModule of CLASSIC_MODULES) {
      if (subpath === classicModule || subpath.startsWith(classicModule + '/')) {
        // Transform to @langchain/classic
        return `@langchain/classic/${subpath}`;
      }
    }
  }

  return moduleName;
}

/**
 * Transforms user code to replace old langchain require/import statements
 * with @langchain/classic equivalents.
 *
 * @param code - The user's code string
 * @returns The transformed code with updated import paths
 * 
 * @example
 * const code = `const { LLMChain } = require('langchain/chains');`;
 * transformLegacyLangchainCode(code);
 * // Returns: `const { LLMChain } = require('@langchain/classic/chains');`
 */
export function transformLegacyLangchainCode(code: string): string {
  // Transform require statements: require('langchain/...')
  let transformedCode = code.replace(
    /require\s*\(\s*['"]langchain\/([\w/_]+)['"]\s*\)/g,
    (match, subpath) => {
      const oldPath = `langchain/${subpath}`;
      const newPath = transformLegacyLangchainImport(oldPath);
      return newPath === oldPath ? match : `require('${newPath}')`;
    }
  );

  // Transform import statements: from 'langchain/...'
  transformedCode = transformedCode.replace(
    /from\s+['"]langchain\/([\w/_]+)['"]/g,
    (match, subpath) => {
      const oldPath = `langchain/${subpath}`;
      const newPath = transformLegacyLangchainImport(oldPath);
      return newPath === oldPath ? match : `from '${newPath}'`;
    }
  );

  return transformedCode;
}

/**
 * Get list of classic modules for reference
 */
export function getClassicModules(): readonly string[] {
  return CLASSIC_MODULES;
}
