// components/dashboard/canvas/NodePropertiesPanel/components/NodeSettings.tsx
// Renderiza las propiedades del nodo basándose en su definición .node.ts
// v2.1: Con CredentialSelector integrado y mapping completo de servicios

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Play, 
  Trash2, 
  Copy, 
  Settings, 
  ChevronDown, 
  ChevronRight,
  Check,
  Info,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type { Node } from 'reactflow';
import type { 
  INodeTypeDescription, 
  INodeProperties,
  INodePropertyOptions,
} from '@/lib/canvas/types/index';

// 🔥 Importar CredentialSelector
import { CredentialSelector } from './CredentialSelector';

import styles from './NodeSettings.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface NodeSettingsProps {
  node: Node;
  nodeDefinition: INodeTypeDescription | null;
  properties: INodeProperties[];
  parameters: Record<string, any>;
  onParameterChange: (name: string, value: any) => void;
  onExecute: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  isRunning?: boolean;
  readOnly?: boolean;
  darkMode?: boolean;
  // 🔥 Nuevas props para credenciales
  hasCredentials?: boolean;
  onCredentialsSaved?: () => void;
}

interface PropertyFieldProps {
  property: INodeProperties;
  value: any;
  onChange: (name: string, value: any) => void;
  allValues: Record<string, any>;
  readOnly?: boolean;
  darkMode?: boolean;
}

// ============================================================================
// HELPER: Extraer service type del nombre del nodo
// n8n-nodes-base.discord → discord
// n8n-nodes-base.discordTrigger → discord
// n8n-nodes-base.facebookGraphApi → facebook
// ============================================================================

function getServiceType(nodeName: string): string {
  if (!nodeName) return '';
  
  // 1. Si viene como n8n-nodes-base.xxx, extraer xxx
  let normalizedName = nodeName;
  if (nodeName.includes('.')) {
    const parts = nodeName.split('.');
    normalizedName = parts[parts.length - 1];
  }
  
  // 2. Convertir a lowercase
  normalizedName = normalizedName.toLowerCase();
  
  // 3. Mapeo completo de todos los servicios
  const mapping: Record<string, string> = {
    // ============ Discord ============
    'discord': 'discord',
    'discordtrigger': 'discord',
    
    // ============ Telegram ============
    'telegram': 'telegram',
    'telegramtrigger': 'telegram',
    
    // ============ WhatsApp ============
    'whatsapp': 'whatsapp',
    'whatsapptrigger': 'whatsapp',
    
    // ============ Facebook ============
    'facebook': 'facebook',
    'facebookgraphapi': 'facebook',
    'facebooktrigger': 'facebook',
    'facebookleadads': 'facebook',
    'facebookleadadstrigger': 'facebook',
    
    // ============ GitHub ============
    'github': 'github',
    'githubtrigger': 'github',
    
    // ============ GitLab ============
    'gitlab': 'gitlab',
    'gitlabtrigger': 'gitlab',
    
    // ============ Git ============
    'git': 'git',
    
    // ============ Supabase ============
    'supabase': 'supabase',
    
    // ============ Google Sheets ============
    'googlesheets': 'googlesheets',
    'googlesheetstrigger': 'googlesheets',
    
    // ============ Google Calendar ============
    'googlecalendar': 'googlecalendar',
    'googlecalendartrigger': 'googlecalendar',
    
    // ============ Google Drive ============
    'googledrive': 'googledrive',
    'googledrivetrigger': 'googledrive',
    
    // ============ Dropbox ============
    'dropbox': 'dropbox',
    'dropboxtrigger': 'dropbox',
    
    // ============ Slack ============
    'slack': 'slack',
    'slacktrigger': 'slack',
    
    // ============ Stripe ============
    'stripe': 'stripe',
    'stripetrigger': 'stripe',
    
    // ============ Notion ============
    'notion': 'notion',
    'notiontrigger': 'notion',
    
    // ============ Gmail ============
    'gmail': 'gmail',
    'gmailtrigger': 'gmail',
    
    // ============ OneDrive ============
    'onedrive': 'onedrive',
    'onedrivetrigger': 'onedrive',
    
    // ============ Airtable ============
    'airtable': 'airtable',
    'airtabletrigger': 'airtable',
    
    // ============ Trello ============
    'trello': 'trello',
    'trellotrigger': 'trello',
    
    // ============ Asana ============
    'asana': 'asana',
    'asanatrigger': 'asana',
    
    // ============ Jira ============
    'jira': 'jira',
    'jiratrigger': 'jira',
    
    // ============ Hubspot ============
    'hubspot': 'hubspot',
    'hubspottrigger': 'hubspot',
    
    // ============ Salesforce ============
    'salesforce': 'salesforce',
    'salesforcetrigger': 'salesforce',
    
    // ============ Twilio ============
    'twilio': 'twilio',
    'twiliotrigger': 'twilio',
    
    // ============ SendGrid ============
    'sendgrid': 'sendgrid',
    
    // ============ Mailchimp ============
    'mailchimp': 'mailchimp',
    'mailchimptrigger': 'mailchimp',
    
    // ============ OpenAI ============
    'openai': 'openai',
    
    // ============ AWS ============
    'awss3': 'awss3',
    'awslambda': 'awslambda',
    'awssns': 'awssns',
    'awssqs': 'awssqs',

    // ============ YouTube ============  🔥 NUEVO
  'youtube': 'youtube',
  'youtubetrigger': 'youtube',
  
  // ============ Shopify ============ 🔥 NUEVO
  'shopify': 'shopify',
  'shopifytrigger': 'shopify',
  
  // ============ Kafka ============ 🔥 NUEVO
  'kafka': 'kafka',
  'kafkatrigger': 'kafka',
  
  // ============ Oracle ============ 🔥 NUEVO
  'oracle': 'oracle',
  'oraclesql': 'oracle',
  };
  
  return mapping[normalizedName] || normalizedName;
}

// ============================================================================
// PROPERTY FIELD COMPONENTS
// ============================================================================

function StringField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const isPassword = property.typeOptions?.password;
  const rows = property.typeOptions?.rows;
  const editor = property.typeOptions?.editor;
  
  // Textarea for multiple rows or code editor
  if ((rows && rows > 1) || editor) {
    return (
      <textarea
        value={value ?? property.default ?? ''}
        onChange={(e) => onChange(property.name, e.target.value)}
        placeholder={property.placeholder || `Enter ${property.displayName.toLowerCase()}...`}
        rows={rows || 4}
        disabled={readOnly}
        className={`${styles.textarea} ${editor ? styles.codeEditor : ''}`}
        spellCheck={!editor}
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
  const { minValue, maxValue, numberPrecision, numberStepSize } = property.typeOptions || {};
  
  return (
    <input
      type="number"
      value={value ?? property.default ?? 0}
      onChange={(e) => onChange(property.name, parseFloat(e.target.value) || 0)}
      min={minValue}
      max={maxValue}
      step={typeof numberStepSize === 'number' && numberStepSize > 0 ? numberStepSize : (numberPrecision ? Math.pow(10, -numberPrecision) : 1)}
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
  const [isOpen, setIsOpen] = useState(false);
  const options = (property.options || []) as INodePropertyOptions[];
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
                  <div className={styles.optionContent}>
                    <span className={styles.optionName}>{option.name}</span>
                    {option.description && (
                      <span className={styles.optionDescription}>{option.description}</span>
                    )}
                  </div>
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

function MultiOptionsField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const options = (property.options || []) as INodePropertyOptions[];
  const selectedValues = Array.isArray(value) ? value : [];
  
  const toggleOption = (optionValue: any) => {
    if (readOnly) return;
    
    const newValues = selectedValues.includes(optionValue)
      ? selectedValues.filter(v => v !== optionValue)
      : [...selectedValues, optionValue];
    
    onChange(property.name, newValues);
  };
  
  return (
    <div className={styles.multiOptions}>
      {options.map((option) => (
        <label 
          key={String(option.value)} 
          className={`${styles.checkbox} ${selectedValues.includes(option.value) ? styles.checked : ''}`}
        >
          <input
            type="checkbox"
            checked={selectedValues.includes(option.value)}
            onChange={() => toggleOption(option.value)}
            disabled={readOnly}
          />
          <span className={styles.checkboxLabel}>{option.name}</span>
        </label>
      ))}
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
        className={`${styles.textarea} ${styles.codeEditor} ${error ? styles.hasError : ''}`}
        rows={6}
        spellCheck={false}
      />
      {error && <span className={styles.errorText}>{error}</span>}
    </div>
  );
}

function CollectionField({ property, value, onChange, allValues, readOnly, darkMode }: PropertyFieldProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const collectionValues = value ?? {};
  const subProperties = (property.options || []) as INodeProperties[];
  
  const handleSubChange = (name: string, newValue: any) => {
    onChange(property.name, { ...collectionValues, [name]: newValue });
  };
  
  const filledCount = Object.keys(collectionValues).filter(k => 
    collectionValues[k] !== undefined && collectionValues[k] !== ''
  ).length;
  
  return (
    <div className={styles.collection}>
      <button
        className={styles.collectionHeader}
        onClick={() => setIsExpanded(!isExpanded)}
        type="button"
      >
        <ChevronRight 
          size={16} 
          className={`${styles.collectionChevron} ${isExpanded ? styles.expanded : ''}`} 
        />
        <span>{property.placeholder || 'Options'}</span>
        {filledCount > 0 && (
          <span className={styles.collectionBadge}>{filledCount}</span>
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
            {subProperties
              .filter((p): p is INodeProperties => 'type' in p)
              .map((subProp) => (
                <PropertyField
                  key={subProp.name}
                  property={subProp}
                  value={collectionValues[subProp.name]}
                  onChange={handleSubChange}
                  allValues={collectionValues}
                  readOnly={readOnly}
                  darkMode={darkMode}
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
  const { property } = props;
  
  // Hidden fields
  if (property.type === 'hidden') return null;
  
  // Notice fields (no label wrapper)
  if (property.type === 'notice') return <NoticeField {...props} />;
  
  const renderField = () => {
    switch (property.type) {
      case 'string': return <StringField {...props} />;
      case 'number': return <NumberField {...props} />;
      case 'boolean': return <BooleanField {...props} />;
      case 'options': return <OptionsField {...props} />;
      case 'multiOptions': return <MultiOptionsField {...props} />;
      case 'json': return <JsonField {...props} />;
      case 'collection':
      case 'fixedCollection':
        return <CollectionField {...props} />;
      case 'color':
        return (
          <input
            type="color"
            value={props.value ?? property.default ?? '#000000'}
            onChange={(e) => props.onChange(property.name, e.target.value)}
            disabled={props.readOnly}
            className={styles.colorInput}
          />
        );
      default:
        return <StringField {...props} />;
    }
  };
  
  // Boolean fields render inline with label
  if (property.type === 'boolean') {
    return (
      <div className={styles.field}>
        <div className={styles.fieldInline}>
          <label className={styles.fieldLabel}>
            {property.displayName}
            {property.required && <span className={styles.required}>*</span>}
          </label>
          {renderField()}
        </div>
        {property.description && (
          <p className={styles.fieldHint}>{property.description}</p>
        )}
      </div>
    );
  }
  
  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel}>
        {property.displayName}
        {property.required && <span className={styles.required}>*</span>}
      </label>
      {renderField()}
      {property.description && (
        <p className={styles.fieldHint}>{property.description}</p>
      )}
      {property.hint && (
        <p className={styles.fieldHint}>{property.hint}</p>
      )}
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function NodeSettings({
  node,
  nodeDefinition,
  properties,
  parameters,
  onParameterChange,
  onExecute,
  onDelete,
  onDuplicate,
  isRunning = false,
  readOnly = false,
  darkMode = false,
  hasCredentials = false,
  onCredentialsSaved,
}: NodeSettingsProps) {
  // Separate main properties from options/additional fields
const { mainProps, optionProps } = useMemo(() => {
  const main: INodeProperties[] = [];
  const options: INodeProperties[] = [];
  const seenNames = new Set<string>();
  
  properties.forEach(prop => {
    // 🔥 Skip duplicates
    if (seenNames.has(prop.name)) {
      console.warn(`[NodeSettings] Duplicate property skipped: ${prop.name}`);
      return;
    }
    seenNames.add(prop.name);
    
    if (
      prop.name === 'options' || 
      prop.name === 'additionalFields' || 
      (prop.type === 'collection' && prop.name.toLowerCase().includes('option'))
    ) {
      options.push(prop);
    } else {
      main.push(prop);
    }
  });
  
  return { mainProps: main, optionProps: options };
}, [properties]);

  // 🔥 Determinar si el nodo necesita credenciales
  const nodeCredentials = nodeDefinition?.credentials || [];
  const needsCredentials = nodeCredentials.length > 0;
  const serviceType = nodeDefinition?.name ? getServiceType(nodeDefinition.name) : '';

  // ============ Render ============
  return (
    <div className={`${styles.container} ${darkMode ? styles.dark : ''}`}>
      {/* Quick Actions Bar */}
      <div className={styles.actionsBar}>
        <button
          className={`${styles.actionBtn} ${styles.primary}`}
          onClick={onExecute}
          disabled={isRunning || readOnly}
          title={needsCredentials && !hasCredentials ? 'Configure credentials first' : 'Test node'}
        >
          {isRunning ? (
            <>
              <Loader2 size={14} className={styles.spinning} />
              <span>Running</span>
            </>
          ) : (
            <>
              <Play size={14} />
              <span>Test</span>
            </>
          )}
        </button>
        
        <button
          className={styles.actionBtn}
          onClick={onDuplicate}
          disabled={readOnly}
          title="Duplicate node"
        >
          <Copy size={14} />
        </button>
        
        <button
          className={`${styles.actionBtn} ${styles.danger}`}
          onClick={onDelete}
          disabled={readOnly}
          title="Delete node"
        >
          <Trash2 size={14} />
        </button>
      </div>
      
      {/* Scrollable Content */}
      <div className={styles.content}>
        {/* 🔥 CREDENTIAL SELECTOR - Antes de las propiedades */}
        {needsCredentials && (
          <CredentialSelector
            serviceType={serviceType}
            credentialConfigs={nodeCredentials.map(c => ({
              name: c.name,
              displayName: c.displayName,
              required: c.required,
            }))}
            selectedCredentialType={parameters.authentication}
            onCredentialTypeChange={(type) => onParameterChange('authentication', type)}
            onCredentialsSaved={onCredentialsSaved}
            darkMode={darkMode}
            readOnly={readOnly}
          />
        )}

        {properties.length === 0 && !needsCredentials ? (
          <div className={styles.empty}>
            <Settings size={32} className={styles.emptyIcon} />
            <p className={styles.emptyTitle}>No configuration needed</p>
            <span className={styles.emptyText}>This node works out of the box</span>
          </div>
        ) : (
          <div className={styles.fields}>
            {/* Main Properties */}
            {mainProps.map((prop) => (
              <PropertyField
                key={prop.name}
                property={prop}
                value={parameters[prop.name]}
                onChange={onParameterChange}
                allValues={parameters}
                readOnly={readOnly}
                darkMode={darkMode}
              />
            ))}
            
            {/* Options/Additional Fields Section */}
            {optionProps.length > 0 && (
              <div className={styles.section}>
                <h4 className={styles.sectionTitle}>
                  <Settings size={14} />
                  Advanced Options
                </h4>
                {optionProps.map((prop) => (
                  <PropertyField
                    key={prop.name}
                    property={prop}
                    value={parameters[prop.name]}
                    onChange={onParameterChange}
                    allValues={parameters}
                    readOnly={readOnly}
                    darkMode={darkMode}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      
      {/* Node Info Footer */}
      {nodeDefinition && (
        <div className={styles.footer}>
          <span className={styles.footerLabel}>Node</span>
          <span className={styles.footerValue}>{nodeDefinition.displayName}</span>
          {nodeDefinition.version && (
            <>
              <span className={styles.footerLabel}>v</span>
              <span className={styles.footerValue}>
                {Array.isArray(nodeDefinition.version) 
                  ? Math.max(...nodeDefinition.version)
                  : nodeDefinition.version}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default NodeSettings;