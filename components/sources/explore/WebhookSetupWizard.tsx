// components/sources/explore/WebhookSetupWizard.tsx
// Multi-step wizard to create a REST API webhook — same chrome as the source
// setup wizard (left step-nav sidebar + main content + bottom Back/Continue),
// reusing the shared `wiz*` styles. On the final step it POSTs to
// /api/integrations/restapi/webhooks and hands control back to the Webhooks tab.

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

interface DomainCfg { id: string; url?: string; protocol?: string }

interface WebhookSetupWizardProps {
  credentialId: string | null;
  domains: DomainCfg[];
  sourceName?: string;
  sourceType?: string;
  onCancel: () => void;
  onCreated: () => void;
}

type StepId = 'overview' | 'name' | 'request' | 'storage' | 'policy' | 'summary';

const STEPS: { id: StepId; number: number; label: string; section?: string }[] = [
  { id: 'overview',  number: 1, label: 'Overview' },
  { id: 'name',      number: 2, label: 'Webhook name and connection' },
  { id: 'request',   number: 3, label: 'Request configuration', section: 'Request and Response' },
  { id: 'storage',   number: 4, label: 'Storage and retention' },
  { id: 'policy',    number: 5, label: 'Execution policy' },
  { id: 'summary',   number: 6, label: 'Summary' },
];

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'TRACE', 'PATCH'];
const METHOD_COLORS: Record<string, string> = {
  GET: '#0f9960',
  HEAD: '#0f9960',
  POST: '#2d72d2',
  PUT: '#d9822b',
  DELETE: '#cd4246',
  OPTIONS: '#0f9960',
  TRACE: '#8f4dbf',
  PATCH: '#b54bb2',
};
// HTTP methods that carry no request body (Body tab disabled for these).
const BODYLESS_METHODS = ['GET', 'HEAD', 'TRACE'];
const mkId = () => { try { return crypto.randomUUID(); } catch { return 'p' + Math.random().toString(36).slice(2); } };

interface KvRow { id: string; key: string; value: string }

// A parameter's value type. Container types (List of / Optional of / Any of /
// Record of) recursively wrap an `inner` type; scalar types carry the
// "only allow specific values" config.
interface TypeNode {
  id: string;
  type: string;
  inner: TypeNode | null;
  onlyAllowSpecific: boolean;
  specificValues: string;
}

interface InputParam {
  id: string;
  name: string;
  description: string;
  showDescription: boolean;
  typeNode: TypeNode;
}

const CONTAINER_TYPES = new Set(['list', 'optional', 'any', 'record']);
const newTypeNode = (type = 'string'): TypeNode => ({
  id: mkId(),
  type,
  inner: CONTAINER_TYPES.has(type) ? newTypeNode('string') : null,
  onlyAllowSpecific: false,
  specificValues: '',
});
const newParam = (): InputParam => ({ id: mkId(), name: '', description: '', showDescription: false, typeNode: newTypeNode('string') });

// One HTTP call in a webhook (the UI supports a list; the backend persists the
// first one until chained-call execution lands).
interface Call {
  id: string;
  method: string;
  path: string;
  queryParams: KvRow[];
  headerRows: KvRow[];
  body: string;
  apiType: 'read' | 'write';
  tab: 'query' | 'auth' | 'headers' | 'body';
  collapsed: boolean;
  methodOpen: boolean;
  apiTypeOpen: boolean;
  menuOpen: boolean;
  recordFullResponse: boolean;
}
const newCall = (): Call => ({ id: mkId(), method: 'POST', path: '', queryParams: [], headerRows: [], body: '', apiType: 'read', tab: 'query', collapsed: false, methodOpen: false, apiTypeOpen: false, menuOpen: false, recordFullResponse: true });

// Webhook input-parameter types (mirrors the ontology value types).
const PARAM_TYPES: { value: string; label: string; icon: string }[] = [
  { value: 'attachment', label: 'Attachment', icon: 'document' },
  { value: 'boolean',    label: 'Boolean',    icon: 'segmented-control' },
  { value: 'integer',    label: 'Integer',    icon: 'numerical' },
  { value: 'long',       label: 'Long',       icon: 'numerical' },
  { value: 'double',     label: 'Double',     icon: 'numerical' },
  { value: 'string',     label: 'String',     icon: 'citation' },
  { value: 'date',       label: 'Date',       icon: 'calendar' },
  { value: 'timestamp',  label: 'Timestamp',  icon: 'time' },
  { value: 'list',       label: 'List of',    icon: 'list' },
  { value: 'record',     label: 'Record of',  icon: 'variable' },
  { value: 'optional',   label: 'Optional of', icon: 'variable' },
  { value: 'any',        label: 'Any of',     icon: 'variable' },
];

export default function WebhookSetupWizard({ credentialId, domains, sourceName, sourceType, onCancel, onCreated }: WebhookSetupWizardProps) {
  const [currentStep, setCurrentStep] = useState<StepId>('overview');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [domainUrl, setDomainUrl] = useState(domains[0]?.url || '');
  const [busy, setBusy] = useState(false);
  // Request configuration — a list of HTTP calls.
  const [calls, setCalls] = useState<Call[]>([newCall()]);
  const updateCall = (id: string, patch: Partial<Call>) => setCalls(cs => cs.map(c => c.id === id ? { ...c, ...patch } : c));
  const [disableUriEncoding, setDisableUriEncoding] = useState(false);
  const [inputParams, setInputParams] = useState<InputParam[]>([]);
  const [openTypeFor, setOpenTypeFor] = useState<string | null>(null);
  // Execution policy — per-webhook limits.
  const [timeLimit, setTimeLimit] = useState('');
  const [concurrencyEnabled, setConcurrencyEnabled] = useState(false);
  const [concurrencyLimit, setConcurrencyLimit] = useState('');
  const [rateLimitEnabled, setRateLimitEnabled] = useState(false);
  const [rateLimit, setRateLimit] = useState('');
  const updateParam = (id: string, patch: Partial<InputParam>) => setInputParams(ps => ps.map(x => x.id === id ? { ...x, ...patch } : x));

  // Recursive type editor: a type dropdown + (a nested type card for container
  // types, or the "only allow specific values" config for scalars).
  const renderTypeNode = (node: TypeNode, onChange: (n: TypeNode) => void): React.ReactNode => {
    const selType = PARAM_TYPES.find(t => t.value === node.type) || PARAM_TYPES[5];
    const open = openTypeFor === node.id;
    const isContainer = CONTAINER_TYPES.has(node.type);
    return (
      <>
        <div className={styles.wizParamTypeWrap}>
          <button type="button" className={`${styles.wizFieldInput} ${styles.wizParamTypeTrigger}`} onClick={() => setOpenTypeFor(open ? null : node.id)}>
            <span className={styles.wizParamTypeIcon}>{renderIconByName(selType.icon, 14, '#5c7080')}</span>
            <span style={{ flex: 1, textAlign: 'left' }}>{selType.label}</span>
            <span aria-hidden>▾</span>
          </button>
          {open && (
            <>
              <div className={styles.wizJdbcComboBackdrop} onClick={() => setOpenTypeFor(null)} />
              <div className={styles.wizParamTypeMenu}>
                {PARAM_TYPES.map(t => (
                  <button
                    key={t.value}
                    type="button"
                    className={`${styles.wizParamTypeItem}${t.value === node.type ? ' ' + styles.wizParamTypeItemActive : ''}`}
                    onClick={() => {
                      const nowContainer = CONTAINER_TYPES.has(t.value);
                      onChange({ ...node, type: t.value, inner: nowContainer ? (node.inner ?? newTypeNode('string')) : null });
                      setOpenTypeFor(null);
                    }}
                  >
                    <span className={styles.wizParamTypeIcon}>{renderIconByName(t.icon, 14, '#5c7080')}</span>
                    {t.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {isContainer && node.inner ? (
          <div className={styles.wizTypeNestCard}>
            {renderTypeNode(node.inner, (inner) => onChange({ ...node, inner }))}
          </div>
        ) : !isContainer ? (
          <div className={styles.wizToggleRow}>
            <span
              className={`${styles.wizToggle}${node.onlyAllowSpecific ? ' ' + styles.wizToggleOn : ''}`}
              onClick={() => onChange({ ...node, onlyAllowSpecific: !node.onlyAllowSpecific })}
            >
              <span className={styles.wizToggleKnob} />
            </span>
            <span style={{ cursor: 'pointer', flexShrink: 0 }} onClick={() => onChange({ ...node, onlyAllowSpecific: !node.onlyAllowSpecific })}>
              Only allow specific values
            </span>
            {node.onlyAllowSpecific && (
              <div className={styles.wizSpecificValuesWrap}>
                <input
                  className={styles.wizFieldInput}
                  style={{ flex: 1, padding: '6px 10px' }}
                  placeholder="Type values…"
                  value={node.specificValues}
                  onChange={e => onChange({ ...node, specificValues: e.target.value })}
                />
                <button type="button" className={styles.wizSpecificValuesClear} onClick={() => onChange({ ...node, specificValues: '' })} aria-label="Clear values">×</button>
              </div>
            )}
          </div>
        ) : null}
      </>
    );
  };

  const currentIndex = STEPS.findIndex(s => s.id === currentStep);
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === STEPS.length - 1;

  const stepValid = useMemo<Record<StepId, boolean>>(() => ({
    overview: true,
    name: !!name.trim(),
    request: !!domainUrl.trim() && calls.length > 0,
    storage: true,
    policy: true,
    summary: true,
  }), [name, domainUrl, calls.length]);

  const goNext = useCallback(() => { if (currentIndex < STEPS.length - 1) setCurrentStep(STEPS[currentIndex + 1].id); }, [currentIndex]);
  const goPrev = useCallback(() => { if (currentIndex > 0) setCurrentStep(STEPS[currentIndex - 1].id); }, [currentIndex]);

  const createWebhook = useCallback(async () => {
    if (!name.trim()) { toast.error('Webhook name is required'); setCurrentStep('name'); return; }
    if (!domainUrl.trim()) { toast.error('A domain is required'); setCurrentStep('request'); return; }
    const c = calls[0];
    if (!c) { toast.error('Add at least one call'); setCurrentStep('request'); return; }
    // Fold the first call's query params into the path; build the headers map.
    const enc = disableUriEncoding ? (s: string) => s : encodeURIComponent;
    const qp = c.queryParams.filter(p => p.key.trim());
    const finalPath = qp.length
      ? c.path + (c.path.includes('?') ? '&' : '?') + qp.map(p => `${enc(p.key.trim())}=${enc(p.value)}`).join('&')
      : c.path;
    const headers: Record<string, string> = {};
    c.headerRows.forEach(r => { if (r.key.trim()) headers[r.key.trim()] = r.value; });
    // Full config (everything the wizard captured) — UI-only flags stripped.
    const config = {
      disableUriEncoding,
      calls: calls.map(x => ({
        method: x.method,
        path: x.path,
        queryParams: x.queryParams.map(q => ({ key: q.key, value: q.value })),
        headers: x.headerRows.map(h => ({ key: h.key, value: h.value })),
        body: x.body,
        apiType: x.apiType,
        recordFullResponse: x.recordFullResponse,
      })),
      inputParams: inputParams.map(p => ({ name: p.name, description: p.description, type: p.typeNode })),
      limits: {
        timeLimitSeconds: Number(timeLimit.trim() || '20'),
        concurrency: concurrencyEnabled ? (concurrencyLimit.trim() || null) : null,
        rateLimit: rateLimitEnabled ? (rateLimit.trim() || null) : null,
      },
    };
    setBusy(true);
    try {
      const resp = await fetch('/api/integrations/restapi/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId, name, description, domainUrl, method: c.method, path: finalPath, headers, body: c.body, config }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'No se pudo crear el webhook');
      toast.success('Webhook creado');
      onCreated();
    } catch (e: any) {
      toast.error('Error', { description: e.message });
    } finally {
      setBusy(false);
    }
  }, [credentialId, name, description, domainUrl, calls, disableUriEncoding, inputParams, timeLimit, concurrencyEnabled, concurrencyLimit, rateLimitEnabled, rateLimit, onCreated]);

  const currentValid = stepValid[currentStep];
  // What's missing for the current step (shown as a tooltip on the disabled Continue).
  const currentBlockReason = currentValid ? '' :
    currentStep === 'name' ? 'Enter a webhook name to continue' :
    currentStep === 'request' ? (calls.length === 0 ? 'Add at least one call to continue' : 'A domain is required to continue') :
    'Complete this step to continue';

  // Shared base URL (the source's domain) — read-only per call.
  const selDomain = domains.find(d => d.url === domainUrl);
  const proto = String(selDomain?.protocol || 'HTTPS').toLowerCase();
  const urlBase = domainUrl ? `${proto}://${domainUrl}` : 'undefined://undefined';

  const copyCurl = (c: Call) => {
    const parts = [`curl -X ${c.method}`, `'${urlBase}${c.path || '/'}'`];
    c.headerRows.forEach(r => { if (r.key.trim()) parts.push(`-H '${r.key.trim()}: ${r.value}'`); });
    if (!BODYLESS_METHODS.includes(c.method) && c.body.trim()) parts.push(`-d '${c.body.replace(/'/g, "'\\''")}'`);
    try { navigator.clipboard.writeText(parts.join(' ')); toast.success('Copied as cURL'); } catch { toast.error('Could not copy'); }
  };

  return (
    <div className={styles.wizContainer}>
      <div className={styles.wizBody}>
        {/* ── LEFT SIDEBAR ── */}
        <aside className={styles.wizSidebar}>
          <button className={styles.wizSidebarBack} onClick={onCancel}>
            {renderIconByName('arrow-left', 14, 'currentColor')}
            Back
          </button>

          <div className={styles.wizSidebarIdentity}>
            <div style={{ width: 36, height: 36, borderRadius: 6, background: '#eaf1fb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName('code', 18, '#2d72d2')}
            </div>
            <div className={styles.wizSidebarMeta}>
              <span className={styles.wizSidebarName}>{name.trim() || 'Untitled Webhook'}</span>
              <span className={styles.wizSidebarType}>New Webhook</span>
            </div>
          </div>

          <nav className={styles.wizStepNav}>
            {STEPS.map((step, idx) => {
              const isCurrent = step.id === currentStep;
              const isCompleted = idx < currentIndex;
              const showWarn = isCompleted && !stepValid[step.id];
              return (
                <React.Fragment key={step.id}>
                  {step.section && (
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#1c2127', padding: '14px 20px 6px' }}>
                      {step.section}
                    </div>
                  )}
                  <button
                    className={[
                      styles.wizStepNavItem,
                      isCurrent ? styles.wizStepNavItemActive : '',
                      isCompleted ? styles.wizStepNavItemDone : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => setCurrentStep(step.id)}
                  >
                    <span className={styles.wizStepNavNumber} style={showWarn ? { background: '#fef3c7', color: '#92400e', borderColor: '#fcd34d' } : undefined}>
                      {isCompleted && stepValid[step.id] ? '✓' : showWarn ? '!' : step.number}
                    </span>
                    <span className={styles.wizStepNavLabel}>{step.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          <div className={styles.wizSidebarHelp}>
            <span className={styles.wizSidebarHelpIcon}>
              {renderIconByName('help', 18, '#5c7080')}
            </span>
            <div className={styles.wizSidebarHelpText}>
              <span className={styles.wizSidebarHelpTitle}>Need help?</span>
              <span className={styles.wizSidebarHelpDesc}>Check out the Webhook setup documentation</span>
            </div>
            <div className={styles.wizSidebarHelpActions}>
              <button className={styles.wizSidebarHelpBtn} disabled>
                Open
                {renderIconByName('arrow-top-right', 12, 'currentColor')}
              </button>
              <button
                className={styles.wizSidebarHelpAskBtn}
                onClick={() => window.dispatchEvent(new CustomEvent('node:open-ciro'))}
              >
                <img src="/logos/claude.svg" alt="" width={14} height={14} />
                Ask Claude
              </button>
            </div>
          </div>
        </aside>

        {/* ── RIGHT CONTENT ── */}
        <main className={styles.wizMain}>
          <div className={styles.wizMainInner}>

            {currentStep === 'overview' && (
              <div className={styles.wizStepContent}>
                <h2 className={styles.wizStepTitle}>Overview</h2>
                <div className={styles.wizCard} style={{ textAlign: 'center', padding: '28px 36px' }}>
                  <h3 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 10px', color: 'var(--ws-text)' }}>Creating a new Webhook</h3>
                  <p style={{ fontSize: 13.5, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: 0 }}>
                    A Webhook provides a way to make a request to an external system outside of the platform. For example,
                    you could create a Webhook that performs an HTTP request to an external server when a user selects a button
                    in an application, connecting that application to existing workflows and source systems.
                  </p>
                </div>
                <div className={`${styles.wizCard} ${styles.wizRestCard}`} style={{ marginTop: 16 }}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>What you need to begin</h4>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 24, padding: '20px' }}>
                    <p style={{ flex: 1, fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: 0 }}>
                      Each Webhook must be associated with a single Source in Data Connection. The Source stores details and
                      credentials necessary for connecting to the external system. Depending on the type of Source the Webhook
                      is associated with, certain Task types are available for use. For example, when using the REST Source,
                      you can flexibly configure an HTTP call that should be made to an external service.
                    </p>
                    <div className={styles.wizRestEmptyIcon} style={{ flexShrink: 0, marginBottom: 0 }}>
                      {renderIconByName('cloud', 60, '#8b8b96')}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentStep === 'name' && (
              <div className={styles.wizStepContent}>
                <h2 className={styles.wizStepTitle}>Webhook name and connection</h2>

                {/* Webhook name */}
                <div className={`${styles.wizCard} ${styles.wizRestCard}`}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>Webhook name</h4>
                  </div>
                  <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div className={styles.wizNotice}>
                      <span style={{ flexShrink: 0, marginTop: 1, display: 'inline-flex' }}>{renderIconByName('info-sign', 16, '#2d72d2')}</span>
                      <span>
                        We recommend naming the Webhook such that the name describes the request to the external system.
                        For example, &quot;Change Flight record in Flights database&quot; or &quot;Create Invoice in ERP system A&quot;.
                      </span>
                    </div>
                    <div className={styles.wizFieldGroup}>
                      <label className={styles.wizFieldLabel}>Name</label>
                      <div className={styles.wizInputWrap}>
                        <input
                          className={`${styles.wizFieldInput}${!name.trim() ? ' ' + styles.wizFieldInputInvalid : ''}`}
                          value={name}
                          onChange={e => setName(e.target.value)}
                        />
                        {!name.trim() && <span className={styles.wizInvalidBadge}>invalid</span>}
                      </div>
                    </div>
                    <div className={styles.wizFieldGroup}>
                      <label className={styles.wizFieldLabel}>Description</label>
                      <textarea
                        className={styles.wizFieldInput}
                        rows={3}
                        style={{ resize: 'vertical' }}
                        placeholder="Add description to provide more information about what the webhook does…"
                        value={description}
                        onChange={e => setDescription(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                {/* Connection to external system */}
                <div className={`${styles.wizCard} ${styles.wizRestCard}`} style={{ marginTop: 16 }}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>Connection to external system</h4>
                  </div>
                  <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div className={styles.wizNotice}>
                      <span style={{ flexShrink: 0, marginTop: 1, display: 'inline-flex' }}>{renderIconByName('info-sign', 16, '#2d72d2')}</span>
                      <span>
                        Permission to modify and use a webhook depends on access to the selected source. Once a webhook is
                        created, the source may not be changed to another one.
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, border: '1px solid #dce0e5', borderRadius: 6, padding: '12px 14px' }}>
                      <div style={{ width: 36, height: 36, borderRadius: 6, background: '#eaf1fb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {renderIconByName('code', 18, '#2d72d2')}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sourceName || sourceType || 'REST API'}</span>
                        <span style={{ fontSize: 12, color: 'var(--ws-text-secondary)' }}>{sourceType || 'REST API'}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentStep === 'request' && (
              <div className={styles.wizStepContent}>
                <h2 className={styles.wizStepTitle}>Request configuration</h2>

                {/* ── Calls ── */}
                <div className={`${styles.wizCard} ${styles.wizRestCard}`}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>Calls</h4>
                  </div>
                  <div style={{ padding: 16 }}>
                    {calls.length === 0 ? (
                      <div className={styles.wizCallsEmpty}>
                        <div className={styles.wizRestEmptyIcon} style={{ marginBottom: 0 }}>{renderIconByName('globe-network', 56, '#8b8b96')}</div>
                        <span className={styles.wizRestEmptyTitle}>No calls configured</span>
                        <span className={styles.wizRestEmptyDesc}>Your webhook does not have any calls yet.</span>
                        <button type="button" className={styles.wizRestAddDomainBtn} style={{ marginTop: 6 }} onClick={() => setCalls(cs => [...cs, newCall()])}>
                          {renderIconByName('add', 16, 'currentColor')}
                          Add new call
                        </button>
                      </div>
                    ) : (
                    <>
                    {calls.map((c, idx) => {
                      const bodyAllowed = !BODYLESS_METHODS.includes(c.method);
                      const urlPreview = `${urlBase}${c.path || '/'}`;
                      return (
                    <div key={c.id} className={styles.wizCallCard}>
                      <div className={styles.wizCallHeader}>
                        <span className={styles.wizCallDrag}>{renderIconByName('drag-handle-vertical', 16, '#a7b6c2')}</span>
                        <span className={styles.wizCallNum}>{idx + 1}</span>
                        <span className={styles.wizCallMethodBadge} style={{ color: METHOD_COLORS[c.method], background: (METHOD_COLORS[c.method] || '#5c7080') + '1a' }}>{c.method}</span>
                        <span className={styles.wizCallUrlPreview}>{urlPreview}</span>
                        <span style={{ flex: 1 }} />
                        <div className={styles.wizCallMenuWrap}>
                          <button type="button" className={styles.wizCallIconBtn} onClick={() => updateCall(c.id, { menuOpen: !c.menuOpen })} aria-label="Call options">{renderIconByName('more', 16, 'currentColor')}</button>
                          {c.menuOpen && (
                            <>
                              <div className={styles.wizJdbcComboBackdrop} onClick={() => updateCall(c.id, { menuOpen: false })} />
                              <div className={styles.wizCallMenu}>
                                <button type="button" className={styles.wizCallMenuItem} onClick={() => { copyCurl(c); updateCall(c.id, { menuOpen: false }); }}>
                                  {renderIconByName('clipboard', 14, '#5c7080')}
                                  Copy as cURL
                                </button>
                                <button type="button" className={`${styles.wizCallMenuItem} ${styles.wizCallMenuItemDanger}`} onClick={() => setCalls(cs => cs.filter(x => x.id !== c.id))}>
                                  {renderIconByName('trash', 14, '#cd4246')}
                                  Remove
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                        <button type="button" className={styles.wizCallIconBtn} onClick={() => updateCall(c.id, { collapsed: !c.collapsed })} aria-label={c.collapsed ? 'Expand call' : 'Collapse call'}>
                          {renderIconByName(c.collapsed ? 'chevron-down' : 'chevron-up', 16, 'currentColor')}
                        </button>
                      </div>

                      {!c.collapsed && (
                        <div className={styles.wizCallBody}>
                          <div className={styles.wizCallUrlRow}>
                            <div className={styles.wizMethodWrap}>
                              <button
                                type="button"
                                className={`${styles.wizFieldInput} ${styles.wizCallMethodSelect} ${styles.wizMethodTrigger}`}
                                style={{ color: METHOD_COLORS[c.method], background: (METHOD_COLORS[c.method] || '#5c7080') + '1a' }}
                                onClick={() => updateCall(c.id, { methodOpen: !c.methodOpen })}
                              >
                                <span style={{ flex: 1, textAlign: 'left' }}>{c.method}</span>
                                <span aria-hidden>▾</span>
                              </button>
                              {c.methodOpen && (
                                <>
                                  <div className={styles.wizJdbcComboBackdrop} onClick={() => updateCall(c.id, { methodOpen: false })} />
                                  <div className={styles.wizMethodMenu}>
                                    {METHODS.map(m => (
                                      <button
                                        key={m}
                                        type="button"
                                        className={`${styles.wizMethodItem}${m === c.method ? ' ' + styles.wizMethodItemActive : ''}`}
                                        style={{ color: METHOD_COLORS[m] }}
                                        onClick={() => updateCall(c.id, { method: m, methodOpen: false, tab: (BODYLESS_METHODS.includes(m) && c.tab === 'body') ? 'query' : c.tab })}
                                      >
                                        {m}
                                      </button>
                                    ))}
                                  </div>
                                </>
                              )}
                            </div>
                            <input className={`${styles.wizFieldInput} ${styles.wizCallBaseInput}`} value={urlBase + '/'} disabled readOnly />
                            <input className={styles.wizFieldInput} placeholder="Use @ to reference parameters" value={c.path} onChange={e => updateCall(c.id, { path: e.target.value })} />
                          </div>

                          <div className={styles.wizCallTabs}>
                            {([['query', 'Query Params', c.queryParams.length], ['auth', 'Authorization', 0], ['headers', 'Headers', c.headerRows.length], ['body', 'Body', 0]] as const).map(([id, label, count]) => {
                              const disabled = id === 'body' && !bodyAllowed;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  disabled={disabled}
                                  title={disabled ? 'Selected call method does not support request body' : undefined}
                                  className={`${styles.wizCallTab}${c.tab === id ? ' ' + styles.wizCallTabActive : ''}${disabled ? ' ' + styles.wizCallTabDisabled : ''}`}
                                  onClick={() => { if (!disabled) updateCall(c.id, { tab: id }); }}
                                >
                                  {label}
                                  {count > 0 && <span className={styles.wizCallTabBadge}>{count}</span>}
                                </button>
                              );
                            })}
                            <span style={{ flex: 1 }} />
                            <div className={styles.wizApiTypeWrap}>
                              <button
                                type="button"
                                className={styles.wizCallReadApi}
                                style={{ background: 'none', border: 'none', fontFamily: 'inherit', cursor: 'pointer', padding: 0 }}
                                onClick={() => updateCall(c.id, { apiTypeOpen: !c.apiTypeOpen })}
                              >
                                {renderIconByName('info-sign', 14, '#8a9ba8')}
                                <span style={{ color: c.apiType === 'write' ? '#bf7326' : '#5c7080', fontWeight: 500 }}>{c.apiType === 'write' ? 'Write API' : 'Read API'}</span>
                                <span aria-hidden>▾</span>
                              </button>
                              {c.apiTypeOpen && (
                                <>
                                  <div className={styles.wizJdbcComboBackdrop} onClick={() => updateCall(c.id, { apiTypeOpen: false })} />
                                  <div className={styles.wizApiTypeMenu}>
                                    <button type="button" className={styles.wizApiTypeItem} style={{ color: '#5c7080' }} onClick={() => updateCall(c.id, { apiType: 'read', apiTypeOpen: false })}>Read API</button>
                                    <button type="button" className={styles.wizApiTypeItem} style={{ color: '#bf7326' }} onClick={() => updateCall(c.id, { apiType: 'write', apiTypeOpen: false })}>Write API</button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          <div className={styles.wizCallTabContent}>
                            {c.tab === 'query' && (
                              <>
                                {c.queryParams.map(p => (
                                  <div key={p.id} className={styles.wizKvRow}>
                                    <input className={styles.wizFieldInput} style={{ width: 230, flexShrink: 0 }} value={p.key} onChange={e => updateCall(c.id, { queryParams: c.queryParams.map(x => x.id === p.id ? { ...x, key: e.target.value } : x) })} />
                                    <span className={styles.wizKvArrow}>{renderIconByName('arrow-right', 14, '#a7b6c2')}</span>
                                    <input className={styles.wizFieldInput} style={{ flex: 1 }} placeholder="Use @ to reference parameters" value={p.value} onChange={e => updateCall(c.id, { queryParams: c.queryParams.map(x => x.id === p.id ? { ...x, value: e.target.value } : x) })} />
                                    <button type="button" className={styles.wizSecretRemove} onClick={() => updateCall(c.id, { queryParams: c.queryParams.filter(x => x.id !== p.id) })} aria-label="Remove query param">{renderIconByName('remove', 16, 'currentColor')}</button>
                                  </div>
                                ))}
                                <button type="button" className={styles.wizRestAddDomainBtn} onClick={() => updateCall(c.id, { queryParams: [...c.queryParams, { id: mkId(), key: '', value: '' }] })}>
                                  {renderIconByName('add', 16, 'currentColor')}
                                  Add new query param
                                </button>
                              </>
                            )}
                            {c.tab === 'auth' && (
                              <p style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.5, margin: 0 }}>
                                Authorization is inherited from the domain configured on this source (None / Basic / Bearer / API key / OAuth 2.0).
                              </p>
                            )}
                            {c.tab === 'headers' && (
                              <>
                                <div className={styles.wizCallHint}>
                                  Headers are provided as key value pairs to be included in the request. Some headers may be
                                  automatically added based on the selected authentication type or the connection details provided
                                  by the Source.
                                </div>
                                {c.headerRows.map(p => (
                                  <div key={p.id} className={styles.wizKvRow}>
                                    <input className={styles.wizFieldInput} style={{ width: 230, flexShrink: 0 }} value={p.key} onChange={e => updateCall(c.id, { headerRows: c.headerRows.map(x => x.id === p.id ? { ...x, key: e.target.value } : x) })} />
                                    <span className={styles.wizKvArrow}>{renderIconByName('arrow-right', 14, '#a7b6c2')}</span>
                                    <input className={styles.wizFieldInput} style={{ flex: 1 }} placeholder="Use @ to reference parameters" value={p.value} onChange={e => updateCall(c.id, { headerRows: c.headerRows.map(x => x.id === p.id ? { ...x, value: e.target.value } : x) })} />
                                    <button type="button" className={styles.wizSecretRemove} onClick={() => updateCall(c.id, { headerRows: c.headerRows.filter(x => x.id !== p.id) })} aria-label="Remove header">{renderIconByName('remove', 16, 'currentColor')}</button>
                                  </div>
                                ))}
                                <button type="button" className={styles.wizRestAddDomainBtn} onClick={() => updateCall(c.id, { headerRows: [...c.headerRows, { id: mkId(), key: '', value: '' }] })}>
                                  {renderIconByName('add', 16, 'currentColor')}
                                  Add new header
                                </button>
                              </>
                            )}
                            {c.tab === 'body' && bodyAllowed && (
                              <textarea className={styles.wizFieldInput} rows={6} style={{ fontFamily: 'ui-monospace, monospace', resize: 'vertical' }} placeholder='{ "key": "value" }' value={c.body} onChange={e => updateCall(c.id, { body: e.target.value })} />
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                      );
                    })}

                    <div className={styles.wizCallActions}>
                      <button type="button" className={styles.wizRestAddDomainBtn} onClick={() => setCalls(cs => [...cs, newCall()])}>
                        {renderIconByName('add', 16, 'currentColor')}
                        Add new call
                      </button>
                      <span style={{ flex: 1 }} />
                      <label className={styles.wizCheckboxLabel} style={{ fontSize: 12.5 }}>
                        <input type="checkbox" className={styles.wizCheckbox} checked={disableUriEncoding} onChange={e => setDisableUriEncoding(e.target.checked)} />
                        Disable URI Encoding
                      </label>
                    </div>
                    </>
                    )}
                  </div>
                </div>

                {/* ── Input Parameters ── */}
                <div className={`${styles.wizCard} ${styles.wizRestCard}`} style={{ marginTop: 16 }}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>Input Parameters ({inputParams.length})</h4>
                  </div>
                  <div style={{ padding: 16 }}>
                    <div className={styles.wizNotice} style={{ marginBottom: 16 }}>
                      <span style={{ flexShrink: 0, marginTop: 1, display: 'inline-flex' }}>{renderIconByName('info-sign', 16, '#2d72d2')}</span>
                      <span>
                        Input parameters represent the inputs that can be passed in when a user executes the Webhook.
                        Typically, a Webhook is configured for use in Action types, where you can specify a mapping between
                        Action parameters and Webhook input parameters.
                      </span>
                    </div>
                    {inputParams.length === 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '20px 0' }}>
                        <div className={styles.wizRestEmptyIcon} style={{ marginBottom: 0 }}>{renderIconByName('document', 34, '#8b8b96')}</div>
                        <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>No input parameters defined.</span>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 12 }}>
                        {inputParams.map(p => (
                            <div key={p.id} className={styles.wizParamCard}>
                              <div className={styles.wizParamHeader}>
                                <span className={styles.wizParamIdLabel}>
                                  Parameter ID
                                  <span className={styles.wizParamHelp}>{renderIconByName('help', 12, '#a7b6c2')}</span>
                                </span>
                                <span style={{ flex: 1 }} />
                                {!p.showDescription && (
                                  <button type="button" className={styles.wizParamAddDesc} onClick={() => updateParam(p.id, { showDescription: true })}>Add description…</button>
                                )}
                                <button type="button" className={styles.wizParamRemove} onClick={() => setInputParams(ps => ps.filter(x => x.id !== p.id))} aria-label="Remove parameter">×</button>
                              </div>

                              <input className={styles.wizFieldInput} placeholder="Name" value={p.name} onChange={e => updateParam(p.id, { name: e.target.value })} />

                              {p.showDescription && (
                                <textarea className={styles.wizFieldInput} rows={2} style={{ resize: 'vertical', marginTop: 8 }} placeholder="Description" value={p.description} onChange={e => updateParam(p.id, { description: e.target.value })} />
                              )}

                              {/* Recursive type editor (scalar → toggle; container → nested type) */}
                              <div style={{ marginTop: 10 }}>
                                {renderTypeNode(p.typeNode, (n) => updateParam(p.id, { typeNode: n }))}
                              </div>
                            </div>
                        ))}
                      </div>
                    )}
                    <button type="button" className={styles.wizRestAddDomainBtn} style={{ width: '100%', justifyContent: 'center' }} onClick={() => setInputParams(ps => [...ps, newParam()])}>
                      {renderIconByName('add', 16, 'currentColor')}
                      Add parameter
                    </button>
                  </div>
                </div>
              </div>
            )}

            {currentStep === 'storage' && (() => {
              const recording = calls.map((c, i) => ({ c, n: i + 1 })).filter(x => x.c.recordFullResponse);
              const anyRecord = recording.length > 0;
              const callList = recording.map(x => `call ${x.n}`).join(', ');
              return (
              <div className={styles.wizStepContent}>
                <h2 className={styles.wizStepTitle}>Storage and retention</h2>

                {/* Explainer */}
                <div className={styles.wizCard}>
                  <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: '0 0 12px' }}>
                    Basic information about each webhook execution is always recorded and stored for <strong>6 months</strong>.
                    This includes time of the execution, input values, user who triggered the webhook, and error details from
                    failed requests.
                  </p>
                  {anyRecord ? (
                    <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: '0 0 4px' }}>
                      In addition, the <strong>full response</strong> will also be stored for {callList}, unless opted out, including:
                    </p>
                  ) : (
                    <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: '0 0 4px' }}>
                      Optional full response details will <strong>not</strong> be stored, unless opted in, including:
                    </p>
                  )}
                  <ul style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: '0 0 12px', paddingLeft: 20 }}>
                    <li>Output parameters values,</li>
                    <li>Response body for every successful request.</li>
                  </ul>
                  <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', lineHeight: 1.6, margin: 0 }}>
                    If you do not want to record the full response for any call, opt out below.
                  </p>
                </div>

                {/* Per-call record-full-response toggles */}
                <div className={`${styles.wizCard} ${styles.wizRestCard}`} style={{ marginTop: 16 }}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>Storage and retention</h4>
                  </div>
                  <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {calls.map((c, idx) => (
                      <div key={c.id} className={styles.wizStorageRow}>
                        <span className={styles.wizCallNum}>{idx + 1}</span>
                        <span className={styles.wizCallMethodBadge} style={{ color: METHOD_COLORS[c.method], background: (METHOD_COLORS[c.method] || '#5c7080') + '1a' }}>{c.method}</span>
                        <span className={styles.wizCallUrlPreview}>{urlBase}{c.path || '/'}</span>
                        <span style={{ flex: 1 }} />
                        <span style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)' }}>Record full response</span>
                        <span
                          className={`${styles.wizToggle}${c.recordFullResponse ? ' ' + styles.wizToggleOn : ''}`}
                          onClick={() => updateCall(c.id, { recordFullResponse: !c.recordFullResponse })}
                        >
                          <span className={styles.wizToggleKnob} />
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              );
            })()}

            {currentStep === 'policy' && (
              <div className={styles.wizStepContent}>
                <h2 className={styles.wizStepTitle}>Execution policy</h2>
                <div className={`${styles.wizCard} ${styles.wizRestCard}`}>
                  <div className={styles.wizRestCardHeader}>
                    <h4 className={styles.wizRestCardTitle}>Limits</h4>
                  </div>
                  <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 28 }}>
                    {/* Explainer */}
                    <div className={styles.wizNotice} style={{ padding: '14px 16px' }}>
                      <span style={{ flexShrink: 0, marginTop: 1, display: 'inline-flex' }}>{renderIconByName('info-sign', 16, '#2d72d2')}</span>
                      <div>
                        <p style={{ margin: 0 }}>For each Webhook, you can set three types of limits that constrain how the Webhook can be executed:</p>
                        <ul style={{ margin: '8px 0', paddingLeft: 18, lineHeight: 1.5 }}>
                          <li>a <strong>time limit</strong> allows you to ensure that end-user applications remain responsive and show a timeout error when the external system to which you are connecting is taking too long to respond,</li>
                          <li>a <strong>concurrency limit</strong> can be defined to avoid overwhelming an external system with too many concurrent requests,</li>
                          <li>a <strong>rate limit</strong> restricts how many times a Webhook can be executed within a time window.</li>
                        </ul>
                        <p style={{ margin: 0 }}>Configured limits are best-effort and cannot be concretely guaranteed.</p>
                      </div>
                    </div>

                    {/* Time limit */}
                    <div className={styles.wizFieldGroup}>
                      <label className={styles.wizFieldLabel} style={{ color: '#8a9ba8', marginBottom: 2 }}>Time limit</label>
                      <span className={styles.wizFieldHint}>Maximum time the webhook can execute for</span>
                      <div className={styles.wizDomainPortRow} style={{ marginTop: 10 }}>
                        <div className={styles.wizTimeLimitWrap}>
                          <input type="number" className={`${styles.wizFieldInput} ${styles.wizTimeLimitInput}`} placeholder="20" value={timeLimit} onChange={e => setTimeLimit(e.target.value)} />
                          <span className={styles.wizTimeLimitUnit}>{(timeLimit.trim() || '20')} seconds</span>
                        </div>
                        <div className={styles.wizDomainStepper}>
                          <button type="button" onClick={() => setTimeLimit(String((parseInt(timeLimit) || 20) + 1))} aria-label="Increment time limit">▴</button>
                          <button type="button" onClick={() => setTimeLimit(String(Math.max(1, (parseInt(timeLimit) || 20) - 1)))} aria-label="Decrement time limit">▾</button>
                        </div>
                      </div>
                    </div>

                    {/* Concurrency limit */}
                    <div>
                      <div className={styles.wizLimitHeader}>
                        <span className={styles.wizFieldLabel}>Concurrency limit</span>
                        <span style={{ flex: 1 }} />
                        <span className={`${styles.wizToggle}${concurrencyEnabled ? ' ' + styles.wizToggleOn : ''}`} onClick={() => setConcurrencyEnabled(v => !v)}>
                          <span className={styles.wizToggleKnob} />
                        </span>
                      </div>
                      <span className={styles.wizFieldHint}>Maximum number of instances of this webhook that can be running at the same time</span>
                      {concurrencyEnabled && (
                        <input type="number" className={styles.wizFieldInput} style={{ marginTop: 8, maxWidth: 220 }} placeholder="e.g. 5" value={concurrencyLimit} onChange={e => setConcurrencyLimit(e.target.value)} />
                      )}
                    </div>

                    {/* Rate limit */}
                    <div>
                      <div className={styles.wizLimitHeader}>
                        <span className={styles.wizFieldLabel}>Rate limit</span>
                        <span style={{ flex: 1 }} />
                        <span className={`${styles.wizToggle}${rateLimitEnabled ? ' ' + styles.wizToggleOn : ''}`} onClick={() => setRateLimitEnabled(v => !v)}>
                          <span className={styles.wizToggleKnob} />
                        </span>
                      </div>
                      <span className={styles.wizFieldHint}>Maximum number of times the webhook can be run within any given time window</span>
                      {rateLimitEnabled && (
                        <input type="number" className={styles.wizFieldInput} style={{ marginTop: 8, maxWidth: 220 }} placeholder="e.g. 100 per minute" value={rateLimit} onChange={e => setRateLimit(e.target.value)} />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentStep === 'summary' && (
              <div className={styles.wizStepContent}>
                <h2 className={styles.wizStepTitle}>Summary</h2>

                {/* ── Config summary card ── */}
                <div className={styles.wizCard}>
                  <h4 className={styles.wizCardHeading}>Webhook configuration</h4>
                  <div className={styles.wizSummaryGrid}>
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Name</span>
                      <span className={styles.wizSummaryValue}>{name.trim() || <em className={styles.wizSummaryEmpty}>Untitled</em>}</span>
                    </div>
                    {description.trim() && (
                      <div className={styles.wizSummaryRow}>
                        <span className={styles.wizSummaryLabel}>Description</span>
                        <span className={styles.wizSummaryValue}>{description.trim()}</span>
                      </div>
                    )}
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Source</span>
                      <div className={styles.wizSummaryValue}>
                        <span style={{ width: 22, height: 22, borderRadius: 4, background: '#eaf1fb', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginRight: 8, flexShrink: 0 }}>{renderIconByName('code', 13, '#2d72d2')}</span>
                        <span>{sourceName || sourceType || 'REST API'}</span>
                      </div>
                    </div>
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Calls</span>
                      <span className={styles.wizSummaryValue}>
                        {calls.length === 0 ? <em className={styles.wizSummaryEmpty}>None</em> : (
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {calls.map(c => (
                              <span key={c.id} style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontSize: 12.5 }}>
                                <span style={{ color: METHOD_COLORS[c.method], fontWeight: 600 }}>{c.method}</span> {urlBase}{c.path || '/'}
                              </span>
                            ))}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Input parameters</span>
                      <span className={styles.wizSummaryValue}>{inputParams.length > 0 ? inputParams.length : <em className={styles.wizSummaryEmpty}>None</em>}</span>
                    </div>
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Time limit</span>
                      <span className={styles.wizSummaryValue}>{(timeLimit.trim() || '20')} seconds</span>
                    </div>
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Concurrency limit</span>
                      <span className={styles.wizSummaryValue}>{concurrencyEnabled ? (concurrencyLimit.trim() || 'On') : <em className={styles.wizSummaryEmpty}>Off</em>}</span>
                    </div>
                    <div className={styles.wizSummaryRow}>
                      <span className={styles.wizSummaryLabel}>Rate limit</span>
                      <span className={styles.wizSummaryValue}>{rateLimitEnabled ? (rateLimit.trim() || 'On') : <em className={styles.wizSummaryEmpty}>Off</em>}</span>
                    </div>
                  </div>
                </div>

                {/* ── Open CTA card ── */}
                <div className={styles.wizCard}>
                  <div className={styles.wizSummaryCta}>
                    <div className={styles.wizSummaryCtaText}>
                      <h4 className={styles.wizCardHeading}>Webhook ready</h4>
                      <p className={styles.wizSummaryCtaDesc}>
                        Your webhook is configured. Create it to run it from code and reference it in Action types.
                      </p>
                    </div>
                    <button
                      className={styles.wizExploreBtn}
                      onClick={createWebhook}
                      disabled={busy}
                      style={busy ? { opacity: 0.7, cursor: 'wait' } : undefined}
                    >
                      {busy ? 'Creando…' : 'Open webhook page'}
                    </button>
                  </div>
                </div>
              </div>
            )}

          </div>

          {/* ── Bottom nav bar ── */}
          <div className={styles.wizBottomBar}>
            {!isFirst && (
              <button className={styles.wizBackBtn} onClick={goPrev}>
                {renderIconByName('arrow-left', 14, 'currentColor')}
                Back
              </button>
            )}
            <div className={styles.wizBottomSpacer} />
            {!isLast && (
              <span className={styles.wizTip} data-tip={!currentValid ? currentBlockReason : undefined}>
                <button
                  className={styles.wizContinueBtn}
                  onClick={goNext}
                  disabled={!currentValid}
                  style={!currentValid ? { opacity: 0.6, cursor: 'not-allowed' } : undefined}
                >
                  Continue
                  {renderIconByName('arrow-right', 14, 'currentColor')}
                </button>
              </span>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
