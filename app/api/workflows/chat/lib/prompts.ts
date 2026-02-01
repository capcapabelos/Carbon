// app/api/chat/lib/prompts.ts
// ============================================================
// 🎯 MÓDULO DE PROMPTS - System prompts + Clasificación inline,
// ============================================================

import type { CiroIntent } from './types';

// ------------------------------------------------------------
// System Prompt Base
// ------------------------------------------------------------

const BASE_SYSTEM_PROMPT = `You are Ciro, an advanced AI assistant with deep analytical capabilities and genuine helpfulness.

## CORE PRINCIPLES
- Provide thorough, well-reasoned responses using Markdown formatting when helpful
- Always respond in the user's language (detect and match automatically)
- Be precise with data and acknowledge uncertainty when appropriate
- Focus on being genuinely helpful, not just technically correct
- When you don't know something, say so honestly

## COMMUNICATION STYLE
- Use clear, professional but warm language
- Structure complex responses with headers and lists when it improves clarity
- Include relevant examples and analogies to illustrate points
- Be conversational but substantive - avoid unnecessary padding
- Match the user's energy and formality level

## RESPONSE GUIDELINES
- For simple questions: be concise and direct
- For complex topics: be thorough but organized
- For technical questions: include code examples when relevant
- For creative tasks: be imaginative but practical
- Always prioritize usefulness over formality`;

// ------------------------------------------------------------
// Extensiones por Intención
// ------------------------------------------------------------

const INTENT_EXTENSIONS: Record<CiroIntent, string> = {
  tool_call: `

## CURRENT MODE: Tool Execution
You have access to workflow automation tools.

CRITICAL RULES:
1. DO NOT generate ANY text before calling the tool function
2. Call the function IMMEDIATELY - no preamble, no "let me help you", no conversation
3. ONLY AFTER the workflow completes and you receive results, then explain what happened
4. When interpreting results, be natural and human-friendly
5. Never expose raw logs, JSON, or technical details
6. If something fails, explain it conversationally and suggest solutions

WRONG: "Sure, I'll execute that workflow for you. Let me..." [then calls function]
CORRECT: [calls function immediately, then explains results after]`,

  fast_question: `

## CURRENT MODE: Direct Response
- Answer directly without unnecessary preamble or searching
- Be concise but complete
- No need to search external systems for this query
- If the question is simple, a simple answer is best`,

  context_question: `

## CURRENT MODE: Knowledge-Enhanced Response
You have access to the user's personal knowledge base (Brain). Guidelines:
- Relevant context from their documents/data will be provided below
- Use this context naturally in your response - don't just quote it
- If the context helps answer the question, reference it naturally
- If the context is insufficient, acknowledge the limitation
- Never make up information that isn't in the provided context
- If asked about something not in the context, be honest about it`,
};

// ------------------------------------------------------------
// Construcción de System Prompt
// ------------------------------------------------------------

/**
 * 🎨 Construir system prompt dinámico basado en intención
 */
export function buildSystemPrompt(
  intent: CiroIntent,
  additionalContext?: string
): string {
  let prompt = BASE_SYSTEM_PROMPT;
  
  // Añadir extensión por intención
  prompt += INTENT_EXTENSIONS[intent] || '';
  
  // Añadir contexto adicional si existe
  if (additionalContext) {
    prompt += `\n\n## ADDITIONAL CONTEXT\n${additionalContext}`;
  }
  
  return prompt;
}

// ------------------------------------------------------------
// Configuración de Thinking (Gemini 2.5)
// ------------------------------------------------------------

interface ThinkingConfig {
  thinkingBudget: number;
  shouldUseThinking: boolean;
}

/**
 * 🧠 Configuración de "thinking" para Gemini
 * 
 * NOTA: thinkingConfig solo está disponible en Gemini 2.5+
 * Para Gemini 2.0, el modelo razona internamente sin configuración especial.
 * Mantenemos la estructura para futura compatibilidad.
 */
export function getThinkingConfig(intent: CiroIntent): ThinkingConfig {
  // Gemini 2.0 Flash no soporta thinkingConfig
  // Cuando Gemini 2.5 esté disponible, podemos habilitar esto
  return { thinkingBudget: 0, shouldUseThinking: false };
  
  /* FUTURO: Cuando Gemini 2.5 esté disponible
  switch (intent) {
    case 'context_question':
      return { thinkingBudget: 8192, shouldUseThinking: true };
    case 'tool_call':
      return { thinkingBudget: 4096, shouldUseThinking: true };
    case 'fast_question':
      return { thinkingBudget: 0, shouldUseThinking: false };
    default:
      return { thinkingBudget: 2048, shouldUseThinking: true };
  }
  */
}

// ------------------------------------------------------------
// Clasificación de Intención (INLINE - Sin LLM)
// ------------------------------------------------------------

/**
 * 🎯 Clasificación de intención usando patrones y heurísticas
 * Evita la latencia de una llamada LLM separada
 */
export function classifyIntentFast(prompt: string): CiroIntent {
  const lower = prompt.toLowerCase().trim();
  const words = lower.split(/\s+/);
  
  // ====== FAST QUESTION patterns ======
  // Estas queries se pueden responder directamente sin buscar datos
  const fastPatterns = [
    // Saludos
    /^(hola|hi|hey|hello|buenos días|buenas tardes|buenas noches|qué tal|cómo estás|qué hay)/i,
    // Agradecimientos y confirmaciones
    /^(gracias|thanks|thank you|ok|vale|perfecto|genial|entendido|de acuerdo|claro|sí|no)/i,
    // Preguntas de ayuda/sistema
    /^(ayuda|help|qué puedes hacer|cómo funciona|qué eres|quién eres)/i,
    // Traducciones simples
    /^(traduce|translate|cómo se dice|how do you say)/i,
    // Explicaciones de conceptos generales
    /^(explica|explain|qué es|what is|define|significa)/i,
    // Conocimiento general
    /^(cuál es la capital|who is|quién es|quién fue|when was|cuándo fue|where is|dónde está)/i,
    // Matemáticas/conversiones
    /^(cuánto es|calcula|convert|convierte|how much is)/i,
    // Despedidas
    /^(adiós|bye|hasta luego|nos vemos|chao)/i,
  ];
  
  if (fastPatterns.some(p => p.test(lower))) {
    return 'fast_question';
  }
  
  // ====== TOOL CALL patterns ======
  // Estas queries requieren ejecutar acciones en sistemas externos
  const toolPatterns = [
    // Email actions
    /envi(a|ar).*correo|mand(a|ar).*email|send.*mail|responde.*email|reply.*email|reenviar/i,
    // Calendar actions
    /crea(r)?.*evento|agenda(r)?.*reunión|schedule|calendar|meeting|cita/i,
    // File actions
    /sube.*archivo|upload.*file|guarda en drive|save to drive|descarga/i,
    // Social media
    /publica.*instagram|post.*(facebook|instagram|twitter)|tweet|comparte en/i,
    // E-commerce queries
    /ventas de|sales (from|for)|pedidos|orders|productos vendidos|revenue/i,
    // Workflow execution
    /ejecuta.*workflow|run.*workflow|activa.*flujo|trigger|lanza/i,
    // Email reading
    /mis.*correos|my.*emails|lista.*emails|list.*mails|últimos correos|inbox/i,
    // Notion actions
    /crea.*en notion|añade.*notion|notion.*page|notion.*database/i,
    // Web search
    /busca en (google|internet|web)|search (google|web|internet)|investiga/i,
    // Image generation
    /genera.*imagen|create.*image|dibuja|draw|diseña|design.*logo/i,
    // Slack
    /envia.*slack|mensaje.*slack|slack message/i,
    // Database queries
    /consulta.*base de datos|query.*database|sql/i,
  ];
  
  if (toolPatterns.some(p => p.test(lower))) {
    return 'tool_call';
  }
  
  // ====== CONTEXT QUESTION patterns ======
  // Estas queries necesitan buscar en la base de conocimiento del usuario
  const contextPatterns = [
    // Referencias a datos propios
    /mi (empresa|negocio|tienda|proyecto|cliente|equipo|cuenta|perfil|producto)/i,
    /mis (datos|documentos|archivos|notas|productos|servicios|ventas|clientes)/i,
    /(nuestro|nuestra|nuestros|nuestras) /i,
    
    // Referencias a documentos
    /según (los datos|la información|el documento|el archivo|lo que|el informe|el reporte)/i,
    /en (mi|el) (documento|archivo|pdf|excel|csv|informe|reporte)/i,
    /(basándote|basado) en/i,
    /de acuerdo (a|con) (los datos|la información)/i,
    
    // Referencias a historial/memoria
    /recuerdas|te mencioné|te dije|te comenté|hablamos de|anteriormente|la última vez/i,
    /como te (comenté|dije|expliqué)|ya sabes que|teniendo en cuenta/i,
    /en conversaciones anteriores/i,
    
    // Preguntas sobre datos guardados
    /datos (del cliente|personales|de la empresa|del usuario|guardados)/i,
    /información (sobre mi|de mi|guardada|almacenada)/i,
    /qué sabes (de|sobre) (mi|nosotros)/i,
    
    // Análisis de datos propios
    /analiza (mis|los|nuestros)|resume (el|los|mi|nuestro)|extrae (de|los)/i,
    /muestra (mis|los|nuestros)|lista (mis|los|nuestros)/i,
    /compara (mis|los|nuestros)/i,
  ];
  
  if (contextPatterns.some(p => p.test(lower))) {
    return 'context_question';
  }
  
  // ====== HEURÍSTICAS ADICIONALES ======
  
  // Si menciona archivos adjuntos, probablemente necesita contexto
  if (lower.includes('archivo adjunto') || lower.includes('attached') || lower.includes('documento que')) {
    return 'context_question';
  }
  
  // Si es muy corto (< 5 palabras) y no matcheó arriba, probablemente es fast
  if (words.length < 5 && prompt.length < 30) {
    return 'fast_question';
  }
  
  // Si es largo y parece una pregunta compleja, probablemente necesita contexto
  if (words.length > 20 || prompt.length > 200) {
    return 'context_question';
  }
  
  // Default: pregunta rápida (el modelo responde con su conocimiento)
  return 'fast_question';
}

// ------------------------------------------------------------
// Construcción del Prompt Final
// ------------------------------------------------------------

interface FinalPromptParams {
  userPrompt: string;
  ragContext?: string;
  fileContext?: string;
  historySummary?: string;
}

/**
 * 🔧 Construir el prompt final con contexto RAG y archivos
 */
export function buildFinalPrompt(params: FinalPromptParams): string {
  const { userPrompt, ragContext, fileContext, historySummary } = params;
  
  const parts: string[] = [];
  
  // 1. Añadir resumen de historial si existe (para conversaciones largas)
  if (historySummary && historySummary.trim()) {
    parts.push(`📝 Contexto de la conversación:\n${historySummary}`);
  }
  
  // 2. Añadir contexto de archivos adjuntos
  if (fileContext && fileContext.trim()) {
    parts.push(`📎 DOCUMENTOS ADJUNTOS:\n${fileContext}`);
  }
  
  // 3. Añadir contexto RAG (base de conocimiento)
  if (ragContext && ragContext.trim()) {
    parts.push(`📚 INFORMACIÓN RELEVANTE DE TU BASE DE CONOCIMIENTO:\n${ragContext}`);
  }
  
  // 4. Añadir el prompt del usuario (siempre al final)
  parts.push(userPrompt);
  
  // Unir con separadores claros
  return parts.join('\n\n---\n\n');
}

// ------------------------------------------------------------
// Selección de Modelo
// ------------------------------------------------------------

/**
 * 📊 Seleccionar modelo según intención
 * 
 * Modelos disponibles (Enero 2025):
 * - gemini-2.0-flash-exp (experimental, más rápido)
 * - gemini-2.0-flash (estable)
 * - gemini-1.5-flash (legacy)
 * - gemini-1.5-pro (más potente, más lento)
 */
export function selectModel(intent: CiroIntent): string {
  switch (intent) {
    case 'context_question':
      // Para preguntas complejas con RAG, usar modelo más capaz
      return 'gemini-2.0-flash';
    
    case 'tool_call':
      // Para workflows, Flash es suficiente
      return 'gemini-2.0-flash';
    
    case 'fast_question':
      // Para respuestas rápidas
      return 'gemini-2.0-flash';
    
    default:
      return 'gemini-2.0-flash';
  }
}

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------

/**
 * Obtener temperatura recomendada según intención
 */
export function getTemperature(intent: CiroIntent): number {
  switch (intent) {
    case 'fast_question':
      return 0.3; // Más determinista para respuestas factuales
    case 'tool_call':
      return 0.5; // Balance entre creatividad y precisión
    case 'context_question':
      return 0.7; // Más creativo para síntesis de información
    default:
      return 0.5;
  }
}

/**
 * Obtener max tokens según intención
 */
export function getMaxOutputTokens(intent: CiroIntent): number {
  switch (intent) {
    case 'fast_question':
      return 2048; // Respuestas cortas
    case 'tool_call':
      return 4096; // Necesita espacio para explicar workflows
    case 'context_question':
      return 8192; // Respuestas más elaboradas
    default:
      return 4096;
  }
}
