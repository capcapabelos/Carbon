// lib/ai/tools/selectRelevantTools.ts
import OpenAI from 'openai';
import { allAvailableTools, getSummarizedTools, SummarizedTool, Tool } from './availableTools'; // Importa todo lo necesario

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

/**
 * Selecciona las herramientas más relevantes para la consulta del usuario utilizando un LLM económico.
 * @param userQuery La consulta del usuario.
 * @returns Un array de objetos Tool (definiciones completas) de las herramientas seleccionadas.
 */
export async function selectRelevantTools(userQuery: string): Promise<Tool[]> {
  const summarizedTools = getSummarizedTools();

  if (summarizedTools.length === 0) {
    console.warn("No hay herramientas disponibles para seleccionar.");
    return [];
  }

  // Construir el prompt para el modelo de selección
  const toolListPrompt = summarizedTools.map(tool => `- ${tool.name}: ${tool.description}`).join('\n');

  const selectionPrompt = `
    Eres un asistente diseñado para identificar las herramientas más relevantes para una consulta de usuario.
    Dada la siguiente consulta del usuario y una lista de herramientas disponibles, devuelve los NOMBRES exactos de las herramientas que son más relevantes para cumplir con la solicitud del usuario.
    Si no hay herramientas relevantes, devuelve "NONE".
    Devuelve solo una lista de nombres de herramientas separados por comas, sin explicaciones ni texto adicional.

    Consulta del usuario: "${userQuery}"

    Herramientas disponibles:
    ${toolListPrompt}

    Ejemplos:
    Consulta: "Quiero enviar un email"
    Respuesta: sendGmailEmail

    Consulta: "Listar mis archivos de Drive"
    Respuesta: listGoogleDriveFiles

    Consulta: "Actualiza mi perfil de LinkedIn"
    Respuesta: getLinkedInPersonalProfile, updateLinkedInProfile (asumiendo que existe updateLinkedInProfile)

    Consulta: "Hola"
    Respuesta: NONE

    Herramientas relevantes (nombres separados por comas):
  `;

  console.log("⚙️ Llamando al modelo de selección de herramientas (gpt-3.5-turbo)...");
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-3.5-turbo-0125', // Modelo económico para esta tarea
      messages: [{ role: 'user', content: selectionPrompt }],
      temperature: 0.0, // Queremos una respuesta determinista
      max_tokens: 100, // Suficiente para una lista de nombres de herramientas
    });

    const selectedToolNamesRaw = response.choices[0].message?.content?.trim() || "";
    console.log(`✅ Modelo de selección respondió: "${selectedToolNamesRaw}"`);

    if (selectedToolNamesRaw.toUpperCase() === "NONE" || !selectedToolNamesRaw) {
      return []; // No se seleccionó ninguna herramienta
    }

    const selectedNames = selectedToolNamesRaw.split(',').map(name => name.trim());

    // Filtrar las definiciones completas de las herramientas seleccionadas
    const relevantTools: Tool[] = allAvailableTools.filter(tool =>
      selectedNames.includes(tool.function.name)
    );

    if (relevantTools.length === 0 && selectedNames.length > 0) {
        console.warn(`⚠️ El modelo sugirió herramientas que no se encontraron en allAvailableTools: ${selectedNames.join(', ')}`);
    }

    return relevantTools;

  } catch (error) {
    console.error("❌ Error al seleccionar herramientas:", error);
    // En caso de error, por seguridad, podríamos devolver todas las herramientas o ninguna,
    // dependiendo de la tolerancia al fallo. Por ahora, devolvemos ninguna.
    return [];
  }
}