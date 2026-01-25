// components/dashboard/canvas/NodePropertiesPanel/components/NodePanelHeader.tsx
// Header del panel de propiedades

'use client';

import React, { useState, useRef, useEffect } from 'react';
import { X, Zap, Bot, ExternalLink, Edit2, Check } from 'lucide-react';
import type { Node } from 'reactflow';
import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';
import styles from './NodePanelHeader.module.css';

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

function renderNodeIcon(icon: string | undefined, nodeName: string): React.ReactNode {
  if (!icon) {
    return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
  }
  
  if (icon.startsWith('/') || icon.startsWith('http')) {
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
  
  if (icon.startsWith('fa:')) {
    return <span className={styles.iconFallback}>{nodeName.charAt(0).toUpperCase()}</span>;
  }
  
  if (icon.length <= 2) {
    return <span className={styles.iconEmoji}>{icon}</span>;
  }
  
  return <span className={styles.iconFallback}>{icon.charAt(0).toUpperCase()}</span>;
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
        {renderNodeIcon(nodeDefinition?.icon, node.data?.nodeName || 'Node')}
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