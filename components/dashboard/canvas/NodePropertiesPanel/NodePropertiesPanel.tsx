// components/dashboard/canvas/NodePropertiesPanel/NodePropertiesPanel.tsx
// Modal de propiedades estilo Apple para configurar nodos

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, 
  Settings, 
  ChevronDown, 
  ChevronRight, 
  Trash2,
  ExternalLink,
  Info,
  AlertCircle,
  Zap,
  Bot,
  Copy,
  Play,
  Check,
} from 'lucide-react';
import type { Node } from 'reactflow';
import { NodeRegistry } from '@/lib/ai/tools/n8n';
import type { 
  INodeTypeDescription, 
  INodeProperties, 
  INodePropertyOptions,
  INodePropertyCollection,
} from '@/lib/ai/tools/n8n/types';
import styles from './NodePropertiesPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface NodePropertiesPanelProps {
  node: Node;
  onClose: () => void;
  onUpdateNode: (nodeId: string, data: Partial<any>) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onExecuteNode?: (nodeId: string) => void;
  darkMode?: boolean;
  readOnly?: boolean;
}

interface PropertyFieldProps {
  property: INodeProperties;
  value: any;
  onChange: (name: string, value: any) => void;
  allValues: Record<string, any>;
  darkMode?: boolean;
  readOnly?: boolean;
  depth?: number;
}

// ============================================================================
// ICON HELPER
// ============================================================================

function renderIcon(icon: React.ReactNode | string | undefined, fallback?: React.ReactNode): React.ReactNode {
  const defaultIcon = fallback || <Settings size={24} />;
  
  if (!icon) return defaultIcon;
  
  if (typeof icon === 'string') {
    if (icon.startsWith('fa:')) {
      const iconName = icon.replace('fa:', '');
      return (
        <span className={styles.textIcon} title={iconName}>
          {iconName.charAt(0).toUpperCase()}
        </span>
      );
    }
    
    if (icon.startsWith('file:')) {
      return <span className={styles.textIcon}>📄</span>;
    }
    
    if (icon.startsWith('http') || icon.startsWith('/')) {
      return (
        <img 
          src={icon} 
          alt="node icon" 
          className={styles.iconImage}
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = 'none';
          }}
        />
      );
    }
    
    if (icon.length <= 2) {
      return <span className={styles.emojiIcon}>{icon}</span>;
    }
    
    return <span className={styles.textIcon}>{icon.charAt(0).toUpperCase()}</span>;
  }
  
  if (icon !== null && typeof icon === 'object' && '$$typeof' in icon) {
    return icon;
  }
  
  return defaultIcon;
}

// ============================================================================
// HELPER: Check if property should be displayed
// ============================================================================

function shouldDisplayProperty(
  property: INodeProperties,
  allValues: Record<string, any>
): boolean {
  const displayOptions = property.displayOptions;
  if (!displayOptions) return true;

  if (displayOptions.show) {
    for (const [key, conditions] of Object.entries(displayOptions.show)) {
      if (key === '@version' || key.startsWith('@')) continue;
      const currentValue = allValues[key];
      const conditionsArray = conditions as any[];
      if (!conditionsArray) continue;
      const matches = conditionsArray.some(condition => currentValue === condition);
      if (!matches) return false;
    }
  }

  if (displayOptions.hide) {
    for (const [key, conditions] of Object.entries(displayOptions.hide)) {
      const currentValue = allValues[key];
      const conditionsArray = conditions as any[];
      if (!conditionsArray) continue;
      const shouldHide = conditionsArray.some(condition => currentValue === condition);
      if (shouldHide) return false;
    }
  }

  return true;
}

// ============================================================================
// PROPERTY FIELD COMPONENTS
// ============================================================================

function StringField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const isPassword = property.typeOptions?.password;
  const rows = property.typeOptions?.rows;
  
  if (rows && rows > 1) {
    return (
      <textarea
        value={value ?? property.default ?? ''}
        onChange={(e) => onChange(property.name, e.target.value)}
        placeholder={property.placeholder || `Enter ${property.displayName.toLowerCase()}...`}
        rows={rows}
        disabled={readOnly}
        className={styles.textarea}
      />
    );
  }
  
  return (
    <input
      type={isPassword ? 'password' : 'text'}
      value={value ?? property.default ?? ''}
      onChange={(e) => onChange(property.name, e.target.value)}
      placeholder={property.placeholder || `Enter ${property.displayName.toLowerCase()}...`}
      disabled={readOnly}
      className={styles.input}
    />
  );
}

function NumberField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const { minValue, maxValue, numberPrecision } = property.typeOptions || {};
  
  return (
    <input
      type="number"
      value={value ?? property.default ?? 0}
      onChange={(e) => onChange(property.name, parseFloat(e.target.value) || 0)}
      min={minValue}
      max={maxValue}
      step={numberPrecision ? Math.pow(10, -numberPrecision) : 1}
      disabled={readOnly}
      className={styles.input}
    />
  );
}

function BooleanField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const isChecked = value ?? property.default ?? false;
  
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isChecked}
      onClick={() => !readOnly && onChange(property.name, !isChecked)}
      className={`${styles.switch} ${isChecked ? styles.switchOn : ''}`}
      disabled={readOnly}
    >
      <span className={styles.switchThumb} />
    </button>
  );
}

function OptionsField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const options = (property.options || []) as INodePropertyOptions[];
  const [isOpen, setIsOpen] = useState(false);
  const selectedOption = options.find(o => o.value === value) || options.find(o => o.value === property.default);
  
  return (
    <div className={styles.selectWrapper}>
      <button
        type="button"
        className={styles.selectButton}
        onClick={() => !readOnly && setIsOpen(!isOpen)}
        disabled={readOnly}
      >
        <span>{selectedOption?.name || 'Select...'}</span>
        <ChevronDown size={16} className={`${styles.selectChevron} ${isOpen ? styles.open : ''}`} />
      </button>
      
      <AnimatePresence>
        {isOpen && (
          <>
            <div className={styles.selectBackdrop} onClick={() => setIsOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ duration: 0.15 }}
              className={styles.selectDropdown}
            >
              {options.map((option) => (
                <button
                  key={String(option.value)}
                  type="button"
                  className={`${styles.selectOption} ${option.value === value ? styles.selected : ''}`}
                  onClick={() => {
                    onChange(property.name, option.value);
                    setIsOpen(false);
                  }}
                >
                  <span>{option.name}</span>
                  {option.value === value && <Check size={16} />}
                </button>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

function JsonField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const [jsonString, setJsonString] = useState(() => {
    try {
      return typeof value === 'string' ? value : JSON.stringify(value ?? property.default ?? {}, null, 2);
    } catch {
      return '{}';
    }
  });
  const [error, setError] = useState<string | null>(null);
  
  const handleChange = (newValue: string) => {
    setJsonString(newValue);
    try {
      const parsed = JSON.parse(newValue);
      onChange(property.name, parsed);
      setError(null);
    } catch (e) {
      setError('Invalid JSON');
    }
  };
  
  return (
    <div className={styles.jsonField}>
      <textarea
        value={jsonString}
        onChange={(e) => handleChange(e.target.value)}
        disabled={readOnly}
        className={`${styles.textarea} ${styles.code} ${error ? styles.hasError : ''}`}
        rows={6}
      />
      {error && <span className={styles.errorText}>{error}</span>}
    </div>
  );
}

function CollectionField({ property, value, onChange, allValues, darkMode, readOnly, depth = 0 }: PropertyFieldProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const collectionValues = value ?? {};
  const subProperties = (property.options || []) as INodeProperties[];
  
  const handleSubChange = (name: string, newValue: any) => {
    onChange(property.name, { ...collectionValues, [name]: newValue });
  };
  
  return (
    <div className={styles.collection}>
      <button
        className={styles.collectionHeader}
        onClick={() => setIsExpanded(!isExpanded)}
        type="button"
      >
        <ChevronRight size={16} className={`${styles.collectionChevron} ${isExpanded ? styles.expanded : ''}`} />
        <span>{property.placeholder || 'Options'}</span>
        {Object.keys(collectionValues).length > 0 && (
          <span className={styles.collectionBadge}>
            {Object.keys(collectionValues).length}
          </span>
        )}
      </button>
      
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className={styles.collectionContent}
          >
            {subProperties.filter((p): p is INodeProperties => 'type' in p).map((subProp) => (
              <PropertyField
                key={subProp.name}
                property={subProp}
                value={collectionValues[subProp.name]}
                onChange={handleSubChange}
                allValues={collectionValues}
                darkMode={darkMode}
                readOnly={readOnly}
                depth={depth + 1}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function NoticeField({ property }: PropertyFieldProps) {
  return (
    <div className={styles.notice}>
      <Info size={16} />
      <span>{property.description || property.displayName}</span>
    </div>
  );
}

// ============================================================================
// MAIN PROPERTY FIELD RENDERER
// ============================================================================

function PropertyField(props: PropertyFieldProps) {
  const { property, allValues, depth = 0 } = props;
  
  if (!shouldDisplayProperty(property, allValues)) return null;
  if (property.type === 'hidden') return null;
  if (property.type === 'notice') return <NoticeField {...props} />;
  
  const renderField = () => {
    switch (property.type) {
      case 'string': return <StringField {...props} />;
      case 'number': return <NumberField {...props} />;
      case 'boolean': return <BooleanField {...props} />;
      case 'options': return <OptionsField {...props} />;
      case 'json': return <JsonField {...props} />;
      case 'collection': return <CollectionField {...props} />;
      case 'color':
        return (
          <input
            type="color"
            value={props.value ?? props.property.default ?? '#000000'}
            onChange={(e) => props.onChange(property.name, e.target.value)}
            disabled={props.readOnly}
            className={styles.colorInput}
          />
        );
      case 'filter':
      case 'resourceLocator':
      case 'fixedCollection':
        return <JsonField {...props} />;
      default:
        return <StringField {...props} />;
    }
  };
  
  return (
    <div className={styles.field}>
      <div className={styles.fieldHeader}>
        <label className={styles.fieldLabel}>
          {property.displayName}
          {property.required && <span className={styles.required}>*</span>}
        </label>
        {property.type === 'boolean' && renderField()}
      </div>
      
      {property.type !== 'boolean' && renderField()}
      
      {property.description && property.type !== 'notice' && (
        <p className={styles.fieldHint}>{property.description}</p>
      )}
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function NodePropertiesPanel({
  node,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  onExecuteNode,
  darkMode = false,
  readOnly = false,
}: NodePropertiesPanelProps) {
  const [activeTab, setActiveTab] = useState<'parameters' | 'credentials' | 'info'>('parameters');
  const modalRef = useRef<HTMLDivElement>(null);
  
  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Get node description from registry
  const nodeDescription = useMemo(() => {
    const nodeName = node.data?.nodeName;
    if (!nodeName) return null;
    return NodeRegistry.getByName(nodeName);
  }, [node.data?.nodeName]);
  
  const parameters = node.data?.parameters || {};
  const properties = useMemo(() => nodeDescription?.properties || [], [nodeDescription]);
  const credentials = useMemo(() => nodeDescription?.credentials || [], [nodeDescription]);
  
  const isTrigger = nodeDescription?.group?.includes('trigger') ?? false;
  const isAI = nodeDescription?.codex?.categories?.includes('AI') ?? false;
  
  const handleParameterChange = useCallback((name: string, value: any) => {
    if (readOnly) return;
    onUpdateNode(node.id, { parameters: { ...parameters, [name]: value } });
  }, [node.id, parameters, onUpdateNode, readOnly]);
  
  const { mainProps, optionProps } = useMemo(() => {
    const main: INodeProperties[] = [];
    const options: INodeProperties[] = [];
    
    properties.forEach(prop => {
      if (prop.name === 'options' || prop.name === 'additionalFields' || 
          (prop.type === 'collection' && prop.name.toLowerCase().includes('option'))) {
        options.push(prop);
      } else {
        main.push(prop);
      }
    });
    
    return { mainProps: main, optionProps: options };
  }, [properties]);

  return (
    <AnimatePresence>
      <motion.div
        className={styles.overlay}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      >
        <motion.div
          ref={modalRef}
          className={`${styles.modal} ${darkMode ? styles.dark : ''}`}
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className={styles.header}>
            <div className={styles.headerIcon}>
              {renderIcon(node.data?.icon, <Settings size={24} />)}
            </div>
            
            <div className={styles.headerInfo}>
              <h2 className={styles.title}>{node.data?.label || 'Node'}</h2>
              <p className={styles.subtitle}>
                {nodeDescription?.displayName || node.data?.nodeName}
              </p>
            </div>
            
            <div className={styles.headerBadges}>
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
            
            <button className={styles.closeBtn} onClick={onClose}>
              <X size={20} />
            </button>
          </div>

          {/* Quick Actions */}
          <div className={styles.actions}>
            {onExecuteNode && (
              <button 
                className={styles.actionBtn}
                onClick={() => onExecuteNode(node.id)}
                disabled={readOnly}
              >
                <Play size={16} />
                <span>Test</span>
              </button>
            )}
            {onDuplicateNode && (
              <button 
                className={styles.actionBtn}
                onClick={() => onDuplicateNode(node.id)}
                disabled={readOnly}
              >
                <Copy size={16} />
                <span>Duplicate</span>
              </button>
            )}
            {nodeDescription?.documentationUrl && (
              <a 
                href={nodeDescription.documentationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.actionBtn}
              >
                <ExternalLink size={16} />
                <span>Docs</span>
              </a>
            )}
            {onDeleteNode && (
              <button 
                className={`${styles.actionBtn} ${styles.danger}`}
                onClick={() => {
                  onDeleteNode(node.id);
                  onClose();
                }}
                disabled={readOnly}
              >
                <Trash2 size={16} />
                <span>Delete</span>
              </button>
            )}
          </div>

          {/* Tabs */}
          <div className={styles.tabs}>
            <button
              className={`${styles.tab} ${activeTab === 'parameters' ? styles.active : ''}`}
              onClick={() => setActiveTab('parameters')}
            >
              Parameters
            </button>
            {credentials.length > 0 && (
              <button
                className={`${styles.tab} ${activeTab === 'credentials' ? styles.active : ''}`}
                onClick={() => setActiveTab('credentials')}
              >
                Credentials
              </button>
            )}
            <button
              className={`${styles.tab} ${activeTab === 'info' ? styles.active : ''}`}
              onClick={() => setActiveTab('info')}
            >
              Info
            </button>
          </div>

          {/* Content */}
          <div className={styles.content}>
            {activeTab === 'parameters' && (
              <>
                {properties.length === 0 ? (
                  <div className={styles.empty}>
                    <div className={styles.emptyIcon}>
                      <Settings size={32} />
                    </div>
                    <p>No configuration needed</p>
                    <span>This node works out of the box</span>
                  </div>
                ) : (
                  <div className={styles.fields}>
                    {mainProps.map((prop) => (
                      <PropertyField
                        key={prop.name}
                        property={prop}
                        value={parameters[prop.name]}
                        onChange={handleParameterChange}
                        allValues={parameters}
                        darkMode={darkMode}
                        readOnly={readOnly}
                      />
                    ))}
                    
                    {optionProps.length > 0 && (
                      <div className={styles.section}>
                        <h4 className={styles.sectionTitle}>Advanced Options</h4>
                        {optionProps.map((prop) => (
                          <PropertyField
                            key={prop.name}
                            property={prop}
                            value={parameters[prop.name]}
                            onChange={handleParameterChange}
                            allValues={parameters}
                            darkMode={darkMode}
                            readOnly={readOnly}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {activeTab === 'credentials' && (
              <div className={styles.credentialsTab}>
                <div className={styles.credentialsNotice}>
                  <AlertCircle size={16} />
                  <span>Connect your account to use this node</span>
                </div>
                
                {credentials.map((cred) => (
                  <div key={cred.name} className={styles.field}>
                    <label className={styles.fieldLabel}>
                      {cred.displayName || cred.name}
                      {cred.required && <span className={styles.required}>*</span>}
                    </label>
                    <div className={styles.selectWrapper}>
                      <button type="button" className={styles.selectButton} disabled={readOnly}>
                        <span className={styles.selectPlaceholder}>Select credential...</span>
                        <ChevronDown size={16} />
                      </button>
                    </div>
                  </div>
                ))}
                
                <button className={styles.createCredentialBtn} disabled={readOnly}>
                  + Create New Credential
                </button>
              </div>
            )}

            {activeTab === 'info' && (
              <div className={styles.infoTab}>
                {nodeDescription?.description && (
                  <div className={styles.descriptionBox}>
                    {nodeDescription.description}
                  </div>
                )}
                
                <div className={styles.infoGrid}>
                  <div className={styles.infoItem}>
                    <span className={styles.infoLabel}>Node ID</span>
                    <span className={styles.infoValue}>{node.id}</span>
                  </div>
                  
                  <div className={styles.infoItem}>
                    <span className={styles.infoLabel}>Type</span>
                    <span className={styles.infoValue}>{node.data?.nodeName || 'Unknown'}</span>
                  </div>
                  
                  {nodeDescription?.version && (
                    <div className={styles.infoItem}>
                      <span className={styles.infoLabel}>Version</span>
                      <span className={styles.infoValue}>
                        {Array.isArray(nodeDescription.version) 
                          ? Math.max(...nodeDescription.version)
                          : nodeDescription.version}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

export default NodePropertiesPanel;