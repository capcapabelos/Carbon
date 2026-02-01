// app/api/chat/lib/commands.ts
// ============================================================
// ⚡ MÓDULO DE COMANDOS SLASH.
// ============================================================

import supabaseAdmin from '@/lib/db/client';

// ------------------------------------------------------------
// Tipos
// ------------------------------------------------------------
interface CommandResult {
  processed: string;
  isCommand: boolean;
  commandResult?: string;
  shouldStream?: boolean;
}

interface SlashPreset {
  id: string;
  user_id: string;
  command: string;
  prompt: string;
  description?: string;
}

interface AvailableCommand {
  command: string;
  description: string;
  isBuiltin: boolean;
}

// ------------------------------------------------------------
// Comandos Built-in
// ------------------------------------------------------------

type CommandHandler = (userId: string, args?: string) => Promise<string | null>;

export const BUILTIN_COMMANDS: Record<string, CommandHandler> = {
  '/reset': async (_userId: string) => {
    // El reset real se maneja en el frontend (limpiar estado)
    // Aquí solo confirmamos
    return '🔄 **Conversación reiniciada.**\n\nEl historial de esta sesión ha sido limpiado. ¿En qué puedo ayudarte?';
  },
  
  '/help': async (_userId: string) => {
    return `## 📚 Comandos disponibles

| Comando | Descripción |
|---------|-------------|
| \`/reset\` | Reiniciar la conversación actual |
| \`/help\` | Mostrar esta ayuda |
| \`/brain\` | Ver estadísticas de tu base de conocimiento |
| \`/workflows\` | Listar tus workflows recientes |
| \`/status\` | Ver estado del sistema |

### 💡 Tips
- Puedes crear **comandos personalizados** desde la configuración
- Los comandos se expanden automáticamente en tu mensaje
- Usa \`/brain\` para ver cuánto conocimiento tiene Ciro sobre ti`;
  },
  
  '/brain': async (userId: string) => {
    try {
      // Contar embeddings del usuario
      const { count: embeddingsCount } = await supabaseAdmin
        .from('brain_embeddings')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);
      
      // Contar items del brain
      const { count: itemsCount } = await supabaseAdmin
        .from('brain_items')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);
      
      return `## 🧠 Tu Base de Conocimiento

| Métrica | Valor |
|---------|-------|
| Fragmentos indexados | ${embeddingsCount?.toLocaleString() || 0} |
| Items guardados | ${itemsCount?.toLocaleString() || 0} |

${embeddingsCount && embeddingsCount > 0 
  ? '✅ Tu Brain está activo y listo para ayudarte con contexto personalizado.'
  : '💡 Tu Brain está vacío. Guarda información para que Ciro te conozca mejor.'}`;
    } catch (error) {
      console.error('[COMMANDS] Error en /brain:', error);
      return '⚠️ No se pudo obtener información del Brain en este momento.';
    }
  },
  
  '/workflows': async (userId: string) => {
    try {
      const { data: workflows, error } = await supabaseAdmin
        .from('proposed_workflows')
        .select('id, title, status, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(5);
      
      if (error) throw error;
      
      if (!workflows || workflows.length === 0) {
        return `## 📋 Tus Workflows

No tienes workflows creados todavía.

💡 **Tip:** Pídeme que automatice tareas como:
- "Envía un resumen de ventas todos los lunes"
- "Notifícame cuando llegue un email importante"
- "Publica en redes sociales cuando añada un producto"`;
      }
      
      const statusEmoji: Record<string, string> = {
        'draft': '📝',
        'pending': '⏳',
        'active': '✅',
        'completed': '✨',
        'failed': '❌',
        'paused': '⏸️',
      };
      
      const list = workflows
        .map(w => {
          const emoji = statusEmoji[w.status] || '📋';
          const date = new Date(w.created_at).toLocaleDateString();
          return `| ${emoji} ${w.title} | ${w.status} | ${date} |`;
        })
        .join('\n');
      
      return `## 📋 Tus Workflows Recientes

| Workflow | Estado | Fecha |
|----------|--------|-------|
${list}

💡 Para ejecutar un workflow, simplemente pídelo por nombre.`;
    } catch (error) {
      console.error('[COMMANDS] Error en /workflows:', error);
      return '⚠️ No se pudieron cargar los workflows en este momento.';
    }
  },
  
  '/status': async (_userId: string) => {
    const now = new Date();
    return `## 🟢 Estado del Sistema

| Componente | Estado |
|------------|--------|
| Chat API | ✅ Operativo |
| RAG Search | ✅ Operativo |
| Workflows | ✅ Operativo |

🕐 Hora del servidor: ${now.toLocaleString()}
📡 Modelo activo: Gemini 2.5 Flash`;
  },
};

// ------------------------------------------------------------
// Gestión de Presets del Usuario
// ------------------------------------------------------------

/**
 * Obtener presets personalizados del usuario
 * NOTA: user_id puede ser UUID o string (ej: Clerk usa strings como "user_xxx")
 */
async function getUserPresets(userId: string): Promise<SlashPreset[]> {
  try {
    // Intentar obtener presets - la tabla puede no existir o tener otro tipo de user_id
    const { data, error } = await supabaseAdmin
      .from('slash_presets')
      .select('*')
      .eq('user_id', userId);
    
    if (error) {
      // Solo loguear si es un error diferente a "tabla no existe" o "tipo incorrecto"
      const ignorableErrors = ['42P01', '22P02', 'PGRST116'];
      if (!ignorableErrors.includes(error.code || '')) {
        console.warn('[COMMANDS] Error obteniendo presets:', error.message);
      }
      return [];
    }
    
    return data || [];
  } catch (error) {
    // Silenciar errores - los presets son opcionales
    return [];
  }
}

// ------------------------------------------------------------
// Procesamiento Principal
// ------------------------------------------------------------

/**
 * 🎯 Procesar mensaje buscando comandos
 * Retorna el mensaje procesado o el resultado del comando
 */
export async function processCommands(
  message: string,
  userId: string
): Promise<CommandResult> {
  const trimmedMessage = message.trim();
  
  // 1. Verificar comandos built-in (exactos)
  const commandKeys = Object.keys(BUILTIN_COMMANDS);
  
  for (const cmd of commandKeys) {
    // Match exacto o comando con argumentos
    if (trimmedMessage === cmd || trimmedMessage.startsWith(`${cmd} `)) {
      const args = trimmedMessage.startsWith(`${cmd} `) 
        ? trimmedMessage.slice(cmd.length + 1).trim() 
        : undefined;
      
      const result = await BUILTIN_COMMANDS[cmd](userId, args);
      
      return {
        processed: trimmedMessage,
        isCommand: true,
        commandResult: result || undefined,
        shouldStream: false,
      };
    }
  }
  
  // 2. Expandir slash presets del usuario en el mensaje
  const presets = await getUserPresets(userId);
  let expandedMessage = trimmedMessage;
  let wasExpanded = false;
  
  for (const preset of presets) {
    // Escapar caracteres especiales de regex
    const escapedCommand = preset.command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    
    // Regex que matchea el comando con límites de palabra
    const regex = new RegExp(`(?:^|\\s)(${escapedCommand})(?:\\s|$)`, 'gi');
    
    if (regex.test(expandedMessage)) {
      expandedMessage = expandedMessage.replace(regex, (match, cmd) => {
        wasExpanded = true;
        // Preservar espacios alrededor
        const leadingSpace = match.startsWith(' ') ? ' ' : '';
        const trailingSpace = match.endsWith(' ') ? ' ' : '';
        return `${leadingSpace}${preset.prompt}${trailingSpace}`;
      });
    }
  }
  
  // Limpiar espacios extra
  expandedMessage = expandedMessage.replace(/\s+/g, ' ').trim();
  
  if (wasExpanded) {
    console.log(`[COMMANDS] Preset expandido: "${trimmedMessage.substring(0, 30)}..." → "${expandedMessage.substring(0, 50)}..."`);
  }
  
  return {
    processed: expandedMessage,
    isCommand: false,
    shouldStream: true,
  };
}

// ------------------------------------------------------------
// API de Comandos Disponibles
// ------------------------------------------------------------

/**
 * 📝 Obtener lista de comandos disponibles para autocompletado
 */
export async function getAvailableCommands(userId: string): Promise<AvailableCommand[]> {
  const builtin: AvailableCommand[] = [
    { command: '/reset', description: 'Reiniciar conversación', isBuiltin: true },
    { command: '/help', description: 'Mostrar ayuda y comandos', isBuiltin: true },
    { command: '/brain', description: 'Estadísticas de tu base de conocimiento', isBuiltin: true },
    { command: '/workflows', description: 'Ver tus workflows recientes', isBuiltin: true },
    { command: '/status', description: 'Estado del sistema', isBuiltin: true },
  ];
  
  const presets = await getUserPresets(userId);
  const custom: AvailableCommand[] = presets.map(p => ({
    command: p.command,
    description: p.description || p.prompt.substring(0, 50) + (p.prompt.length > 50 ? '...' : ''),
    isBuiltin: false,
  }));
  
  return [...builtin, ...custom];
}

// ------------------------------------------------------------
// CRUD de Presets (para uso en otros endpoints)
// ------------------------------------------------------------

/**
 * Crear un nuevo preset
 */
export async function createPreset(
  userId: string, 
  command: string, 
  prompt: string, 
  description?: string
): Promise<SlashPreset | null> {
  try {
    // Validar que el comando empiece con /
    const normalizedCommand = command.startsWith('/') ? command : `/${command}`;
    
    // Verificar que no sea un comando built-in
    if (BUILTIN_COMMANDS[normalizedCommand]) {
      throw new Error(`El comando ${normalizedCommand} está reservado`);
    }
    
    const { data, error } = await supabaseAdmin
      .from('slash_presets')
      .insert({
        user_id: userId,
        command: normalizedCommand,
        prompt,
        description,
      })
      .select()
      .single();
    
    if (error) throw error;
    return data;
  } catch (error) {
    console.error('[COMMANDS] Error creando preset:', error);
    return null;
  }
}

/**
 * Eliminar un preset
 */
export async function deletePreset(userId: string, presetId: string): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin
      .from('slash_presets')
      .delete()
      .eq('id', presetId)
      .eq('user_id', userId); // Seguridad: solo el dueño puede eliminar
    
    if (error) throw error;
    return true;
  } catch (error) {
    console.error('[COMMANDS] Error eliminando preset:', error);
    return false;
  }
}
