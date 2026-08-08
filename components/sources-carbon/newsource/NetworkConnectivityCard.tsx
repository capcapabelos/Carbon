// components/sources-carbon/newsource/NetworkConnectivityCard.tsx
// Versión Carbon de components/sources/newsource/NetworkConnectivityCard.tsx
// — misma lógica (fetch de policies, sugerencias derivadas de las
// credenciales ya tipeadas, cobertura por address:port). Las policies
// seleccionadas pasan a ser Tag filtrables de Carbon; los dos modales
// (picker + request) se reutilizan tal cual — son overlays propios, no
// forman parte del look de la card.
'use client';

import { useCallback, useEffect, useState } from 'react';
import { Tile, Button, Tag, InlineNotification } from '@carbon/react';
import { Globe, Add, Settings, CheckmarkFilled } from '@carbon/icons-react';
import { IntegrationRegistry, type EgressConnectionType } from '@/app/(app)/[slug]/integraciones/lib/registry';
import RequestEgressPolicyModal from '@/components/sources/newsource/RequestEgressPolicyModal';
import EgressPolicyPickerModal from '@/components/sources/newsource/EgressPolicyPickerModal';
import styles from './wizard.module.css';

export interface EgressPolicy {
  id: string;
  connection_type: 'direct_connection' | 'agent_proxy' | 'private_link' | 'bucket_endpoint';
  description: string;
  address_type: 'dns' | 'ip';
  address: string;
  port_mode: 'single' | 'range';
  port_start: number;
  port_end: number | null;
  advanced_settings: Record<string, any>;
  status: 'pending' | 'approved' | 'revoked' | 'paused';
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
}

interface Props {
  integrationId: string;
  credentials: Record<string, any>;
  value: EgressPolicy[];
  onChange: (v: EgressPolicy[]) => void;
}

interface Suggestion { address: string; port: number }

function isPrivateAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (a === 'localhost' || a === '127.0.0.1' || a === '::1' || a.endsWith('.local')) return true;
  const m = a.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const o1 = Number(m[1]);
  const o2 = Number(m[2]);
  return o1 === 10 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168);
}

function extractHostPorts(integrationId: string, credentials: Record<string, any>): Suggestion[] {
  const out: Suggestion[] = [];
  const pushHostPort = (raw: string) => {
    const s = String(raw || '').trim();
    const m = s.match(/^([^:/\s]+):(\d{1,5})$/);
    if (m) out.push({ address: m[1], port: Number(m[2]) });
  };

  if (integrationId === 'kafka') {
    const list = Array.isArray(credentials.bootstrapServers) ? credentials.bootstrapServers : [];
    list.forEach((s: any) => pushHostPort(s));
  } else if (typeof credentials.url === 'string' && credentials.url) {
    try {
      const u = new URL(/^\w+:\/\//.test(credentials.url) ? credentials.url : `https://${credentials.url}`);
      const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : u.protocol === 'http:' ? 80 : null);
      if (u.hostname && port) out.push({ address: u.hostname, port });
    } catch { /* not a parseable URL — skip */ }
  } else if (credentials.host && credentials.port) {
    pushHostPort(`${credentials.host}:${credentials.port}`);
  }

  const seen = new Set<string>();
  return out.filter((s) => {
    const key = `${s.address}:${s.port}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const CONNECTION_TYPE_LABELS: Record<EgressConnectionType, string> = {
  direct_connection: 'Direct connection',
  agent_proxy: 'Agent proxy',
  private_link: 'Private link',
  bucket_endpoint: 'Bucket endpoint',
};

const STATUS_TAG_TYPE: Record<EgressPolicy['status'], 'green' | 'cyan' | 'red' | 'gray'> = {
  approved: 'green',
  pending: 'cyan',
  revoked: 'red',
  paused: 'gray',
};
const STATUS_LABEL: Record<EgressPolicy['status'], string> = {
  approved: 'Approved',
  pending: 'Pending approval',
  revoked: 'Revoked',
  paused: 'Paused',
};

export default function NetworkConnectivityCard({ integrationId, credentials, value, onChange }: Props) {
  const [policies, setPolicies] = useState<EgressPolicy[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestPrefill, setRequestPrefill] = useState<Suggestion | null>(null);
  const [requestPrefillType, setRequestPrefillType] = useState<EgressConnectionType>('direct_connection');

  const loadPolicies = useCallback(async () => {
    try {
      const r = await fetch('/api/egress-policies');
      const d = await r.json();
      setPolicies(Array.isArray(d?.policies) ? d.policies : []);
      setLoadError(false);
    } catch {
      setPolicies([]);
      setLoadError(true);
    }
  }, []);

  useEffect(() => { loadPolicies(); }, [loadPolicies]);

  const suggestions = extractHostPorts(integrationId, credentials);
  const supportedTypes = IntegrationRegistry.getSupportedEgressPolicyTypes(integrationId);
  const selectedIds = new Set(value.map((p) => p.id));

  const isCovered = (s: Suggestion) =>
    value.some((p) => p.address === s.address && p.port_start <= s.port && (p.port_end ?? p.port_start) >= s.port);

  const suggestedType = (s: Suggestion): EgressConnectionType =>
    isPrivateAddress(s.address) && supportedTypes.includes('agent_proxy') ? 'agent_proxy' : 'direct_connection';

  const addPolicy = (p: EgressPolicy) => {
    if (selectedIds.has(p.id)) return;
    onChange([...value, p]);
  };
  const removePolicy = (id: string) => onChange(value.filter((p) => p.id !== id));

  const openRequestFor = (s: Suggestion | null) => {
    setRequestPrefill(s);
    setRequestPrefillType(s ? suggestedType(s) : 'direct_connection');
    setRequestOpen(true);
  };

  const onCreated = (p: EgressPolicy) => {
    setPolicies((prev) => (prev ? [p, ...prev] : [p]));
    addPolicy(p);
    setRequestOpen(false);
  };

  const portLabel = (p: EgressPolicy) => (p.port_mode === 'range' && p.port_end ? `${p.port_start}-${p.port_end}` : `${p.port_start}`);

  return (
    <Tile className={styles.card}>
      <div className={styles.cardHeadingRow}>
        <Globe size={18} className={styles.networkIcon} />
        <h4 className={styles.cardHeading}>Policies</h4>
      </div>

      <p className={styles.cardHint}>
        Las <strong>Network Egress Policies</strong> documentan qué tráfico saliente ampara esta conexión —
        gobernanza y trazabilidad sobre el dato, no un firewall en vivo todavía.
      </p>

      {value.length > 0 && (
        <div className={styles.networkChipsRow}>
          {value.map((p) => (
            <Tag
              key={p.id}
              type={STATUS_TAG_TYPE[p.status]}
              filter
              onClose={() => removePolicy(p.id)}
              title="Quitar"
            >
              {p.address} (Port {portLabel(p)}) · {STATUS_LABEL[p.status]}
            </Tag>
          ))}
        </div>
      )}

      <div className={styles.networkActionsRow}>
        <Button kind="ghost" size="sm" renderIcon={Add} onClick={() => setPickerOpen(true)}>
          Add existing policy
        </Button>
        <Button kind="ghost" size="sm" renderIcon={Settings} onClick={() => openRequestFor(null)}>
          Request egress policy
        </Button>
      </div>

      {suggestions.length > 0 && (
        <div className={styles.networkSuggestedBox}>
          <div className={styles.networkSuggestedHeading}>Suggested network egress policies</div>
          <p className={styles.networkSuggestedHint}>Detectadas a partir de los datos de conexión ingresados arriba.</p>
          {suggestions.map((s) => {
            const covered = isCovered(s);
            const type = suggestedType(s);
            return (
              <div key={`${s.address}:${s.port}`} className={styles.networkSuggestedRow}>
                <div>
                  <div className={styles.networkSuggestedAddr}>{s.address} (Port {s.port})</div>
                  <Tag type="gray" size="sm">{CONNECTION_TYPE_LABELS[type]}</Tag>
                </div>
                {covered ? (
                  <span className={styles.networkCoveredTag}>
                    <CheckmarkFilled size={13} /> Cubierta
                  </span>
                ) : (
                  <Button kind="tertiary" size="sm" onClick={() => openRequestFor(s)}>
                    Self-approve new policy
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {loadError && (
        <InlineNotification
          kind="error"
          lowContrast
          hideCloseButton
          title="No se pudieron cargar las policies existentes del workspace."
        />
      )}

      {pickerOpen && (
        <EgressPolicyPickerModal
          policies={policies ?? []}
          selectedIds={selectedIds}
          onClose={() => setPickerOpen(false)}
          onConfirm={(picked) => { picked.forEach(addPolicy); setPickerOpen(false); }}
        />
      )}

      {requestOpen && (
        <RequestEgressPolicyModal
          prefillAddress={requestPrefill?.address ?? ''}
          prefillPort={requestPrefill?.port ?? null}
          initialConnectionType={requestPrefillType}
          supportedTypes={supportedTypes}
          onCancel={() => setRequestOpen(false)}
          onCreated={onCreated}
        />
      )}
    </Tile>
  );
}
