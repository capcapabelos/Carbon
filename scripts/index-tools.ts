// scripts/index-tools.ts

import { indexToolsForEmbeddingSearch } from '../lib/ai/tools/indexToolsForSearch';
// ✅ ELIMINA: import 'dotenv/config'; // Ya no es necesario con cross-env

async function runIndexation() {
  try {
    // Puedes dejar estos console.log para verificar si se cargan, aunque el error ya no debería aparecer
    console.log('Variables de entorno cargadas para index-tools:');
    console.log('NEXT_PUBLIC_SUPABASE_URL:', process.env.NEXT_PUBLIC_SUPABASE_URL ? 'Cargada' : 'NO CARGADA');
    console.log('SUPABASE_SERVICE_ROLE_KEY:', process.env.SUPABASE_SERVICE_ROLE_KEY ? 'Cargada' : 'NO CARGADA');

    await indexToolsForEmbeddingSearch();
    console.log('Indexación de herramientas finalizada con éxito.');
    process.exit(0);
  } catch (error) {
    console.error('Fallo en la indexación de herramientas:', error);
    process.exit(1);
  }
}

runIndexation();