// lib/nodes/langchain-code/default-code.ts

/**
 * Default code for Execute mode (Main input/output)
 */
export const DEFAULT_CODE_EXECUTE = `const { PromptTemplate } = require('@langchain/core/prompts');

const query = 'Tell me a joke';
const prompt = PromptTemplate.fromTemplate(query);

// If you are allowing more than one language model input connection (-1 or
// anything greater than 1), getInputConnectionData returns an array, so you
// will have to change the code below it to deal with that. For example, use
// llm[0] in the chain definition

const llm = await this.getInputConnectionData('ai_languageModel', 0);
let chain = prompt.pipe(llm);
const output = await chain.invoke();
return [ {json: { output } } ];

// NOTE: Old langchain imports (e.g., 'langchain/chains') are automatically
// converted to '@langchain/classic' imports for backwards compatibility.`;

/**
 * Default code for Supply Data mode (AI outputs)
 */
export const DEFAULT_CODE_SUPPLY_DATA = `const { WikipediaQueryRun } = require('@langchain/community/tools/wikipedia_query_run');
return new WikipediaQueryRun();`;

/**
 * Example codes for documentation
 */
export const EXAMPLE_CODES = {
  // Simple chain example
  simpleChain: `const { PromptTemplate } = require('@langchain/core/prompts');

const prompt = PromptTemplate.fromTemplate('What is {topic}?');
const llm = await this.getInputConnectionData('ai_languageModel', 0);

const chain = prompt.pipe(llm);
const result = await chain.invoke({ topic: 'machine learning' });

return [{ json: { result } }];`,

  // Custom tool example
  customTool: `const { DynamicTool } = require('@langchain/core/tools');

return new DynamicTool({
  name: 'calculator',
  description: 'Useful for performing math calculations',
  func: async (input) => {
    try {
      return String(eval(input));
    } catch {
      return 'Invalid math expression';
    }
  },
});`,

  // Memory example
  memoryConversation: `const { BufferMemory } = require('@langchain/classic/memory');
const { ConversationChain } = require('@langchain/classic/chains');

const memory = await this.getInputConnectionData('ai_memory', 0);
const llm = await this.getInputConnectionData('ai_languageModel', 0);

const chain = new ConversationChain({
  llm,
  memory,
});

const items = this.getInputData();
const results = [];

for (const item of items) {
  const response = await chain.call({ input: item.json.message });
  results.push({ json: { response: response.response } });
}

return results;`,
};
