// components/dashboard/canvas/NodePropertiesPanel/components/TriggerPanel.tsx
// Panel especial para nodos trigger - estilo n8n

'use client';

import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Play, Radio, CheckCircle, Loader2 } from 'lucide-react';
import type { Node } from 'reactflow';
import type { INodeTypeDescription, TriggerPanelDefinition } from '@/lib/ai/tools/n8n/types';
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
    if (triggerConfig.header) {
      return triggerConfig.header;
    }
    return `Click "Test" to trigger ${nodeDefinition.displayName}`;
  }, [triggerConfig.header, nodeDefinition.displayName]);
  
  const activationHint = useMemo(() => {
    if (!triggerConfig.activationHint) return null;
    
    if (typeof triggerConfig.activationHint === 'string') {
      return triggerConfig.activationHint;
    }
    
    return isWorkflowActive 
      ? triggerConfig.activationHint.active 
      : triggerConfig.activationHint.inactive;
  }, [triggerConfig.activationHint, isWorkflowActive]);
  
  const executionsHelp = useMemo(() => {
    if (!triggerConfig.executionsHelp) return null;
    
    if (typeof triggerConfig.executionsHelp === 'string') {
      return triggerConfig.executionsHelp;
    }
    
    return isWorkflowActive 
      ? triggerConfig.executionsHelp.active 
      : triggerConfig.executionsHelp.inactive;
  }, [triggerConfig.executionsHelp, isWorkflowActive]);
  
  // ============ Render Icon ============
  const renderIcon = () => {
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
    
    if (nodeDefinition.icon) {
      if (nodeDefinition.icon.startsWith('/') || nodeDefinition.icon.startsWith('http')) {
        return (
          <img 
            src={nodeDefinition.icon} 
            alt={nodeDefinition.displayName}
            className={styles.nodeIcon}
          />
        );
      }
    }
    
    return <Play size={40} className={styles.defaultIcon} />;
  };

  // ============ Render ============
  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* Icon with animation */}
      <div className={styles.iconWrapper}>
        {renderIcon()}
      </div>
      
      {/* Header */}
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
      
      {/* Execute Button */}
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
      
      {/* Activation Hint */}
      {activationHint && (
        <p 
          className={styles.hint}
          dangerouslySetInnerHTML={{ __html: activationHint }}
        />
      )}
      
      {/* Executions Help */}
      {executionsHelp && (
        <div className={styles.helpSection}>
          <details className={styles.helpAccordion}>
            <summary className={styles.helpTitle}>
              When does this trigger run?
            </summary>
            <p 
              className={styles.helpContent}
              dangerouslySetInnerHTML={{ __html: executionsHelp }}
            />
          </details>
        </div>
      )}
      
      {/* Status Indicator */}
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