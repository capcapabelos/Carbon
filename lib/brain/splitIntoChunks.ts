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

    // Función recursiva principal
    function recursiveSplit(textToSplit: string, separatorIndex: number) {
        if (textToSplit.length === 0) {
            return;
        }

        // --- Lógica NUEVA para Granularidad Fina ---
        // Si el texto ya cabe dentro del límite de tokens principal (maxTokens),
        // pero es más grande que fineGrainedMaxTokens Y contiene saltos de línea (indicando estructura),
        // entonces intentamos una división más fina en este fragmento.
        if (estimateTokens(textToSplit) <= maxTokens) {
            if (
                estimateTokens(textToSplit) > fineGrainedMaxTokens && // Es más grande que el límite fino
                textToSplit.includes('\n') // Y tiene estructura (saltos de línea)
            ) {
                // Llamamos a una función auxiliar para dividir este fragmento de forma fina.
                // Usamos una copia de los separadores para que la división fina sea sobre el texto actual.
                splitFineGrained(textToSplit, fineGrainedMaxTokens, fineGrainedOverlapTokens, allChunks, separators);
            } else {
                // Si no necesita división fina, o ya es muy pequeño, lo añadimos directamente.
                allChunks.push(textToSplit);
            }
            return; // Termina la recursión para este fragmento
        }
        // --- Fin Lógica NUEVA ---

        // Si el texto es demasiado grande para el maxTokens principal y no es un caso base, continuamos dividiendo.
        if (separatorIndex >= separators.length) {
            forceCharacterSplit(textToSplit, maxTokens, overlapTokens, allChunks);
            return;
        }

        const separator = separators[separatorIndex];
        const parts = textToSplit.split(separator);

        let currentAccumulatedText: string = "";

        for (const part of parts) {
            const potentialContent = currentAccumulatedText.length === 0 ? part : currentAccumulatedText + separator + part;

            if (estimateTokens(potentialContent) > maxTokens) {
                if (currentAccumulatedText.length > 0) {
                    recursiveSplit(currentAccumulatedText, separatorIndex + 1);
                }
                currentAccumulatedText = part;
            } else {
                currentAccumulatedText = potentialContent;
            }
        }

        if (currentAccumulatedText.length > 0) {
            recursiveSplit(currentAccumulatedText, separatorIndex + 1);
        }
    }

    // --- NUEVA FUNCIÓN AUXILIAR para la división fina ---
    // Esta función es similar a recursiveSplit, pero opera con `fineGrainedMaxTokens`.
    // Se asegura de que, incluso si un fragmento principal es pequeño, se divida si tiene estructura.
    function splitFineGrained(text: string, fgMaxTokens: number, fgOverlapTokens: number, outputChunks: string[], baseSeparators: string[]) {
        // En este contexto, podemos simplificar los separadores para la división fina,
        // enfocándonos en líneas y palabras.
        const fgSeparators = ["\n", " ", ""]; // Líneas, palabras, caracteres

        // Adaptamos la lógica de recursiveSplit pero con los nuevos parámetros y output directo
        function _fgRecursiveSplit(textToSplit: string, currentSeparatorIndex: number) {
            if (textToSplit.length === 0) return;

            if (estimateTokens(textToSplit) <= fgMaxTokens) {
                outputChunks.push(textToSplit); // Añade directamente a allChunks
                return;
            }

            if (currentSeparatorIndex >= fgSeparators.length) {
                // Si no quedan separadores para la división fina, forzar por caracter para el resto
                forceCharacterSplit(textToSplit, fgMaxTokens, fgOverlapTokens, outputChunks);
                return;
            }

            const separator = fgSeparators[currentSeparatorIndex];
            const parts = textToSplit.split(separator);
            let currentAccumulatedFgText: string = "";

            for (const part of parts) {
                const potentialContent = currentAccumulatedFgText.length === 0 ? part : currentAccumulatedFgText + separator + part;
                if (estimateTokens(potentialContent) > fgMaxTokens) {
                    if (currentAccumulatedFgText.length > 0) {
                        _fgRecursiveSplit(currentAccumulatedFgText, currentSeparatorIndex + 1);
                    }
                    currentAccumulatedFgText = part;
                } else {
                    currentAccumulatedFgText = potentialContent;
                }
            }
            if (currentAccumulatedFgText.length > 0) {
                _fgRecursiveSplit(currentAccumulatedFgText, currentSeparatorIndex + 1);
            }
        }
        _fgRecursiveSplit(normalize(text), 0); // Iniciar la división fina
    }
    // --- FIN NUEVA FUNCIÓN AUXILIAR ---


    // Función auxiliar para forzar la división por caracteres (ya existente)
    function forceCharacterSplit(text: string, maxTokens: number, overlapTokens: number, outputChunks: string[]) {
        let currentStartIndex = 0;
        while (currentStartIndex < text.length) {
            let currentEndIndex = currentStartIndex;
            let currentChunkText = '';
            while (currentEndIndex < text.length && estimateTokens(currentChunkText + text[currentEndIndex]) <= maxTokens) {
                currentChunkText += text[currentEndIndex];
                currentEndIndex++;
            }
            if (currentChunkText.length === 0 && currentEndIndex < text.length) {
                currentChunkText = text[currentEndIndex];
                currentEndIndex++;
            }
            if (currentChunkText.length > 0) {
                outputChunks.push(currentChunkText);
            } else {
                break;
            }
            currentStartIndex = currentEndIndex - (overlapTokens * 4);
            if (currentStartIndex < 0) {
                currentStartIndex = 0;
            }
            if (currentStartIndex >= text.length && currentChunkText.length > 0) {
                break;
            }
        }
    }

    // Iniciar el proceso de división recursiva principal
    recursiveSplit(normalize(text), 0);

    // Filtra cualquier chunk vacío que pueda haber quedado
    return allChunks.filter(chunk => chunk.trim().length > 0);
}