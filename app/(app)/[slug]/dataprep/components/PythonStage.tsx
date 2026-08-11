// app/(app)/[slug]/dataprep/components/PythonStage.tsx
// The "Python" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-python' now carries empty
// sections, same pattern as every other custom-stage operator). Same
// shape as SqlStage (dictated as "lo mismo" — a tall code editor plus
// parameters), with its own top section swapped in for Python's actual
// input/output contract, dictated verbatim: "Available inputs:
// inputs["data"][0] (pivot_15)" and "Assign your output DataFrame to the
// `result` variable so downstream operators can read it" — Databricks'
// own convention for a Python transform cell in a visual pipeline: `inputs`
// is a dict of upstream DataFrames keyed by port ("data"), indexed by
// connection order; `result` is the one variable downstream operators
// read back out. The code editor's placeholder is the dictated example
// verbatim:
//   if inputs.get("data"):
//       result = inputs["data"][0]
//   else:
//       result = spark.createDataFrame([], "col: string")
// "(pivot_15)" mirrors SqlStage's own "SELECT * FROM pivot_15" — a static
// example of the real upstream node name, not derived from `node`/`edges`
// (this stage doesn't take those props either; same later-pass note as
// SqlStage's own).
//
// Parameters are the exact same mechanic as SqlStage's own — same fields,
// same drill-down-only-via-gear shape, same inferred Widget type/Parameter
// type vocabulary (see SqlStage's own header for why those two lists are
// flagged inferred rather than confirmed) — duplicated locally per this
// codebase's no-shared-module convention across stage files, not
// imported. The one thing that changes is each parameter's own reference
// caption: SqlStage's "{{name}}" is Jinja-style SQL templating, which
// doesn't apply inside a Python cell — this stage reads parameters back
// the same dict-shaped way it reads inputs, so the caption reads
// `params["name"]` instead. That access shape is this stage's own
// inference by analogy to the dictated `inputs["data"]` pattern, not
// something the user specified directly — flagged here the same way every
// other inferred-not-confirmed field in this app has been.
//
// UI only, same scope as every other artifact stage so far: nothing here
// references MOCK_COLUMNS, and nothing here executes real Python.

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

const CODE_PLACEHOLDER = `if inputs.get("data"):
    result = inputs["data"][0]
else:
    result = spark.createDataFrame([], "col: string")`;

interface Parameter {
  id: string;
  name: string;
  widgetLabel: string;
  widgetType: WidgetType;
  parameterType: ParameterType;
  defaultValue: string;
}

export default function PythonStage({ value, onChange }: CustomStageProps) {
  const [code, setCode] = useState(() => (value?.code as string) ?? '');

  const seedParameters = Array.isArray(value?.parameters) ? (value.parameters as Parameter[]) : [];
  const paramSeqRef = useRef(seedParameters.length);
  const [parameters, setParameters] = useState<Parameter[]>(() => seedParameters);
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
    onChange?.({ code, parameters });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, parameters]);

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
            id="python-param-name"
            hideLabel
            labelText="Parameter name"
            value={editing.name}
            onChange={(e) => updateParameter(editing.id, { name: e.target.value })}
          />

          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Widget label</span>
          </div>
          <TextInput
            id="python-param-widget-label"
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
                id="python-param-widget-type"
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
                id="python-param-parameter-type"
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
          <p className={styles.stageHint}>The Python type this parameter&rsquo;s value is cast to before your code runs.</p>

          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Default parameter value</span>
          </div>
          <TextInput
            id="python-param-default-value"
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
          <span className={styles.fieldLabel}>Python</span>
        </div>
        <p className={styles.stageHint}>
          Available inputs: <code className={styles.inlineCode}>inputs[&quot;data&quot;][0]</code> (pivot_15)
        </p>
        <p className={styles.stageHint}>
          Assign your output DataFrame to the <code className={styles.inlineCode}>result</code> variable so downstream
          operators can read it.
        </p>
        <TextArea
          id="python-code"
          className={styles.sqlEditor}
          hideLabel
          labelText="Python"
          placeholder={CODE_PLACEHOLDER}
          value={code}
          onChange={(e) => setCode(e.target.value)}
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
                  id={`python-param-widget-${param.id}`}
                  hideLabel
                  labelText={param.widgetLabel || param.name}
                  value={param.defaultValue}
                  onChange={(e) => updateParameter(param.id, { defaultValue: e.target.value })}
                />
              )}
              {param.widgetType === 'Number' && (
                <NumberInput
                  id={`python-param-widget-${param.id}`}
                  hideLabel
                  label={param.widgetLabel || param.name}
                  value={param.defaultValue === '' ? 0 : Number(param.defaultValue)}
                  onChange={(_e, { value }) => updateParameter(param.id, { defaultValue: String(value ?? 0) })}
                />
              )}
              {param.widgetType === 'Checkbox' && (
                <Checkbox
                  id={`python-param-widget-${param.id}`}
                  labelText={param.widgetLabel || param.name}
                  checked={param.defaultValue === 'true'}
                  onChange={(_e, { checked }) => updateParameter(param.id, { defaultValue: checked ? 'true' : 'false' })}
                />
              )}
              {param.widgetType === 'Date' && (
                <TextInput
                  id={`python-param-widget-${param.id}`}
                  hideLabel
                  labelText={param.widgetLabel || param.name}
                  placeholder="YYYY-MM-DD"
                  value={param.defaultValue}
                  onChange={(e) => updateParameter(param.id, { defaultValue: e.target.value })}
                />
              )}

              <p className={styles.stageHint}>{'Reference as params["' + param.name + '"]'}</p>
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
