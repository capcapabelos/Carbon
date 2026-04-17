// lib/canvas/types/svg.d.ts
// Declaración de tipos para importar SVG como módulos

declare module '*.svg' {
  const content: string;
  export default content;
}

declare module '*.svg?url' {
  const content: string;
  export default content;
}
