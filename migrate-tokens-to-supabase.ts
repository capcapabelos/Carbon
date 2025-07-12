// migrate-tokens-to-supabase.ts
// Script para migrar datos de la tabla api_connections (Neon/PostgreSQL) a Supabase.

// Carga las variables de entorno desde el archivo .env.local
// Asegúrate de que tu archivo .env.local existe en la raíz de tu proyecto
// y contiene las variables: DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' }); 

import { Client } from 'pg'; // Importa el cliente PostgreSQL para leer de Neon
import { createClient } from '@supabase/supabase-js'; // Importa el cliente Supabase para escribir

// --- Configuración de la Conexión a Neon (tu antigua DB) ---
// La URL de conexión a Neon debe estar en tu .env.local bajo la variable DATABASE_URL.
// Ejemplo: DATABASE_URL="postgresql://user:password@ep-dark-bush-a4tpov0d-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require"
const neonClient = new Client({
  connectionString: process.env.DATABASE_URL as string, // Asegura que TypeScript sepa que es un string
});

// --- Configuración de la Conexión a Supabase ---
// La URL y la Service Role Key de Supabase deben estar en tu .env.local.
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string // ¡Usar la Service Role Key!
);

async function migrateTokens() {
  try {
    console.log('Iniciando migración de tokens...');

    // 1. Conectar a Neon (PostgreSQL)
    await neonClient.connect();
    console.log('Conectado a Neon (PostgreSQL).');

    // 2. Leer todos los datos de la tabla api_connections de Neon
    // ¡IMPORTANTE! Hemos eliminado 'id', 'notion_workspace_id' y 'notion_bot_id' de la consulta SELECT
    // porque no existen como columnas directas en tu tabla original de Neon.
    const res = await neonClient.query(
      `SELECT 
         user_id, 
         service_type, 
         access_token, 
         refresh_token, 
         expires_at, 
         last_used_at, 
         connection_status, 
         error, 
         created_at, 
         updated_at, 
         profile_email, 
         profile_name,
         /* Campo específico 'shop' que puede estar en JSON en Neon */
         CASE 
           WHEN service_type = 'shopify' AND access_token IS NOT NULL 
           THEN (access_token::jsonb ->> 'shop') 
           ELSE NULL 
         END AS shop
       FROM api_connections;`
    );
    const tokens: any[] = res.rows; // Añade el tipo 'any[]' para las filas
    console.log(`Encontrados ${tokens.length} tokens en Neon.`);

    if (tokens.length === 0) {
      console.log('No hay tokens para migrar. Finalizando.');
      return;
    }

    // 3. Escribir los tokens en Supabase
    console.log('Escribiendo tokens en Supabase...');
    for (const token of tokens) {
      // Prepara el objeto de datos para insertar en Supabase.
      // No incluimos 'id' porque Supabase lo auto-genera.
      // Los campos de Notion se establecerán a null ya que no se leen de Neon.
      // Supabase manejará automáticamente la conversión de Date a timestamp.
      // Asegúrate de que los nombres de las propiedades coincidan con los nombres de las columnas de tu tabla Supabase.
      const dataToInsert = {
        user_id: token.user_id,
        service_type: token.service_type,
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        expires_at: token.expires_at, 
        last_used_at: token.last_used_at,
        connection_status: token.connection_status,
        error: token.error,
        created_at: token.created_at,
        updated_at: token.updated_at,
        profile_email: token.profile_email,
        profile_name: token.profile_name,
        shop: token.shop, 
        notion_workspace_id: null, // Se establece a null ya que no se lee de Neon
        notion_bot_id: null,       // Se establece a null ya que no se lee de Neon
      };

      // Usamos upsert para actualizar si ya existe (por user_id y service_type) o insertar si no.
      const { data, error } = await supabase
        .from('api_connections') // Nombre de tu tabla en Supabase
        .upsert(dataToInsert, {
          onConflict: 'user_id,service_type', // Clave compuesta para detectar conflictos
          ignoreDuplicates: false, // Permite actualizar si hay conflicto
        });

      if (error) {
        console.error(`Error al migrar token para ${token.user_id} - ${token.service_type}:`, error.message);
      } else {
        console.log(`Migrado: ${token.user_id} - ${token.service_type}`);
      }
    }

    console.log('Migración de tokens completada exitosamente.');

  } catch (error) {
    console.error('Error general durante la migración:', error);
  } finally {
    // 4. Desconectar de Neon
    await neonClient.end();
    console.log('Desconectado de Neon.');
  }
}

// Ejecuta la función de migración cuando se corre el script.
migrateTokens();