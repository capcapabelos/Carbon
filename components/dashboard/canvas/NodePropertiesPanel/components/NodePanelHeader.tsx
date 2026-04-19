// components/dashboard/canvas/NodePropertiesPanel/components/NodePanelHeader.tsx
// Header del panel de propiedades
// v2.0: Soporte para diferentes tipos de icon (string, objeto, SVG importado)

'use client';

import React, { useState, useRef, useEffect } from 'react';
import { X, Zap, Bot, ExternalLink, Edit2, Check } from 'lucide-react';
import type { Node } from 'reactflow';
import type { INodeTypeDescription } from '@/lib/canvas/types/index';
import styles from './NodePanelHeader.module.css';
import { renderInSuiteIcon } from '@/lib/nodes/insuite/icons';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getServiceIconUrl } from '@/lib/nodes/service-utils';

// ============================================================================
// TYPES
// ============================================================================

interface NodePanelHeaderProps {
  node: Node;
  nodeDefinition: INodeTypeDescription | null;
  isTrigger: boolean;
  isAI: boolean;
  onClose: () => void;
  onRename: (name: string) => void;
  darkMode?: boolean;
}

// ============================================================================
// ICON HELPER
// ============================================================================

function renderNodeIcon(icon: any, nodeName: string, parameters?: Record<string, any>): React.ReactNode {
  // Action type nodes: use the action type's icon + color (from parameters)
  if (nodeName.startsWith('actiontype.')) {
    const atIcon = (parameters?.icon as string) || 'take-action';
    const atColor = (parameters?.color as string) || 'currentColor';
    const el = renderIconByName(atIcon, 20, atColor);
    if (el) return el;
  }

  // In-suite nodes: use BpIcon from workspace shell
  const inSuiteEl = renderInSuiteIcon(nodeName, 20);
  if (inSuiteEl) return inSuiteEl;

  // No icon provided
  if (!icon) {
    return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
  }
  
  // 🔥 Si es un objeto (SVG importado como módulo)
  if (typeof icon === 'object' && icon !== null) {
    // Next.js SVG import returns { src: string } or the component itself
    if (icon.src) {
      return (
        <img 
          src={icon.src} 
          alt={nodeName}
          className={styles.iconImage}
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = 'none';
          }}
        />
      );
    }
    // Si es un componente React (SVG as component)
    if (typeof icon === 'function' || icon.$$typeof) {
      const IconComponent = icon;
      return <IconComponent className={styles.iconImage} />;
    }
    // Fallback para objetos desconocidos
    return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
  }
  
  // 🔥 Si es string
  if (typeof icon === 'string') {
    // URL o path
    if (icon.startsWith('/') || icon.startsWith('http') || icon.startsWith('data:')) {
      return (
        <img
          src={icon}
          alt={nodeName}
          className={styles.iconImage}
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = 'none';
          }}
        />
      );
    }

    // n8n file reference ('file:xxx.svg') — resolve via centralized SERVICE_ICON_MAP
    // so the panel stays consistent with NodePalette and N8nNodeRenderer.
    if (icon.startsWith('file:')) {
      const resolved = getServiceIconUrl(nodeName);
      if (resolved) {
        return (
          <img
            src={resolved}
            alt={nodeName}
            className={styles.iconImage}
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = 'none';
            }}
          />
        );
      }
      return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
    }

    // Font Awesome reference
    if (icon.startsWith('fa:')) {
      return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
    }
    
    // Emoji (1-2 characters)
    if (icon.length <= 2) {
      return <span className={styles.iconEmoji}>{icon}</span>;
    }
    
    // SVG inline or other string
    if (icon.startsWith('<svg') || icon.startsWith('<?xml')) {
      return (
        <span 
          className={styles.iconSvg}
          dangerouslySetInnerHTML={{ __html: icon }}
        />
      );
    }
    
    // Default: use first character
    return <span className={styles.iconFallback}>{icon.charAt(0).toUpperCase()}</span>;
  }
  
  // Fallback for any other type
  return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function NodePanelHeader({
  node,
  nodeDefinition,
  isTrigger,
  isAI,
  onClose,
  onRename,
  darkMode = false,
}: NodePanelHeaderProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(node.data?.label || '');
  const inputRef = useRef<HTMLInputElement>(null);
  
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);
  
  const handleStartEdit = () => {
    setEditValue(node.data?.label || '');
    setIsEditing(true);
  };
  
  const handleSave = () => {
    if (editValue.trim()) {
      onRename(editValue.trim());
    }
    setIsEditing(false);
  };
  
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSave();
    } else if (e.key === 'Escape') {
      setIsEditing(false);
    }
  };
  
  const docsUrl = nodeDefinition?.documentationUrl;
  
  return (
    <header className={`${styles.header} ${darkMode ? styles.dark : ''}`}>
      {/* Icon */}
      <div className={styles.icon}>
        {renderNodeIcon(nodeDefinition?.icon, node.data?.nodeName || 'Node', node.data?.parameters || node.data?.params)}
      </div>
      
      {/* Info */}
      <div className={styles.info}>
        {isEditing ? (
          <div className={styles.editWrapper}>
            <input
              ref={inputRef}
              type="text"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={handleSave}
              className={styles.editInput}
            />
            <button 
              className={styles.saveBtn}
              onClick={handleSave}
              type="button"
            >
              <Check size={14} />
            </button>
          </div>
        ) : (
          <div className={styles.titleRow}>
            <h2 className={styles.title}>
              {node.data?.label || 'Node'}
            </h2>
            <button 
              className={styles.editBtn}
              onClick={handleStartEdit}
              type="button"
              title="Rename node"
            >
              <Edit2 size={12} />
            </button>
          </div>
        )}
        
        <p className={styles.subtitle}>
          {nodeDefinition?.displayName || node.data?.nodeName}
        </p>
      </div>
      
      {/* Badges */}
      <div className={styles.badges}>
        {isTrigger && (
          <span className={styles.badgeTrigger}>
            <Zap size={12} />
            Trigger
          </span>
        )}
        {isAI && (
          <span className={styles.badgeAI}>
            <Bot size={12} />
            AI
          </span>
        )}
      </div>
      
      {/* Actions */}
      <div className={styles.actions}>
        {docsUrl && (
          <a 
            href={docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.docsLink}
            title="View documentation"
          >
            <ExternalLink size={16} />
          </a>
        )}
        
        <button 
          className={styles.closeBtn}
          onClick={onClose}
          type="button"
          title="Close"
        >
          <X size={20} />
        </button>
      </div>
    </header>
  );
}

export default NodePanelHeader;
