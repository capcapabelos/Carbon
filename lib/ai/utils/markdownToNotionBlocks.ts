// /lib/utils/markdownToNotionBlocks.ts

/**
 * Función auxiliar para convertir Markdown inline (negrita) en rich_text de Notion.
 * Esta es una versión simplificada; una implementación completa manejaría cursiva, código, etc.
 */
const createRichText = (text: string): any[] => {
    const richText: any[] = [];
    // Detectar Negritas simples: **texto**
    const boldRegex = /\*\*(.*?)\*\*/g;
    let lastIndex = 0;
    let match;

    while ((match = boldRegex.exec(text)) !== null) {
        // 1. Añadir el texto plano antes de la negrita
        if (match.index > lastIndex) {
            richText.push({
                type: 'text',
                text: { content: text.substring(lastIndex, match.index) },
            });
        }

        // 2. Añadir el texto en negrita
        richText.push({
            type: 'text',
            text: { content: match[1] },
            annotations: { bold: true }, // Aplica negrita
        });

        lastIndex = boldRegex.lastIndex;
    }

    // 3. Añadir el texto restante
    if (lastIndex < text.length) {
        richText.push({
            type: 'text',
            text: { content: text.substring(lastIndex) },
        });
    }

    return richText.filter(item => item.text.content.trim().length > 0);
};

/**
 * Convierte una única línea de texto (un elemento del array 'content' enviado por el ML)
 * en un array de objetos de bloque de Notion.
 * * @param markdownText El string de Markdown a convertir.
 * @returns Array de objetos de bloque de Notion.
 */
export const markdownToNotionBlocks = (markdownText: string): any[] => {
    if (!markdownText || markdownText.trim() === '') return [];

    const trimmedText = markdownText.trim();
    let content;

    // 1. Encabezados (H1, H2, H3)
    if (trimmedText.startsWith('### ')) {
        content = trimmedText.substring(4);
        return [{
            object: 'block',
            type: 'heading_3',
            heading_3: { rich_text: createRichText(content) },
        }];
    }
    if (trimmedText.startsWith('## ')) {
        content = trimmedText.substring(3);
        return [{
            object: 'block',
            type: 'heading_2',
            heading_2: { rich_text: createRichText(content) },
        }];
    }
    if (trimmedText.startsWith('# ')) {
        content = trimmedText.substring(2);
        return [{
            object: 'block',
            type: 'heading_1',
            heading_1: { rich_text: createRichText(content) },
        }];
    }
    
    // 2. Listas Ordenadas (Numbered List)
    const numberedListMatch = trimmedText.match(/^(\d+\.\s)(.*)/);
    if (numberedListMatch) {
        content = numberedListMatch[2];
        return [{
            object: 'block',
            type: 'numbered_list_item',
            numbered_list_item: { rich_text: createRichText(content) },
        }];
    }

    // 3. Listas con Viñetas (Bulleted List)
    if (trimmedText.startsWith('* ') || trimmedText.startsWith('- ')) {
        content = trimmedText.substring(2);
        return [{
            object: 'block',
            type: 'bulleted_list_item',
            bulleted_list_item: { rich_text: createRichText(content) },
        }];
    }

    // 4. Párrafo por Defecto
    return [{
        object: 'block',
        type: 'paragraph',
        paragraph: { 
            rich_text: createRichText(trimmedText),
        },
    }];
};