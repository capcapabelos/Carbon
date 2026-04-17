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
  Plus,
  Pencil,
} from 'lucide-react';
import type { Node } from 'reactflow';
import type {
  INodeTypeDescription,
  INodeProperties,
  INodePropertyOptions,
  INodePropertyCollection,
} from '@/lib/canvas/types/index';

// 🔥 Importar CredentialSelector
import { CredentialSelector } from './CredentialSelector';

// 🔥 Webhook URL helper
import { getWebhookUrl } from './WebhookPanel';

// 🔥 Expression Editor + Modal + Icon
import { ExpressionEditor } from './ExpressionEditor';
import { ExpressionModal } from './ExpressionModal';
import { CodeEditorModal } from './CodeEditorModal';
import { FxIcon } from './FxIcon';

// 🔥 Dynamic options loading
import { useLoadOptions, type LoadedOption } from '@/hooks/useLoadOptions';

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
  // 🔥 Webhook URL section
  isWebhook?: boolean;
  webhookPath?: string;
  webhookHttpMethod?: string;
}

interface PropertyFieldProps {
  property: INodeProperties;
  value: any;
  onChange: (name: string, value: any) => void;
  allValues: Record<string, any>;
  readOnly?: boolean;
  darkMode?: boolean;
  nodeType?: string;
  /** Whether this field is currently in expression mode */
  isExpression?: boolean;
  /** Toggle between fixed/expression mode */
  onToggleExpression?: () => void;
  /** Input data from previous node for expression preview */
  inputData?: any;
  /** Open the full expression modal for this field */
  onOpenExpressionModal?: () => void;
  /** Global expression fields set — passed to sub-fields in collections */
  _expressionFields?: Set<string>;
  /** Global toggle — passed to sub-fields in collections */
  _toggleExpression?: (key: string) => void;
  /** Global modal opener — passed to sub-fields in collections */
  _openExprModal?: (key: string) => void;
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

function StringField({ property, value, onChange, readOnly, darkMode }: PropertyFieldProps) {
  const isPassword = property.typeOptions?.password;
  const rows = property.typeOptions?.rows;
  const editor = property.typeOptions?.editor;
  const isCodeEditor = editor === 'jsEditor' || editor === 'codeNodeEditor' || editor === 'pyEditor';
  const [codeModalOpen, setCodeModalOpen] = useState(false);

  // Code editor fields — show inline preview + pencil to open full editor
  if (isCodeEditor) {
    const codeValue = value ?? property.default ?? '';
    const lineCount = String(codeValue).split('\n').length;
    return (
      <>
        <div className={styles.codeEditorWrapper}>
          <div className={styles.codeEditorInlineNumbers}>
            {String(codeValue).split('\n').slice(0, 6).map((_, i) => (
              <div key={i} className={styles.codeEditorLineNum}>{i + 1}</div>
            ))}
          </div>
          <textarea
            value={codeValue}
            onChange={(e) => onChange(property.name, e.target.value)}
            rows={Math.min(lineCount + 1, 8)}
            disabled={readOnly}
            className={styles.codeEditorTextarea}
            spellCheck={false}
          />
          <button
            type="button"
            className={styles.codeEditorExpandBtn}
            onClick={() => setCodeModalOpen(true)}
            title="Open full editor"
          >
            <Pencil size={13} />
          </button>
        </div>
        {codeModalOpen && (
          <CodeEditorModal
            title={`Edit ${property.displayName}`}
            value={codeValue}
            onSave={(val) => onChange(property.name, val)}
            onClose={() => setCodeModalOpen(false)}
            language={editor === 'pyEditor' ? 'python' : 'javascript'}
            darkMode={darkMode}
          />
        )}
      </>
    );
  }

  // Textarea for multiple rows
  if (rows && rows > 1) {
    return (
      <textarea
        value={value ?? property.default ?? ''}
        onChange={(e) => onChange(property.name, e.target.value)}
        placeholder={property.placeholder || `Enter ${property.displayName.toLowerCase()}...`}
        rows={rows || 4}
        disabled={readOnly}
        className={styles.textarea}
        spellCheck={false}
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

function OptionsField({ property, value, onChange, readOnly, allValues, nodeType }: PropertyFieldProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const dropdownRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);

  // Detect if this property uses dynamic loading
  const loadMethod = property.typeOptions?.loadOptionsMethod;
  const loadDependsOn = property.typeOptions?.loadOptionsDependsOn || [];

  // Build dependency values for the API call
  const depValues = React.useMemo(() => {
    const deps: Record<string, any> = {};
    loadDependsOn.forEach((key: string) => {
      if (allValues[key] !== undefined) deps[key] = allValues[key];
    });
    return deps;
  }, [loadDependsOn.join(','), ...loadDependsOn.map(k => allValues[k])]);

  // Dynamic options loading
  const {
    options: dynamicOptions,
    isLoading: isDynamicLoading,
    error: dynamicError,
  } = useLoadOptions({
    nodeType: nodeType || '',
    method: loadMethod,
    dependencyValues: depValues,
    enabled: !!loadMethod && !!nodeType,
  });

  // Merge static + dynamic options
  const staticOptions = (property.options || []) as INodePropertyOptions[];
  const allOptions: { name: string; value: any; description?: string }[] = loadMethod
    ? dynamicOptions
    : staticOptions;

  // Show search input when there are many options (>6)
  const showSearch = allOptions.length > 6;

  // Filter options by search query
  const filteredOptions = useMemo(() => {
    if (!searchQuery.trim()) return allOptions;
    const q = searchQuery.toLowerCase();
    return allOptions.filter(o =>
      o.name.toLowerCase().includes(q) ||
      String(o.value).toLowerCase().includes(q) ||
      (o.description && o.description.toLowerCase().includes(q))
    );
  }, [allOptions, searchQuery]);

  const selectedOption = allOptions.find(o => o.value === value) || allOptions.find(o => o.value === property.default);

  // Close dropdown on click outside
  React.useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as HTMLElement)) {
        setIsOpen(false);
        setSearchQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Auto-focus search input when dropdown opens
  React.useEffect(() => {
    if (isOpen && showSearch) {
      // Small delay to let the dropdown animate in
      const timer = setTimeout(() => searchInputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [isOpen, showSearch]);

  const handleToggle = () => {
    if (readOnly || isDynamicLoading) return;
    if (isOpen) {
      setIsOpen(false);
      setSearchQuery('');
    } else {
      setIsOpen(true);
    }
  };

  return (
    <div className={styles.selectWrapper} ref={dropdownRef}>
      <button
        type="button"
        className={styles.selectButton}
        onClick={handleToggle}
        disabled={readOnly || isDynamicLoading}
      >
        <span>
          {isDynamicLoading
            ? 'Loading...'
            : selectedOption?.name || (value || 'Select...')}
        </span>
        {isDynamicLoading ? (
          <Loader2 size={16} className={styles.spinning} />
        ) : (
          <ChevronDown size={16} className={`${styles.selectChevron} ${isOpen ? styles.open : ''}`} />
        )}
      </button>

      {dynamicError && (
        <p className={styles.fieldHint} style={{ color: '#ef4444', fontSize: '11px', marginTop: '4px' }}>
          {dynamicError}
        </p>
      )}

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.15 }}
            className={styles.selectDropdown}
          >
            {/* Search filter input */}
            {showSearch && (
              <div className={styles.selectSearchWrapper}>
                <input
                  ref={searchInputRef}
                  type="text"
                  className={styles.selectSearchInput}
                  placeholder="Search..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    // Select first match on Enter
                    if (e.key === 'Enter' && filteredOptions.length > 0) {
                      onChange(property.name, filteredOptions[0].value);
                      setIsOpen(false);
                      setSearchQuery('');
                    }
                    // Close on Escape
                    if (e.key === 'Escape') {
                      setIsOpen(false);
                      setSearchQuery('');
                    }
                  }}
                />
              </div>
            )}

            {/* Options list */}
            <div className={styles.selectOptionsList}>
              {filteredOptions.length === 0 ? (
                <div className={styles.selectOption} style={{ opacity: 0.5, cursor: 'default' }}>
                  <span className={styles.optionName}>
                    {isDynamicLoading ? 'Loading...' : searchQuery ? 'No matches found' : 'No options available'}
                  </span>
                </div>
              ) : (
                filteredOptions.map((option) => (
                  <button
                    key={String(option.value)}
                    type="button"
                    className={`${styles.selectOption} ${option.value === value ? styles.selected : ''}`}
                    onClick={() => {
                      onChange(property.name, option.value);
                      setIsOpen(false);
                      setSearchQuery('');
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
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MultiOptionsField({ property, value, onChange, readOnly }: PropertyFieldProps) {
  const options = (property.options || []) as INodePropertyOptions[];
  const selectedValues: any[] = Array.isArray(value) ? value : [];
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = React.useRef<HTMLDivElement>(null);

  const toggleOption = (optionValue: any) => {
    if (readOnly) return;
    const newValues = selectedValues.includes(optionValue)
      ? selectedValues.filter(v => v !== optionValue)
      : [...selectedValues, optionValue];
    onChange(property.name, newValues);
  };

  // Display label: show selected option names
  const displayLabel = useMemo(() => {
    if (selectedValues.length === 0) return 'Select...';
    const names = selectedValues
      .map(v => options.find(o => o.value === v)?.name || String(v))
      .slice(0, 2);
    return selectedValues.length > 2
      ? `${names.join(', ')} +${selectedValues.length - 2}`
      : names.join(', ');
  }, [selectedValues, options]);

  // Close on outside click
  React.useEffect(() => {
    if (!isOpen) return;
    const handle = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as HTMLElement)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [isOpen]);

  return (
    <div className={styles.selectWrapper} ref={dropdownRef}>
      <button
        type="button"
        className={styles.selectButton}
        onClick={() => !readOnly && setIsOpen(!isOpen)}
        disabled={readOnly}
      >
        <span>{displayLabel}</span>
        <ChevronDown size={16} className={`${styles.selectChevron} ${isOpen ? styles.open : ''}`} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.15 }}
            className={styles.selectDropdown}
          >
            <div className={styles.selectOptionsList}>
              {options.map((option) => {
                const isSelected = selectedValues.includes(option.value);
                return (
                  <button
                    key={String(option.value)}
                    type="button"
                    className={`${styles.selectOption} ${isSelected ? styles.selected : ''}`}
                    onClick={() => toggleOption(option.value)}
                  >
                    <div className={styles.optionContent}>
                      <span className={styles.optionName}>{option.name}</span>
                      {option.description && (
                        <span className={styles.optionDescription}>{option.description}</span>
                      )}
                    </div>
                    {isSelected && <Check size={16} />}
                  </button>
                );
              })}
            </div>
          </motion.div>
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
        className={`${styles.textarea} ${styles.codeEditor} ${error ? styles.hasError : ''}`}
        rows={6}
        spellCheck={false}
      />
      {error && <span className={styles.errorText}>{error}</span>}
    </div>
  );
}

// ============================================================================
// DISPLAY OPTIONS EVALUATOR — shared helper for sub-property visibility
// ============================================================================

function isPropertyVisible(prop: INodeProperties, siblingValues: Record<string, any>): boolean {
  const displayOptions = prop.displayOptions;
  if (!displayOptions) return true;

  if (displayOptions.show) {
    for (const [key, conditions] of Object.entries(displayOptions.show)) {
      if (key.startsWith('@')) continue;
      const currentValue = siblingValues[key];
      const conditionsArray = conditions as any[];
      if (currentValue === undefined && conditionsArray?.length > 0) return false;
      if (!conditionsArray?.some((c: any) => currentValue === c)) return false;
    }
  }

  if (displayOptions.hide) {
    for (const [key, conditions] of Object.entries(displayOptions.hide)) {
      const currentValue = siblingValues[key];
      const conditionsArray = conditions as any[];
      if (conditionsArray?.some((c: any) => currentValue === c)) return false;
    }
  }

  return true;
}

// ============================================================================
// FIXED COLLECTION ENTRY — single entry within a multipleValues group
// ============================================================================

function FixedCollectionEntry({
  index,
  entryValues,
  subProperties,
  onEntryChange,
  onRemove,
  canRemove,
  groupDisplayName,
  readOnly,
  darkMode,
  nodeType,
  expressionFields,
  onToggleExpression,
  inputData,
  onOpenExpressionModal,
  entryKeyPrefix,
}: {
  index: number;
  entryValues: Record<string, any>;
  subProperties: INodeProperties[];
  onEntryChange: (index: number, name: string, value: any) => void;
  onRemove: (index: number) => void;
  canRemove: boolean;
  groupDisplayName: string;
  readOnly?: boolean;
  darkMode?: boolean;
  nodeType?: string;
  expressionFields?: Set<string>;
  onToggleExpression?: (key: string) => void;
  inputData?: any;
  onOpenExpressionModal?: (key: string) => void;
  entryKeyPrefix?: string;
}) {
  const [isExpanded, setIsExpanded] = useState(true);

  // Build effective values: defaults + user values
  const effectiveValues = useMemo(() => {
    const defaults: Record<string, any> = {};
    subProperties.forEach((p) => {
      if (p.default !== undefined) defaults[p.name] = p.default;
    });
    return { ...defaults, ...entryValues };
  }, [entryValues, subProperties]);

  // Filter sub-properties by displayOptions against sibling values
  const visibleProps = useMemo(
    () => subProperties.filter((p) => isPropertyVisible(p, effectiveValues)),
    [subProperties, effectiveValues]
  );

  return (
    <div className={styles.fixedCollectionEntry}>
      <div className={styles.fixedCollectionEntryHeader}>
        <button
          type="button"
          className={styles.collectionHeader}
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <ChevronRight
            size={14}
            className={`${styles.collectionChevron} ${isExpanded ? styles.expanded : ''}`}
          />
          <span>{groupDisplayName} {index + 1}</span>
        </button>
        {canRemove && !readOnly && (
          <button
            type="button"
            className={styles.fixedCollectionRemoveBtn}
            onClick={() => onRemove(index)}
            title="Remove"
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className={styles.collectionContent}
          >
            {visibleProps.map((subProp) => {
              const exprKey = entryKeyPrefix ? `${entryKeyPrefix}.${subProp.name}` : subProp.name;
              return (
                <PropertyField
                  key={subProp.name}
                  property={subProp}
                  value={effectiveValues[subProp.name]}
                  onChange={(name, val) => onEntryChange(index, name, val)}
                  allValues={effectiveValues}
                  readOnly={readOnly}
                  darkMode={darkMode}
                  nodeType={nodeType}
                  isExpression={expressionFields?.has(exprKey)}
                  onToggleExpression={onToggleExpression ? () => onToggleExpression(exprKey) : undefined}
                  inputData={inputData}
                  onOpenExpressionModal={onOpenExpressionModal ? () => onOpenExpressionModal(exprKey) : undefined}
                />
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ============================================================================
// COLLECTION FIELD — handles both collection and fixedCollection types
// ============================================================================

function CollectionField({ property, value, onChange, allValues, readOnly, darkMode, nodeType, inputData, _expressionFields, _toggleExpression, _openExprModal }: PropertyFieldProps) {
  const isFixedCollection = property.type === 'fixedCollection';
  const multipleValues = property.typeOptions?.multipleValues === true;

  // ── fixedCollection: options are INodePropertyCollection[] with { name, displayName, values }
  if (isFixedCollection) {
    const groups = (property.options || []).filter(
      (o): o is INodePropertyCollection => 'values' in o
    );

    // Current collection value: { [groupName]: [...entries] }
    const collectionValue: Record<string, any[]> = value ?? property.default ?? {};

    const handleEntryChange = (groupName: string, index: number, fieldName: string, fieldValue: any) => {
      const entries = [...(collectionValue[groupName] || [])];
      entries[index] = { ...entries[index], [fieldName]: fieldValue };
      onChange(property.name, { ...collectionValue, [groupName]: entries });
    };

    const handleAddEntry = (groupName: string, subProperties: INodeProperties[]) => {
      const defaults: Record<string, any> = {};
      subProperties.forEach((p) => {
        if (p.default !== undefined) defaults[p.name] = p.default;
      });
      const entries = [...(collectionValue[groupName] || []), defaults];
      onChange(property.name, { ...collectionValue, [groupName]: entries });
    };

    const handleRemoveEntry = (groupName: string, index: number) => {
      const entries = [...(collectionValue[groupName] || [])];
      entries.splice(index, 1);
      onChange(property.name, { ...collectionValue, [groupName]: entries });
    };

    // Count total entries across all groups
    const totalEntries = Object.values(collectionValue).reduce(
      (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
      0
    );

    return (
      <div className={styles.collection}>
        <div className={styles.fixedCollectionTitle}>
          <span>{property.displayName}</span>
          {multipleValues && (
            <button
              type="button"
              className={styles.fixedCollectionAddBtn}
              onClick={() => {
                if (groups.length > 0) handleAddEntry(groups[0].name, groups[0].values);
              }}
              disabled={readOnly}
              title={property.placeholder || 'Add Rule'}
            >
              <Plus size={14} />
            </button>
          )}
        </div>

        {groups.map((group) => {
          const entries: Record<string, any>[] = Array.isArray(collectionValue[group.name])
            ? collectionValue[group.name]
            : [];

          if (entries.length === 0 && !multipleValues) {
            // Single-value mode with no entry: show fields directly
            return null;
          }

          return (
            <div key={group.name}>
              {entries.map((entry, idx) => (
                <FixedCollectionEntry
                  key={idx}
                  index={idx}
                  entryValues={entry || {}}
                  subProperties={group.values}
                  onEntryChange={(i, name, val) => handleEntryChange(group.name, i, name, val)}
                  onRemove={(i) => handleRemoveEntry(group.name, i)}
                  canRemove={multipleValues && entries.length > 1}
                  groupDisplayName={group.displayName}
                  readOnly={readOnly}
                  darkMode={darkMode}
                  nodeType={nodeType}
                  expressionFields={_expressionFields}
                  onToggleExpression={_toggleExpression}
                  inputData={inputData}
                  onOpenExpressionModal={_openExprModal}
                  entryKeyPrefix={`${property.name}.${group.name}[${idx}]`}
                />
              ))}
            </div>
          );
        })}

        {multipleValues && !readOnly && (
          <button
            type="button"
            className={styles.fixedCollectionAddRule}
            onClick={() => {
              if (groups.length > 0) handleAddEntry(groups[0].name, groups[0].values);
            }}
          >
            <Plus size={14} />
            <span>{property.placeholder || 'Add Rule'}</span>
          </button>
        )}
      </div>
    );
  }

  // ── Regular collection: flat sub-properties
  const [isExpanded, setIsExpanded] = useState(false);
  const collectionValues = value ?? {};
  const subProperties = (property.options || []).filter(
    (p): p is INodeProperties => 'type' in p
  );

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
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className={styles.collectionContent}
          >
            {subProperties.map((subProp) => {
              const exprKey = `${property.name}.${subProp.name}`;
              return (
                <PropertyField
                  key={subProp.name}
                  property={subProp}
                  value={collectionValues[subProp.name]}
                  onChange={handleSubChange}
                  allValues={collectionValues}
                  readOnly={readOnly}
                  darkMode={darkMode}
                  nodeType={nodeType}
                  isExpression={_expressionFields?.has(exprKey)}
                  onToggleExpression={_toggleExpression ? () => _toggleExpression(exprKey) : undefined}
                  inputData={inputData}
                  onOpenExpressionModal={_openExprModal ? () => _openExprModal(exprKey) : undefined}
                  _expressionFields={_expressionFields}
                  _toggleExpression={_toggleExpression}
                  _openExprModal={_openExprModal}
                />
              );
            })}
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

// ============================================================================
// NESTED VALUE HELPERS — for compound keys like "fields.values[0].stringValue"
// ============================================================================

function getNestedValue(obj: Record<string, any>, path: string): any {
  if (!path || !obj) return undefined;
  // Simple flat key first
  if (path in obj) return obj[path];
  // Parse path: split on . and [N]
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  let current: any = obj;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

function setNestedValue(obj: Record<string, any>, path: string, value: any): Record<string, any> {
  if (!path) return obj;
  // Simple flat key
  if (!path.includes('.') && !path.includes('[')) {
    return { ...obj, [path]: value };
  }
  const result = JSON.parse(JSON.stringify(obj)); // deep clone
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  let current: any = result;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    const nextKey = parts[i + 1];
    if (!(key in current) || current[key] === null || current[key] === undefined) {
      current[key] = /^\d+$/.test(nextKey) ? [] : {};
    }
    current = current[key];
  }
  current[parts[parts.length - 1]] = value;
  return result;
}

// Fields that never get an expression toggle
const NO_EXPRESSION_TYPES = new Set([
  'boolean', 'collection', 'fixedCollection', 'multiOptions', 'color', 'hidden', 'notice',
  'button', 'credentials', 'curlImport', 'resourceLocator', 'resourceMapper',
  'filter', 'assignmentCollection', 'workflowSelector',
]);
const NO_EXPRESSION_NAMES = new Set([
  'resource', 'operation', 'authentication', 'genericAuthType', 'nodeCredentialType',
  'mode', 'specifyQuery', 'specifyHeaders', 'specifyBody', 'contentType',
  'multipleMethods',
]);

function canFieldUseExpression(property: INodeProperties): boolean {
  if ((property as any).noDataExpression) return false;
  if (NO_EXPRESSION_TYPES.has(property.type as string)) return false;
  if (NO_EXPRESSION_NAMES.has(property.name)) return false;
  if ((property as any).isNodeSetting) return false;
  return true;
}

function PropertyField(props: PropertyFieldProps) {
  const { property, isExpression, onToggleExpression, inputData } = props;

  // Hidden fields
  if (property.type === 'hidden') return null;

  // Notice fields (no label wrapper)
  if (property.type === 'notice') return <NoticeField {...props} />;

  const supportsExpression = canFieldUseExpression(property);

  const renderField = () => {
    // If in expression mode, render ExpressionEditor instead of the native field
    if (isExpression && supportsExpression) {
      return (
        <ExpressionEditor
          value={typeof props.value === 'string' ? props.value : String(props.value ?? '')}
          onChange={(val) => props.onChange(property.name, val)}
          inputData={inputData}
          placeholder={property.placeholder || `e.g. {{ $json.${property.name} }}`}
          readOnly={props.readOnly}
          darkMode={props.darkMode}
          multiline={property.type === 'json' || (property.typeOptions as any)?.rows > 1}
          onOpenModal={props.onOpenExpressionModal}
        />
      );
    }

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

  // Expression toggle button (Fixed / Expression)
  const expressionToggle = supportsExpression && onToggleExpression ? (
    <div className={styles.exprToggle}>
      <button
        type="button"
        className={`${styles.exprToggleBtn} ${!isExpression ? styles.exprToggleActive : ''}`}
        onClick={isExpression ? onToggleExpression : undefined}
      >
        Fixed
      </button>
      <button
        type="button"
        className={`${styles.exprToggleBtn} ${styles.exprToggleFx} ${isExpression ? styles.exprToggleActive : ''}`}
        onClick={!isExpression ? onToggleExpression : undefined}
        title="Expression"
      >
        <FxIcon size={12} />
        <span>Expression</span>
      </button>
    </div>
  ) : null;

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
      <div className={styles.fieldLabelRow}>
        <label className={styles.fieldLabel}>
          {property.displayName}
          {property.required && <span className={styles.required}>*</span>}
        </label>
        {expressionToggle}
      </div>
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
// WEBHOOK URL SECTION — renders Test/Production URL tabs inside Settings
// ============================================================================

function WebhookUrlSection({
  webhookPath,
  httpMethod,
  darkMode,
}: {
  webhookPath: string;
  httpMethod: string;
  darkMode?: boolean;
}) {
  const [activeTab, setActiveTab] = useState<'test' | 'production'>('test');
  const [copied, setCopied] = useState(false);
  const copyRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // If no path yet, show a placeholder
  const displayPath = webhookPath || '...';

  const url = React.useMemo(
    () => webhookPath ? getWebhookUrl(webhookPath, activeTab) : '',
    [webhookPath, activeTab]
  );

  const methodColors: Record<string, string> = {
    GET: '#22c55e',
    POST: '#3b82f6',
    PUT: '#f59e0b',
    PATCH: '#a855f7',
    DELETE: '#ef4444',
    HEAD: '#6b7280',
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    if (copyRef.current) clearTimeout(copyRef.current);
    copyRef.current = setTimeout(() => setCopied(false), 2000);
  };

  React.useEffect(() => {
    return () => { if (copyRef.current) clearTimeout(copyRef.current); };
  }, []);

  return (
    <div className={styles.webhookUrlSection}>
      <label className={styles.webhookUrlLabel}>Webhook URLs</label>

      {/* Tab switcher */}
      <div className={styles.webhookUrlTabs}>
        <button
          className={`${styles.webhookUrlTab} ${activeTab === 'test' ? styles.webhookUrlTabActive : ''}`}
          onClick={() => setActiveTab('test')}
        >
          Test URL
        </button>
        <button
          className={`${styles.webhookUrlTab} ${activeTab === 'production' ? styles.webhookUrlTabActive : ''}`}
          onClick={() => setActiveTab('production')}
        >
          Production URL
        </button>
      </div>

      {/* URL row */}
      <div className={styles.webhookUrlRow}>
        <span
          className={styles.webhookMethodBadge}
          style={{ background: methodColors[httpMethod] || '#6b7280' }}
        >
          {httpMethod}
        </span>
        <div className={styles.webhookUrlText}>
          <code>{url || `Generating URL${displayPath}`}</code>
        </div>
        {url && (
          <button
            className={styles.webhookCopyBtn}
            onClick={handleCopy}
            title={copied ? 'Copied!' : 'Copy URL'}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        )}
      </div>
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
  isWebhook = false,
  webhookPath = '',
  webhookHttpMethod = 'GET',
}: NodeSettingsProps) {
  // 🔥 Expression mode state — tracks which fields are in expression mode
  const [expressionFields, setExpressionFields] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    const params = parameters || {};
    for (const [key, val] of Object.entries(params)) {
      if (typeof val === 'string' && val.startsWith('=')) {
        initial.add(key);
      }
    }
    return initial;
  });

  // Pending parameter changes from toggleExpression — deferred to useEffect
  // to avoid calling setState on parent during render. Uses queue for safety.
  const pendingParamChanges = React.useRef<Array<{ name: string; value: any }>>([]);
  const [paramChangeFlush, setParamChangeFlush] = useState(0);

  React.useEffect(() => {
    if (pendingParamChanges.current.length > 0) {
      const changes = [...pendingParamChanges.current];
      pendingParamChanges.current = [];
      for (const { name, value } of changes) {
        onParameterChange(name, value);
      }
    }
  }, [paramChangeFlush, onParameterChange]);

  const toggleExpression = useCallback((fieldName: string) => {
    setExpressionFields(prev => {
      const next = new Set(prev);
      if (next.has(fieldName)) {
        next.delete(fieldName);
        const currentVal = getNestedValue(parameters, fieldName);
        if (typeof currentVal === 'string' && currentVal.startsWith('=')) {
          pendingParamChanges.current.push({ name: fieldName, value: '' });
        }
      } else {
        next.add(fieldName);
        const currentVal = getNestedValue(parameters, fieldName);
        if (currentVal !== undefined && typeof currentVal === 'string' && !currentVal.startsWith('=')) {
          pendingParamChanges.current.push({ name: fieldName, value: `={{ ${currentVal} }}` });
        } else if (currentVal === undefined || currentVal === '') {
          pendingParamChanges.current.push({ name: fieldName, value: '=' });
        }
      }
      return next;
    });
    setParamChangeFlush(n => n + 1); // trigger the effect
  }, [parameters]);

  // Expression modal state — which field has the full editor open
  const [exprModalField, setExprModalField] = useState<string | null>(null);

  // All input items from previous node (for modal item navigation)
  const prevNodeItems = useMemo(() => {
    return node.data?.lastInput || node.data?.previousOutput || [];
  }, [node.data]);

  // Input data from previous node (for expression preview)
  const prevNodeData = useMemo(() => {
    const lastOutput = node.data?.lastInput?.[0] || node.data?.previousOutput?.[0];
    return lastOutput || null;
  }, [node.data]);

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
  // Filter credentials by their displayOptions — e.g. webhook only needs
  // credentials when authentication !== 'none'
  const nodeCredentials = useMemo(() => {
    const allCreds = nodeDefinition?.credentials || [];
    return allCreds.filter((cred: any) => {
      const displayOpts = cred.displayOptions;
      if (!displayOpts) return true;

      if (displayOpts.show) {
        for (const [key, conditions] of Object.entries(displayOpts.show)) {
          const currentValue = parameters[key];
          const conditionsArray = conditions as any[];
          if (currentValue === undefined && conditionsArray?.length > 0) return false;
          if (!conditionsArray?.some((c: any) => currentValue === c)) return false;
        }
      }

      if (displayOpts.hide) {
        for (const [key, conditions] of Object.entries(displayOpts.hide)) {
          const currentValue = parameters[key];
          const conditionsArray = conditions as any[];
          if (conditionsArray?.some((c: any) => currentValue === c)) return false;
        }
      }

      return true;
    });
  }, [nodeDefinition, parameters]);
  const needsCredentials = nodeCredentials.length > 0;
  const serviceType = nodeDefinition?.name ? getServiceType(nodeDefinition.name) : '';

  // Node type for dynamic options loading
  const nodeTypeName = nodeDefinition?.name || node.data?.nodeName || '';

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
        {/* 🔥 WEBHOOK URLs SECTION — Test/Production URLs at top of settings */}
        {isWebhook && (
          <WebhookUrlSection
            webhookPath={webhookPath || parameters.path || ''}
            httpMethod={webhookHttpMethod || parameters.httpMethod || 'GET'}
            darkMode={darkMode}
          />
        )}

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
                nodeType={nodeTypeName}
                isExpression={expressionFields.has(prop.name)}
                onToggleExpression={() => toggleExpression(prop.name)}
                inputData={prevNodeData}
                onOpenExpressionModal={() => setExprModalField(prop.name)}
                _expressionFields={expressionFields}
                _toggleExpression={toggleExpression}
                _openExprModal={setExprModalField}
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
                    isExpression={expressionFields.has(prop.name)}
                    onToggleExpression={() => toggleExpression(prop.name)}
                    inputData={prevNodeData}
                    onOpenExpressionModal={() => setExprModalField(prop.name)}
                    _expressionFields={expressionFields}
                    _toggleExpression={toggleExpression}
                    _openExprModal={setExprModalField}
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
      {/* 🔥 Expression Modal — full editor overlay */}
      {exprModalField && (
        <ExpressionModal
          value={getNestedValue(parameters, exprModalField) || '='}
          onSave={(val) => {
            // For simple keys, use onParameterChange directly
            // For nested keys, rebuild the params object
            if (!exprModalField.includes('.') && !exprModalField.includes('[')) {
              onParameterChange(exprModalField, val);
            } else {
              const updated = setNestedValue(parameters, exprModalField, val);
              // Find the top-level key and update it
              const topKey = exprModalField.split(/[.\[]/)[0];
              onParameterChange(topKey, updated[topKey]);
            }
          }}
          onClose={() => setExprModalField(null)}
          inputData={prevNodeItems}
          sourceNodeLabel={node.data?.label || 'Previous node'}
          darkMode={darkMode}
        />
      )}
    </div>
  );
}

export default NodeSettings;
