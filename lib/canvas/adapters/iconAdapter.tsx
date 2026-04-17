// lib/canvas/adapters/iconAdapter.tsx
// Adaptador de iconos de n8n a React.ReactNode

import React from 'react';
import {
  Zap,
  Mail,
  MessageSquare,
  Database,
  Globe,
  FileText,
  Calendar,
  Users,
  CreditCard,
  Github,
  Slack,
  Send,
  Phone,
  Video,
  BarChart,
  Settings,
  Code,
  Clock,
  Filter,
  GitBranch,
  Play,
  Pause,
  RefreshCw,
  Upload,
  Download,
  Search,
  Edit,
  Trash,
  Plus,
  Check,
  X,
  AlertCircle,
  Info,
  HelpCircle,
  ExternalLink,
  Link,
  Webhook,
  type LucideIcon,
} from 'lucide-react';
type Icon = string | { src: string } | { light?: string; dark?: string };
type Themed<T> = T | { light: T; dark: T };
type ThemeIconColor = string;

// ============================================================================
// TYPES
// ============================================================================

export interface IconAdapterOptions {
  /** Tamaño del icono en pixels */
  size?: number;
  /** Clase CSS adicional */
  className?: string;
  /** Color del icono (override) */
  color?: string;
  /** Tema actual (para iconos themed) */
  theme?: 'light' | 'dark';
}

export interface ParsedIcon {
  type: 'file' | 'fontawesome' | 'node' | 'emoji' | 'svg-import' | 'unknown';
  value: string;
  /** Para SVG importados, el objeto original */
  srcObject?: { src: string };
  color?: ThemeIconColor;
}

// ============================================================================
// ICON MAPPINGS
// ============================================================================

/**
 * Mapeo de iconos FontAwesome a Lucide
 * n8n usa FontAwesome, nosotros usamos Lucide
 */
const faToLucideMap: Record<string, LucideIcon> = {
  // Acciones
  'fa:play': Play,
  'fa:pause': Pause,
  'fa:refresh': RefreshCw,
  'fa:sync': RefreshCw,
  'fa:upload': Upload,
  'fa:download': Download,
  'fa:search': Search,
  'fa:edit': Edit,
  'fa:pen': Edit,
  'fa:pencil': Edit,
  'fa:trash': Trash,
  'fa:plus': Plus,
  'fa:check': Check,
  'fa:times': X,
  'fa:close': X,
  
  // Comunicación
  'fa:envelope': Mail,
  'fa:email': Mail,
  'fa:comment': MessageSquare,
  'fa:comments': MessageSquare,
  'fa:phone': Phone,
  'fa:video': Video,
  'fa:send': Send,
  'fa:paper-plane': Send,
  
  // Data
  'fa:database': Database,
  'fa:table': Database,
  'fa:file': FileText,
  'fa:file-text': FileText,
  'fa:file-alt': FileText,
  'fa:chart-bar': BarChart,
  'fa:chart-line': BarChart,
  
  // Web
  'fa:globe': Globe,
  'fa:link': Link,
  'fa:external-link': ExternalLink,
  'fa:code': Code,
  'fa:terminal': Code,
  
  // Triggers/Flow
  'fa:bolt': Zap,
  'fa:lightning': Zap,
  'fa:clock': Clock,
  'fa:calendar': Calendar,
  'fa:filter': Filter,
  'fa:code-branch': GitBranch,
  'fa:random': GitBranch,
  
  // Social/Apps
  'fa:slack': Slack,
  'fa:github': Github,
  'fa:users': Users,
  'fa:user': Users,
  
  // Otros
  'fa:credit-card': CreditCard,
  'fa:cog': Settings,
  'fa:cogs': Settings,
  'fa:gear': Settings,
  'fa:info': Info,
  'fa:info-circle': Info,
  'fa:question': HelpCircle,
  'fa:question-circle': HelpCircle,
  'fa:exclamation': AlertCircle,
  'fa:exclamation-circle': AlertCircle,
  'fa:warning': AlertCircle,
  'fa:at': Mail,
};

/**
 * Mapeo de nombres de nodos conocidos a iconos Lucide
 */
const nodeNameToIconMap: Record<string, LucideIcon> = {
  // Triggers
  'n8n-nodes-base.webhook': Webhook,
  'n8n-nodes-base.scheduleTrigger': Clock,
  'n8n-nodes-base.manualTrigger': Play,
  'n8n-nodes-base.errorTrigger': AlertCircle,
  
  // Communication
  'n8n-nodes-base.slack': Slack,
  'n8n-nodes-base.gmail': Mail,
  'n8n-nodes-base.telegram': Send,
  'n8n-nodes-base.discord': MessageSquare,
  
  // Data
  'n8n-nodes-base.postgres': Database,
  'n8n-nodes-base.mysql': Database,
  'n8n-nodes-base.mongodb': Database,
  'n8n-nodes-base.redis': Database,
  
  // Code/Transform
  'n8n-nodes-base.code': Code,
  'n8n-nodes-base.set': Edit,
  'n8n-nodes-base.function': Code,
  'n8n-nodes-base.filter': Filter,
  'n8n-nodes-base.switch': GitBranch,
  'n8n-nodes-base.merge': GitBranch,
  'n8n-nodes-base.if': GitBranch,
  
  // HTTP
  'n8n-nodes-base.httpRequest': Globe,
  'n8n-nodes-base.respondToWebhook': Send,
  
  // Files
  'n8n-nodes-base.readWriteFile': FileText,
  'n8n-nodes-base.spreadsheetFile': FileText,
  
  // Other
  'n8n-nodes-base.github': Github,
  'n8n-nodes-base.stripe': CreditCard,
};

/**
 * Mapeo de colores de tema a valores CSS
 */
const themeColorMap: Record<ThemeIconColor, string> = {
  gray: '#6b7280',
  black: '#1f2937',
  blue: '#3b82f6',
  'light-blue': '#60a5fa',
  'dark-blue': '#1d4ed8',
  orange: '#f97316',
  'orange-red': '#ea580c',
  'pink-red': '#ec4899',
  red: '#ef4444',
  'light-green': '#4ade80',
  green: '#22c55e',
  'dark-green': '#15803d',
  azure: '#0ea5e9',
  purple: '#a855f7',
  crimson: '#dc2626',
};

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Parsea un string de icono de n8n
 * 🔥 ACTUALIZADO: Maneja SVG importados como objetos { src: '...' }
 */
export function parseIconString(icon: Icon | undefined): ParsedIcon {
  if (!icon) {
    return { type: 'unknown', value: '' };
  }

  // 🔥 SVG importado de Next.js: { src: '/_next/static/media/xxx.svg' }
  if (typeof icon === 'object' && icon !== null) {
    // Verificar si es un objeto con propiedad 'src' (SVG importado)
    if ('src' in icon && typeof (icon as { src?: string }).src === 'string') {
      const srcIcon = icon as { src: string };
      return {
        type: 'svg-import',
        value: srcIcon.src,
        srcObject: srcIcon,
      };
    }
    
    // Si es un objeto themed, extraer el valor según el tema
    if ('light' in icon || 'dark' in icon) {
      const themedIcon = icon as { light?: string; dark?: string };
      const value = themedIcon.light || themedIcon.dark || '';
      return parseIconString(value as Icon);
    }
    
    // Otro tipo de objeto desconocido
    return { type: 'unknown', value: '' };
  }

  // A partir de aquí, icon debe ser un string
  if (typeof icon !== 'string') {
    return { type: 'unknown', value: '' };
  }

  const iconStr = icon;

  // FontAwesome: fa:icon-name
  if (iconStr.startsWith('fa:')) {
    return {
      type: 'fontawesome',
      value: iconStr,
    };
  }

  // File icon: file:filename.svg o file:filename.png
  if (iconStr.startsWith('file:')) {
    return {
      type: 'file',
      value: iconStr.substring(5), // Quitar 'file:'
    };
  }

  // Node reference: node:package.nodeName
  if (iconStr.startsWith('node:')) {
    return {
      type: 'node',
      value: iconStr.substring(5), // Quitar 'node:'
    };
  }

  // Emoji (detectar si es un emoji)
  const emojiRegex = /^[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]/u;
  if (emojiRegex.test(iconStr)) {
    return {
      type: 'emoji',
      value: iconStr,
    };
  }

  return {
    type: 'unknown',
    value: iconStr,
  };
}

/**
 * Obtiene el color CSS de un ThemeIconColor
 */
export function getIconColor(color: ThemeIconColor | undefined): string | undefined {
  if (!color) return undefined;
  return themeColorMap[color];
}

/**
 * Resuelve un valor themed según el tema actual
 */
export function resolveThemedValue<T>(value: Themed<T> | T, theme: 'light' | 'dark' = 'light'): T {
  if (typeof value === 'object' && value !== null && ('light' in value || 'dark' in value)) {
    const themed = value as { light?: T; dark?: T };
    return (theme === 'dark' ? themed.dark : themed.light) ?? themed.light ?? themed.dark!;
  }
  return value as T;
}

// ============================================================================
// MAIN ADAPTER FUNCTION
// ============================================================================

/**
 * Convierte un icono de n8n a un React.ReactNode
 * 
 * @param icon - Icono en formato n8n (file:x.svg, fa:icon, etc.) o SVG importado
 * @param nodeName - Nombre del nodo (fallback para buscar icono)
 * @param iconColor - Color del icono de n8n
 * @param options - Opciones adicionales
 * @returns React.ReactNode con el icono
 * 
 * @example
 * // FontAwesome
 * adaptIcon('fa:envelope') // → <Mail size={16} />
 * 
 * // File icon
 * adaptIcon('file:slack.svg') // → <img src="/icons/slack.svg" />
 * 
 * // SVG importado de Next.js
 * adaptIcon({ src: '/_next/static/media/discord.abc.svg' }) // → <img src="..." />
 * 
 * // Por nombre de nodo
 * adaptIcon(undefined, 'n8n-nodes-base.slack') // → <Slack size={16} />
 */
export function adaptIcon(
  icon: Icon | undefined,
  nodeName?: string,
  iconColor?: ThemeIconColor,
  options: IconAdapterOptions = {}
): React.ReactNode {
  const { size = 16, className = '', color, theme = 'light' } = options;
  
  const iconStyle: React.CSSProperties = {
    color: color || getIconColor(iconColor),
  };

  const parsed = parseIconString(icon);

  // 🔥 1. SVG importado de Next.js (objeto con src)
  if (parsed.type === 'svg-import' && parsed.srcObject) {
    return (
      <img
        src={parsed.srcObject.src}
        alt=""
        width={size}
        height={size}
        className={className}
        style={{ objectFit: 'contain' }}
      />
    );
  }

  // 2. Intentar FontAwesome → Lucide
  if (parsed.type === 'fontawesome') {
    const LucideIcon = faToLucideMap[parsed.value];
    if (LucideIcon) {
      return <LucideIcon size={size} className={className} style={iconStyle} />;
    }
  }

  // 3. Si es emoji, devolverlo directamente
  if (parsed.type === 'emoji') {
    return (
      <span 
        className={className} 
        style={{ fontSize: size, lineHeight: 1 }}
        role="img"
        aria-label="node icon"
      >
        {parsed.value}
      </span>
    );
  }

  // 4. Si es file icon, crear una imagen
  if (parsed.type === 'file') {
    // En producción, estos iconos estarían en /icons/n8n/ o similar
    const iconPath = `/icons/n8n/${parsed.value}`;
    return (
      <img
        src={iconPath}
        alt=""
        width={size}
        height={size}
        className={className}
        style={{ objectFit: 'contain' }}
        onError={(e) => {
          // Fallback a icono por defecto si la imagen falla
          (e.target as HTMLImageElement).style.display = 'none';
        }}
      />
    );
  }

  // 5. Intentar por nombre de nodo
  if (nodeName) {
    const LucideIcon = nodeNameToIconMap[nodeName];
    if (LucideIcon) {
      return <LucideIcon size={size} className={className} style={iconStyle} />;
    }
  }

  // 6. Fallback: Zap (icono genérico de n8n)
  return <Zap size={size} className={className} style={iconStyle} />;
}

/**
 * Versión simplificada que devuelve solo el componente Lucide si existe
 */
export function getIconComponent(
  icon: Icon | undefined,
  nodeName?: string
): LucideIcon | null {
  const parsed = parseIconString(icon);

  if (parsed.type === 'fontawesome') {
    return faToLucideMap[parsed.value] || null;
  }

  if (nodeName) {
    return nodeNameToIconMap[nodeName] || null;
  }

  return null;
}

/**
 * Obtiene la URL de un icono de archivo
 */
export function getIconUrl(
  icon: Icon | undefined,
  packageName: string = 'n8n-nodes-base',
  basePath: string = '/icons'
): string | null {
  const parsed = parseIconString(icon);
  
  if (parsed.type === 'file') {
    return `${basePath}/${packageName}/${parsed.value}`;
  }
  
  // 🔥 SVG importado
  if (parsed.type === 'svg-import') {
    return parsed.value;
  }
  
  return null;
}

// ============================================================================
// EXPORTS
// ============================================================================

export { faToLucideMap, nodeNameToIconMap, themeColorMap };
