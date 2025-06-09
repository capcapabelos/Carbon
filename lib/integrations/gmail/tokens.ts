import { sql } from '@vercel/postgres';

interface TokenInput {
  userId: string;
  provider: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // en milisegundos
}

export async function insertOrUpdateToken({
  userId,
  provider,
  accessToken,
  refreshToken,
  expiresAt,
}: TokenInput) {
  try {
    console.log('📥 Ejecutando SQL para guardar token con:', {
      userId,
      provider,
      expiresAt: new Date(expiresAt).toISOString(),
    });

    const result = await sql`
      INSERT INTO user_integrations (user_id, provider, access_token, refresh_token, expires_at)
      VALUES (
        ${userId},
        ${provider},
        ${accessToken},
        ${refreshToken},
        to_timestamp(${expiresAt / 1000})
      )
      ON CONFLICT (user_id, provider) DO UPDATE
      SET access_token = ${accessToken},
          refresh_token = ${refreshToken},
          expires_at = to_timestamp(${expiresAt / 1000})
      RETURNING *;
    `;

    console.log('✅ Token guardado o actualizado:', result.rows[0]);
  } catch (err) {
    console.error('❌ Error al guardar token:', err);
    throw err;
  }
}
