// app/(app)/[slug]/dataprep/components/XmlParseStage.tsx
// The "XML parse" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'parse-xml' now carries empty
// sections, same pattern as every other custom-stage operator). Built from
// the user's own field-by-field dictation, same basis as TextToColumnsStage
// (no screenshot/video for this one either):
//
// "Column with XML to parse" filters MOCK_COLUMNS down to `string` columns
// only — same restriction as RegexStage's "Column To Parse" and
// DateTimeStage's "Column to convert", since XML text only ever lives in a
// string column.
//
// "XML element to parse" is a three-way radio (same mutually-exclusive-
// checkboxes shape as TextToColumnsStage's split-into and RegexStage's
// Tokenize split): Root, Auto detect child (default), Specify child. The
// "Specify child" text field itself (element name/path to target) wasn't
// spelled out in the dictation — it's the one inferred field on this stage,
// added because "Specify child" is meaningless without somewhere to type
// what to specify; flagging it here so a future spec pass knows to confirm
// its exact contract (element name vs. XPath) rather than assume this UI
// guess is load-bearing.
//
// "Additional options" holds three independent checkboxes (all three can be
// checked at once — unlike the radios above, these aren't mutually
// exclusive), each carrying its own dictated hint: "Output child values"
// ("These values are 1 level below the parsed element"), "Output outer
// XML" ("This is the full element structure of the selected element"), and
// "Ignore XML errors and continue processing data" (no hint dictated for
// this one — the checkbox label is self-explanatory, same as RegexStage's
// "Error if not match" and "Copy unmatched text to output", which also
// carry no separate hint text).
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema; nothing here parses
// real XML or fetches real column data.

'use client';

import { useEffect, useState } from 'react';
import { Dropdown, TextInput, Checkbox } from '@carbon/react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type XmlElement = 'root' | 'auto-detect-child' | 'specify-child';

const STRING_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'string').map((c) => c.name);

export default function XmlParseStage({ value, onChange }: CustomStageProps) {
  const [column, setColumn] = useState<string | null>(() => (value?.column as string) ?? null);

  const [xmlElement, setXmlElement] = useState<XmlElement>(() => (value?.xmlElement as XmlElement) ?? 'auto-detect-child');
  const [childElement, setChildElement] = useState(() => (value?.childElement as string) ?? '');

  const [outputChildValues, setOutputChildValues] = useState(() => Boolean(value?.outputChildValues));
  const [outputOuterXml, setOutputOuterXml] = useState(() => Boolean(value?.outputOuterXml));
  const [ignoreXmlErrors, setIgnoreXmlErrors] = useState(() => Boolean(value?.ignoreXmlErrors));

  useEffect(() => {
    onChange?.({ column, xmlElement, childElement, outputChildValues, outputOuterXml, ignoreXmlErrors });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [column, xmlElement, childElement, outputChildValues, outputOuterXml, ignoreXmlErrors]);

  return (
    <div className={styles.xmlParseStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column with XML to parse*</span>
        </div>
        <Dropdown
          id="xml-parse-column"
          size="md"
          titleText=""
          hideLabel
          label="Select a column"
          items={STRING_COLUMNS}
          selectedItem={column}
          onChange={(d: { selectedItem: string | null }) => setColumn(d.selectedItem)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>XML element to parse</span>
        </div>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="xml-parse-element-root"
            labelText="Root"
            checked={xmlElement === 'root'}
            onChange={(_e, { checked }) => checked && setXmlElement('root')}
          />
          <Checkbox
            id="xml-parse-element-auto-detect"
            labelText="Auto detect child"
            checked={xmlElement === 'auto-detect-child'}
            onChange={(_e, { checked }) => checked && setXmlElement('auto-detect-child')}
          />
          <Checkbox
            id="xml-parse-element-specify"
            labelText="Specify child"
            checked={xmlElement === 'specify-child'}
            onChange={(_e, { checked }) => checked && setXmlElement('specify-child')}
          />
        </div>

        {xmlElement === 'specify-child' && (
          <>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Child element</span>
            </div>
            <TextInput
              id="xml-parse-child-element"
              hideLabel
              labelText="Child element"
              placeholder="e.g. item"
              value={childElement}
              onChange={(e) => setChildElement(e.target.value)}
            />
          </>
        )}
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Additional options</span>
        </div>
        <div className={styles.checkboxStack}>
          <div>
            <Checkbox
              id="xml-parse-output-child-values"
              labelText="Output child values"
              checked={outputChildValues}
              onChange={(_e, { checked }) => setOutputChildValues(checked)}
            />
            <p className={styles.stageHint}>These values are 1 level below the parsed element.</p>
          </div>
          <div>
            <Checkbox
              id="xml-parse-output-outer-xml"
              labelText="Output outer XML"
              checked={outputOuterXml}
              onChange={(_e, { checked }) => setOutputOuterXml(checked)}
            />
            <p className={styles.stageHint}>This is the full element structure of the selected element.</p>
          </div>
          <Checkbox
            id="xml-parse-ignore-errors"
            labelText="Ignore XML errors and continue processing data"
            checked={ignoreXmlErrors}
            onChange={(_e, { checked }) => setIgnoreXmlErrors(checked)}
          />
        </div>
      </div>
    </div>
  );
}
