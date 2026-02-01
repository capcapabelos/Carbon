// app/api/chat/lib/files.ts
// ============================================================
// 📎 MÓDULO DE ARCHIVOS - Extracción de texto de adjuntos.
// ============================================================

import * as XLSX from 'xlsx';
import pdf from 'pdf-parse';
import mammoth from 'mammoth';
import { Buffer } from 'buffer';
import type { FileAttachment } from './types';
import { MAX_CONTEXT_CHARS } from './types';

// ------------------------------------------------------------
// Decodificación Base64
// ------------------------------------------------------------

/**
 * Decodificar base64 a Buffer
 * Maneja tanto formato puro como data URLs
 */
function decodeBase64(base64: string): Buffer {
  // Si tiene prefijo data:..., extraer solo la parte base64
  const parts = base64.split(';base64,');
  const encoded = parts.length > 1 ? parts[1] : base64;
  return Buffer.from(encoded, 'base64');
}

// ------------------------------------------------------------
// Extractores por Tipo de Archivo
// ------------------------------------------------------------

/**
 * 📄 Extraer texto de PDF
 */
async function extractFromPdf(base64: string): Promise<string> {
  try {
    const data = decodeBase64(base64);
    const pdfData = await pdf(data);
    return pdfData.text.trim();
  } catch (error) {
    console.error('❌ [FILES] Error extrayendo PDF:', error);
    return '';
  }
}

/**
 * 📝 Extraer texto de DOCX
 */
async function extractFromDocx(base64: string): Promise<string> {
  try {
    const data = decodeBase64(base64);
    const result = await mammoth.extractRawText({ buffer: data });
    return result.value.trim();
  } catch (error) {
    console.error('❌ [FILES] Error extrayendo DOCX:', error);
    return '';
  }
}

/**
 * 📊 Extraer texto de Excel (XLSX/XLS/CSV)
 */
async function extractFromXlsx(base64: string): Promise<string> {
  try {
    const data = decodeBase64(base64);
    const workbook = XLSX.read(data, { type: 'buffer' });
    let textContent = '';

    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(worksheet, { FS: '\t' });

      if (csv.trim().length > 0) {
        textContent += `\n\n--- HOJA: ${sheetName} ---\n`;
        textContent += csv;
        textContent += '\n--- FIN HOJA ---\n';
      }
    }
    return textContent.trim();
  } catch (error) {
    console.error('❌ [FILES] Error extrayendo XLSX:', error);
    return '';
  }
}

/**
 * 📃 Extraer texto de archivo de texto plano
 */
function extractFromText(base64: string): string {
  try {
    return decodeBase64(base64).toString('utf8').trim();
  } catch (error) {
    console.error('❌ [FILES] Error extrayendo texto:', error);
    return '';
  }
}

// ------------------------------------------------------------
// Clasificación de Archivos
// ------------------------------------------------------------

type FileCategory = 'pdf' | 'word' | 'excel' | 'text' | 'image' | 'unknown';

/**
 * Determinar el tipo de archivo por MIME type y extensión
 */
function getFileCategory(mimeType: string, fileName: string = ''): FileCategory {
  const type = mimeType.toLowerCase();
  const extension = fileName.split('.').pop()?.toLowerCase() || '';
  
  // PDF
  if (type.includes('pdf') || extension === 'pdf') return 'pdf';
  
  // Word
  if (type.includes('wordprocessingml') || type.includes('msword') || 
      extension === 'docx' || extension === 'doc') return 'word';
  
  // Excel/Spreadsheet
  if (type.includes('spreadsheet') || type.includes('excel') || 
      type.includes('sheet') || type.includes('csv') ||
      ['xlsx', 'xls', 'csv', 'tsv'].includes(extension)) return 'excel';
  
  // Texto plano
  if (type.includes('text/') || type.includes('json') ||
      ['txt', 'md', 'json', 'xml', 'html', 'css', 'js', 'ts', 'py'].includes(extension)) return 'text';
  
  // Imágenes
  if (type.includes('image/') || 
      ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'].includes(extension)) return 'image';
  
  return 'unknown';
}

// ------------------------------------------------------------
// Procesamiento Principal
// ------------------------------------------------------------

interface ProcessedAttachments {
  extractedText: string;
  imageFiles: FileAttachment[];
  summary: string;
  processedCount: number;
  errorCount: number;
}

/**
 * 📎 Procesar archivos adjuntos y extraer texto
 */
export async function processAttachments(files: FileAttachment[]): Promise<ProcessedAttachments> {
  if (!files || files.length === 0) {
    return { 
      extractedText: '', 
      imageFiles: [], 
      summary: '',
      processedCount: 0,
      errorCount: 0,
    };
  }

  let extractedText = '';
  const imageFiles: FileAttachment[] = [];
  const processedFiles: string[] = [];
  let errorCount = 0;

  for (const file of files) {
    const category = getFileCategory(file.type, file.name);
    let text = '';

    try {
      switch (category) {
        case 'pdf':
          text = await extractFromPdf(file.base64);
          break;
        case 'word':
          text = await extractFromDocx(file.base64);
          break;
        case 'excel':
          text = await extractFromXlsx(file.base64);
          break;
        case 'text':
          text = extractFromText(file.base64);
          break;
        case 'image':
          imageFiles.push(file);
          processedFiles.push(`📷 ${file.name}`);
          continue;
        default:
          console.warn(`⚠️ [FILES] Tipo no soportado: ${file.type} (${file.name})`);
          errorCount++;
          continue;
      }

      if (text.length > 0) {
        // Truncar si excede el límite
        const truncatedText = text.substring(0, MAX_CONTEXT_CHARS);
        const wasTruncated = text.length > MAX_CONTEXT_CHARS;
        
        extractedText += `\n--- [DOCUMENTO: ${file.name}] ---\n`;
        extractedText += truncatedText;
        if (wasTruncated) {
          const omitted = text.length - MAX_CONTEXT_CHARS;
          extractedText += `\n[... documento truncado, ${omitted.toLocaleString()} caracteres omitidos ...]`;
        }
        extractedText += '\n--- FIN DOCUMENTO ---\n';
        
        const icon = category === 'pdf' ? '📄' : category === 'word' ? '📝' : category === 'excel' ? '📊' : '📃';
        processedFiles.push(`${icon} ${file.name}`);
      } else {
        console.warn(`⚠️ [FILES] No se pudo extraer texto de: ${file.name}`);
        errorCount++;
      }
    } catch (error) {
      console.error(`❌ [FILES] Error procesando ${file.name}:`, error);
      errorCount++;
    }
  }

  // Generar resumen de archivos procesados
  const summary = processedFiles.length > 0
    ? `**Archivos procesados:** ${processedFiles.join(', ')}`
    : '';

  console.log(`✅ [FILES] ${processedFiles.length} archivos procesados, ${imageFiles.length} imágenes, ${errorCount} errores`);

  return {
    extractedText: extractedText.trim(),
    imageFiles,
    summary,
    processedCount: processedFiles.length,
    errorCount,
  };
}

// ------------------------------------------------------------
// Preparación para Gemini (Multimodal)
// ------------------------------------------------------------

/**
 * 🖼️ Preparar imágenes para Gemini (formato multimodal)
 */
export function prepareImagesForGemini(images: FileAttachment[]): Array<{
  inlineData: { data: string; mimeType: string };
}> {
  return images.map(img => {
    // Limpiar el base64 si tiene prefijo data:
    const base64Data = img.base64.includes(',') 
      ? img.base64.split(',')[1] 
      : img.base64;
    
    // Normalizar MIME type
    let mimeType = img.type;
    if (!mimeType.startsWith('image/')) {
      // Inferir de la extensión
      const ext = img.name.split('.').pop()?.toLowerCase();
      const mimeMap: Record<string, string> = {
        'jpg': 'image/jpeg',
        'jpeg': 'image/jpeg',
        'png': 'image/png',
        'gif': 'image/gif',
        'webp': 'image/webp',
        'svg': 'image/svg+xml',
      };
      mimeType = mimeMap[ext || ''] || 'image/png';
    }
    
    return {
      inlineData: {
        data: base64Data,
        mimeType,
      },
    };
  });
}

// ------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------

/**
 * 📏 Estimar tamaño del contexto de archivos en tokens
 */
export function estimateFileTokens(extractedText: string): number {
  return Math.ceil(extractedText.length / 4);
}

/**
 * 🔍 Verificar si un archivo es soportado
 */
export function isFileSupported(mimeType: string, fileName: string = ''): boolean {
  const category = getFileCategory(mimeType, fileName);
  return category !== 'unknown';
}

/**
 * 📋 Obtener tipos de archivo soportados
 */
export function getSupportedFileTypes(): string[] {
  return [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
    'text/plain',
    'text/markdown',
    'application/json',
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
  ];
}
