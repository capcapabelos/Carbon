// components/workspace/tabs/studio/modelIcons.ts
/**
 * Maps model families / providers / model IDs to their brand SVG icon paths.
 * Icons live in public/icons/ (deepseek, openai, qwen, mistral, llama, gemini, gemma).
 *
 * OpenAI has a dark-mode variant: openaidark.svg (white logo for dark backgrounds).
 */

type IconEntry = { light: string; dark: string };

function icon(path: string, darkPath?: string): IconEntry {
  return { light: path, dark: darkPath || path };
}

const OPENAI  = icon('/icons/openai.svg', '/icons/openaidark.svg');
const GEMINI  = icon('/icons/gemini.svg');
const LLAMA   = icon('/icons/llama.svg');
const QWEN    = icon('/icons/qwen.svg');
const MISTRAL = icon('/icons/mistral.svg');
const GEMMA   = icon('/icons/gemma.svg');
const DEEPSEEK = icon('/icons/deepseek.svg');

const FAMILY_ICON_MAP: Record<string, IconEntry> = {
  // OpenAI families
  'GPT-4.1':    OPENAI,
  'GPT-4o':     OPENAI,
  'GPT-4':      OPENAI,
  'GPT-3.5':    OPENAI,
  // Google Vertex
  'Gemini 2.5': GEMINI,
  'Gemini 2.0': GEMINI,
  'Gemini':     GEMINI,
  // Meta Llama
  'Llama 3.1':  LLAMA,
  'Llama 3.3':  LLAMA,
  'Llama 4':    LLAMA,
  'Llama':      LLAMA,
  // Qwen
  'Qwen 2.5':   QWEN,
  'Qwen 3':     QWEN,
  'Qwen':       QWEN,
  // Mistral
  'Mistral':    MISTRAL,
  'Mixtral':    MISTRAL,
  // Google Gemma (open-source)
  'Gemma 2':    GEMMA,
  'Gemma 3':    GEMMA,
  'Gemma':      GEMMA,
  // DeepSeek
  'DeepSeek':   DEEPSEEK,
};

const PROVIDER_ICON_MAP: Record<string, IconEntry> = {
  openai: OPENAI,
  google: GEMINI,
};

function resolve(entry: IconEntry, darkMode?: boolean): string {
  return darkMode ? entry.dark : entry.light;
}

/**
 * Resolve the icon path for a model given its family and/or provider.
 * Tries exact family match first, then prefix match, then model ID inference, then provider fallback.
 * Pass `darkMode` to get the dark-mode variant (currently only OpenAI has one).
 */
export function getModelIconPath(family?: string, provider?: string, modelId?: string, darkMode?: boolean): string | null {
  // 1. Exact family match
  if (family && FAMILY_ICON_MAP[family]) return resolve(FAMILY_ICON_MAP[family], darkMode);

  // 2. Prefix match on family (e.g. "Llama 3.1" matches "Llama")
  if (family) {
    for (const [key, entry] of Object.entries(FAMILY_ICON_MAP)) {
      if (family.startsWith(key) || key.startsWith(family)) return resolve(entry, darkMode);
    }
  }

  // 3. Infer from model ID string
  if (modelId) {
    const id = modelId.toLowerCase();
    if (id.includes('gpt'))                              return resolve(OPENAI, darkMode);
    if (id.includes('gemini'))                           return resolve(GEMINI, darkMode);
    if (id.includes('llama'))                            return resolve(LLAMA, darkMode);
    if (id.includes('qwen'))                             return resolve(QWEN, darkMode);
    if (id.includes('mistral') || id.includes('mixtral')) return resolve(MISTRAL, darkMode);
    if (id.includes('gemma'))                            return resolve(GEMMA, darkMode);
    if (id.includes('deepseek'))                         return resolve(DEEPSEEK, darkMode);
  }

  // 4. Provider fallback
  if (provider && PROVIDER_ICON_MAP[provider]) return resolve(PROVIDER_ICON_MAP[provider], darkMode);

  return null;
}

/**
 * Provider-level icon path (for provider tabs).
 */
export function getProviderIconPath(provider: string, darkMode?: boolean): string | null {
  const entry = PROVIDER_ICON_MAP[provider];
  return entry ? resolve(entry, darkMode) : null;
}
