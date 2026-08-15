// components/sources-carbon/newsource/ConnectionDetailsStep.tsx
// Version Carbon de components/sources/newsource/ConnectionDetailsStep.tsx —
// mismo contrato de props y EXACTAMENTE la misma logica de negocio
// (filtrado de campos visibles via displayOptions.show, flujo OAuth, forms
// dedicados para JDBC-driver / JDBC generico / REST API, JDBC properties
// editables, Network Egress Policies, Data Protection). Solo cambia la
// presentacion: TextInput/PasswordInput/Select/Toggle/Checkbox/ComboBox/
// FileUploader/RadioButtonGroup nativos de Carbon en vez de inputs a mano,
// centrado con el mismo .stepContent que el resto de los pasos.
'use client';

import { useState, type ReactNode } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import {
  Tile,
  Button,
  IconButton,
  TextInput,
  PasswordInput,
  NumberInput,
  Select,
  SelectItem,
  ComboBox,
  Toggle,
  Checkbox,
  RadioButtonGroup,
  RadioButton,
  Tag,
  FileUploaderDropContainer,
  FileUploaderItem,
} from '@carbon/react';
import {
  // ⛔ `Security` estaba aquí y TUMBABA EL BUILD DE PRODUCCIÓN, sólo en Vercel:
  // `ReferenceError: Security is not defined` al prerenderizar la única página que monta
  // este wizard. Cuatro deploys seguidos en Error por un icono.
  //
  // ⚠️ El mecanismo NO está explicado, y conviene decirlo en vez de fingir que sí: el
  // símbolo existe en la versión instalada (11.85.0, fijada en el lock) **y en las dos
  // builds del paquete** (`lib/` y `es/Security.js`), el fichero desplegado es idéntico al
  // local, no falta ningún fichero en el árbol de deploy, y `npm run build` en local PASA.
  // Los otros seis símbolos de este mismo import nunca fallaron.
  //
  // ⇒ Se sustituye por `GroupSecurity`, que dice lo mismo (aislamiento entre inquilinos) y
  // no arrastra el fallo. Si `Security` vuelve a aparecer en algún import, esperar el mismo
  // problema.
  Information, Locked, Certificate, GroupSecurity, ListChecked, Launch, Copy,
  TrashCan, ChevronDown, ChevronUp, CheckmarkFilled, Add,
} from '@carbon/icons-react';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { CredentialField } from '@/lib/nodes/credentials';
import NetworkConnectivityCard, { type EgressPolicy } from './NetworkConnectivityCard';
import styles from './wizard.module.css';

// ============================================================================
// OAUTH SERVICE LIST
// ============================================================================

const OAUTH_SERVICES = new Set(['microsoft', 'calendar', 'shopify']);

// ============================================================================
// FIELD FILTERING — v2.1: conditional display support (identico al original)
// ============================================================================

function getVisibleCredentialFields(fields: CredentialField[], credentials: Record<string, any>): CredentialField[] {
  const invisibleTypes = new Set(['hidden']);
  const advancedOptionalFields = new Set([
    'domain', 'tls', 'allowUnauthorizedCerts', 'connectTimeout',
    'requestTimeout', 'tdsVersion', 'customEndpoints', 'temporaryCredentials',
    'forcePathStyle', 'ignoreSSLIssues',
    'connectionString',
  ]);

  return fields.filter((field) => {
    if (invisibleTypes.has(field.type)) return false;
    if (advancedOptionalFields.has(field.name) && !field.required) return false;
    if (field.displayOptions?.show) {
      for (const [parentField, allowedValues] of Object.entries(field.displayOptions.show)) {
        const currentValue = credentials[parentField] ?? getFieldDefault(fields, parentField);
        if (Array.isArray(allowedValues)) {
          if (!allowedValues.includes(currentValue)) return false;
        }
      }
    }
    return true;
  });
}

function getFieldDefault(fields: CredentialField[], fieldName: string): any {
  return fields.find((f) => f.name === fieldName)?.default;
}

function getJdbcDriverDescriptor(fields: CredentialField[]) {
  return fields.find((f) => f.jdbcDriverDescriptor)?.jdbcDriverDescriptor;
}

const JDBC_PROPERTY_ORDER = ['password', 'server', 'user', 'authScheme', 'port'];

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

interface JdbcExtraProp {
  id: string;
  name: string;
  value: string;
  encrypted: boolean;
  custom: boolean;
}

interface DomainConfig {
  id: string;
  protocol?: string;
  url?: string;
  auth?: string;
  port?: string;
  collapsed?: boolean;
  username?: string;
  password?: string;
  bearerToken?: string;
  apiKeyName?: string;
  apiKeyValue?: string;
  apiKeyLocation?: string;
}

interface SecretConfig {
  id: string;
  name: string;
  value: string;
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

  const integration = IntegrationRegistry.getById(integrationId);
  const docUrl = allFields.find((f) => f.helpUrl)?.helpUrl || '';

  const jdbcDescriptor = getJdbcDriverDescriptor(visibleFields);
  const jdbcExtra: JdbcExtraProp[] = Array.isArray(credentials.jdbcExtraProperties) ? credentials.jdbcExtraProperties : [];
  const setJdbcExtra = (next: JdbcExtraProp[]) => onCredentialChange('jdbcExtraProperties', next);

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
      if (!response.ok || !data.authUrl) throw new Error(data.message || data.error || 'Failed to initiate OAuth');
      window.location.href = data.authUrl;
    } catch (err: any) {
      setIsConnecting(false);
      toast.error(`Error al conectar ${serviceName}`, { description: err.message });
    }
  };

  // Convierte [texto](url) en <a>, para las descripciones de tipo notice.
  const renderNoticeText = (text: string): ReactNode[] => {
    const parts: ReactNode[] = [];
    const re = /\[([^\]]+)\]\(([^)]+)\)/g;
    let last = 0; let m: RegExpExecArray | null; let i = 0;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) parts.push(text.slice(last, m.index));
      parts.push(
        <a key={i++} href={m[2]} target="_blank" rel="noopener noreferrer" className={styles.noticeLink}>{m[1]}</a>
      );
      last = m.index + m[0].length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
  };

  const fieldLabel = (field: CredentialField) => (
    <>
      {field.displayName}
      {field.requiredStrict && <span className={styles.requiredMark}> (required)</span>}
      {field.tag && <Tag type="gray" size="sm" className={styles.fieldTag}>{field.tag}</Tag>}
    </>
  );

  const renderStringList = (field: CredentialField) => {
    const raw = credentials[field.name];
    const list: string[] = Array.isArray(raw) && raw.length ? raw : [''];
    const update = (next: string[]) => onCredentialChange(field.name, next);
    return (
      <div key={field.name} className={styles.stringListActions}>
        {field.description && <p className={styles.jdbcFooterText}>{field.description}</p>}
        {list.map((item, i) => (
          <div key={i} className={styles.stringListRow}>
            <TextInput
              id={`${field.name}-${i}`}
              labelText=""
              hideLabel
              placeholder={field.placeholder || ''}
              value={item}
              onChange={(e) => update(list.map((v, j) => (j === i ? e.target.value : v)))}
            />
            <IconButton
              kind="ghost"
              size="sm"
              label="Remove"
              onClick={() => { const next = list.filter((_, j) => j !== i); update(next.length ? next : ['']); }}
            >
              <TrashCan size={16} />
            </IconButton>
          </div>
        ))}
        <Button kind="ghost" size="sm" onClick={() => update([...list, ''])}>+ Add</Button>
      </div>
    );
  };

  const renderRadioCards = (field: CredentialField, value: any) => (
    <RadioButtonGroup
      key={field.name}
      name={field.name}
      orientation="horizontal"
      valueSelected={value}
      onChange={(selection) => onCredentialChange(field.name, selection)}
      legendText={fieldLabel(field)}
    >
      {(field.options || []).map((opt) => (
        <RadioButton key={String(opt.value)} labelText={opt.name} value={opt.value} disabled={(opt as any).disabled} />
      ))}
    </RadioButtonGroup>
  );

  const renderField = (field: CredentialField): ReactNode => {
    const value = credentials[field.name] ?? (field.default !== undefined ? field.default : '');

    if (field.type === 'notice') {
      return (
        <div key={field.name} className={styles.notice}>
          <Information size={16} className={styles.noticeIcon} />
          <span>{renderNoticeText(field.description || '')}</span>
        </div>
      );
    }

    if (field.type === 'stringList') return renderStringList(field);

    if (field.type === 'options' && field.options) {
      if (field.widget === 'radioCards') return renderRadioCards(field, value);
      return (
        <Select
          key={field.name}
          id={`field-${field.name}`}
          labelText={fieldLabel(field)}
          value={value}
          onChange={(e) => onCredentialChange(field.name, e.target.value)}
          helperText={field.description}
        >
          {field.options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value} text={opt.name} disabled={(opt as any).disabled} />
          ))}
        </Select>
      );
    }

    if (field.type === 'boolean' && field.widget === 'toggle') {
      const on = value === true || value === 'true';
      const children = on
        ? visibleFields.filter((f) => f.displayOptions?.show && Object.keys(f.displayOptions.show).includes(field.name))
        : [];
      return (
        <div key={field.name}>
          <Toggle
            id={`toggle-${field.name}`}
            labelText={field.displayName}
            toggled={on}
            onToggle={(checked) => onCredentialChange(field.name, checked)}
          />
          {children.length > 0 && <div className={styles.toggleBody}>{children.map(renderField)}</div>}
        </div>
      );
    }

    if (field.type === 'boolean') {
      return (
        <div key={field.name}>
          <Checkbox
            id={`checkbox-${field.name}`}
            labelText={field.displayName}
            checked={value === true || value === 'true'}
            onChange={(_e, { checked }) => onCredentialChange(field.name, checked)}
          />
          {field.description && <p className={styles.jdbcFooterText}>{field.description}</p>}
        </div>
      );
    }

    const isPassword = field.typeOptions?.password || field.type === 'password';
    const showEncrypted = isPassword || !!field.encrypted;
    const showError = !!field.requiredStrict && (value === '' || value == null);
    const labelNode = (
      <>
        {fieldLabel(field)}
        {showEncrypted && <Tag type="gray" size="sm" className={styles.fieldTag}>Encrypted</Tag>}
      </>
    );

    if (isPassword) {
      return (
        <PasswordInput
          key={field.name}
          id={`field-${field.name}`}
          labelText={labelNode}
          placeholder={field.placeholder || 'Value'}
          value={value}
          onChange={(e) => onCredentialChange(field.name, e.target.value)}
          invalid={showError}
          invalidText={`${field.displayName} is required`}
          helperText={!showError ? field.description : undefined}
        />
      );
    }

    if (field.type === 'number') {
      return (
        <NumberInput
          key={field.name}
          id={`field-${field.name}`}
          label={labelNode}
          value={value === '' ? '' : Number(value)}
          onChange={(_e, state) => onCredentialChange(field.name, state?.value)}
          invalid={showError}
          invalidText={`${field.displayName} is required`}
          helperText={!showError ? field.description : undefined}
        />
      );
    }

    return (
      <TextInput
        key={field.name}
        id={`field-${field.name}`}
        labelText={labelNode}
        placeholder={field.placeholder || 'Value'}
        value={value}
        onChange={(e) => onCredentialChange(field.name, e.target.value)}
        invalid={showError}
        invalidText={`${field.displayName} is required`}
        helperText={!showError ? field.description : undefined}
      />
    );
  };

  const identityCard = integration && (
    <div className={styles.sourceIdentityRow}>
      <div className={styles.sourceLogoBox}>
        <Image
          src={integration.logo}
          alt={integration.name}
          fill
          style={{ objectFit: 'contain', transform: integration.id === 'azure' ? 'scale(2.2)' : undefined }}
        />
      </div>
      <div className={styles.sourceIdentityMeta}>
        <span className={styles.sourceIdentityName}>{integration.name}</span>
        {integration.description && <span className={styles.sourceIdentityDesc}>{integration.description}</span>}
      </div>
      <Button kind="ghost" size="sm" renderIcon={Launch}>Documentation</Button>
    </div>
  );

  const networkConnectivityCard = onEgressPoliciesChange ? (
    <NetworkConnectivityCard
      integrationId={integrationId}
      credentials={credentials}
      value={egressPolicies}
      onChange={onEgressPoliciesChange}
    />
  ) : null;

  const dataProtectionCard = (
    <Tile className={styles.card}>
      <h4 className={styles.cardHeading}>Protección de datos</h4>
      <p className={styles.cardHint}>
        Todos los datos y credenciales importados desde {serviceName} están protegidos por las siguientes medidas de seguridad.
      </p>
      <div className={styles.dpGrid}>
        <div className={styles.dpItem}>
          <Locked size={18} className={styles.dpItemIcon} />
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Credenciales encriptadas</span>
            <span className={styles.dpItemDesc}>AES-256 en reposo. Las credenciales nunca se exponen en logs ni respuestas API.</span>
          </div>
          <CheckmarkFilled size={16} className={styles.dpItemStatus} />
        </div>
        <div className={styles.dpItem}>
          <Certificate size={18} className={styles.dpItemIcon} />
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Transporte seguro</span>
            <span className={styles.dpItemDesc}>Todas las conexiones utilizan TLS 1.2+ con certificados verificados.</span>
          </div>
          <CheckmarkFilled size={16} className={styles.dpItemStatus} />
        </div>
        <div className={styles.dpItem}>
          <GroupSecurity size={18} className={styles.dpItemIcon} />
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Aislamiento de datos</span>
            <span className={styles.dpItemDesc}>Cada workspace opera con Row Level Security. Tus datos son invisibles para otros usuarios.</span>
          </div>
          <CheckmarkFilled size={16} className={styles.dpItemStatus} />
        </div>
        <div className={styles.dpItem}>
          <ListChecked size={18} className={styles.dpItemIcon} />
          <div className={styles.dpItemContent}>
            <span className={styles.dpItemTitle}>Registro de actividad</span>
            <span className={styles.dpItemDesc}>Cada conexión, sync y acceso a datos queda registrado con timestamp y usuario.</span>
          </div>
          <CheckmarkFilled size={16} className={styles.dpItemStatus} />
        </div>
      </div>
    </Tile>
  );

  // ── JDBC-driver layout (HBase via cdata, ...) ──
  const renderJdbcPropertyRow = (field: CredentialField) => {
    const value = credentials[field.name] ?? (field.default ?? '');
    const requirement = field.jdbcPropertyRequirement ?? (field.required ? 'Required' : 'Recommended');
    const isPassword = field.typeOptions?.password || field.type === 'password';
    const showError = !!field.requiredStrict && (value === '' || value == null);
    const label = (
      <>
        {field.displayName}
        <Tag type={requirement === 'Required' ? 'red' : 'gray'} size="sm" className={styles.fieldTag}>{requirement}</Tag>
      </>
    );
    if (field.type === 'options' && field.options) {
      return (
        <Select key={field.name} id={`jdbc-${field.name}`} labelText={label} value={value} onChange={(e) => onCredentialChange(field.name, e.target.value)}>
          {field.options.map((o) => <SelectItem key={o.value} value={o.value} text={o.name} disabled={(o as any).disabled} />)}
        </Select>
      );
    }
    const InputComp = isPassword ? PasswordInput : TextInput;
    return (
      <InputComp
        key={field.name}
        id={`jdbc-${field.name}`}
        labelText={label}
        placeholder={field.placeholder || 'Value'}
        value={value}
        onChange={(e) => onCredentialChange(field.name, e.target.value)}
        invalid={showError}
        invalidText="Input is required"
      />
    );
  };

  const addJdbcProp = (name: string, encrypted: boolean, custom: boolean) => {
    setJdbcExtra([...jdbcExtra, { id: makeId(), name, value: '', encrypted, custom }]);
  };
  const updateJdbcProp = (id: string, patch: Partial<JdbcExtraProp>) => {
    setJdbcExtra(jdbcExtra.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };
  const removeJdbcProp = (id: string) => setJdbcExtra(jdbcExtra.filter((p) => p.id !== id));

  const renderJdbcExtraRow = (prop: JdbcExtraProp) => {
    const isPassword = !!prop.encrypted || JDBC_SECRET_RE.test(prop.name || '');
    const showError = !prop.value;
    const InputComp = isPassword ? PasswordInput : TextInput;
    return (
      <div key={prop.id} className={styles.jdbcExtraRow}>
        <TextInput
          id={`jdbc-extra-key-${prop.id}`}
          labelText="Key"
          placeholder="key"
          value={prop.name}
          onChange={(e) => updateJdbcProp(prop.id, { name: e.target.value })}
        />
        <InputComp
          id={`jdbc-extra-value-${prop.id}`}
          labelText="Value"
          placeholder="Value"
          value={prop.value}
          onChange={(e) => updateJdbcProp(prop.id, { value: e.target.value })}
          invalid={showError}
          invalidText="Input is required"
        />
        <IconButton kind="ghost" size="md" label="Remove property" onClick={() => removeJdbcProp(prop.id)}>
          <TrashCan size={16} />
        </IconButton>
      </div>
    );
  };

  const renderJdbcForm = () => {
    const d = jdbcDescriptor!;
    const rows = JDBC_PROPERTY_ORDER.map((n) => visibleFields.find((f) => f.name === n)).filter((f): f is CredentialField => !!f);
    const usedNames = new Set(jdbcExtra.map((p) => p.name));
    const availableCurated = JDBC_CURATED_PROPERTIES.filter((n) => !usedNames.has(n));

    return (
      <div className={styles.stepContent}>
        <h2 className={styles.stepTitle}>Source Setup</h2>
        <div className={styles.computeBadge}><span>Compute</span><span>Trino worker</span></div>

        <Tile className={styles.card}>
          <div className={styles.sourceIdentityRow}>
            <div className={styles.sourceLogoBox}>
              <Image src={integration!.logo} alt={integration!.name} fill style={{ objectFit: 'contain', transform: integration!.id === 'azure' ? 'scale(2.2)' : undefined }} />
            </div>
            <div className={styles.sourceIdentityMeta}>
              <span className={styles.sourceIdentityName}>{integration!.name}</span>
              <span className={styles.sourceIdentityDesc}>Driver version: {d.driverVersion}</span>
            </div>
            <Button kind="ghost" size="sm" renderIcon={Launch}>Documentation</Button>
          </div>

          <p className={styles.jdbcHelperText}>{renderNoticeText(d.helperText)}</p>

          <TextInput id="jdbc-url" labelText="URL" value={d.urlPrefix} disabled readOnly helperText="Database connection URL" />
          <TextInput id="jdbc-driverClass" labelText="Driver class" value={d.driverClass} disabled readOnly helperText="Fully-qualified driver class to use for connecting to the database" />

          <div className={styles.jdbcDivider} />

          <h3 className={styles.jdbcPropertiesTitle}>JDBC properties</h3>
          <div>
            <Tag type="gray" size="sm">Password</Tag>
          </div>
          <div className={styles.jdbcPropertiesGrid}>
            {rows.map(renderJdbcPropertyRow)}
            {jdbcExtra.map(renderJdbcExtraRow)}
          </div>

          <div className={styles.addPropertyWrap}>
            <Button kind="ghost" size="sm" renderIcon={Add} onClick={() => setShowAddMenu((v) => !v)}>
              Add property
            </Button>
            {showAddMenu && (
              <>
                <div className={styles.addPropertyOverlay} onClick={() => setShowAddMenu(false)} />
                <div className={styles.addPropertyMenu}>
                  <button type="button" className={styles.addPropertyMenuItem} onClick={() => { addJdbcProp('', false, true); setShowAddMenu(false); }}>
                    New property
                  </button>
                  <button type="button" className={styles.addPropertyMenuItem} onClick={() => { addJdbcProp('', true, true); setShowAddMenu(false); }}>
                    New encrypted property
                  </button>
                  <div className={styles.addPropertyMenuDivider} />
                  <div className={styles.addPropertyMenuHeader}>Optional</div>
                  <div className={styles.addPropertyMenuList}>
                    {availableCurated.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className={styles.addPropertyMenuItem}
                        onClick={() => { addJdbcProp(name, JDBC_SECRET_RE.test(name), false); setShowAddMenu(false); }}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <p className={styles.jdbcFooterText}>
            Properties map passed to the JDBC driver. See{' '}
            <a href={d.propertiesDocUrl} target="_blank" rel="noopener noreferrer">properties documentation</a>.
          </p>
        </Tile>

        {networkConnectivityCard}
        {dataProtectionCard}
      </div>
    );
  };

  // ── Generic JDBC source (id 'jdbc') ──
  const renderGenericJdbcForm = () => {
    const url: string = credentials.url ?? '';
    const driverClass: string = credentials.driverClass ?? '';
    const drivers: { name: string; size?: number }[] = Array.isArray(credentials.jdbcDrivers) ? credentials.jdbcDrivers : [];
    const selectedDriver: string = credentials.jdbcSelectedDriver ?? '';
    const urlExample = JDBC_URL_EXAMPLES[driverClass] ?? 'jdbc:postgresql://localhost:5432/test';

    const onFiles = (files: { name: string; size?: number }[]) => {
      if (!files.length) return;
      const added = files.map((f) => ({ name: f.name, size: f.size }));
      const merged = [...drivers, ...added.filter((a) => !drivers.some((d) => d.name === a.name))];
      onCredentialChange('jdbcDrivers', merged);
      if (!selectedDriver && merged.length) onCredentialChange('jdbcSelectedDriver', merged[merged.length - 1].name);
    };
    const removeDriver = (name: string) => {
      const next = drivers.filter((d) => d.name !== name);
      onCredentialChange('jdbcDrivers', next);
      if (selectedDriver === name) onCredentialChange('jdbcSelectedDriver', next[0]?.name ?? '');
    };

    return (
      <div className={styles.stepContent}>
        <h2 className={styles.stepTitle}>Source Setup</h2>
        <div className={styles.computeBadge}><span>Compute</span><span>Trino worker</span></div>

        <Tile className={styles.card}>
          <h4 className={styles.cardHeading}>Connection settings</h4>
          <div className={styles.jdbcConnBody}>
            <TextInput
              id="jdbc-generic-url"
              labelText="URL"
              placeholder={urlExample}
              value={url}
              onChange={(e) => onCredentialChange('url', e.target.value)}
              helperText={
                <span>
                  Database connection URL. Example: <span className={styles.jdbcExampleChip}>{urlExample}</span>{' '}
                  <IconButton
                    kind="ghost"
                    size="sm"
                    label="Copy example"
                    onClick={() => { try { navigator.clipboard.writeText(urlExample); toast.success('Copied'); } catch {} }}
                  >
                    <Copy size={14} />
                  </IconButton>
                </span>
              }
            />

            <ComboBox
              id="jdbc-driver-class"
              titleText="Driver class"
              placeholder="Select a driver class..."
              items={JDBC_DRIVER_CLASSES}
              itemToString={(i: string | null) => i ?? ''}
              selectedItem={driverClass || null}
              allowCustomValue
              onChange={(d) => onCredentialChange('driverClass', d.selectedItem ?? '')}
              invalid={!driverClass}
              invalidText="Driver class cannot be empty."
              helperText="Consult your driver's documentation to properly construct a URL."
            />

            <div className={styles.jdbcDriversRow}>
              <FileUploaderDropContainer
                labelText="Drag and drop JDBC driver .jar files here or click to upload"
                accept={['.jar']}
                multiple
                onAddFiles={(_evt, { addedFiles }) => onFiles(addedFiles.map((f) => ({ name: f.name, size: f.size })))}
              />
              {drivers.length > 0 && (
                <div className={styles.jdbcDriverList}>
                  {drivers.map((d) => (
                    <FileUploaderItem key={d.name} uuid={d.name} name={d.name} status="complete" iconDescription="Remove driver" onDelete={() => removeDriver(d.name)} />
                  ))}
                </div>
              )}
              {drivers.length > 0 && (
                <Select
                  id="jdbc-selected-driver"
                  labelText="Active driver"
                  value={selectedDriver}
                  onChange={(e) => onCredentialChange('jdbcSelectedDriver', e.target.value)}
                >
                  <SelectItem value="" text="Select a driver" />
                  {drivers.map((d) => <SelectItem key={d.name} value={d.name} text={d.name} />)}
                </Select>
              )}
            </div>
          </div>
        </Tile>

        {networkConnectivityCard}
        {dataProtectionCard}
      </div>
    );
  };

  // ── REST API source (id 'restapi') ──
  const renderRestApiForm = () => {
    const domains: DomainConfig[] = Array.isArray(credentials.domains) ? credentials.domains : [];
    const secrets: SecretConfig[] = Array.isArray(credentials.secrets) ? credentials.secrets : [];

    const setDomains = (next: DomainConfig[]) => onCredentialChange('domains', next);
    const setSecrets = (next: SecretConfig[]) => onCredentialChange('secrets', next);
    const addDomain = () => setDomains([...domains, { id: makeId(), protocol: 'HTTPS', url: '', auth: 'None', port: '', collapsed: false }]);
    const updateDomain = (id: string, patch: Partial<DomainConfig>) => setDomains(domains.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    const removeDomain = (id: string) => setDomains(domains.filter((d) => d.id !== id));
    const addSecret = () => setSecrets([...secrets, { id: makeId(), name: '', value: '' }]);
    const updateSecret = (id: string, patch: Partial<SecretConfig>) => setSecrets(secrets.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    const removeSecret = (id: string) => setSecrets(secrets.filter((s) => s.id !== id));

    const renderDomainAuthFields = (d: DomainConfig) => {
      const auth = d.auth || 'None';

      if (auth === 'Basic') {
        return (
          <>
            <TextInput id={`domain-user-${d.id}`} labelText="Username" value={d.username || ''} onChange={(e) => updateDomain(d.id, { username: e.target.value })} />
            <PasswordInput
              id={`domain-pass-${d.id}`}
              labelText="Password"
              value={d.password || ''}
              onChange={(e) => updateDomain(d.id, { password: e.target.value })}
              invalid={!String(d.password || '').trim()}
              invalidText="Password is required"
            />
          </>
        );
      }
      if (auth === 'Bearer Token') {
        return (
          <PasswordInput
            id={`domain-bearer-${d.id}`}
            labelText="Bearer token"
            value={d.bearerToken || ''}
            onChange={(e) => updateDomain(d.id, { bearerToken: e.target.value })}
            invalid={!String(d.bearerToken || '').trim()}
            invalidText="Bearer token is required"
            helperText="This is the bearer token sent in the Authorization header."
          />
        );
      }
      if (auth === 'OAuth 2.0') {
        return (
          <p className={styles.domainWarnText}>
            No OAuth 2.0 Clients are available. Make sure this webhook is allowed to be used for any clients you wish to configure.
          </p>
        );
      }
      if (auth === 'API key') {
        const nameEmpty = !String(d.apiKeyName || '').trim();
        return (
          <>
            <TextInput
              id={`domain-apikeyname-${d.id}`}
              labelText="API key name"
              value={d.apiKeyName || ''}
              onChange={(e) => updateDomain(d.id, { apiKeyName: e.target.value })}
              warn={nameEmpty}
              warnText={nameEmpty ? 'No API key provided. Is this intentional?' : undefined}
            />
            <PasswordInput
              id={`domain-apikeyvalue-${d.id}`}
              labelText="API key value"
              value={d.apiKeyValue || ''}
              onChange={(e) => updateDomain(d.id, { apiKeyValue: e.target.value })}
              invalid={!String(d.apiKeyValue || '').trim()}
              invalidText="API key value is required"
              helperText="This is the API Key secret used to authenticate API calls."
            />
            <RadioButtonGroup
              name={`domain-apikeyloc-${d.id}`}
              orientation="horizontal"
              valueSelected={d.apiKeyLocation || 'header'}
              onChange={(sel) => updateDomain(d.id, { apiKeyLocation: String(sel) })}
              legendText="Request options"
            >
              <RadioButton labelText="Header" value="header" />
              <RadioButton labelText="Query params" value="query" />
            </RadioButtonGroup>
          </>
        );
      }
      return null;
    };

    return (
      <div className={styles.stepContent}>
        <h2 className={styles.stepTitle}>Source Setup</h2>
        <div className={styles.computeBadge}><span>Compute</span><span>Trino worker</span></div>

        <Tile className={styles.card}>
          <div className={styles.restCardHeader}>
            <h4 className={styles.cardHeading}>Domains</h4>
          </div>
          {domains.length === 0 ? (
            <div className={styles.restEmptyState}>
              <Information size={40} className={styles.noticeIcon} />
              <span className={styles.restEmptyTitle}>No domains configured</span>
              <span className={styles.restEmptyDesc}>Your connection does not have any domains yet.</span>
              <Button kind="tertiary" size="md" className={styles.restAddDomainBtn} onClick={addDomain}>Add new domain</Button>
            </div>
          ) : (
            <div className={styles.restListBody}>
              {domains.map((d) => {
                const collapsed = !!d.collapsed;
                const authLabel = d.auth && d.auth !== 'None' ? d.auth : 'No auth';
                return (
                  <div key={d.id} className={styles.domainCard}>
                    <div className={styles.domainHeader}>
                      <div className={styles.domainHeaderLeft}>
                        <span className={styles.domainTitle}>{(d.url || '').trim() || 'New domain'}</span>
                        <Tag type="gray" size="sm">{authLabel}</Tag>
                      </div>
                      <div className={styles.domainHeaderRight}>
                        <Button kind="ghost" size="sm" onClick={() => removeDomain(d.id)}>Remove</Button>
                        <IconButton
                          kind="ghost"
                          size="sm"
                          label={collapsed ? 'Expand domain' : 'Collapse domain'}
                          onClick={() => updateDomain(d.id, { collapsed: !collapsed })}
                        >
                          {collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                        </IconButton>
                      </div>
                    </div>

                    {!collapsed && (
                      <div className={styles.domainBody}>
                        <div className={styles.domainUrlRow}>
                          <Select
                            id={`domain-protocol-${d.id}`}
                            labelText="Protocol"
                            value={d.protocol || 'HTTPS'}
                            onChange={(e) => updateDomain(d.id, { protocol: e.target.value })}
                          >
                            <SelectItem value="HTTPS" text="HTTPS" />
                            <SelectItem value="HTTP" text="HTTP" />
                          </Select>
                          <TextInput
                            id={`domain-url-${d.id}`}
                            labelText="Domain base URL"
                            placeholder="external-system.com"
                            value={d.url || ''}
                            onChange={(e) => updateDomain(d.id, { url: e.target.value })}
                          />
                        </div>

                        <Select
                          id={`domain-auth-${d.id}`}
                          labelText="Authentication"
                          value={d.auth || 'None'}
                          onChange={(e) => updateDomain(d.id, { auth: e.target.value })}
                        >
                          <SelectItem value="None" text="None" />
                          <SelectItem value="Basic" text="Basic" />
                          <SelectItem value="Bearer Token" text="Bearer Token" />
                          <SelectItem value="API key" text="API key" />
                          <SelectItem value="OAuth 2.0" text="OAuth 2.0" />
                        </Select>

                        <div className={styles.domainNoticeBox}>
                          <Information size={15} className={styles.noticeIcon} />
                          <span>
                            Based on the selected authentication mode, you may need different inputs. To learn more about HTTP
                            authentication, please visit the{' '}
                            <a href="https://developer.mozilla.org/en-US/docs/Web/HTTP/Authentication" target="_blank" rel="noopener noreferrer" className={styles.noticeLink}>
                              MDN documentation
                            </a>.
                          </span>
                        </div>

                        {renderDomainAuthFields(d)}

                        <NumberInput
                          id={`domain-port-${d.id}`}
                          label={<>Port <span className={styles.domainOptionalMark}>(optional)</span></>}
                          placeholder="443"
                          value={d.port ? Number(d.port) : ''}
                          min={0}
                          onChange={(_e, state) => updateDomain(d.id, { port: state?.value != null ? String(state.value) : '' })}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              <Button kind="tertiary" size="md" className={styles.restAddDomainBtn} onClick={addDomain}>Add new domain</Button>
            </div>
          )}
        </Tile>

        <Tile className={styles.card}>
          <div className={styles.restCardHeader}>
            <h4 className={styles.cardHeading}>Additional secrets</h4>
            <p className={styles.cardHint}>Define additional encrypted secrets that can be referenced in code and webhook configurations.</p>
          </div>
          {secrets.length === 0 ? (
            <div className={styles.restEmptyState}>
              <Locked size={40} className={styles.noticeIcon} />
              <span className={styles.restEmptyTitle}>No secrets defined</span>
            </div>
          ) : (
            <div className={styles.restListBody}>
              {secrets.map((s) => {
                const nameEmpty = !String(s.name || '').trim();
                return (
                  <div key={s.id} className={styles.secretRow}>
                    <div className={styles.secretMain}>
                      <TextInput
                        id={`secret-name-${s.id}`}
                        labelText="Secret"
                        value={s.name || ''}
                        onChange={(e) => updateSecret(s.id, { name: e.target.value })}
                        invalid={nameEmpty}
                        invalidText="Secret name cannot be empty. Changes will not be saved."
                      />
                      <PasswordInput
                        id={`secret-value-${s.id}`}
                        labelText="Value"
                        value={s.value || ''}
                        onChange={(e) => updateSecret(s.id, { value: e.target.value })}
                      />
                      <IconButton kind="ghost" size="md" label="Remove secret" onClick={() => removeSecret(s.id)}>
                        <TrashCan size={16} />
                      </IconButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <Button kind="ghost" size="sm" onClick={addSecret}>+ Add Secret</Button>
        </Tile>

        {networkConnectivityCard}
        {dataProtectionCard}
      </div>
    );
  };

  // Group visible fields into ordered cards.
  const sectioned = visibleFields.some((f) => (f as any).section);
  const fieldSections: { name: string; fields: CredentialField[] }[] = [];
  for (const f of visibleFields) {
    const sec = (f as any).section || 'Connection settings';
    let group = fieldSections.find((x) => x.name === sec);
    if (!group) { group = { name: sec, fields: [] }; fieldSections.push(group); }
    group.fields.push(f);
  }

  const toggleNames = new Set(visibleFields.filter((f) => (f as any).widget === 'toggle').map((f) => f.name));
  const isToggleChild = (f: CredentialField) =>
    !!f.displayOptions?.show && Object.keys(f.displayOptions.show).some((k) => toggleNames.has(k));

  if (integrationId === 'jdbc') return renderGenericJdbcForm();
  if (integrationId === 'restapi') return renderRestApiForm();
  if (jdbcDescriptor && integration) return renderJdbcForm();

  return (
    <div className={styles.stepContent}>
      <h2 className={styles.stepTitle}>Source Setup</h2>
      <div className={styles.computeBadge}><span>Compute</span><span>Trino worker</span></div>

      {isOAuth ? (
        <Tile className={styles.card}>
          <h4 className={styles.cardHeading}>Connection settings</h4>
          {identityCard}
          {oauthConnected ? (
            <div className={styles.oauthBox}>
              <CheckmarkFilled size={24} className={styles.oauthBoxIconSuccess} />
              <div className={styles.oauthBoxBody}>
                <p className={styles.oauthBoxTitle}>Conexión OAuth 2.0 establecida</p>
                <p className={styles.oauthBoxDesc}>{serviceName} se ha conectado correctamente. Puedes continuar con la configuración.</p>
              </div>
            </div>
          ) : (
            <div className={styles.oauthBox}>
              <Locked size={20} className={styles.oauthBoxIconPending} />
              <div className={styles.oauthBoxBody}>
                <p className={styles.oauthBoxTitle}>Conexión OAuth 2.0</p>
                <p className={styles.oauthBoxDesc}>
                  {serviceName} utiliza autenticación OAuth 2.0. Haz clic en el botón para autorizar el acceso a tu cuenta de {serviceName}.
                </p>
                <Button kind="primary" size="md" onClick={handleOAuthConnect} disabled={isConnecting}>
                  {isConnecting ? 'Conectando...' : `Conectar ${serviceName}`}
                </Button>
              </div>
            </div>
          )}
        </Tile>
      ) : sectioned ? (
        fieldSections.map((sec, idx) => (
          <Tile key={sec.name} className={styles.card}>
            <div className={styles.sectionHeader}>
              <h4 className={styles.cardHeading}>{sec.name}</h4>
              {idx === 0 && docUrl && (
                <a className={styles.paramDocLink} href={docUrl} target="_blank" rel="noopener noreferrer">Parameter documentation</a>
              )}
            </div>
            <div className={styles.fieldsGrid}>
              {sec.fields.filter((f) => !isToggleChild(f)).map(renderField)}
            </div>
          </Tile>
        ))
      ) : (
        <Tile className={styles.card}>
          <h4 className={styles.cardHeading}>Connection settings</h4>
          {identityCard}
          {visibleFields.length > 0 ? (
            <div className={styles.fieldsGrid}>
              {visibleFields.filter((f) => !isToggleChild(f)).map(renderField)}
            </div>
          ) : (
            <p className={styles.cardHint}>No se requieren credenciales adicionales para este servicio.</p>
          )}
        </Tile>
      )}

      {networkConnectivityCard}
      {dataProtectionCard}
    </div>
  );
}
