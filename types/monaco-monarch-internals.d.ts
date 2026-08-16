// ⚠️ API INTERNA de `monaco-editor`, declarada a propósito y en un solo sitio.
//
// El compilador Monarch y su lexer no están en la superficie pública del paquete, así
// que no traen tipos. Sólo los usa `lib/governance/grant-sql-resaltado.test.ts`, para
// medir lo único que de verdad se pedía: que `SHOW ROLES` deje de pintarse como
// identificador y pase a pintarse como verbo.
//
// Declararlos aquí —y no con un `@ts-expect-error` en el test— hace visible que hay una
// dependencia de API interna: si un día rompe, el sitio donde mirar es éste.
declare module 'monaco-editor/esm/vs/basic-languages/sql/sql.js' {
  export const language: { keywords: string[]; ignoreCase?: boolean; [k: string]: unknown };
  export const conf: unknown;
}

declare module 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js' {
  export function compile(languageId: string, json: unknown): unknown;
}

declare module 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js' {
  export const MonarchTokenizer: new (...args: unknown[]) => {
    getInitialState(): unknown;
    tokenize(linea: string, hasEOL: boolean, estado: unknown): { tokens: Array<{ offset: number; type: string }> };
  };
}
