// lib/utils/fileProcessing.ts
import { Buffer } from 'buffer';

// Importa las librerías necesarias. Asegúrate de tenerlas instaladas:
// npm install pdf-parse mammoth
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

/**
 * Extrae texto de un buffer de archivo, preservando los saltos de línea y la estructura básica.
 * @param fileBuffer El buffer del archivo (PDF, DOCX, TXT).
 * @param mimetype El tipo MIME del archivo (ej. 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain').
 * @returns El contenido de texto extraído.
 */
export async function extractTextFromFileBuffer(fileBuffer: Buffer, mimetype: string): Promise<string> {
  let extractedText = '';

  switch (mimetype) {
    case 'application/pdf':
      try {
        const data = await pdfParse(fileBuffer);
        extractedText = data.text;
      } catch (error) {
        console.error('Error al extraer texto de PDF:', error);
        throw new Error('No se pudo extraer texto del PDF.');
      }
      break;
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': // .docx
      try {
        // mammoth.js es una buena opción para .docx. Usa rawText para preservar más estructura.
        const result = await mammoth.extractRawText({ buffer: fileBuffer });
        extractedText = result.value; // El contenido del texto
        // mammoth.js a menudo ya maneja los saltos de línea bastante bien.
        // Evita cualquier procesamiento adicional que aplane el texto aquí.
      } catch (error) {
        console.error('Error al extraer texto de DOCX:', error);
        throw new Error('No se pudo extraer texto del DOCX.');
      }
      break;
    case 'text/plain': // .txt
      extractedText = fileBuffer.toString('utf8');
      break;
    default:
      throw new Error(`Tipo de archivo no soportado para extracción de texto: ${mimetype}`);
  }

  // --- CONSOLE.LOG PARA VERIFICACIÓN DEL TEXTO CRUDO EXTRAÍDO ---
  console.log('\n--- TEXTO CRUDO EXTRAÍDO (ANTES DE CHUNKING) ---');
  console.log(extractedText.slice(0, 1000) + '...'); // Muestra los primeros 1000 caracteres para no saturar
  console.log('----------------------------------------------------');
  // --- FIN CONSOLE.LOG ---

  // Importante: No realices aquí una normalización agresiva de espacios o saltos de línea.
  // Deja que `splitIntoChunks` maneje eso inteligentemente.

  return extractedText;
}