// app/(app)/[slug]/dataprep/components/TextToColumnsStage.tsx
// The "Text to columns" artifact's dedicated Stage content — not the
// generic field-schema form (see nodeConfig.ts: 'parse-text-to-columns' now
// carries empty sections, same pattern as every other custom-stage
// operator). Built from the user's own field-by-field dictation of
// Alteryx's Text To Columns tool (no screenshot/video for this one, unlike
// RegexStage/DateTimeStage) — every label, default, and range below is
// spec, not invention:
//
// "Column To Split" accepts a column of ANY type (unlike RegexStage's
// "Column To Parse" or DateTimeStage's "Column to convert", both of which
// filter MOCK_COLUMNS down to `string` — this selector lists all of them).
// "Delimiters" is a single free-text input, defaulting to a comma, with a
// static hint documenting the whitespace escape notation it accepts (\s
// space, \t tab, \n new line, \s\t space or tab) — each character typed
// here is its own delimiter, not a single multi-char sequence.
//
// "Split into columns" / "Split into rows" is a two-way radio (same
// mutually-exclusive-checkboxes shape as RegexStage's Tokenize
// tokenizeSplit), columns selected by default. Only "Split into columns"
// unlocks three more fields: "Number of output columns" (default 3, spec
// range 2–500), "Output column name" (default "Column"), and "Extra
// characters" — a 4-way policy (Leave in last column / Drop with warning /
// Drop without warning / Error) for text that doesn't fit the fixed column
// count. None of the three appear under "Split into rows" — rows are added
// as needed, so there's no fixed count to overflow.
//
// "Delimiters to ignore" is a separate section that always renders,
// independent of the split mode: "Consecutive delimiters" (its hint text
// itself depends on split mode — rows: "Empty rows are not created for
// consecutive delimiters."; columns: "Empty columns are populated with
// [Null]."), plus four bracket/quote-pair checkboxes (brackets, parentheses,
// quotation marks, single quotation marks) — checking one means a delimiter
// found inside that pair, and the pair itself, is kept as literal text
// instead of splitting there. Each of the four carries its own dictated
// hint ("Delimiters and surrounding brackets/parentheses are included in
// the text cell", "Delimiter and surrounding quotation marks are included
// in the text cell", "Delimiters and surrounding single quotation marks are
// included in the text cell") — same spirit as RegexStage's inline
// InlineNotification, a static explanation next to the control it
// qualifies rather than a tooltip.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every hint string
// below is static spec text, not computed against real data.

'use client';

import { useEffect, useState } from 'react';
import { Dropdown, TextInput, NumberInput, Checkbox } from '@carbon/react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type SplitInto = 'columns' | 'rows';

const ALL_COLUMNS = MOCK_COLUMNS.map((c) => c.name);

const EXTRA_CHARACTERS_POLICIES = ['Leave in last column', 'Drop with warning', 'Drop without warning', 'Error'];

export default function TextToColumnsStage({ value, onChange }: CustomStageProps) {
  const [column, setColumn] = useState<string | null>(() => (value?.column as string) ?? null);
  const [delimiters, setDelimiters] = useState(() => (value?.delimiters as string) ?? ',');

  const [splitInto, setSplitInto] = useState<SplitInto>(() => (value?.splitInto as SplitInto) ?? 'columns');
  const [outputColumnCount, setOutputColumnCount] = useState(() => (typeof value?.outputColumnCount === 'number' ? value.outputColumnCount : 3));
  const [outputColumnName, setOutputColumnName] = useState(() => (value?.outputColumnName as string) ?? 'Column');
  const [extraCharactersPolicy, setExtraCharactersPolicy] = useState((value?.extraCharactersPolicy as string) ?? EXTRA_CHARACTERS_POLICIES[0]);

  const [ignoreConsecutiveDelimiters, setIgnoreConsecutiveDelimiters] = useState(() => Boolean(value?.ignoreConsecutiveDelimiters));
  const [ignoreInBrackets, setIgnoreInBrackets] = useState(() => Boolean(value?.ignoreInBrackets));
  const [ignoreInParentheses, setIgnoreInParentheses] = useState(() => Boolean(value?.ignoreInParentheses));
  const [ignoreInQuotationMarks, setIgnoreInQuotationMarks] = useState(() => Boolean(value?.ignoreInQuotationMarks));
  const [ignoreInSingleQuotationMarks, setIgnoreInSingleQuotationMarks] = useState(() => Boolean(value?.ignoreInSingleQuotationMarks));

  useEffect(() => {
    onChange?.({
      column, delimiters, splitInto, outputColumnCount, outputColumnName, extraCharactersPolicy,
      ignoreConsecutiveDelimiters, ignoreInBrackets, ignoreInParentheses, ignoreInQuotationMarks, ignoreInSingleQuotationMarks,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    column, delimiters, splitInto, outputColumnCount, outputColumnName, extraCharactersPolicy,
    ignoreConsecutiveDelimiters, ignoreInBrackets, ignoreInParentheses, ignoreInQuotationMarks, ignoreInSingleQuotationMarks,
  ]);

  return (
    <div className={styles.textToColumnsStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column To Split*</span>
        </div>
        <Dropdown
          id="text-to-columns-column"
          size="md"
          titleText=""
          hideLabel
          label="Select a column"
          items={ALL_COLUMNS}
          selectedItem={column}
          onChange={(d: { selectedItem: string | null }) => setColumn(d.selectedItem)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Delimiters*</span>
        </div>
        <TextInput
          id="text-to-columns-delimiters"
          hideLabel
          labelText="Delimiters"
          value={delimiters}
          onChange={(e) => setDelimiters(e.target.value)}
        />
        <p className={styles.stageHint}>
          Specify whitespace characters using: \s – Space, \t – Tab, \n – New line, \s\t – Space or tab.
        </p>
      </div>

      <div className={styles.configSection}>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="text-to-columns-split-columns"
            labelText="Split into columns"
            checked={splitInto === 'columns'}
            onChange={(_e, { checked }) => checked && setSplitInto('columns')}
          />
          <Checkbox
            id="text-to-columns-split-rows"
            labelText="Split into rows"
            checked={splitInto === 'rows'}
            onChange={(_e, { checked }) => checked && setSplitInto('rows')}
          />
        </div>

        {splitInto === 'columns' && (
          <>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Number of output columns</span>
            </div>
            <NumberInput
              id="text-to-columns-output-count"
              hideLabel
              label="Number of output columns"
              value={outputColumnCount}
              min={2}
              max={500}
              step={1}
              onChange={(_e, { value }) => {
                const n = Number(value) || 2;
                setOutputColumnCount(Math.min(500, Math.max(2, n)));
              }}
            />

            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Output column name</span>
            </div>
            <TextInput
              id="text-to-columns-output-name"
              hideLabel
              labelText="Output column name"
              value={outputColumnName}
              onChange={(e) => setOutputColumnName(e.target.value)}
            />

            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Extra characters</span>
            </div>
            <Dropdown
              id="text-to-columns-extra-characters"
              size="md"
              titleText=""
              hideLabel
              direction="top"
              label="Select a policy"
              items={EXTRA_CHARACTERS_POLICIES}
              selectedItem={extraCharactersPolicy}
              onChange={(d: { selectedItem: string | null }) =>
                setExtraCharactersPolicy(d.selectedItem ?? EXTRA_CHARACTERS_POLICIES[0])
              }
            />
          </>
        )}
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Delimiters to ignore</span>
        </div>
        <div className={styles.checkboxStack}>
          <div>
            <Checkbox
              id="text-to-columns-ignore-consecutive"
              labelText="Consecutive delimiters"
              checked={ignoreConsecutiveDelimiters}
              onChange={(_e, { checked }) => setIgnoreConsecutiveDelimiters(checked)}
            />
            <p className={styles.stageHint}>
              {splitInto === 'rows'
                ? 'Empty rows are not created for consecutive delimiters.'
                : 'Empty columns are populated with [Null].'}
            </p>
          </div>
          <div>
            <Checkbox
              id="text-to-columns-ignore-brackets"
              labelText="In brackets [ ]"
              checked={ignoreInBrackets}
              onChange={(_e, { checked }) => setIgnoreInBrackets(checked)}
            />
            <p className={styles.stageHint}>Delimiters and surrounding brackets are included in the text cell.</p>
          </div>
          <div>
            <Checkbox
              id="text-to-columns-ignore-parentheses"
              labelText="In parentheses ( )"
              checked={ignoreInParentheses}
              onChange={(_e, { checked }) => setIgnoreInParentheses(checked)}
            />
            <p className={styles.stageHint}>Delimiters and surrounding parentheses are included in the text cell.</p>
          </div>
          <div>
            <Checkbox
              id="text-to-columns-ignore-quotation-marks"
              labelText={'In quotation marks " "'}
              checked={ignoreInQuotationMarks}
              onChange={(_e, { checked }) => setIgnoreInQuotationMarks(checked)}
            />
            <p className={styles.stageHint}>Delimiter and surrounding quotation marks are included in the text cell.</p>
          </div>
          <div>
            <Checkbox
              id="text-to-columns-ignore-single-quotation-marks"
              labelText="In single quotation marks ' '"
              checked={ignoreInSingleQuotationMarks}
              onChange={(_e, { checked }) => setIgnoreInSingleQuotationMarks(checked)}
            />
            <p className={styles.stageHint}>Delimiters and surrounding single quotation marks are included in the text cell.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
