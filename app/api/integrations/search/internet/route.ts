// app/api/integrations/search/webSearch/route.ts

import { NextResponse } from 'next/server';

// Obtener la clave API del entorno
const SEARCH_API_KEY = process.env.SERPER_API_KEY; 
const SEARCH_ENDPOINT = 'https://google.serper.dev/search'; 

/**
 * Endpoint para realizar una búsqueda real en Internet usando la API de Serper.
 * Devuelve resultados enriquecidos (answerBox, knowledgeGraph, y orgánicos).
 */
export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  const { searchParams } = new URL(req.url);
  const searchQuery = searchParams.get('q');

  // 1. Validar entradas y clave API
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  if (!searchQuery) {
    return NextResponse.json({ status: "error", message: "Search query 'q' is missing" }, { status: 400 });
  }
  
  // CRÍTICO: Asegurarse de que la clave exista antes de llamar a la API
  if (!SEARCH_API_KEY || SEARCH_API_KEY.trim() === "") {
      console.error("SERPER_API_KEY no está configurada o está vacía.");
      return NextResponse.json({ 
          status: "error", 
          message: "Configuration error: Search API Key is missing or invalid." 
      }, { status: 500 });
  }

  try {
    // 2. Realizar la búsqueda real usando la API de Serper
    const response = await fetch(SEARCH_ENDPOINT, {
        method: 'POST', 
        headers: {
            // Autenticación con su clave secreta
            'X-API-KEY': SEARCH_API_KEY, 
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            q: searchQuery, // Término de búsqueda
            gl: 'es', // Geolocalización
            hl: 'es', // Idioma de la interfaz
            num: 5, // Número de resultados a obtener
            // Parámetros adicionales de Serper (se pueden añadir aquí)
        }),
    });
    
    // Manejar errores HTTP de la API externa
    if (!response.ok) {
        const errorDetails = await response.text();
        console.error(`External API error: ${response.status} - ${errorDetails}`);
        throw new Error(`External API error: Received status ${response.status}.`);
    }

    const data = await response.json();
    
    // 3. Formatear y devolver TODOS los bloques de información relevantes
    // OPTIMIZACIÓN APLICADA: Incluir answerBox y knowledgeGraph para la síntesis del LLM.
    const searchResults = {
      status: 'success',
      // Bloque 1: Respuesta Concisa o Pasos Directos (CRÍTICO para recetas y datos fácticos)
      answerBox: data.answerBox || null,
      // Bloque 2: Gráfico de Conocimiento (Para datos estructurados de entidades)
      knowledgeGraph: data.knowledgeGraph || null,
      // Bloque 3: Los resultados orgánicos mapeados (Para referencias y contexto)
      organicResults: data.organic ? data.organic.map((result: any) => ({
        title: result.title,
        snippet: result.snippet,
        link: result.link,
      })) : [], 
    };

    // 4. Devolver los resultados finales enriquecidos
    return NextResponse.json(searchResults, { status: 200 });

  } catch (e: any) {
    console.error(`Error performing search for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error performing the search: ${e.message}.` }, { status: 500 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}