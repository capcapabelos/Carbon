// lib/utils/llm-cleaner.ts
import TurndownService from 'turndown';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

// Configuramos el entorno de DOM en el servidor
const window = new JSDOM('').window;
const DOMPurify = createDOMPurify(window as any);

// Configuramos Turndown para que sea óptimo para LLMs
const turndownService = new TurndownService({
  headingStyle: 'atx', // # Titulo en vez de subrayado
  hr: '---',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
});

// Regla personalizada: Eliminar enlaces innecesarios (opcional)
// A veces los correos tienen cientos de enlaces de "clic aquí" que ensucian el contexto.
// turndownService.addRule('remove-links', {
//   filter: ['a'],
//   replacement: (content) => content
// });

/**
 * Limpia HTML y lo convierte en Markdown optimizado para procesamiento de IA
 */
export function cleanHtmlForLLM(html: string): string {
  if (!html || typeof html !== 'string') return '';

  try {
    // 1. Pre-limpieza con DOMPurify
    // Eliminamos estilos, scripts y elementos visuales que no aportan semántica
    const cleanHtml = DOMPurify.sanitize(html, {
      FORBID_TAGS: ['style', 'script', 'img', 'svg', 'iframe', 'video', 'audio', 'head', 'meta'],
      STRIP_ALLOW_TAGS: true, // Elimina etiquetas prohibidas pero mantiene su contenido si es texto
    });

    // 2. Conversión a Markdown
    let markdown = turndownService.turndown(cleanHtml);

    // 3. Post-procesamiento de texto
    return markdown
      // Eliminar múltiples saltos de línea (máximo 2 seguidos) para ahorrar tokens
      .replace(/\n{3,}/g, '\n\n')
      // Eliminar espacios en blanco horizontales redundantes
      .replace(/[ \t]+/g, ' ')
      // Eliminar líneas que solo contienen espacios
      .split('\n')
      .map(line => line.trim())
      .join('\n')
      .trim();

  } catch (error) {
    console.error('Error cleaning HTML for LLM:', error);
    // Si falla, devolvemos un extracto limpio del texto plano para no perder el dato
    return html.replace(/<[^>]*>?/gm, '').substring(0, 5000);
  }
}