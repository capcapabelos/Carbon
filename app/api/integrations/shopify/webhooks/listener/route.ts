// app/api/integrations/shopify/webhooks/listener/route.ts
import { NextResponse } from 'next/server'
import crypto from 'crypto'

const SHOPIFY_SECRET = process.env.SHOPIFY_API_SECRET || ''

/**
 * 🧠 Shopify firma el body EXACTO en bytes (no el string convertido)
 * Por eso usamos getReader() para reconstruir el raw body tal cual.
 */
async function readRawBody(request: Request): Promise<Buffer> {
  const reader = request.body?.getReader()
  const chunks: Uint8Array[] = []

  if (!reader) return Buffer.from('')

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) chunks.push(value)
  }

  return Buffer.concat(chunks)
}

/**
 * 🔐 Verifica la firma del webhook
 */
function verifyShopifySignature(rawBody: Buffer, hmacHeader: string | null): boolean {
  if (!SHOPIFY_SECRET || !hmacHeader) return false

  const digest = crypto
    .createHmac('sha256', SHOPIFY_SECRET)
    .update(rawBody)
    .digest('base64')

  try {
    return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmacHeader))
  } catch {
    return false
  }
}

/**
 * 📬 Listener principal
 */
export async function POST(request: Request) {
  const shopDomain = request.headers.get('x-shopify-shop-domain') || 'unknown'
  const topic = request.headers.get('x-shopify-topic') || 'unknown'
  const hmacHeader = request.headers.get('x-shopify-hmac-sha256')

  // Leer cuerpo RAW
  const rawBody = await readRawBody(request)

  // Verificar firma
  const valid = verifyShopifySignature(rawBody, hmacHeader)
  if (!valid) {
    console.error(`❌ Firma inválida para ${shopDomain}, topic: ${topic}`)
    return new NextResponse('Invalid signature', { status: 401 })
  }

  // Parsear JSON solo si la firma es válida
  const data = JSON.parse(rawBody.toString('utf8'))

  console.log(`✅ Webhook verificado: ${topic} de ${shopDomain}`)
  console.log('Contenido:', data)

  // Respuesta rápida
  return new NextResponse(null, { status: 200 })
}

export async function GET() {
  return NextResponse.json({ message: 'Use POST' }, { status: 405 })
}
