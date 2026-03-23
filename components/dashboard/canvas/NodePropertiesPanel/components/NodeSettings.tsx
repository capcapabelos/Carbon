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
}

interface PropertyFieldProps {
  property: INodeProperties;
  value: any;
  onChange: (name: string, value: any) => void;
  allValues: Record<string, any>;
  readOnly?: boolean;
  darkMode?: boolean;
  nodeType?: string;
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
            {visibleProps.map((subProp) => (
              <PropertyField
                key={subProp.name}
                property={subProp}
                value={effectiveValues[subProp.name]}
                onChange={(name, val) => onEntryChange(index, name, val)}
                allValues={effectiveValues}
                readOnly={readOnly}
                darkMode={darkMode}
                nodeType={nodeType}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ============================================================================
// COLLECTION FIELD — handles both collection and fixedCollection types
// ============================================================================

function CollectionField({ property, value, onChange, allValues, readOnly, darkMode, nodeType }: PropertyFieldProps) {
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
            {subProperties.map((subProp) => (
              <PropertyField
                key={subProp.name}
                property={subProp}
                value={collectionValues[subProp.name]}
                onChange={handleSubChange}
                allValues={collectionValues}
                readOnly={readOnly}
                darkMode={darkMode}
                nodeType={nodeType}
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