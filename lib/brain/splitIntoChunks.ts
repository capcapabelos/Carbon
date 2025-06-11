// lib/brain/splitIntoChunks.ts

// Función de estimación de tokens (sigue siendo una aproximación: 1 token ~ 4 caracteres)
const estimateTokens = (str: string) => Math.ceil(str.length / 4);

// Definición de separadores en orden de preferencia (de más grande a más pequeño semánticamente).
// Esto es el corazón del Recursive Character Text Splitter.
const separators = ["\n\n", "\n", " ", ""]; // Párrafos, líneas, palabras, caracteres individuales

/**
 * Divide el texto en chunks inteligentes usando una estrategia recursiva de caracteres,
 * priorizando la coherencia semántica y el tamaño máximo de tokens.
 * @param text El texto completo a dividir.
 * @param maxTokens El número máximo de tokens deseado por chunk.
 * @param overlapTokens El número de tokens que se solaparán entre chunks adyacentes.
 * @returns Un array de strings, donde cada string es un chunk.
 */
export function splitIntoChunks(text: string, maxTokens = 250, overlapTokens = 50): string[] {
    // Normalización inicial del texto:
    // 1. Convierte todos los tipos de salto de línea a '\n'.
    // 2. Elimina espacios en blanco al inicio/final del texto completo.
    const normalize = (str: string) =>
        str
            .replace(/\r\n|\r|\n/g, '\n')
            .trim();

    const allChunks: string[] = []; // Array para almacenar todos los chunks generados

    // Función recursiva que realiza la división del texto.
    // `textToSplit`: el fragmento de texto actual que estamos procesando.
    // `separatorIndex`: el índice del separador en la lista `separators` que estamos intentando usar.
    function recursiveSplit(textToSplit: string, separatorIndex: number) {
        // Caso base 1: Si el fragmento de texto está vacío, no hay nada que dividir.
        if (textToSplit.length === 0) {
            return;
        }

        // Caso base 2: Si el fragmento de texto ya cabe dentro del `maxTokens` deseado,
        // es un chunk válido y lo añadimos directamente.
        if (estimateTokens(textToSplit) <= maxTokens) {
            allChunks.push(textToSplit);
            return;
        }

        // Caso base 3: Si hemos probado todos los separadores y el texto sigue siendo demasiado grande,
        // forzamos la división por caracteres. Aquí es donde se maneja el overlap para este caso extremo.
        if (separatorIndex >= separators.length) {
            forceCharacterSplit(textToSplit, maxTokens, overlapTokens, allChunks);
            return;
        }

        const separator = separators[separatorIndex];
        const parts = textToSplit.split(separator); // Dividimos el texto por el separador actual.

        let currentAccumulatedText: string = ""; // Acumulador para construir chunks.

        for (const part of parts) {
            // Construimos el contenido potencial del chunk si añadimos esta 'part'.
            // Si `currentAccumulatedText` está vacío, `part` es el inicio del chunk.
            const potentialContent = currentAccumulatedText.length === 0 ? part : currentAccumulatedText + separator + part;

            // Si añadir esta 'part' haría que el chunk potencial excediera el `maxTokens`:
            if (estimateTokens(potentialContent) > maxTokens) {
                // Primero, procesamos lo que ya teníamos acumulado (`currentAccumulatedText`).
                // Esto asegura que el chunk que ya teníamos se divida correctamente
                // (usando el siguiente separador en la recursión o dividiendo por caracteres).
                if (currentAccumulatedText.length > 0) {
                    recursiveSplit(currentAccumulatedText, separatorIndex + 1); // Pasamos al siguiente separador
                }
                // Luego, comenzamos un nuevo chunk con la 'part' actual.
                // Si esta 'part' es también muy grande, la siguiente llamada recursiva la manejará.
                currentAccumulatedText = part;
            } else {
                // Si la 'part' cabe, la añadimos al chunk en construcción.
                currentAccumulatedText = potentialContent;
            }
        }

        // Después del bucle, procesar cualquier texto que quede en 'currentAccumulatedText'.
        // Esto captura el último chunk o cualquier resto que no se haya añadido.
        if (currentAccumulatedText.length > 0) {
            recursiveSplit(currentAccumulatedText, separatorIndex + 1); // Pasamos al siguiente separador
        }
    }

    // Función auxiliar para forzar la división por caracteres cuando no hay otros separadores.
    // Añade los chunks resultantes directamente al array `outputChunks`.
    function forceCharacterSplit(text: string, maxTokens: number, overlapTokens: number, outputChunks: string[]) {
        let currentStartIndex = 0;

        while (currentStartIndex < text.length) {
            let currentEndIndex = currentStartIndex;
            let currentChunkText = '';

            // Construye el chunk caracter a caracter hasta alcanzar maxTokens o el final del texto.
            while (currentEndIndex < text.length && estimateTokens(currentChunkText + text[currentEndIndex]) <= maxTokens) {
                currentChunkText += text[currentEndIndex];
                currentEndIndex++;
            }

            // Manejo de casos límite:
            // Si no se pudo añadir ni un solo caracter (chunk inicial ya era muy grande o ya estamos al final),
            // toma al menos un caracter para avanzar y evitar bucles infinitos.
            if (currentChunkText.length === 0 && currentEndIndex < text.length) {
                currentChunkText = text[currentEndIndex];
                currentEndIndex++;
            }
            
            // Añade el chunk si no está vacío.
            if (currentChunkText.length > 0) {
                outputChunks.push(currentChunkText);
            } else {
                // Esto debería ocurrir solo si el texto de entrada es vacío o ya no queda nada.
                break;
            }

            // Calcula el próximo punto de inicio para el solapamiento.
            // Convertimos `overlapTokens` a una estimación de caracteres para el slice.
            currentStartIndex = currentEndIndex - (overlapTokens * 4); 
            if (currentStartIndex < 0) {
                currentStartIndex = 0; // Asegura que el índice no sea negativo.
            }

            // Si el índice de inicio se queda en el mismo lugar o ya hemos procesado todo el texto,
            // salimos para evitar bucles infinitos en casos de tokens muy pequeños y overlap grande.
            if (currentStartIndex >= text.length && currentChunkText.length > 0) {
                break;
            }
        }
    }

    // Iniciar el proceso de división recursiva con el texto normalizado y el primer separador (índice 0).
    recursiveSplit(normalize(text), 0);

    // Filtra cualquier chunk vacío que pueda haber quedado al final del procesamiento.
    return allChunks.filter(chunk => chunk.trim().length > 0);
}