// components/sources/newsource/ConnectionDetailsStep.tsx
// Step 3: Connection Details — dynamic credential fields + OAuth + Data Protection panel
// v2.1: Conditional field rendering based on displayOptions.show + current credential values

'use client';

import React, { useState, useRef } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import NetworkConnectivityCard, { type EgressPolicy } from './NetworkConnectivityCard';

// ============================================================================
// OAUTH SERVICE LIST
// ============================================================================

const OAUTH_SERVICES = new Set([
  'microsoft', 'calendar', 'shopify',
]);

// ============================================================================
// FIELD FILTERING — v2.1: conditional display support
// ============================================================================

/**
 * Returns fields that should be visible given the current credential values.
 *
 * Logic:
 * 1. Fields with NO displayOptions.show → always visible (unless advanced/optional)
 * 2. Fields WITH displayOptions.show → visible only if parent field matches condition
 * 3. Toggle booleans that ONLY serve as parents for displayOptions → always visible
 * 4. Fields of type 'notice' or 'hidden' → never visible
 */
function getVisibleCredentialFields(
  fields: CredentialField[],
  credentials: Record<string, any>
): CredentialField[] {
  // Fields that are never shown in the form (notices ARE shown — info banners)
  const invisibleTypes = new Set(['hidden']);

  // Advanced optional fields to always hide
  const advancedOptionalFields = new Set([
    'domain', 'tls', 'allowUnauthorizedCerts', 'connectTimeout',
    'requestTimeout', 'tdsVersion', 'customEndpoints', 'temporaryCredentials',
    // S3 — used by canvas executors, not surfaced in the source wizard form.
    'forcePathStyle', 'ignoreSSLIssues',
    // Postgres — the structured host/port/database/user/password fields cover
    // the source wizard flow; the URI shortcut stays canvas-only.
    'connectionString',
  ]);

  return fields.filter(field => {
    // Never show hidden/notice
    if (invisibleTypes.has(field.type)) return false;

    // Skip advanced optional unless required
    if (advancedOptionalFields.has(field.name) && !field.required) return false;

    // If field has displayOptions.show, check conditions against current credentials
    if (field.displayOptions?.show) {
      for (const [parentField, allowedValues] of Object.entries(field.displayOptions.show)) {
        const currentValue = credentials[parentField] ?? getFieldDefault(fields, parentField);
        
        // allowedValues is an array of accepted values
        if (Array.isArray(allowedValues)) {
          if (!allowedValues.includes(currentValue)) return false;
        }
      }
    }

    return true;
  });
}

/**
 * Get the default value for a field by name
 */
function getFieldDefault(fields: CredentialField[], fieldName: string): any {
  const field = fields.find(f => f.name === fieldName);
  return field?.default;
}

// A JDBC-driver source (e.g. HBase via cdata) carries a driver descriptor on one
// of its fields → renders the JDBC-properties layout instead of a plain form.
function getJdbcDriverDescriptor(fields: CredentialField[]) {
  return fields.find(f => f.jdbcDriverDescriptor)?.jdbcDriverDescriptor;
}

// Credential keys rendered as JDBC property rows, in Foundry capture order.
const JDBC_PROPERTY_ORDER = ['password', 'server', 'user', 'authScheme', 'port'];

// Curated subset of cdata JDBC properties worth surfacing (the rest of the ~80
// are framework noise — caching/formatting — irrelevant to our dataset model).
// Focus: enterprise connectivity (Kerberos/Proxy/Firewall/TLS), sync tuning
// (paging/pooling), discovery scope, debugging, and the `Other` escape hatch.
const JDBC_CURATED_PROPERTIES = [
  'BatchSize', 'BrowsableSchemas', 'ConnectOnOpen', 'ConnectionLifeTime',
  'FirewallPassword', 'FirewallPort', 'FirewallServer', 'FirewallType', 'FirewallUser',
  'IncludeDisabledTables',
  'KerberosKDC', 'KerberosKeytabFile', 'KerberosRealm', 'KerberosSPN',
  'KerberosServiceKDC', 'KerberosServiceRealm', 'KerberosTicketCache', 'KerberosUser',
  'Logfile', 'LogModules', 'MaxLogFileCount', 'MaxLogFileSize', 'MaxRows',
  'Other', 'Pagesize',
  'PoolIdleTimeout', 'PoolMaxSize', 'PoolMinSize', 'PoolWaitTime',
  'ProxyAuthScheme', 'ProxyAutoDetect', 'ProxyExceptions', 'ProxyPassword',
  'ProxyPort', 'ProxyServer', 'ProxySSLType', 'ProxyUser',
  'SSLServerCert', 'Verbosity',
];

const JDBC_SECRET_RE = /password|secret|keytab|privatekey|token/i;

// Generic JDBC source (id 'jdbc') — the user brings their own driver .jar and
// picks the fully-qualified driver class. The full catalog Foundry exposes in
// its searchable "Driver class" combobox. Free-text custom classes are allowed
// on top of this list.
const JDBC_DRIVER_CLASSES: string[] = [
  'org.postgresql.Driver',
  'com.ibm.db2.jcc.DB2Driver',
  'net.sourceforge.jtds.jdbc.Driver',
  'com.ncr.teradata.TeraDriver',
  'oracle.jdbc.driver.OracleDriver',
  'oracle.jdbc.OracleDriver',
  'com.mysql.cj.jdbc.Driver',
  'com.mysql.jdbc.Driver',
  'com.sap.db.jdbc.Driver',
  'org.apache.hive.jdbc.HiveDriver',
  'com.netsuite.jdbc.openaccess.OpenAccessDriver',
  'weblogic.jdbcx.sybase.SybaseDataSource',
  'com.cloudera.impala.jdbc.Driver',
  'com.vertica.jdbc.Driver',
  'com.ddtek.jdbc.mongodb.MongoDBDriver',
  'com.simba.spark.jdbc41',
  'org.mariadb.jdbc.Driver',
  'com.sybase.jdbc4.jdbc.SybDriver',
  'org.firebirdsql.jdbc.FBDriver',
  'com.simba.cassandra.jdbc4.Driver',
  'com.simba.cassandra.jdbc4.DataSource',
  'com.simba.cassandra.jdbc41.Driver',
  'com.simba.cassandra.jdbc41.DataSource',
  'com.simba.cassandra.jdbc42.Driver',
  'com.simba.cassandra.jdbc42.DataSource',
  'io.trino.jdbc.TrinoDriver',
  'io.prestosql.jdbc.PrestoDriver',
  'com.facebook.presto.jdbc.PrestoDriver',
  'org.elasticsearch.xpack.sql.jdbc.EsDriver',
];

// Per-driver-class URL examples (seeds the URL placeholder + copy chip). Classes
// without an entry fall back to the generic PostgreSQL example.
const JDBC_URL_EXAMPLES: Record<string, string> = {
  'org.postgresql.Driver': 'jdbc:postgresql://localhost:5432/test',
  'com.ibm.db2.jcc.DB2Driver': 'jdbc:db2://localhost:50000/test',
  'net.sourceforge.jtds.jdbc.Driver': 'jdbc:jtds:sqlserver://localhost:1433/test',
  'com.ncr.teradata.TeraDriver': 'jdbc:teradata://localhost/DATABASE=test',
  'oracle.jdbc.driver.OracleDriver': 'jdbc:oracle:thin:@localhost:1521:orcl',
  'oracle.jdbc.OracleDriver': 'jdbc:oracle:thin:@localhost:1521:orcl',
  'com.mysql.cj.jdbc.Driver': 'jdbc:mysql://localhost:3306/test',
  'com.mysql.jdbc.Driver': 'jdbc:mysql://localhost:3306/test',
  'com.sap.db.jdbc.Driver': 'jdbc:sap://localhost:39015/?databaseName=test',
  'org.apache.hive.jdbc.HiveDriver': 'jdbc:hive2://localhost:10000/default',
  'com.cloudera.impala.jdbc.Driver': 'jdbc:impala://localhost:21050/default',
  'com.vertica.jdbc.Driver': 'jdbc:vertica://localhost:5433/test',
  'com.simba.spark.jdbc41': 'jdbc:spark://localhost:443/default',
  'org.mariadb.jdbc.Driver': 'jdbc:mariadb://localhost:3306/test',
  'org.firebirdsql.jdbc.FBDriver': 'jdbc:firebirdsql://localhost:3050/test',
  'io.trino.jdbc.TrinoDriver': 'jdbc:trino://localhost:8080/catalog/schema',
  'io.prestosql.jdbc.PrestoDriver': 'jdbc:presto://localhost:8080/catalog/schema',
  'com.facebook.presto.jdbc.PrestoDriver': 'jdbc:presto://localhost:8080/catalog/schema',
  'org.elasticsearch.xpack.sql.jdbc.EsDriver': 'jdbc:es://localhost:9200',
};

function makeId(): string {
  try { return crypto.randomUUID(); } catch { return 'p' + Math.random().toString(36).slice(2); }
}

// ============================================================================
// TYPES
// ============================================================================

interface ConnectionDetailsStepProps {
  integrationId: string;
  serviceName: string;
  credentials: Record<string, any>;
  onCredentialChange: (field: string, value: any) => void;
  userId?: string;
  onOAuthInitiate?: () => void;
  oauthConnected?: boolean;
  egressPolicies?: EgressPolicy[];
  onEgressPoliciesChange?: (v: EgressPolicy[]) => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectionDetailsStep({
  integrationId,
  serviceName,
  credentials,
  onCredentialChange,
  userId,
  onOAuthInitiate,
  oauthConnected,
  egressPolicies = [],
  onEgressPoliciesChange,
}: ConnectionDetailsStepProps) {
  const allFields = IntegrationRegistry.getCredentialFields(integrationId);
  const visibleFields = getVisibleCredentialFields(allFields, credentials);
  const isOAuth = OAUTH_SERVICES.has(integrationId);
  const [isConnecting, setIsConnecting] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const driverFileRef = useRef<HTMLInputElement>(null);
  const [driverClassOpen, setDriverClassOpen] = useState(false);
  const [driverClassQuery, setDriverClassQuery] = useState('');

  const integration = IntegrationRegistry.getById(integrationId);
  // Credential documentation URL (carried on each field as helpUrl). Drives the
  // "Parameter documentation" link on the first section card (Foundry parity).
  const docUrl = allFields.find(f => f.helpUrl)?.helpUrl || '';

  // JDBC-driver source (HBase via cdata, …) → JDBC-properties layout.
  const jdbcDescriptor = getJdbcDriverDescriptor(visibleFields);
  // User-added JDBC properties (beyond the 5 core) live in credentials so they
  // persist + flow to connect; each = { id, name, value, encrypted, custom }.
  const jdbcExtra: any[] = Array.isArray(credentials.jdbcExtraProperties) ? credentials.jdbcExtraProperties : [];
  const setJdbcExtra = (next: any[]) => onCredentialChange('jdbcExtraProperties', next);

  const handleOAuthConnect = async () => {
    if (!userId) {
      toast.error('Error', { description: 'User ID not available.' });
      return;
    }

    setIsConnecting(true);
    try {
      onOAuthInitiate?.();

      const response = await fetch(`/api/integrations/${integrationId}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });

      const data = await response.json();

      if (!response.ok || !data.authUrl) {
        throw new Error(data.message || data.error || 'Failed to initiate OAuth');
      }

      window.location.href = data.authUrl;
    } catch (err: any) {
      setIsConnecting(false);
      toast.error(`Error al conectar ${serviceName}`, {
        description: err.message,
      });
    }
  };

  // Renders a credential field label + "(required)" marker + optional secret-name tag.
  const renderLabel = (field: CredentialField) => (
    <label className={styles.wizFieldLabel}>
      {field.displayName}
      {field.requiredStrict && <span className={styles.wizRequiredText}> (required)</span>}
      {field.tag && <span className={styles.wizFieldTag}>{field.tag}</span>}
    </label>
  );

  // Repeatable string list (e.g. Kafka "Bootstrap servers"): inputs + × + Add.
  const renderStringList = (field: CredentialField) => {
    const raw = credentials[field.name];
    const list: string[] = Array.isArray(raw) && raw.length ? raw : [''];
    const update = (next: string[]) => onCredentialChange(field.name, next);
    return (
      <div key={field.name} className={styles.wizFieldGroup}>
        {field.description && (
          <span className={styles.wizFieldHint} style={{ marginBottom: 6 }}>{field.description}</span>
        )}
        <div className={styles.wizStringList}>
          {list.map((item, i) => (
            <div key={i} className={styles.wizStringListRow}>
              <input
                className={styles.wizFieldInput}
                placeholder={field.placeholder || ''}
                value={item}
                onChange={e => update(list.map((v, j) => (j === i ? e.target.value : v)))}
              />
              <button
                type="button"
                className={styles.wizStringListRemove}
                onClick={() => { const next = list.filter((_, j) => j !== i); update(next.length ? next : ['']); }}
                aria-label="Remove server"
              >×</button>
            </div>
          ))}
        </div>
        <button type="button" className={styles.wizStringListAdd} onClick={() => update([...list, ''])}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" />
          </svg>
          Add
        </button>
      </div>
    );
  };

  // Auth method as a radio-card grid (Kafka), with disabled options greyed.
  const renderRadioCards = (field: CredentialField, value: any) => (
    <div key={field.name} className={styles.wizFieldGroup}>
      <div className={styles.wizRadioGrid}>
        {(field.options || []).map(opt => {
          const disabled = (opt as any).disabled;
          const selected = String(value) === String(opt.value);
          return (
            <button
              key={String(opt.value)}
              type="button"
              disabled={disabled}
              onClick={() => { if (!disabled) onCredentialChange(field.name, opt.value); }}
              className={`${styles.wizRadioCard}${selected ? ' ' + styles.wizRadioCardSelected : ''}${disabled ? ' ' + styles.wizRadioCardDisabled : ''}`}
            >
              <span className={`${styles.wizRadioDot}${selected ? ' ' + styles.wizRadioDotOn : ''}`} />
              <span>{opt.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  // Renders a notice description, turning [text](url) markdown into links.
  const renderNoticeText = (text: string): React.ReactNode[] => {
    const parts: React.ReactNode[] = [];
    const re = /\[([^\]]+)\]\(([^)]+)\)/g;
    let last = 0; let m: RegExpExecArray | null; let i = 0;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parts.push(text.slice(last, m.index));
      parts.push(
        <a key={i++} href={m[2]} target="_blank" rel="noopener noreferrer" className={styles.wizNoticeLink}>
          {m[1]}
        </a>
      );
      last = m.index + m[0].length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
  };

  // Renders a single credential field (notice / options / boolean / text-password-number).
  const renderField = (field: CredentialField) => {
    const value = credentials[field.name]
      ?? (field.default !== undefined ? field.default : '');

    if (field.type === 'notice') {
      return (
        <div key={field.name} className={styles.wizNotice}>
          <span style={{ flexShrink: 0, marginTop: 1, display: 'inline-flex' }}>
            {renderIconByName('info-sign', 16, '#2d72d2')}
          </span>
          <span>{renderNoticeText(field.description || '')}</span>
        </div>
      );
    }

    if (field.type === 'stringList') {
      return renderStringList(field);
    }

    if (field.type === 'options' && field.options) {
      if (field.widget === 'radioCards') {
        return renderRadioCards(field, value);
      }
      return (
        <div key={field.name} className={styles.wizFieldGroup}>
          {renderLabel(field)}
          <select
            value={value}
            onChange={e => onCredentialChange(field.name, e.target.value)}
            className={styles.wizFieldInput}
          >
            {field.options.map(opt => (
              <option key={opt.value} value={opt.value} disabled={(opt as any).disabled}>
                {opt.name}
              </option>
            ))}
          </select>
          {field.description && (
            <span className={styles.wizFieldHint}>{field.description}</span>
          )}
        </div>
      );
    }

    if (field.type === 'boolean' && field.widget === 'toggle') {
      const on = value === true || value === 'true';
      // When on, reveal child fields (those whose displayOptions reference this
      // toggle) nested inside the same bordered card.
      const children = on
        ? visibleFields.filter(f => f.displayOptions?.show && Object.keys(f.displayOptions.show).includes(field.name))
        : [];
      return (
        <div key={field.name} className={styles.wizToggleCard}>
          <div className={styles.wizToggleRow}>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              className={`${styles.wizToggle}${on ? ' ' + styles.wizToggleOn : ''}`}
              onClick={() => onCredentialChange(field.name, !on)}
            >
              <span className={styles.wizToggleKnob} />
            </button>
            <span className={styles.wizToggleLabel}>{field.displayName}</span>
          </div>
          {children.length > 0 && (
            <div className={styles.wizToggleBody}>
              {children.map(renderField)}
            </div>
          )}
        </div>
      );
    }

    if (field.type === 'boolean') {
      return (
        <div key={field.name} className={styles.wizFieldGroup}>
          <label className={styles.wizCheckboxLabel}>
            <input
              type="checkbox"
              checked={value === true || value === 'true'}
              onChange={e => onCredentialChange(field.name, e.target.checked)}
              className={styles.wizCheckbox}
            />
            <span>{field.displayName}</span>
          </label>
          {field.description && (
            <span className={styles.wizFieldHint} style={{ marginLeft: 24 }}>{field.description}</span>
          )}
        </div>
      );
    }

    const isPassword = field.typeOptions?.password || field.type === 'password';
    const showEncrypted = isPassword || !!field.encrypted;
    const showError = !!field.requiredStrict && (value === '' || value == null);
    return (
      <div key={field.name} className={styles.wizFieldGroup}>
        {renderLabel(field)}
        <div className={styles.wizInputWrap}>
          <input
            type={isPassword ? 'password' : field.type === 'number' ? 'number' : 'text'}
            placeholder={field.placeholder || 'Value'}
            value={value}
            onChange={e => onCredentialChange(
              field.name,
              field.type === 'number' ? Number(e.target.value) : e.target.value
            )}
            className={`${styles.wizFieldInput}${showError ? ' ' + styles.wizFieldInputInvalid : ''}`}
          />
          {showEncrypted && <span className={styles.wizEncryptedBadge}>Encrypted</span>}
        </div>
        {showError ? (
          <span className={styles.wizFieldError}>{field.displayName} is required</span>
        ) : field.description ? (
          <span className={styles.wizFieldHint}>{field.description}</span>
        ) : null}
      </div>
    );
  };

  // Source identity (logo + name + Documentation), shown above the fields for
  // single-card sources (HBase, Snowflake, …). Sectioned sources (S3) omit it.
  const identityCard = integration && (
    <div className={styles.wizSourceCard}>
      <div className={styles.wizSourceLogo}>
        <Image
          src={integration.logo}
          alt={integration.name}
          fill
          style={{
            objectFit: 'contain',
            transform: integration.id === 'azure' ? 'scale(2.2)' : undefined,
          }}
        />
      </div>
      <div className={styles.wizSourceInfo}>
        <span className={styles.wizSourceName}>{integration.name}</span>
        {integration.description && (
          <span className={styles.wizSourceSubtitle}>{integration.description}</span>
        )}
      </div>
      {/* UI-only por ahora — sin destino real todavía */}
      <button type="button" className={styles.wizDocBtn}>
        Documentation
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 17 17 7M7 7h10v10" />
        </svg>
      </button>
    </div>
  );

  // Network connectivity card — Foundry-style Egress Policies, shared across ALL
  // source layouts (unlike the REST-API-only "egress domains" section further
  // below). Governance/traceability only — never gates "Save and continue".
  const networkConnectivityCard = onEgressPoliciesChange ? (
    <NetworkConnectivityCard
      integrationId={integrationId}
      credentials={credentials}
      value={egressPolicies}
      onChange={onEgressPoliciesChange}
    />
  ) : null;

  // Data Protection card — shared between the JDBC layout and the default return.
  const dataProtectionCard = (
    <div className={styles.wizCard}>
      <h4 className={styles.wizCardHeading}>Protección de datos</h4>
      <p className={styles.dpDescription}>
        Todos los datos y credenciales importados desde {serviceName} están protegidos por las siguientes medidas de seguridad.
      </p>
      <div className={styles.dpGrid}>
        <div className={styles.dpItem}>
          <div className={styles.dpItemIcon}>
            {renderIconByName('lock', 16, '#238551')}
          </div>
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Credenciales encriptadas</span>
            <span className={styles.dpItemDesc}>AES-256 en reposo. Las credenciales nunca se exponen en logs ni respuestas API.</span>
          </div>
          <span className={styles.dpItemStatus}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
              <circle cx="8" cy="8" r="6" />
              <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
            </svg>
          </span>
        </div>
        <div className={styles.dpItem}>
          <div className={styles.dpItemIcon}>
            {renderIconByName('shield', 16, '#238551')}
          </div>
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Transporte seguro</span>
            <span className={styles.dpItemDesc}>Todas las conexiones utilizan TLS 1.2+ con certificados verificados.</span>
          </div>
          <span className={styles.dpItemStatus}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
              <circle cx="8" cy="8" r="6" />
              <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
            </svg>
          </span>
        </div>
        <div className={styles.dpItem}>
          <div className={styles.dpItemIcon}>
            {renderIconByName('clip', 16, '#238551')}
          </div>
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Aislamiento de datos</span>
            <span className={styles.dpItemDesc}>Cada workspace opera con Row Level Security. Tus datos son invisibles para otros usuarios.</span>
          </div>
          <span className={styles.dpItemStatus}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
              <circle cx="8" cy="8" r="6" />
              <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
            </svg>
          </span>
        </div>
        <div className={styles.dpItem}>
          <div className={styles.dpItemIcon}>
            {renderIconByName('git-repo', 16, '#238551')}
          </div>
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Registro de actividad</span>
            <span className={styles.dpItemDesc}>Cada conexión, sync y acceso a datos queda registrado con timestamp y usuario.</span>
          </div>
          <span className={styles.dpItemStatus}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="#238551">
              <circle cx="8" cy="8" r="6" />
              <path d="M5 8l2 2 4-4" stroke="#fff" strokeWidth="1.5" fill="none" />
            </svg>
          </span>
        </div>
      </div>
    </div>
  );

  // ── JDBC-driver layout (HBase via cdata): read-only URL + Driver class, then
  //    a key-value JDBC-properties editor. ──
  const renderJdbcPropertyRow = (field: CredentialField) => {
    const value = credentials[field.name] ?? (field.default ?? '');
    const requirement = field.jdbcPropertyRequirement ?? (field.required ? 'Required' : 'Recommended');
    const isPassword = field.typeOptions?.password || field.type === 'password';
    const showError = !!field.requiredStrict && (value === '' || value == null);
    return (
      <div key={field.name} className={styles.wizJdbcPropertyRow}>
        <div className={styles.wizJdbcPropertyKey}>
          <span className={styles.wizJdbcPropertyName}>{field.displayName}</span>
          <span className={requirement === 'Required' ? styles.wizJdbcBadgeRequired : styles.wizJdbcBadgeRecommended}>
            {requirement}
          </span>
        </div>
        <span className={styles.wizJdbcColon}>:</span>
        <div className={styles.wizJdbcPropertyValue}>
          {field.type === 'options' && field.options ? (
            <select
              value={value}
              onChange={e => onCredentialChange(field.name, e.target.value)}
              className={styles.wizFieldInput}
            >
              {field.options.map(o => (
                <option key={o.value} value={o.value} disabled={(o as any).disabled}>{o.name}</option>
              ))}
            </select>
          ) : (
            <div className={styles.wizInputWrap}>
              <input
                type={isPassword ? 'password' : field.type === 'number' ? 'number' : 'text'}
                placeholder={field.placeholder || 'Value'}
                value={value}
                onChange={e => onCredentialChange(field.name, field.type === 'number' ? Number(e.target.value) : e.target.value)}
                className={`${styles.wizFieldInput}${showError ? ' ' + styles.wizFieldInputInvalid : ''}`}
              />
              {isPassword && <span className={styles.wizEncryptedBadge}>Encrypted</span>}
            </div>
          )}
          {showError && <span className={styles.wizJdbcPropertyError}>Input is required</span>}
        </div>
        <button type="button" className={styles.wizJdbcRemoveBtn} disabled title="Core property" aria-label="Core property">⊖</button>
      </div>
    );
  };

  const addJdbcProp = (name: string, encrypted: boolean, custom: boolean) => {
    setJdbcExtra([...jdbcExtra, { id: makeId(), name, value: '', encrypted, custom }]);
  };
  const updateJdbcProp = (id: string, patch: Record<string, any>) => {
    setJdbcExtra(jdbcExtra.map(p => (p.id === id ? { ...p, ...patch } : p)));
  };
  const removeJdbcProp = (id: string) => {
    setJdbcExtra(jdbcExtra.filter(p => p.id !== id));
  };

  // An added JDBC property: a name pill above + an editable key input (same size
  // as the value, never the thick key-box), then the value (masked + Encrypted
  // badge when encrypted). Removable.
  const renderJdbcExtraRow = (prop: any) => {
    const isPassword = !!prop.encrypted || JDBC_SECRET_RE.test(prop.name || '');
    const showError = !prop.value;
    return (
      <div key={prop.id} className={styles.wizJdbcExtraRow}>
        {prop.name ? <span className={styles.wizJdbcExtraNameTag}>{prop.name}</span> : null}
        <div className={styles.wizJdbcPropertyRow}>
          <input
            className={styles.wizFieldInput}
            placeholder="key"
            value={prop.name}
            onChange={e => updateJdbcProp(prop.id, { name: e.target.value })}
          />
          <span className={styles.wizJdbcColon}>:</span>
          <div className={styles.wizJdbcPropertyValue}>
            <div className={styles.wizInputWrap}>
              <input
                type={isPassword ? 'password' : 'text'}
                placeholder="Value"
                value={prop.value}
                onChange={e => updateJdbcProp(prop.id, { value: e.target.value })}
                className={`${styles.wizFieldInput}${showError ? ' ' + styles.wizFieldInputInvalid : ''}`}
              />
              {isPassword && <span className={styles.wizEncryptedBadge}>Encrypted</span>}
            </div>
            {showError && <span className={styles.wizJdbcPropertyError}>Input is required</span>}
          </div>
          <button
            type="button"
            className={styles.wizJdbcRemoveBtn}
            onClick={() => removeJdbcProp(prop.id)}
            title="Remove property"
            aria-label="Remove property"
          >⊖</button>
        </div>
      </div>
    );
  };

  const renderJdbcForm = () => {
    const d = jdbcDescriptor!;
    const rows = JDBC_PROPERTY_ORDER
      .map(n => visibleFields.find(f => f.name === n))
      .filter((f): f is CredentialField => !!f);
    const usedNames = new Set(jdbcExtra.map(p => p.name));
    const availableCurated = JDBC_CURATED_PROPERTIES.filter(n => !usedNames.has(n));

    const readonlyField = (label: string, val: string, hint: string) => (
      <div className={styles.wizFieldGroup}>
        <label className={styles.wizFieldLabel}>{label}</label>
        <div className={styles.wizInputWrap}>
          <input className={`${styles.wizFieldInput} ${styles.wizFieldInputReadonly}`} value={val} disabled readOnly />
        </div>
        <span className={styles.wizFieldHint}>{hint}</span>
      </div>
    );

    return (
      <div className={styles.wizStepContent}>
        <h2 className={styles.wizStepTitle}>Source Setup</h2>
        <div className={styles.wizComputeBadge}>
          <span>Compute</span>
          <span className={styles.wizComputeWorker}>Node worker ▾</span>
        </div>

        <div className={styles.wizCard}>
          {/* Identity card with driver version */}
          <div className={styles.wizSourceCard}>
            <div className={styles.wizSourceLogo}>
              <Image
                src={integration!.logo}
                alt={integration!.name}
                fill
                style={{ objectFit: 'contain', transform: integration!.id === 'azure' ? 'scale(2.2)' : undefined }}
              />
            </div>
            <div className={styles.wizSourceInfo}>
              <span className={styles.wizSourceName}>{integration!.name}</span>
              <span className={styles.wizSourceSubtitle}>Driver version: {d.driverVersion}</span>
            </div>
            <button type="button" className={styles.wizDocBtn}>
              Documentation
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 17 17 7M7 7h10v10" />
              </svg>
            </button>
          </div>

          {/* Helper paragraph — plain text below the card */}
          <p className={styles.wizJdbcHelperText}>{renderNoticeText(d.helperText)}</p>

          {/* Read-only driver fields */}
          {readonlyField('URL', d.urlPrefix, 'Database connection URL')}
          {readonlyField('Driver class', d.driverClass, 'Fully-qualified driver class to use for connecting to the database')}

          <div className={styles.wizJdbcDivider} />

          {/* JDBC properties */}
          <h3 className={styles.wizJdbcPropertiesTitle}>JDBC properties</h3>
          <div style={{ marginBottom: 12 }}>
            <span className={`${styles.wizFieldTag} ${styles.wizJdbcCategoryChip}`}>Password</span>
          </div>
          <div className={styles.wizJdbcPropertiesGrid}>
            {rows.map(renderJdbcPropertyRow)}
            {jdbcExtra.map(renderJdbcExtraRow)}
          </div>

          <div className={styles.wizAddPropertyWrap}>
            <button type="button" className={styles.wizAddPropertyBtn} onClick={() => setShowAddMenu(v => !v)}>
              + Add property
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            {showAddMenu && (
              <>
                <div className={styles.wizAddMenuOverlay} onClick={() => setShowAddMenu(false)} />
                <div className={styles.wizAddMenu}>
                  <button
                    type="button"
                    className={styles.wizAddMenuItem}
                    onClick={() => { addJdbcProp('', false, true); setShowAddMenu(false); }}
                  >
                    {renderIconByName('property', 14, 'currentColor')}
                    New property
                  </button>
                  <button
                    type="button"
                    className={styles.wizAddMenuItem}
                    onClick={() => { addJdbcProp('', true, true); setShowAddMenu(false); }}
                  >
                    {renderIconByName('lock', 14, 'currentColor')}
                    New encrypted property
                  </button>
                  <div className={styles.wizAddMenuDivider} />
                  <div className={styles.wizAddMenuHeader}>Optional</div>
                  {availableCurated.map(name => (
                    <button
                      key={name}
                      type="button"
                      className={styles.wizAddMenuItem}
                      onClick={() => { addJdbcProp(name, JDBC_SECRET_RE.test(name), false); setShowAddMenu(false); }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <p className={styles.wizJdbcFooter}>
            Properties map passed to the JDBC driver. See{' '}
            <a href={d.propertiesDocUrl} target="_blank" rel="noopener noreferrer">properties documentation</a>.
          </p>
        </div>

        {networkConnectivityCard}
        {dataProtectionCard}
      </div>
    );
  };

  // ── Generic JDBC source (id 'jdbc') ──────────────────────────────────────
  // The user supplies a connection URL, picks a driver class, and uploads the
  // matching JDBC driver .jar(s). Mirrors the Foundry "Connection settings" card.
  const renderGenericJdbcForm = () => {
    const url: string = credentials.url ?? '';
    const driverClass: string = credentials.driverClass ?? '';
    const drivers: { name: string; size?: number }[] = Array.isArray(credentials.jdbcDrivers) ? credentials.jdbcDrivers : [];
    const selectedDriver: string = credentials.jdbcSelectedDriver ?? '';
    const urlExample = JDBC_URL_EXAMPLES[driverClass] ?? 'jdbc:postgresql://localhost:5432/test';

    const q = driverClassQuery.trim().toLowerCase();
    const filteredClasses = q
      ? JDBC_DRIVER_CLASSES.filter(c => c.toLowerCase().includes(q))
      : JDBC_DRIVER_CLASSES;
    const showCustomOption = !!q && !JDBC_DRIVER_CLASSES.some(c => c.toLowerCase() === q);
    const pickDriverClass = (c: string) => {
      onCredentialChange('driverClass', c);
      setDriverClassOpen(false);
      setDriverClassQuery('');
    };

    const onFiles = (files: FileList | null) => {
      if (!files || !files.length) return;
      const added = Array.from(files).map(f => ({ name: f.name, size: f.size }));
      const merged = [...drivers, ...added.filter(a => !drivers.some(d => d.name === a.name))];
      onCredentialChange('jdbcDrivers', merged);
      if (!selectedDriver && merged.length) onCredentialChange('jdbcSelectedDriver', merged[merged.length - 1].name);
    };

    return (
      <div className={styles.wizStepContent}>
        <h2 className={styles.wizStepTitle}>Source Setup</h2>

        <div className={styles.wizComputeBadge}>
          <span>Compute</span>
          <span className={styles.wizComputeWorker}>Node worker ▾</span>
        </div>

        <div className={styles.wizCard}>
          <h4 className={styles.wizCardHeading}>Connection settings</h4>

          <div className={styles.wizJdbcConnBody}>
          {/* URL */}
          <div className={styles.wizFieldGroup}>
            <label className={styles.wizFieldLabel}>URL</label>
            <input
              className={styles.wizFieldInput}
              placeholder={urlExample}
              value={url}
              onChange={e => onCredentialChange('url', e.target.value)}
            />
            <span className={styles.wizFieldHint}>
              Database connection URL. Example:{' '}
              <span className={styles.wizJdbcExampleChip}>
                <code>{urlExample}</code>
                <button
                  type="button"
                  className={styles.wizJdbcCopyBtn}
                  title="Copy example"
                  aria-label="Copy example"
                  onClick={() => { try { navigator.clipboard.writeText(urlExample); toast.success('Copied'); } catch {} }}
                >
                  {renderIconByName('clipboard', 12, 'currentColor')}
                </button>
              </span>
            </span>
            <span className={styles.wizFieldHint}>
              Consult your driver&rsquo;s documentation to properly construct a URL.
            </span>
          </div>

          {/* Driver class — searchable combobox + custom class */}
          <div className={styles.wizFieldGroup}>
            <label className={styles.wizFieldLabel}>Driver class</label>
            <div className={styles.wizJdbcCombo}>
              <button
                type="button"
                className={`${styles.wizFieldInput} ${styles.wizJdbcComboTrigger}`}
                onClick={() => setDriverClassOpen(o => !o)}
              >
                <span className={driverClass ? styles.wizJdbcComboValue : styles.wizJdbcComboPlaceholder}>
                  {driverClass || 'Select a driver class…'}
                </span>
                <span className={styles.wizJdbcSelectChevron} aria-hidden>▾</span>
              </button>
              {driverClassOpen && (
                <>
                  <div className={styles.wizJdbcComboBackdrop} onClick={() => setDriverClassOpen(false)} />
                  <div className={styles.wizJdbcComboPanel}>
                    <div className={styles.wizJdbcComboSearch}>
                      {renderIconByName('search', 13, '#8a9ba8')}
                      <input
                        autoFocus
                        className={styles.wizJdbcComboSearchInput}
                        placeholder="Start typing to filter or use a custom class…"
                        value={driverClassQuery}
                        onChange={e => setDriverClassQuery(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' && showCustomOption) { e.preventDefault(); pickDriverClass(driverClassQuery.trim()); }
                          if (e.key === 'Escape') setDriverClassOpen(false);
                        }}
                      />
                    </div>
                    <div className={styles.wizJdbcComboList}>
                      {filteredClasses.map(c => (
                        <button
                          key={c}
                          type="button"
                          className={`${styles.wizJdbcComboItem}${c === driverClass ? ' ' + styles.wizJdbcComboItemActive : ''}`}
                          onClick={() => pickDriverClass(c)}
                        >
                          <span className={styles.wizJdbcComboItemMain}>{c}</span>
                          <span className={styles.wizJdbcComboItemSub}>{c}</span>
                        </button>
                      ))}
                      {showCustomOption && (
                        <button
                          type="button"
                          className={styles.wizJdbcComboItem}
                          onClick={() => pickDriverClass(driverClassQuery.trim())}
                        >
                          <span className={styles.wizJdbcComboItemMain}>Use “{driverClassQuery.trim()}”</span>
                          <span className={styles.wizJdbcComboItemSub}>custom class</span>
                        </button>
                      )}
                      {!filteredClasses.length && !showCustomOption && (
                        <div className={styles.wizJdbcComboEmpty}>No matching driver class</div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
            {!driverClass && (
              <span className={styles.wizJdbcConnError}>Driver class cannot be empty.</span>
            )}
          </div>

          {/* Drivers — label on the left, upload zone on the right */}
          <div className={styles.wizJdbcDriversRow}>
            <label className={styles.wizFieldLabel}>Drivers</label>
            <div className={styles.wizJdbcDriversCol}>
              <div
                className={styles.wizJdbcDropzone}
                onClick={() => driverFileRef.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); onFiles(e.dataTransfer.files); }}
                role="button"
                tabIndex={0}
              >
                <div className={styles.wizJdbcDropzoneIcon}>
                  {renderIconByName('upload', 22, '#8a9ba8')}
                </div>
                {drivers.length === 0 ? (
                  <>
                    <span className={styles.wizJdbcDropzoneTitle}>No drivers uploaded</span>
                    <span className={styles.wizJdbcDropzoneDesc}>Please upload the required JDBC drivers</span>
                  </>
                ) : (
                  <>
                    <span className={styles.wizJdbcDropzoneTitle}>{drivers.length} driver{drivers.length > 1 ? 's' : ''} uploaded</span>
                    <span className={styles.wizJdbcDropzoneDesc}>Click or drop to add more JDBC drivers</span>
                  </>
                )}
              </div>

              <div className={styles.wizJdbcDriverPickRow}>
                <select
                  className={`${styles.wizFieldInput} ${styles.wizJdbcSelect}`}
                  value={selectedDriver}
                  onChange={e => onCredentialChange('jdbcSelectedDriver', e.target.value)}
                  disabled={drivers.length === 0}
                >
                  <option value="">Select a driver</option>
                  {drivers.map(d => (
                    <option key={d.name} value={d.name}>{d.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.wizJdbcBrowseBtn}
                  onClick={() => driverFileRef.current?.click()}
                >
                  Browse
                </button>
              </div>

              <input
                ref={driverFileRef}
                type="file"
                accept=".jar"
                multiple
                hidden
                onChange={e => { onFiles(e.target.files); e.target.value = ''; }}
              />
            </div>
          </div>
          </div>
        </div>

        {networkConnectivityCard}
        {dataProtectionCard}
      </div>
    );
  };

  // ── REST API source (id 'restapi') ───────────────────────────────────────
  // Connection details = the egress Domains the connection may reach + a set of
  // encrypted Additional secrets referenced from code / webhook configs.
  const renderRestApiForm = () => {
    const domains: { id: string; protocol?: string; url?: string; auth?: string; port?: string; collapsed?: boolean }[] =
      Array.isArray(credentials.domains) ? credentials.domains : [];
    const secrets: { id: string; name: string; value: string }[] = Array.isArray(credentials.secrets) ? credentials.secrets : [];

    const setDomains = (next: any[]) => onCredentialChange('domains', next);
    const setSecrets = (next: any[]) => onCredentialChange('secrets', next);
    const addDomain = () => setDomains([...domains, { id: makeId(), protocol: 'HTTPS', url: '', auth: 'None', port: '', collapsed: false }]);
    const updateDomain = (id: string, patch: Record<string, any>) => setDomains(domains.map(d => (d.id === id ? { ...d, ...patch } : d)));
    const removeDomain = (id: string) => setDomains(domains.filter(d => d.id !== id));
    const addSecret = () => setSecrets([...secrets, { id: makeId(), name: '', value: '' }]);
    const updateSecret = (id: string, patch: Record<string, any>) => setSecrets(secrets.map(s => (s.id === id ? { ...s, ...patch } : s)));
    const removeSecret = (id: string) => setSecrets(secrets.filter(s => s.id !== id));

    const addIcon = renderIconByName('add', 16, 'currentColor');

    // An encrypted secret field (Password / API key value / Bearer token): label
    // with a generated secret-name tag, masked input, required error, and the
    // "Encrypted" indicator below.
    const renderDomainSecret = (
      d: any, label: string, base: string, value: string,
      onValue: (v: string) => void, helper?: string,
    ) => {
      const empty = !String(value || '').trim();
      const secretName = `${base}${String(d.id).replace(/-/g, '')}`;
      return (
        <div className={styles.wizFieldGroup}>
          <label className={styles.wizFieldLabel}>
            {label} <span className={styles.wizRequiredText}>(required)</span>
            <span className={styles.wizDomainSecretTag}>{secretName}</span>
          </label>
          <input
            type="password"
            className={`${styles.wizFieldInput}${empty ? ' ' + styles.wizFieldInputInvalid : ''}`}
            placeholder="Value"
            value={value || ''}
            onChange={e => onValue(e.target.value)}
          />
          <div className={styles.wizDomainSecretFooter}>
            {empty ? <span className={styles.wizDomainFieldError}>{label} is required</span> : <span />}
            <span className={styles.wizDomainEncrypted}>
              <span className={styles.wizDomainEncryptedBadge}>Encrypted</span>
              {renderIconByName('lock', 13, '#8a9ba8')}
            </span>
          </div>
          {helper && <span className={styles.wizFieldHint}>{helper}</span>}
        </div>
      );
    };

    // Inputs that appear based on the selected Authentication mode.
    const renderDomainAuthFields = (d: any) => {
      const auth = d.auth || 'None';

      if (auth === 'Basic') {
        return (
          <>
            <div className={styles.wizFieldGroup}>
              <label className={styles.wizFieldLabel}>Username</label>
              <input className={styles.wizFieldInput} value={d.username || ''} onChange={e => updateDomain(d.id, { username: e.target.value })} />
            </div>
            {renderDomainSecret(d, 'Password', 'password', d.password, v => updateDomain(d.id, { password: v }))}
          </>
        );
      }

      if (auth === 'Bearer Token') {
        return renderDomainSecret(
          d, 'Bearer token', 'bearerToken', d.bearerToken,
          v => updateDomain(d.id, { bearerToken: v }),
          'This is the bearer token sent in the Authorization header.',
        );
      }

      if (auth === 'OAuth 2.0') {
        return (
          <div className={styles.wizFieldGroup}>
            <label className={styles.wizFieldLabel}>
              Outbound application
              <span className={styles.wizDomainHelpIcon}>{renderIconByName('help', 13, '#8a9ba8')}</span>
            </label>
            <span className={styles.wizDomainFieldWarn}>
              No OAuth 2.0 Clients are available. Make sure this webhook is allowed to be used for any
              clients you wish to configure.
            </span>
          </div>
        );
      }

      if (auth === 'API key') {
        const nameEmpty = !String(d.apiKeyName || '').trim();
        return (
          <>
            <div className={styles.wizFieldGroup}>
              <label className={styles.wizFieldLabel}>API key name</label>
              <input
                className={`${styles.wizFieldInput}${nameEmpty ? ' ' + styles.wizDomainInputWarn : ''}`}
                value={d.apiKeyName || ''}
                onChange={e => updateDomain(d.id, { apiKeyName: e.target.value })}
              />
              {nameEmpty && <span className={styles.wizDomainFieldWarn}>No API key provided. Is this intentional?</span>}
            </div>
            {renderDomainSecret(d, 'API key value', 'apiKeyValue', d.apiKeyValue, v => updateDomain(d.id, { apiKeyValue: v }), 'This is the API Key secret used to authenticate API calls.')}
            <div className={styles.wizFieldGroup}>
              <label className={styles.wizFieldLabel}>Request options</label>
              <div className={styles.wizRadioGrid}>
                {[{ v: 'header', l: 'Header' }, { v: 'query', l: 'Query params' }].map(opt => {
                  const selected = (d.apiKeyLocation || 'header') === opt.v;
                  return (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => updateDomain(d.id, { apiKeyLocation: opt.v })}
                      className={`${styles.wizRadioCard}${selected ? ' ' + styles.wizRadioCardSelected : ''}`}
                    >
                      <span className={`${styles.wizRadioDot}${selected ? ' ' + styles.wizRadioDotOn : ''}`} />
                      <span>{opt.l}</span>
                    </button>
                  );
                })}
              </div>
              <span className={styles.wizFieldHint}>Choose how you want the values provided above to be injected into calls made to this domain.</span>
            </div>
          </>
        );
      }

      return null;
    };

    return (
      <div className={styles.wizStepContent}>
        <h2 className={styles.wizStepTitle}>Source Setup</h2>

        <div className={styles.wizComputeBadge}>
          <span>Compute</span>
          <span className={styles.wizComputeWorker}>Node worker ▾</span>
        </div>

        {/* ── Domains ── */}
        <div className={`${styles.wizCard} ${styles.wizRestCard}`}>
          <div className={styles.wizRestCardHeader}>
            <h4 className={styles.wizRestCardTitle}>Domains</h4>
          </div>
          {domains.length === 0 ? (
            <div className={styles.wizRestCardBody}>
              <div className={styles.wizRestEmptyIcon}>{renderIconByName('cloud', 72, '#8b8b96')}</div>
              <span className={styles.wizRestEmptyTitle}>No domains configured</span>
              <span className={styles.wizRestEmptyDesc}>Your connection does not have any domains yet.</span>
              <button type="button" className={styles.wizRestAddDomainBtn} onClick={addDomain}>
                {addIcon}
                Add new domain
              </button>
            </div>
          ) : (
            <div className={styles.wizRestListBody}>
              {domains.map(d => {
                const collapsed = !!d.collapsed;
                const authLabel = d.auth && d.auth !== 'None' ? d.auth : 'No auth';
                return (
                  <div key={d.id} className={styles.wizDomainCard}>
                    <div className={styles.wizDomainHeader}>
                      <div className={styles.wizDomainHeaderLeft}>
                        <span className={styles.wizDomainTitle}>{(d.url || '').trim() || 'New domain'}</span>
                        <span className={styles.wizDomainAuthBadge}>{authLabel}</span>
                      </div>
                      <div className={styles.wizDomainHeaderRight}>
                        <button type="button" className={styles.wizDomainRemove} onClick={() => removeDomain(d.id)}>Remove</button>
                        <button
                          type="button"
                          className={styles.wizDomainCollapseBtn}
                          onClick={() => updateDomain(d.id, { collapsed: !collapsed })}
                          aria-label={collapsed ? 'Expand domain' : 'Collapse domain'}
                        >
                          {renderIconByName(collapsed ? 'chevron-down' : 'chevron-up', 16, 'currentColor')}
                        </button>
                      </div>
                    </div>

                    {!collapsed && (
                      <div className={styles.wizDomainBody}>
                        {/* Domain base URL — protocol + host */}
                        <div className={styles.wizFieldGroup}>
                          <label className={styles.wizFieldLabel}>Domain base URL</label>
                          <div className={styles.wizDomainUrlRow}>
                            <div className={styles.wizDomainSelectWrap}>
                              <select
                                className={`${styles.wizFieldInput} ${styles.wizDomainSelect} ${styles.wizDomainProtocol}`}
                                value={d.protocol || 'HTTPS'}
                                onChange={e => updateDomain(d.id, { protocol: e.target.value })}
                              >
                                <option value="HTTPS">HTTPS</option>
                                <option value="HTTP">HTTP</option>
                              </select>
                              <span className={styles.wizDomainSelectChevron} aria-hidden>▾</span>
                            </div>
                            <input
                              className={styles.wizFieldInput}
                              placeholder="external-system.com"
                              value={d.url || ''}
                              onChange={e => updateDomain(d.id, { url: e.target.value })}
                            />
                          </div>
                        </div>

                        {/* Authentication */}
                        <div className={styles.wizFieldGroup}>
                          <label className={styles.wizFieldLabel}>Authentication</label>
                          <div className={styles.wizDomainSelectWrap}>
                            <select
                              className={`${styles.wizFieldInput} ${styles.wizDomainSelect}`}
                              value={d.auth || 'None'}
                              onChange={e => updateDomain(d.id, { auth: e.target.value })}
                            >
                              <option value="None">None</option>
                              <option value="Basic">Basic</option>
                              <option value="Bearer Token">Bearer Token</option>
                              <option value="API key">API key</option>
                              <option value="OAuth 2.0">OAuth 2.0</option>
                            </select>
                            <span className={styles.wizDomainSelectChevron} aria-hidden>▾</span>
                          </div>
                        </div>

                        {/* Auth-mode notice */}
                        <div className={styles.wizDomainNotice}>
                          <span className={styles.wizDomainNoticeIcon}>{renderIconByName('info-sign', 15, '#8a9ba8')}</span>
                          <span>
                            Based on the selected authentication mode, you may need different inputs. To learn more about
                            HTTP authentication, please visit the{' '}
                            <a
                              href="https://developer.mozilla.org/en-US/docs/Web/HTTP/Authentication"
                              target="_blank"
                              rel="noopener noreferrer"
                              className={styles.wizNoticeLink}
                            >
                              MDN documentation
                            </a>.
                          </span>
                        </div>

                        {/* Auth-mode specific fields */}
                        {renderDomainAuthFields(d)}

                        {/* Port */}
                        <div className={styles.wizFieldGroup}>
                          <label className={styles.wizFieldLabel}>
                            Port <span className={styles.wizDomainOptional}>(optional)</span>
                          </label>
                          <div className={styles.wizDomainPortRow}>
                            <input
                              type="number"
                              className={`${styles.wizFieldInput} ${styles.wizDomainPortInput}`}
                              placeholder="443"
                              value={d.port ?? ''}
                              onChange={e => updateDomain(d.id, { port: e.target.value })}
                            />
                            <div className={styles.wizDomainStepper}>
                              <button type="button" onClick={() => updateDomain(d.id, { port: String((parseInt(String(d.port)) || 0) + 1) })} aria-label="Increment port">▴</button>
                              <button type="button" onClick={() => updateDomain(d.id, { port: String(Math.max(0, (parseInt(String(d.port)) || 0) - 1)) })} aria-label="Decrement port">▾</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              <button type="button" className={styles.wizRestAddDomainBtn} onClick={addDomain}>
                {addIcon}
                Add new domain
              </button>
            </div>
          )}
        </div>

        {/* ── Additional secrets ── */}
        <div className={`${styles.wizCard} ${styles.wizRestCard}`}>
          <div className={styles.wizRestCardHeader}>
            <h4 className={styles.wizRestCardTitle}>Additional secrets</h4>
            <p className={styles.wizRestCardDesc}>
              Define additional encrypted secrets that can be referenced in code and webhook configurations.
            </p>
          </div>
          {secrets.length === 0 ? (
            <div className={styles.wizRestCardBody}>
              <div className={styles.wizRestEmptyIcon}>{renderIconByName('key', 72, '#8b8b96')}</div>
              <span className={styles.wizRestEmptyTitle}>No secrets defined</span>
            </div>
          ) : (
            <div className={styles.wizRestListBody}>
              {secrets.map(s => {
                const nameEmpty = !String(s.name || '').trim();
                return (
                  <div key={s.id} className={styles.wizSecretRow}>
                    <div className={styles.wizSecretMain}>
                      <div className={`${styles.wizSecretKeyWrap}${nameEmpty ? ' ' + styles.wizSecretKeyWrapInvalid : ''}`}>
                        <span className={styles.wizSecretKeyIcon}>{renderIconByName('key', 13, nameEmpty ? '#cd4246' : '#8a9ba8')}</span>
                        <input
                          className={styles.wizSecretKeyInput}
                          placeholder="Secret"
                          value={s.name || ''}
                          onChange={e => updateSecret(s.id, { name: e.target.value })}
                        />
                      </div>
                      <span className={styles.wizSecretColon}>:</span>
                      <input
                        type="password"
                        className={`${styles.wizFieldInput} ${styles.wizSecretValueInput}`}
                        value={s.value || ''}
                        onChange={e => updateSecret(s.id, { value: e.target.value })}
                      />
                      <button
                        type="button"
                        className={styles.wizSecretRemove}
                        onClick={() => removeSecret(s.id)}
                        aria-label="Remove secret"
                      >
                        {renderIconByName('remove', 16, 'currentColor')}
                      </button>
                    </div>
                    {nameEmpty && (
                      <span className={styles.wizSecretError}>Secret name cannot be empty. Changes will not be saved.</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div className={styles.wizRestCardFooter}>
            <button type="button" className={styles.wizRestAddSecretBtn} onClick={addSecret}>
              + Add Secret
            </button>
          </div>
        </div>

        {networkConnectivityCard}
        {dataProtectionCard}
      </div>
    );
  };

  // Group visible fields into ordered cards. Fields with an explicit `section`
  // each get their own card (Foundry-style, e.g. S3 → Connection settings +
  // Credentials); fields without one fall under a single default card.
  const sectioned = visibleFields.some(f => (f as any).section);
  const fieldSections: { name: string; fields: CredentialField[] }[] = [];
  for (const f of visibleFields) {
    const sec = (f as any).section || 'Connection settings';
    let group = fieldSections.find(x => x.name === sec);
    if (!group) { group = { name: sec, fields: [] }; fieldSections.push(group); }
    group.fields.push(f);
  }

  // Fields revealed by a `widget:'toggle'` render inside their toggle's card,
  // so exclude them from the normal field flow.
  const toggleNames = new Set(visibleFields.filter(f => (f as any).widget === 'toggle').map(f => f.name));
  const isToggleChild = (f: CredentialField) =>
    !!f.displayOptions?.show && Object.keys(f.displayOptions.show).some(k => toggleNames.has(k));

  // Generic JDBC source: bring-your-own-driver "Connection settings" card.
  if (integrationId === 'jdbc') return renderGenericJdbcForm();

  // REST API source: Domains + Additional secrets connection details.
  if (integrationId === 'restapi') return renderRestApiForm();

  // JDBC-driver sources (HBase via cdata) get the dedicated JDBC-properties form.
  if (jdbcDescriptor && integration) return renderJdbcForm();

  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Source Setup</h2>

      {/* ── Compute badge ── */}
      <div className={styles.wizComputeBadge}>
        <span>Compute</span>
        <span className={styles.wizComputeWorker}>Node worker ▾</span>
      </div>

      {/* ── Connection Settings ── */}
      {isOAuth ? (
        <div className={styles.wizCard}>
          <h4 className={styles.wizCardHeading}>Connection settings</h4>
          {identityCard}
          {oauthConnected ? (
            <div className={styles.wizOAuthSuccess}>
              <div className={styles.wizOAuthSuccessIcon}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2.5">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <polyline points="22 4 12 14.01 9 11.01" />
                </svg>
              </div>
              <div>
                <p className={styles.wizOAuthTitle}>Conexión OAuth 2.0 establecida</p>
                <p className={styles.wizOAuthDesc}>
                  {serviceName} se ha conectado correctamente. Puedes continuar con la configuración.
                </p>
              </div>
            </div>
          ) : (
            <div className={styles.wizOAuthNotice}>
              <div className={styles.wizOAuthIcon}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <div className={styles.wizOAuthNoticeBody}>
                <p className={styles.wizOAuthTitle}>Conexión OAuth 2.0</p>
                <p className={styles.wizOAuthDesc}>
                  {serviceName} utiliza autenticación OAuth 2.0. Haz clic en el botón para autorizar
                  el acceso a tu cuenta de {serviceName}.
                </p>
                <button
                  className={styles.wizOAuthConnectBtn}
                  onClick={handleOAuthConnect}
                  disabled={isConnecting}
                >
                  {isConnecting ? 'Conectando…' : `Conectar ${serviceName}`}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : sectioned ? (
        // Foundry-style: one card per declared section (e.g. S3, Snowflake).
        fieldSections.map((sec, idx) => (
          <div key={sec.name} className={styles.wizCard}>
            <div className={styles.wizSectionHeader}>
              <h4 className={styles.wizCardHeading}>{sec.name}</h4>
              {idx === 0 && docUrl && (
                <a
                  className={styles.wizParamDocLink}
                  href={docUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Parameter documentation
                </a>
              )}
            </div>
            <div className={styles.wizFieldsGrid}>
              {sec.fields.filter(f => !isToggleChild(f)).map(renderField)}
            </div>
          </div>
        ))
      ) : (
        <div className={styles.wizCard}>
          <h4 className={styles.wizCardHeading}>Connection settings</h4>
          {identityCard}
          {visibleFields.length > 0 ? (
            <div className={styles.wizFieldsGrid}>
              {visibleFields.filter(f => !isToggleChild(f)).map(renderField)}
            </div>
          ) : (
            <p className={styles.wizFieldHint}>
              No se requieren credenciales adicionales para este servicio.
            </p>
          )}
        </div>
      )}

      {networkConnectivityCard}
      {dataProtectionCard}
    </div>
  );
}
