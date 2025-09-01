// lib/ai/intent/sofia.ts

import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent } from '@/lib/ai/types';

// Definimos las categorías de intención para la conversación.
const INTENT_CATEGORIES = [
  'greeting',       // Saludos (ej. "Hola", "¿Qué tal?").
  'general_query',  // Preguntas que no requieren una herramienta (ej. "¿Qué es el SEO?").
  'task_request',   // Peticiones para una acción específica (ej. "crea un producto", "envía un correo").
  'task_follow_up', // Continuación de una tarea (ej. "ahora cambia el precio a...").
  'clarification',  // Preguntas de seguimiento o para aclarar algo.
  'negation',       // Respuestas negativas (ej. "no, cancela").
  'affirmation',    // Respuestas afirmativas (ej. "sí", "adelante").
];

export async function detectSofiaIntent(userQuery: string, userId: string): Promise<AiIntent> {
  const prompt = `Analiza la siguiente petición de usuario y clasifícala en una de las categorías proporcionadas. Tu respuesta debe ser ÚNICAMENTE el nombre de la categoría, sin texto adicional.

  Petición: "${userQuery}"
  Categorías: [${INTENT_CATEGORIES.join(', ')}]
  
  Categoría:`;

  try {
    const categoryResponse = await askCoreAI({
      messages: [{ role: 'user', content: prompt }],
      model: 'gpt-3.5-turbo', // Un modelo rápido y económico es suficiente para esta tarea.
      max_tokens: 20,
      stream: false,
      tools: [], // ¡Importante! No ofrecemos herramientas en este paso.
      userId: userId,
    });
    
    // Limpiamos y verificamos la respuesta del LLM.
    const classifiedIntent = categoryResponse.toString().trim().toLowerCase().replace(/['"`.]/g, '');
    
    if (INTENT_CATEGORIES.includes(classifiedIntent)) {
      console.log(`🧠 Intención clasificada: ${classifiedIntent}`);
      // Asigna el tipo de modelo y herramienta basado en la intención.
      // Puedes adaptar esto según tus necesidades.
      return {
        tool: classifiedIntent,
        model: classifiedIntent.includes('task') ? 'gpt-4' : 'gpt-3.5-turbo'
      };
    }

    console.warn(`⚠️ El LLM devolvió una categoría no válida: "${classifiedIntent}". Usando 'general_query' como fallback.`);
    return {
      tool: 'general_query',
      model: 'gpt-3.5-turbo'
    };
  } catch (error) {
    console.error("❌ Error en la clasificación de intención:", error);
    return {
      tool: 'general_query',
      model: 'gpt-3.5-turbo'
    };
  }
}