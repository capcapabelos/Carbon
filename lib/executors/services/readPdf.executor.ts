// lib/executors/services/readPdf.executor.ts
// ============================================================================
// ReadPDF Executor — extracts text content from PDF binary data
// Uses 'pdf-parse' which is already in project dependencies (^1.1.1)
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

export const readPdfExecutor: ServiceExecutor = {
  name: 'Read PDF',

  supportedOperations: ['readPdf:extract'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      // pdf-parse is confirmed in package.json ^1.1.1
      const pdfParse = (await import('pdf-parse')).default;

      // Input: base64 string, Buffer, or binary data from previous node
      let pdfBuffer: Buffer;
      const inputData = parameters.binaryData || parameters.inputData || parameters.pdf;

      if (!inputData) {
        return { success: false, error: 'No PDF data provided. Pass binary data or base64 string.' };
      }

      if (Buffer.isBuffer(inputData)) {
        pdfBuffer = inputData;
      } else if (typeof inputData === 'string') {
        // Assume base64 encoded
        pdfBuffer = Buffer.from(inputData, 'base64');
      } else if (inputData instanceof Uint8Array) {
        pdfBuffer = Buffer.from(inputData);
      } else {
        return { success: false, error: 'Unsupported PDF data format. Expected Buffer or base64 string.' };
      }

      // Parse PDF options
      const maxPages: number = parameters.maxPages ?? 0; // 0 = all pages
      const options: Record<string, any> = {};
      if (maxPages > 0) options.max = maxPages;

      const pdfData = await pdfParse(pdfBuffer, options);

      const result: Record<string, any> = {
        text: pdfData.text,
        numpages: pdfData.numpages,
        numrender: pdfData.numrender,
        info: pdfData.info || {},
      };

      // Optional: split by page
      if (parameters.splitByPage) {
        // pdf-parse returns all text — split by form-feed character (\f)
        const pages = pdfData.text
          .split('\f')
          .map((page: string) => page.trim())
          .filter(Boolean);

        result.pages = pages;
        result.pageCount = pages.length;
      }

      // Optional: extract specific metadata fields
      if (parameters.includeMetadata && pdfData.info) {
        result.metadata = {
          title:    pdfData.info.Title    || null,
          author:   pdfData.info.Author   || null,
          subject:  pdfData.info.Subject  || null,
          creator:  pdfData.info.Creator  || null,
          producer: pdfData.info.Producer || null,
          created:  pdfData.info.CreationDate || null,
          modified: pdfData.info.ModDate  || null,
        };
      }

      return {
        success: true,
        data: result,
        meta: {
          pageCount: pdfData.numpages,
          textLength: pdfData.text.length,
          hasMetadata: !!pdfData.info,
        },
      };
    } catch (err: any) {
      return { success: false, error: `ReadPDF node error: ${err.message}` };
    }
  },
};
