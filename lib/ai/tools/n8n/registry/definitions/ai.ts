// lib/n8n/registry/definitions/ai.ts
// Definiciones de nodos AI (LangChain) basados en n8n

import type { INodeTypeDescription } from '../../types';
import { NodeConnectionTypes } from '../../types';

// ============================================================================
// AI AGENT
// ============================================================================

export const aiAgent: INodeTypeDescription = {
  displayName: 'AI Agent',
  name: '@n8n/n8n-nodes-langchain.agent',
  icon: 'fa:robot',
  iconColor: 'purple',
  group: ['transform'],
  description: 'Runs an AI agent that can use tools to accomplish tasks',
  version: [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7],
  defaults: {
    name: 'AI Agent',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Agents', 'Root Nodes'],
    },
    alias: ['LangChain', 'Chat', 'Conversational', 'Tool', 'GPT'],
  },
  inputs: [
    NodeConnectionTypes.Main,
    {
      type: NodeConnectionTypes.AiLanguageModel,
      displayName: 'Model',
      required: true,
      maxConnections: 1,
    },
    {
      type: NodeConnectionTypes.AiMemory,
      displayName: 'Memory',
      required: false,
      maxConnections: 1,
    },
    {
      type: NodeConnectionTypes.AiTool,
      displayName: 'Tools',
      required: false,
    },
    {
      type: NodeConnectionTypes.AiOutputParser,
      displayName: 'Output Parser',
      required: false,
      maxConnections: 1,
    },
  ],
  outputs: [NodeConnectionTypes.Main],
  properties: [
    {
      displayName: 'Agent Type',
      name: 'agentType',
      type: 'options',
      default: 'conversationalAgent',
      options: [
        { name: 'Conversational Agent', value: 'conversationalAgent' },
        { name: 'OpenAI Functions Agent', value: 'openAiFunctionsAgent' },
        { name: 'Plan and Execute Agent', value: 'planAndExecuteAgent' },
        { name: 'ReAct Agent', value: 'reActAgent' },
        { name: 'SQL Agent', value: 'sqlAgent' },
        { name: 'Tools Agent', value: 'toolsAgent' },
      ],
      description: 'The type of agent to use',
    },
    {
      displayName: 'Text',
      name: 'text',
      type: 'string',
      required: true,
      default: '={{ $json.chatInput }}',
      description: 'The input text to send to the agent',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'System Message',
          name: 'systemMessage',
          type: 'string',
          typeOptions: { rows: 4 },
          default: '',
          description: 'Custom system message for the agent',
        },
        {
          displayName: 'Max Iterations',
          name: 'maxIterations',
          type: 'number',
          default: 10,
          description: 'Maximum number of iterations for the agent',
        },
        {
          displayName: 'Return Intermediate Steps',
          name: 'returnIntermediateSteps',
          type: 'boolean',
          default: false,
        },
      ],
    },
  ],
};

// ============================================================================
// CHAT MODEL - OpenAI
// ============================================================================

export const openAiChatModel: INodeTypeDescription = {
  displayName: 'OpenAI Chat Model',
  name: '@n8n/n8n-nodes-langchain.lmChatOpenAi',
  icon: 'file:openai.svg',
  iconColor: 'black',
  group: ['transform'],
  description: 'Language model for chat-based interactions using OpenAI',
  version: [1, 1.1, 1.2, 1.3],
  defaults: {
    name: 'OpenAI Chat Model',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Language Models', 'Root Nodes'],
    },
    alias: ['GPT', 'GPT-4', 'ChatGPT', 'LLM'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiLanguageModel,
      displayName: 'Model',
    },
  ],
  credentials: [
    {
      name: 'openAiApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Model',
      name: 'model',
      type: 'options',
      default: 'gpt-4o-mini',
      options: [
        { name: 'GPT-4o', value: 'gpt-4o' },
        { name: 'GPT-4o Mini', value: 'gpt-4o-mini' },
        { name: 'GPT-4 Turbo', value: 'gpt-4-turbo' },
        { name: 'GPT-4', value: 'gpt-4' },
        { name: 'GPT-3.5 Turbo', value: 'gpt-3.5-turbo' },
      ],
      description: 'The model to use for generating responses',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Max Tokens',
          name: 'maxTokens',
          type: 'number',
          default: 1024,
        },
        {
          displayName: 'Temperature',
          name: 'temperature',
          type: 'number',
          default: 0.7,
          typeOptions: { minValue: 0, maxValue: 2 },
        },
        {
          displayName: 'Top P',
          name: 'topP',
          type: 'number',
          default: 1,
          typeOptions: { minValue: 0, maxValue: 1 },
        },
        {
          displayName: 'Frequency Penalty',
          name: 'frequencyPenalty',
          type: 'number',
          default: 0,
          typeOptions: { minValue: -2, maxValue: 2 },
        },
      ],
    },
  ],
};

// ============================================================================
// CHAT MODEL - Anthropic
// ============================================================================

export const anthropicChatModel: INodeTypeDescription = {
  displayName: 'Anthropic Chat Model',
  name: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  icon: 'file:anthropic.svg',
  iconColor: 'orange',
  group: ['transform'],
  description: 'Language model for chat using Anthropic Claude',
  version: [1, 1.1, 1.2],
  defaults: {
    name: 'Anthropic Chat Model',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Language Models'],
    },
    alias: ['Claude', 'Anthropic', 'LLM'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiLanguageModel,
      displayName: 'Model',
    },
  ],
  credentials: [
    {
      name: 'anthropicApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Model',
      name: 'model',
      type: 'options',
      default: 'claude-3-5-sonnet-20241022',
      options: [
        { name: 'Claude 3.5 Sonnet', value: 'claude-3-5-sonnet-20241022' },
        { name: 'Claude 3 Opus', value: 'claude-3-opus-20240229' },
        { name: 'Claude 3 Sonnet', value: 'claude-3-sonnet-20240229' },
        { name: 'Claude 3 Haiku', value: 'claude-3-haiku-20240307' },
      ],
      description: 'The Anthropic model to use',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'Max Tokens',
          name: 'maxTokensToSample',
          type: 'number',
          default: 4096,
        },
        {
          displayName: 'Temperature',
          name: 'temperature',
          type: 'number',
          default: 0.7,
          typeOptions: { minValue: 0, maxValue: 1 },
        },
      ],
    },
  ],
};

// ============================================================================
// MEMORY - Window Buffer
// ============================================================================

export const windowBufferMemory: INodeTypeDescription = {
  displayName: 'Window Buffer Memory',
  name: '@n8n/n8n-nodes-langchain.memoryBufferWindow',
  icon: 'fa:history',
  iconColor: 'light-green',
  group: ['transform'],
  description: 'Keeps a buffer of recent conversation messages',
  version: [1, 1.1, 1.2, 1.3],
  defaults: {
    name: 'Window Buffer Memory',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Memory'],
    },
    alias: ['Chat Memory', 'History', 'Context'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiMemory,
      displayName: 'Memory',
    },
  ],
  properties: [
    {
      displayName: 'Session ID',
      name: 'sessionId',
      type: 'string',
      default: '={{ $json.sessionId }}',
      description: 'Unique identifier for the conversation session',
    },
    {
      displayName: 'Context Window Length',
      name: 'contextWindowLength',
      type: 'number',
      default: 5,
      description: 'Number of past interactions to remember',
    },
  ],
};

// ============================================================================
// TOOL - Calculator
// ============================================================================

export const calculatorTool: INodeTypeDescription = {
  displayName: 'Calculator',
  name: '@n8n/n8n-nodes-langchain.toolCalculator',
  icon: 'fa:calculator',
  iconColor: 'blue',
  group: ['transform'],
  description: 'Performs mathematical calculations',
  version: 1,
  defaults: {
    name: 'Calculator',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Tools'],
    },
    alias: ['Math', 'Compute'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiTool,
      displayName: 'Tool',
    },
  ],
  properties: [],
};

// ============================================================================
// TOOL - Code
// ============================================================================

export const codeTool: INodeTypeDescription = {
  displayName: 'Custom Code Tool',
  name: '@n8n/n8n-nodes-langchain.toolCode',
  icon: 'fa:code',
  iconColor: 'pink-red',
  group: ['transform'],
  description: 'Runs custom JavaScript code as a tool',
  version: [1, 1.1],
  defaults: {
    name: 'Custom Code Tool',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Tools'],
    },
    alias: ['JavaScript', 'Function'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiTool,
      displayName: 'Tool',
    },
  ],
  properties: [
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      default: 'customTool',
      description: 'The name of the tool',
    },
    {
      displayName: 'Description',
      name: 'description',
      type: 'string',
      default: '',
      description: 'What the tool does (for the AI to understand)',
    },
    {
      displayName: 'Code',
      name: 'jsCode',
      type: 'string',
      typeOptions: { rows: 10 },
      default: '// Return your result\nreturn "Hello from custom tool!";',
    },
  ],
};

// ============================================================================
// TOOL - HTTP Request
// ============================================================================

export const httpRequestTool: INodeTypeDescription = {
  displayName: 'HTTP Request Tool',
  name: '@n8n/n8n-nodes-langchain.toolHttpRequest',
  icon: 'fa:globe',
  iconColor: 'blue',
  group: ['transform'],
  description: 'Makes HTTP requests as a tool for the AI',
  version: [1, 1.1],
  defaults: {
    name: 'HTTP Request Tool',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Tools'],
    },
    alias: ['API', 'Request', 'Fetch'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiTool,
      displayName: 'Tool',
    },
  ],
  properties: [
    {
      displayName: 'Name',
      name: 'name',
      type: 'string',
      default: 'httpRequest',
      description: 'Name of the tool',
    },
    {
      displayName: 'Description',
      name: 'description',
      type: 'string',
      default: '',
      description: 'Description for the AI',
    },
    {
      displayName: 'Method',
      name: 'method',
      type: 'options',
      default: 'GET',
      options: [
        { name: 'GET', value: 'GET' },
        { name: 'POST', value: 'POST' },
        { name: 'PUT', value: 'PUT' },
        { name: 'DELETE', value: 'DELETE' },
      ],
    },
    {
      displayName: 'URL',
      name: 'url',
      type: 'string',
      default: '',
      required: true,
    },
  ],
};

// ============================================================================
// CHAIN - Basic LLM Chain
// ============================================================================

export const basicLlmChain: INodeTypeDescription = {
  displayName: 'Basic LLM Chain',
  name: '@n8n/n8n-nodes-langchain.chainLlm',
  icon: 'fa:link',
  iconColor: 'purple',
  group: ['transform'],
  description: 'A simple chain that sends a prompt to an LLM',
  version: [1, 1.1, 1.2, 1.3, 1.4],
  defaults: {
    name: 'Basic LLM Chain',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Chains', 'Root Nodes'],
    },
    alias: ['Prompt', 'Generate', 'LLM'],
  },
  inputs: [
    NodeConnectionTypes.Main,
    {
      type: NodeConnectionTypes.AiLanguageModel,
      displayName: 'Model',
      required: true,
      maxConnections: 1,
    },
    {
      type: NodeConnectionTypes.AiMemory,
      displayName: 'Memory',
      required: false,
      maxConnections: 1,
    },
    {
      type: NodeConnectionTypes.AiOutputParser,
      displayName: 'Output Parser',
      required: false,
      maxConnections: 1,
    },
  ],
  outputs: [NodeConnectionTypes.Main],
  properties: [
    {
      displayName: 'Prompt',
      name: 'prompt',
      type: 'string',
      typeOptions: { rows: 4 },
      default: '',
      required: true,
      description: 'The prompt to send to the LLM',
    },
    {
      displayName: 'Options',
      name: 'options',
      type: 'collection',
      placeholder: 'Add Option',
      default: {},
      options: [
        {
          displayName: 'System Message',
          name: 'systemMessage',
          type: 'string',
          default: '',
        },
      ],
    },
  ],
};

// ============================================================================
// VECTOR STORE - Pinecone
// ============================================================================

export const pineconeVectorStore: INodeTypeDescription = {
  displayName: 'Pinecone Vector Store',
  name: '@n8n/n8n-nodes-langchain.vectorStorePinecone',
  icon: 'file:pinecone.svg',
  iconColor: 'dark-blue',
  group: ['transform'],
  description: 'Store and retrieve vectors from Pinecone',
  version: 1,
  defaults: {
    name: 'Pinecone Vector Store',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Vector Stores'],
    },
    alias: ['Embedding', 'Similarity', 'Search'],
  },
  inputs: [
    NodeConnectionTypes.Main,
    {
      type: NodeConnectionTypes.AiEmbedding,
      displayName: 'Embedding',
      required: true,
      maxConnections: 1,
    },
  ],
  outputs: [
    {
      type: NodeConnectionTypes.AiVectorStore,
      displayName: 'Vector Store',
    },
  ],
  credentials: [
    {
      name: 'pineconeApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Operation Mode',
      name: 'mode',
      type: 'options',
      default: 'retrieve',
      options: [
        { name: 'Get Many', value: 'retrieve' },
        { name: 'Insert Documents', value: 'insert' },
        { name: 'Retrieve Documents (As Vector Store)', value: 'load' },
      ],
    },
    {
      displayName: 'Pinecone Index',
      name: 'pineconeIndex',
      type: 'string',
      default: '',
      required: true,
    },
  ],
};

// ============================================================================
// EMBEDDING - OpenAI
// ============================================================================

export const openAiEmbeddings: INodeTypeDescription = {
  displayName: 'OpenAI Embeddings',
  name: '@n8n/n8n-nodes-langchain.embeddingsOpenAi',
  icon: 'file:openai.svg',
  iconColor: 'black',
  group: ['transform'],
  description: 'Generate embeddings using OpenAI',
  version: 1,
  defaults: {
    name: 'OpenAI Embeddings',
  },
  codex: {
    categories: ['AI'],
    subcategories: {
      AI: ['Embeddings'],
    },
    alias: ['Vector', 'Embed'],
  },
  inputs: [],
  outputs: [
    {
      type: NodeConnectionTypes.AiEmbedding,
      displayName: 'Embedding',
    },
  ],
  credentials: [
    {
      name: 'openAiApi',
      required: true,
    },
  ],
  properties: [
    {
      displayName: 'Model',
      name: 'model',
      type: 'options',
      default: 'text-embedding-3-small',
      options: [
        { name: 'text-embedding-3-small', value: 'text-embedding-3-small' },
        { name: 'text-embedding-3-large', value: 'text-embedding-3-large' },
        { name: 'text-embedding-ada-002', value: 'text-embedding-ada-002' },
      ],
    },
  ],
};

// ============================================================================
// EXPORTS
// ============================================================================

export const aiNodes: INodeTypeDescription[] = [
  // Agents & Chains
  aiAgent,
  basicLlmChain,
  
  // Language Models
  openAiChatModel,
  anthropicChatModel,
  
  // Memory
  windowBufferMemory,
  
  // Tools
  calculatorTool,
  codeTool,
  httpRequestTool,
  
  // Vector Stores & Embeddings
  pineconeVectorStore,
  openAiEmbeddings,
];