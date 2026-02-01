'use client';

import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Play, Radio, CheckCircle, Loader2 } from 'lucide-react';
import type { Node } from 'reactflow';
import type { INodeTypeDescription, TriggerPanelDefinition } from '@/lib/ai/tools/n8n/types/node.types';
import styles from './TriggerPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface TriggerPanelProps {
  node: Node;
  nodeDefinition: INodeTypeDescription;
  triggerConfig: TriggerPanelDefinition | Record<string, any>;
  onExecute: () => void;
  isRunning?: boolean;
  isListening?: boolean;
  isWorkflowActive?: boolean;
  darkMode?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function TriggerPanel({
  node,
  nodeDefinition,
  triggerConfig,
  onExecute,
  isRunning = false,
  isListening = false,
  isWorkflowActive = false,
  darkMode = false,
}: TriggerPanelProps) {
  
  // ============ Computed Content ============
  const header = useMemo(() => {
    if (triggerConfig && typeof triggerConfig === 'object' && 'header' in triggerConfig && triggerConfig.header) {
      return triggerConfig.header;
    }
    return `Click "Test" to trigger ${nodeDefinition.displayName}`;
  }, [triggerConfig, nodeDefinition.displayName]);
  
  const activationHint = useMemo(() => {
    if (!triggerConfig || typeof triggerConfig !== 'object' || !('activationHint' in triggerConfig)) return null;
    const hint = triggerConfig.activationHint;
    if (!hint) return null;
    
    if (typeof hint === 'string') {
      return hint;
    }
    
    return isWorkflowActive ? hint.active : hint.inactive;
  }, [triggerConfig, isWorkflowActive]);
  
  const executionsHelp = useMemo(() => {
    if (!triggerConfig || typeof triggerConfig !== 'object' || !('executionsHelp' in triggerConfig)) return null;
    const help = triggerConfig.executionsHelp;
    if (!help) return null;
    
    if (typeof help === 'string') {
      return help;
    }
    
    return isWorkflowActive ? help.active : help.inactive;
  }, [triggerConfig, isWorkflowActive]);
  
  // ============ Render Icon (Fixing the TypeError) ============
  const renderIcon = () => {
    // 1. Prioridad: Estados de actividad
    if (isListening) {
      return (
        <motion.div
          className={styles.pulseWrapper}
          animate={{ scale: [1, 1.1, 1] }}
          transition={{ duration: 1.5, repeat: Infinity }}
        >
          <Radio size={40} className={styles.listeningIcon} />
        </motion.div>
      );
    }
    
    if (isRunning) {
      return (
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
        >
          <Loader2 size={40} className={styles.runningIcon} />
        </motion.div>
      );
    }
    
    // 2. Resolución de icono desde la definición del nodo
    // Intentamos obtener el string del icono. En n8n, iconUrl es preferible para renderizado de imagen.
    const iconSource = nodeDefinition.iconUrl || nodeDefinition.icon;

    // Validación defensiva: comprobamos que sea un string antes de usar métodos de string
    if (iconSource && typeof iconSource === 'string') {
      const isPath = iconSource.startsWith('/') || iconSource.startsWith('http') || iconSource.startsWith('data:');
      
      if (isPath) {
        return (
          <img 
            src={iconSource} 
            alt={nodeDefinition.displayName}
            className={styles.nodeIcon}
          />
        );
      }
    }
    
    // 3. Fallback: Icono por defecto (Play)
    return <Play size={40} className={styles.defaultIcon} />;
  };

  // ============ Render Main Layout ============
  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* Visual Header / Icon Section */}
      <div className={styles.iconWrapper}>
        {renderIcon()}
      </div>
      
      {/* Textual Header */}
      <div className={styles.header}>
        <h3 className={styles.title}>
          {isListening ? 'Listening for events...' : header}
        </h3>
        
        {isListening && (
          <p className={styles.listeningHint}>
            Waiting for trigger to fire. Send a request to activate.
          </p>
        )}
      </div>
      
      {/* Action Section */}
      {!isListening && (
        <button
          className={styles.executeBtn}
          onClick={onExecute}
          disabled={isRunning}
        >
          {isRunning ? (
            <>
              <Loader2 size={16} className={styles.spinning} />
              <span>Running...</span>
            </>
          ) : (
            <>
              <Play size={16} />
              <span>Test Trigger</span>
            </>
          )}
        </button>
      )}
      
      {/* Contextual Hints */}
      {activationHint && (
        <p 
          className={styles.hint}
          dangerouslySetInnerHTML={{ __html: activationHint }}
        />
      )}
      
      {/* Help Accordion (Executions Help) */}
      {executionsHelp && (
        <div className={styles.helpSection}>
          <details className={styles.helpAccordion}>
            <summary className={styles.helpTitle}>
              When does this trigger run?
            </summary>
            <p 
              className={styles.helpContent}
              dangerouslySetInnerHTML={{ __html: String(executionsHelp) }}
            />
          </details>
        </div>
      )}
      
      {/* Global Status Bar */}
      <div className={styles.statusBar}>
        <div className={`${styles.statusDot} ${isWorkflowActive ? styles.active : styles.inactive}`} />
        <span className={styles.statusText}>
          {isWorkflowActive ? 'Workflow active' : 'Workflow inactive'}
        </span>
      </div>
    </div>
  );
}

export default TriggerPanel;