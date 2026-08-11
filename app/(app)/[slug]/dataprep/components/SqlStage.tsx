// app/(app)/[slug]/dataprep/components/SqlStage.tsx
// The "SQL" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-sql' now carries empty
// sections, same pattern as every other custom-stage operator). Built
// from two screenshots — Downloads/param3.PNG (a parameter as it appears
// in the main editor) and Downloads/paramconfig.png (that parameter's own
// settings, opened via its gear icon) — plus the user's own framing: a
// taller code editor than every other stage's TextArea, and the ability
// to add several parameters and configure each one.
//
// The SQL box (.sqlEditor) is deliberately taller than every other
// TextArea in this app (MultiRowFormulaStage/ExpressionStage's own
// .expressionFormula caps at 140px min-height) — queries run longer than
// single expressions, so this one starts at 320px. Its placeholder,
// "SELECT * FROM pivot_15", is a static example of the real shape this
// query will take — selecting from whatever operator instance feeds this
// node's input port, named the same way every node on the canvas already
// is (operator_N, e.g. the Pivot/Filter/Combine screenshots' own
// "pivot_15"/"filter_12"). It's still just placeholder text, not derived
// from `node`/`edges` — this stage doesn't take those props, so there's no
// real upstream name to look up yet; wiring that lookup is a later pass.
//
// Parameters are query variables rendered as their own interactive widget
// above the query — the same feature under different names across every
// "SQL editor with widgets" BI tool (Redash's Query Variables, Databricks
// SQL's widgets, Metabase's {{variable}} fields). "Add parameter" appends
// one straight to the list with defaults (auto-named param_1, param_2, …,
// matching the screenshot's own "param_3" for the third one added) — no
// drill-down, unlike ArrangeStage's "Add column"; only the gear icon opens
// the per-parameter config view (same drill-down shape FilterStage/
// ArrangeStage already established, reusing their own back/save button
// styling verbatim: .arrangeBackButton for "← Back", .arrangeCreateButton's
// sibling here is a real Carbon Button since "Remove parameter" is
// destructive and Button (unlike IconButton) actually has a danger kind).
//
// Two fields in the config view are inferred rather than confirmed by the
// screenshot, since only one example value ever appears for either:
// "Widget type" (Text/Number/Checkbox/Date — the screenshot only shows
// "Text") and "Parameter type" (String/Integer/Float/Boolean/Date — the
// screenshot only shows "String"). Both lists were chosen as the smallest
// standard vocabulary that doesn't imply hidden config the screenshot
// never shows (a "Dropdown" widget type, for instance, would need its own
// options list, which no field here provides for). "Date" widget type
// renders as a plain YYYY-MM-DD TextInput rather than Carbon's own
// DatePicker — a deliberate simplification, since DatePicker (flatpickr
// under the hood) has no precedent anywhere else in this app and adds
// real wiring complexity for a mock-only pass. Each parameter's reference
// syntax ("Reference as {{name}}") is this stage's own addition, not
// screenshot content — Jinja-style templating, the convention Redash/
// Databricks SQL/Metabase all share for substituting a widget's value into
// the query text.
//
// UI only, same scope as every other artifact stage so far: nothing here
// references MOCK_COLUMNS (a raw SQL box has no column picker), and
// nothing here executes or validates real SQL.

'use client';

import { useEffect, useRef, useState } from 'react';
import { TextArea, TextInput, NumberInput, Dropdown, Checkbox, Button, IconButton } from '@carbon/react';
import { Add, Settings, ArrowLeft, Information } from '@carbon/icons-react';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type WidgetType = 'Text' | 'Number' | 'Checkbox' | 'Date';
type ParameterType = 'String' | 'Integer' | 'Float' | 'Boolean' | 'Date';

const WIDGET_TYPES: WidgetType[] = ['Text', 'Number', 'Checkbox', 'Date'];
const PARAMETER_TYPES: ParameterType[] = ['String', 'Integer', 'Float', 'Boolean', 'Date'];

interface Parameter {
  id: string;
  name: string;
  widgetLabel: string;
  widgetType: WidgetType;
  parameterType: ParameterType;
  defaultValue: string;
}

export default function SqlStage({ value, onChange }: CustomStageProps) {
  const [sql, setSql] = useState(() => (value?.sql as string) ?? '');

  const seedParameters = Array.isArray(value?.parameters) ? (value.parameters as Parameter[]) : [];
  const paramSeqRef = useRef(seedParameters.length);
  const [parameters, setParameters] = useState<Parameter[]>(() => seedParameters);
  // Which parameter's own config view is open — transient navigation
  // state, same as FilterStage's editingId/ArrangeStage's draft, not part
  // of the operator's configuration.
  const [editingParamId, setEditingParamId] = useState<string | null>(null);

  const addParameter = () => {
    paramSeqRef.current += 1;
    const param: Parameter = {
      id: `param-${paramSeqRef.current}`,
      name: `param_${paramSeqRef.current}`,
      widgetLabel: '',
      widgetType: 'Text',
      parameterType: 'String',
      defaultValue: '',
    };
    setParameters((prev) => [...prev, param]);
  };
  const updateParameter = (id: string, patch: Partial<Parameter>) => {
    setParameters((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };
  const removeParameter = (id: string) => {
    setParameters((prev) => prev.filter((p) => p.id !== id));
    setEditingParamId(null);
  };

  useEffect(() => {
    onChange?.({ sql, parameters });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, parameters]);

  const editing = parameters.find((p) => p.id === editingParamId) ?? null;

  if (editing) {
    return (
      <div className={styles.sqlStage}>
        <button type="button" className={styles.arrangeBackButton} onClick={() => setEditingParamId(null)}>
          <ArrowLeft size={16} />
          Back
        </button>

        <div className={styles.configSection}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Parameter name</span>
          </div>
          <TextInput
            id="sql-param-name"
            hideLabel
            labelText="Parameter name"
            value={editing.name}
            onChange={(e) => updateParameter(editing.id, { name: e.target.value })}
          />

          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Widget label</span>
          </div>
          <TextInput
            id="sql-param-widget-label"
            hideLabel
            labelText="Widget label"
            placeholder={editing.name}
            value={editing.widgetLabel}
            onChange={(e) => updateParameter(editing.id, { widgetLabel: e.target.value })}
          />

          <div className={styles.pivotValueRow}>
            <div>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Widget type</span>
              </div>
              <Dropdown
                id="sql-param-widget-type"
                size="md"
                titleText=""
                hideLabel
                label="Widget type"
                items={WIDGET_TYPES}
                selectedItem={editing.widgetType}
                onChange={(d: { selectedItem: WidgetType | null }) => updateParameter(editing.id, { widgetType: d.selectedItem ?? 'Text' })}
              />
            </div>
            <div>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Parameter type</span>
                <Information size={14} className={styles.fieldHelp} />
              </div>
              <Dropdown
                id="sql-param-parameter-type"
                size="md"
                titleText=""
                hideLabel
                label="Parameter type"
                items={PARAMETER_TYPES}
                selectedItem={editing.parameterType}
                onChange={(d: { selectedItem: ParameterType | null }) => updateParameter(editing.id, { parameterType: d.selectedItem ?? 'String' })}
              />
            </div>
          </div>
          <p className={styles.stageHint}>The SQL data type this parameter&rsquo;s value is cast to when substituted into the query.</p>

          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Default parameter value</span>
          </div>
          <TextInput
            id="sql-param-default-value"
            hideLabel
            labelText="Default parameter value"
            placeholder="default_value"
            value={editing.defaultValue}
            onChange={(e) => updateParameter(editing.id, { defaultValue: e.target.value })}
          />
        </div>

        <Button kind="danger--tertiary" size="md" onClick={() => removeParameter(editing.id)}>
          Remove parameter
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.sqlStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>SQL</span>
        </div>
        <TextArea
          id="sql-code"
          className={styles.sqlEditor}
          hideLabel
          labelText="SQL"
          placeholder="SELECT * FROM pivot_15"
          value={sql}
          onChange={(e) => setSql(e.target.value)}
        />
      </div>

      {parameters.length > 0 && (
        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>Parameters</span>
          {parameters.map((param) => (
            <div key={param.id} className={styles.sqlParamBlock}>
              <div className={styles.sqlParamHeaderRow}>
                <span className={styles.fieldLabel}>{param.widgetLabel || param.name}</span>
                <IconButton kind="ghost" size="sm" label="Configure parameter" onClick={() => setEditingParamId(param.id)}>
                  <Settings size={16} />
                </IconButton>
              </div>

              {param.widgetType === 'Text' && (
                <TextInput
                  id={`sql-param-widget-${param.id}`}
                  hideLabel
                  labelText={param.widgetLabel || param.name}
                  value={param.defaultValue}
                  onChange={(e) => updateParameter(param.id, { defaultValue: e.target.value })}
                />
              )}
              {param.widgetType === 'Number' && (
                <NumberInput
                  id={`sql-param-widget-${param.id}`}
                  hideLabel
                  label={param.widgetLabel || param.name}
                  value={param.defaultValue === '' ? 0 : Number(param.defaultValue)}
                  onChange={(_e, { value }) => updateParameter(param.id, { defaultValue: String(value ?? 0) })}
                />
              )}
              {param.widgetType === 'Checkbox' && (
                <Checkbox
                  id={`sql-param-widget-${param.id}`}
                  labelText={param.widgetLabel || param.name}
                  checked={param.defaultValue === 'true'}
                  onChange={(_e, { checked }) => updateParameter(param.id, { defaultValue: checked ? 'true' : 'false' })}
                />
              )}
              {param.widgetType === 'Date' && (
                <TextInput
                  id={`sql-param-widget-${param.id}`}
                  hideLabel
                  labelText={param.widgetLabel || param.name}
                  placeholder="YYYY-MM-DD"
                  value={param.defaultValue}
                  onChange={(e) => updateParameter(param.id, { defaultValue: e.target.value })}
                />
              )}

              <p className={styles.stageHint}>{'Reference as {{' + param.name + '}}'}</p>
            </div>
          ))}
        </div>
      )}

      <Button kind="ghost" size="sm" renderIcon={Add} onClick={addParameter}>
        Add parameter
      </Button>
    </div>
  );
}
