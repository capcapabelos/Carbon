// app/api/drop/radar/route.ts

// Importa los tipos necesarios de Next.js
import { NextResponse } from 'next/server';

// Importa la librería de OpenAI si la vas a usar
// npm install openai
import OpenAI from 'openai';

// --- Carga segura de la clave de API de OpenAI ---
// Asegúrate de que tu clave esté en un archivo .env.local
// Ejemplo en .env.local: OPENAI_API_KEY=sk-proj-XXXXXXXXXXXXXXXXXXXXXXXXXXXX
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY, // Acceso seguro a la variable de entorno
});

// Función para manejar solicitudes GET a /api/drop/radar
export async function GET(request: Request) {
  try {
    // 1. Obtener parámetros de la URL del frontend
    const { searchParams } = new URL(request.url);
    const activeTab = searchParams.get('tab') || 'products'; // 'products', 'ads', 'stores'
    const searchTerm = searchParams.get('search') || '';
    const category = searchParams.get('category') || '';
    const salesRange = searchParams.get('sales') || '';

    // Log para depuración (opcional, quitar en producción)
    console.log(`Recibiendo solicitud para el Radar:
      Tab: ${activeTab},
      Búsqueda: ${searchTerm},
      Categoría: ${category},
      Rango de Ventas: ${salesRange}`
    );

    let data; // Variable para almacenar los datos a devolver

    // 2. Lógica para obtener los datos según la pestaña activa y los filtros
    switch (activeTab) {
      case 'products':
        // --- AQUÍ ES DONDE LLAMARÍAS A TU BASE de DATOS o FUENTE EXTERNA para PRODUCTOS ---
        // Podrías usar OpenAI para, por ejemplo, generar descripciones, sugerir nichos, etc.
        // Ejemplo de cómo usar OpenAI (esto es solo un ejemplo, ajusta según tu necesidad):
        /*
        const completion = await openai.chat.completions.create({
          messages: [{ role: 'user', content: `Dame 5 productos de dropshipping de la categoría ${category} que estén en tendencia, en formato JSON con 'name', 'niche', 'estimatedSales', 'engagement', 'trend', 'image' (placeholder), y 'link'.` }],
          model: 'gpt-3.5-turbo',
          response_format: { type: "json_object" }, // Importante para pedir JSON
        });
        const openAIData = JSON.parse(completion.choices[0].message.content || '{}');
        data = openAIData.products || []; // Asumiendo que OpenAI devuelve un objeto con una clave 'products'
        */

        // Por ahora, usa datos simulados (reemplaza esto con tu lógica real)
        data = [
          { id: 1, image: '/images/product-placeholder.png', name: 'Zapatillas Deportivas Ultra', niche: 'Deportes', estimatedSales: '$180k', engagement: '85%', trend: 'up', link: '#' },
          { id: 2, image: '/images/product-placeholder.png', name: 'Smartwatch Avanzado X', niche: 'Tecnología', estimatedSales: '$210k', engagement: '90%', trend: 'up', link: '#' },
          // Filtra según searchTerm, category, salesRange
        ].filter(p => {
          const matchesSearch = searchTerm ? p.name.toLowerCase().includes(searchTerm.toLowerCase()) || p.niche.toLowerCase().includes(searchTerm.toLowerCase()) : true;
          const matchesCategory = category ? p.niche.toLowerCase() === category.toLowerCase() : true;
          // Aquí añadirías lógica para salesRange si estimatedSales fuera numérico
          return matchesSearch && matchesCategory;
        });
        break;

      case 'ads':
        // --- LÓGICA PARA OBTENER DATOS DE ANUNCIOS ---
        // Aquí podrías integrar con APIs de Facebook Ads, TikTok Ads, etc.
        // O usar OpenAI para analizar el texto/creativos de anuncios.
        data = [
          { id: 1, platform: 'Facebook', type: 'Video', spend: '$8k', engagement: '95%', creative: 'Anuncio Viral Fitness', link: '#' },
          { id: 2, platform: 'Instagram', type: 'Imagen', spend: '$4k', engagement: '80%', creative: 'Anuncio Moda Verano', link: '#' },
          // Filtra según searchTerm
        ].filter(a => searchTerm ? a.creative.toLowerCase().includes(searchTerm.toLowerCase()) || a.platform.toLowerCase().includes(searchTerm.toLowerCase()) : true);
        break;

      case 'stores':
        // --- LÓGICA PARA OBTENER DATOS DE TIENDAS ---
        // Esto podría venir de scraping, APIs de Shopify (si tienes acceso), etc.
        // OpenAI podría ayudar a resumir el nicho o identificar aplicaciones.
        data = [
          { id: 1, logo: '/images/store-logo-placeholder.png', name: 'GadgetGenius', niche: 'Electrónica', estimatedTraffic: '250k', apps: ['Klaviyo', 'Judge.me'], link: '#' },
          { id: 2, logo: '/images/store-logo-placeholder.png', name: 'FashionFlow', niche: 'Moda', estimatedTraffic: '180k', apps: ['Privy', 'Loox'], link: '#' },
          // Filtra según searchTerm, category
        ].filter(s => {
          const matchesSearch = searchTerm ? s.name.toLowerCase().includes(searchTerm.toLowerCase()) || s.niche.toLowerCase().includes(searchTerm.toLowerCase()) : true;
          const matchesCategory = category ? s.niche.toLowerCase() === category.toLowerCase() : true;
          return matchesSearch && matchesCategory;
        });
        break;

      default:
        data = [];
    }

    // Retraso simulado para ver el estado de carga
    await new Promise(resolve => setTimeout(resolve, 500));

    // 3. Devolver la respuesta en formato JSON
    return NextResponse.json({ success: true, data });

  } catch (error: any) {
    console.error('Error en la API de Radar:', error);
    // 4. Manejo de errores
    return NextResponse.json(
      { success: false, message: error.message || 'Error interno del servidor.' },
      { status: 500 } // Estado HTTP 500 para errores internos
    );
  }
}