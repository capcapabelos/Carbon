// lib/pages/export/pdfFonts.ts
//
// Server-side pdfmake printer. pdfmake's node API (PdfPrinter) needs font
// descriptors; we feed Roboto from the bundled vfs (base64 → Buffer) and map
// monospace to the built-in standard Courier (no ttf needed). The printer is
// stateless across documents, so we memoise it.

let printer: any = null;

export function getPdfPrinter(): any {
  if (printer) return printer;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const PdfPrinter = require('pdfmake');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const vfsMod = require('pdfmake/build/vfs_fonts');
  const vfs = vfsMod.pdfMake?.vfs || vfsMod.vfs || vfsMod;
  const fonts = {
    Roboto: {
      normal: Buffer.from(vfs['Roboto-Regular.ttf'], 'base64'),
      bold: Buffer.from(vfs['Roboto-Medium.ttf'], 'base64'),
      italics: Buffer.from(vfs['Roboto-Italic.ttf'], 'base64'),
      bolditalics: Buffer.from(vfs['Roboto-MediumItalic.ttf'], 'base64'),
    },
    Courier: {
      normal: 'Courier',
      bold: 'Courier-Bold',
      italics: 'Courier-Oblique',
      bolditalics: 'Courier-BoldOblique',
    },
  };
  printer = new PdfPrinter(fonts);
  return printer;
}
