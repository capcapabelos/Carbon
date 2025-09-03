// lib/brain/splitIntoChunks.ts

// Función de estimación de tokens (sigue siendo una aproximación: 1 token ~ 4 caracteres)
const estimateTokens = (str: string) => Math.ceil(str.length / 4);

// Definición de separadores en orden de preferencia (de más grande a más pequeño semánticamente).
const separators = ["\n\n", "\n", " ", ""]; // Párrafos, líneas, palabras, caracteres individuales

/**
 * Divide el texto en chunks inteligentes usando una estrategia recursiva de caracteres,
 * con una opción para forzar granularidad fina en chunks más pequeños pero estructurados.
 * @param text El texto completo a dividir.
 * @param maxTokens El número máximo de tokens deseado por chunk para la división principal.
 * @param overlapTokens El número de tokens que se solaparán entre chunks adyacentes.
 * @param fineGrainedMaxTokens El número máximo de tokens para una segunda pasada de división en chunks ya "pequeños".
 * @param fineGrainedOverlapTokens El overlap para la división fina.
 * @returns Un array de strings, donde cada string es un chunk.
 */
export function splitIntoChunks(
    text: string,
    maxTokens = 250, // DEFAULT: Para documentos largos
    overlapTokens = 50, // DEFAULT: Para solapamiento en documentos largos
    fineGrainedMaxTokens = 75, // NUEVO DEFAULT: Para chunks que no llegan a maxTokens pero tienen estructura (ej. CV)
    fineGrainedOverlapTokens = 10 // NUEVO DEFAULT: Solapamiento para chunks finos
): string[] {
    const normalize = (str: string) =>
        str
            .replace(/\r\n|\r|\n/g, '\n')
            .trim();

    const allChunks: string[] = [];

    // ⭐ MEJORA 1: Lógica de división principal consolidada
    function recursiveSplit(textToSplit: string, separatorIndex: number, currentMaxTokens: number, currentOverlapTokens: number) {
        // Caso base: si el texto es vacío o ya cabe en el chunk
        if (textToSplit.length === 0 || estimateTokens(textToSplit) <= currentMaxTokens) {
            if (textToSplit.length > 0) {
                 // ⭐ MEJORA 2: Implementar la lógica de granularidad fina en la misma función
                // Si el chunk es más grande que el límite fino Y tiene estructura,
                // se procesa con los parámetros finos para dividirlo aún más.
                if (estimateTokens(textToSplit) > fineGrainedMaxTokens && textToSplit.includes('\n') && currentMaxTokens > fineGrainedMaxTokens) {
                    console.log(`⚙️ Fragmento principal (tokens: ${estimateTokens(textToSplit)}) necesita división fina. Re-procesando...`);
                    recursiveSplit(textToSplit, 0, fineGrainedMaxTokens, fineGrainedOverlapTokens);
                } else {
                    allChunks.push(textToSplit);
                }
            }
            return;
        }

        // Caso base de emergencia: si no hay más separadores, forzar división por caracteres
        if (separatorIndex >= separators.length) {
            forceCharacterSplit(textToSplit, currentMaxTokens, currentOverlapTokens, allChunks);
            return;
        }

        const separator = separators[separatorIndex];
        const parts = textToSplit.split(separator);
        let currentAccumulatedText: string = "";

        for (const part of parts) {
            const potentialContent = currentAccumulatedText.length === 0 ? part : currentAccumulatedText + separator + part;

            if (estimateTokens(potentialContent) > currentMaxTokens) {
                if (currentAccumulatedText.length > 0) {
                    recursiveSplit(currentAccumulatedText, separatorIndex + 1, currentMaxTokens, currentOverlapTokens);
                }
                currentAccumulatedText = part;
            } else {
                currentAccumulatedText = potentialContent;
            }
        }

        if (currentAccumulatedText.length > 0) {
            recursiveSplit(currentAccumulatedText, separatorIndex + 1, currentMaxTokens, currentOverlapTokens);
        }
    }

    // ⭐ FUNCIÓN AUXILIAR REFACTORIZADA para la división de emergencia por caracteres
    function forceCharacterSplit(text: string, maxTokens: number, overlapTokens: number, outputChunks: string[]) {
        const tokenLength = estimateTokens(text);
        if (tokenLength <= maxTokens) {
            outputChunks.push(text);
            return;
        }

        let currentStartIndex = 0;
        let currentEndIndex = 0;
        let currentChunkText = '';

        while (currentStartIndex < text.length) {
            currentChunkText = '';
            currentEndIndex = currentStartIndex;

            while (currentEndIndex < text.length && estimateTokens(currentChunkText + text[currentEndIndex]) <= maxTokens) {
                currentChunkText += text[currentEndIndex];
                currentEndIndex++;
            }

            if (currentChunkText.length === 0) {
                // Previene bucle infinito si un solo carácter excede el tamaño del chunk
                currentChunkText = text.substring(currentStartIndex, currentStartIndex + 1);
                currentEndIndex = currentStartIndex + 1;
            }

            outputChunks.push(currentChunkText);

            // ⭐ MEJORA 3: Lógica más clara para el solapamiento.
            currentStartIndex = currentEndIndex - (overlapTokens * 4);
            if (currentStartIndex < 0) {
                currentStartIndex = 0;
            }
        }
    }

    // Iniciar el proceso de división recursiva principal
    recursiveSplit(normalize(text), 0, maxTokens, overlapTokens);

    // Filtra cualquier chunk vacío que pueda haber quedado
    return allChunks.filter(chunk => chunk.trim().length > 0);
}