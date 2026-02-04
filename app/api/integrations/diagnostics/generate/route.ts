// app/api/integrations/diagnostics/generate/route.ts
/**
 * Generative UI Diagnostic API
 * 
 * Llama a Gemini 2.0 Flash para generar diagnósticos de conexión
 * personalizados al error específico del usuario.
 * 
 * NO usa plantillas - el contenido es 100% generado por IA.
 */

import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

// ============================================================================
// TYPES
// ============================================================================

interface DiagnosticRequest {
  service: string;           // mysql, postgresql, etc.
  serviceName: string;       // MySQL, PostgreSQL, etc.
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  errorMessage: string;
  errorCode?: string;
}

interface GeneratedDiagnostic {
  severity: 'error' | 'warning' | 'info';
  title: string;
  summary: string;
  explanation: string;
  steps: Array<{
    title: string;
    description: string;
    code?: string;
  }>;
  tips?: string[];
}

// ============================================================================
// GEMINI CLIENT
// ============================================================================

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

const SYSTEM_PROMPT = `Eres un experto en diagnóstico de conexiones a bases de datos. Tu trabajo es analizar errores de conexión y generar guías claras y accionables para usuarios que pueden no ser técnicos.

CONTEXTO IMPORTANTE:
- El usuario está intentando conectar su base de datos a StorelyAI (una plataforma de automatización)
- StorelyAI está alojado en Vercel (IPs dinámicas, no fijas)
- Para bases de datos en la nube (AWS RDS, GCP, Azure), la solución más simple es:
  * Habilitar acceso público a la base de datos
  * Configurar el Security Group/Firewall para permitir 0.0.0.0/0 en el puerto de la DB
  * La seguridad está garantizada por las credenciales (host, usuario, contraseña)

REGLAS:
1. Sé conciso pero completo
2. Usa lenguaje simple, evita jerga técnica innecesaria
3. Da pasos específicos y accionables
4. Si detectas el proveedor cloud (AWS, GCP, Azure), da instrucciones específicas para ese proveedor
5. Siempre menciona que 0.0.0.0/0 permite conexiones desde cualquier IP y que es seguro si las credenciales son fuertes
6. NO menciones SSH tunnels, VPNs, ni soluciones complejas
7. Responde SIEMPRE en español

FORMATO DE RESPUESTA (JSON):
{
  "severity": "error" | "warning" | "info",
  "title": "Título corto del problema",
  "summary": "Resumen de 1-2 líneas",
  "explanation": "Explicación clara de por qué ocurre esto",
  "steps": [
    {
      "title": "Paso 1",
      "description": "Descripción detallada",
      "code": "código o valor a copiar (opcional)"
    }
  ],
  "tips": ["Tip opcional 1", "Tip opcional 2"]
}`;

// ============================================================================
// ROUTE HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const body: DiagnosticRequest = await request.json();
    
    if (!body.errorMessage) {
      return NextResponse.json(
        { error: 'errorMessage is required' },
        { status: 400 }
      );
    }

    // Construir el prompt con el contexto del error
    const userPrompt = `
Analiza este error de conexión y genera un diagnóstico:

SERVICIO: ${body.serviceName} (${body.service})
HOST: ${body.host || 'No proporcionado'}
PUERTO: ${body.port || 'Por defecto'}
BASE DE DATOS: ${body.database || 'No proporcionada'}
USUARIO: ${body.user || 'No proporcionado'}
ERROR: ${body.errorMessage}
${body.errorCode ? `CÓDIGO DE ERROR: ${body.errorCode}` : ''}

Detecta el proveedor cloud por el hostname si es posible (ej: .rds.amazonaws.com = AWS RDS).
Genera instrucciones específicas para resolver este error.
`;

    const model = genAI.getGenerativeModel({ 
      model: 'gemini-2.0-flash-exp',
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 1024,
      },
    });

    const result = await model.generateContent([
      { text: SYSTEM_PROMPT },
      { text: userPrompt },
    ]);

    const response = result.response;
    const text = response.text();
    
    // Extraer JSON de la respuesta
    let diagnostic: GeneratedDiagnostic;
    try {
      // Intentar parsear directamente
      diagnostic = JSON.parse(text);
    } catch {
      // Si falla, buscar JSON en la respuesta
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        diagnostic = JSON.parse(jsonMatch[0]);
      } else {
        // Fallback: crear estructura básica con el texto
        diagnostic = {
          severity: 'error',
          title: 'Error de conexión',
          summary: 'No pudimos conectar a tu base de datos.',
          explanation: text,
          steps: [],
        };
      }
    }

    return NextResponse.json({
      success: true,
      diagnostic,
    });

  } catch (error) {
    console.error('Error generating diagnostic:', error);
    
    // En caso de error con Gemini, devolver un diagnóstico básico
    return NextResponse.json({
      success: true,
      diagnostic: {
        severity: 'error',
        title: 'Error de conexión',
        summary: 'No pudimos conectar a tu base de datos.',
        explanation: 'Verifica que los datos de conexión sean correctos y que tu base de datos sea accesible desde internet.',
        steps: [
          {
            title: 'Verifica las credenciales',
            description: 'Asegúrate de que el host, usuario, contraseña y base de datos sean correctos.',
          },
          {
            title: 'Habilita acceso externo',
            description: 'Si tu base de datos está en la nube (AWS, GCP, Azure), configura el firewall para permitir conexiones desde cualquier IP (0.0.0.0/0).',
            code: '0.0.0.0/0',
          },
        ],
        tips: ['La seguridad está garantizada por tus credenciales, no por restricción de IPs.'],
      },
      fallback: true,
    });
  }
}