export function summarizeMessage(text: string): string {
  if (!text) return 'Mensaje vacío';
  const words = text.trim().split(' ');
  // Cambiado de 5 a 10 palabras para un resumen más largo
  if (words.length <= 10) return text; 
  return words.slice(0, 10).join(' ') + '...';
}