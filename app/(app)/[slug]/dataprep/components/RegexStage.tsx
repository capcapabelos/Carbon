// app/(app)/[slug]/dataprep/components/RegexStage.tsx
// The "Regex" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'parse-regex' now carries empty
// sections, same pattern as every other custom-stage operator). Built
// frame-by-frame from Videos/regexexample.mkv (Alteryx's own RegEx tool):
// a full Perl 5 regex builder — "Column To Parse", "Regular Expression"
// with an insert-token menu (Any Single Character, 0 or More, Start of
// Word, Marked Group, …), "Case Sensitive", and "Output Method"
// (Match/Parse/Replace/Tokenize). Replace unlocks "Replace With" (its own
// insert menu: Entire find text $0, Literal $ character $$) and "Copy
// unmatched text to output"; Parse shows an error notice when the regex
// has no marked group; Match adds a match-status column name (defaulting
// to "{column}_Matched") and an "Error if not match" toggle; Tokenize
// splits into columns (with its own output-count/name/extra-columns
// fields) or rows (no extra fields at all in that case).
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema — "Column To Parse"
// filters to the `string` columns, per the spec. The insert-token cursor
// placement mirrors ExpressionStage's insertColumnRef / DateTimeStage's
// insertToken; the "no marked group" check is a real (if approximate)
// regex-syntax check against the typed pattern, not a fetch against real
// data.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Dropdown, TextInput, NumberInput, Checkbox, IconButton, InlineNotification } from '@carbon/react';
import { Add } from '@carbon/icons-react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type OutputMethod = 'Match' | 'Parse' | 'Replace' | 'Tokenize';
type TokenizeSplit = 'columns' | 'rows';
const EXTRA_COLUMNS_POLICIES = ['Do not include and show warning', 'Do not include and error (stop processing data)'];

const STRING_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'string').map((c) => c.name);

const OUTPUT_METHODS: OutputMethod[] = ['Match', 'Parse', 'Replace', 'Tokenize'];

const REGEX_TOKENS: { label: string; token: string }[] = [
  { label: 'Any Single Character', token: '.' },
  { label: '0 or More', token: '*' },
  { label: '1 or More', token: '+' },
  { label: 'Start of Word', token: '\\<' },
  { label: 'End of Word', token: '\\>' },
  { label: 'Start of String', token: '^' },
  { label: 'End of String', token: '$' },
  { label: 'New Line', token: '\\n' },
  { label: 'Tab', token: '\\t' },
  { label: 'Whitespace Character', token: '\\s' },
  { label: 'Escape Special Character', token: '\\' },
  { label: 'Single Digit', token: '\\d' },
  { label: 'Lower Case Letter', token: '\\l' },
  { label: 'Upper Case Letter', token: '\\u' },
  { label: 'Any Letter', token: '[[:alpha:]]' },
  { label: 'Word Character', token: '[a-zA-Z_0-9]' },
  { label: 'Non-word Character', token: '[^a-zA-Z_0-9]' },
  { label: 'Entire Word', token: '\\<w\\>' },
  { label: 'Any Character in Set', token: '[...]' },
  { label: 'Any Character Not in Set', token: '[^...]' },
  { label: 'Marked Group', token: '()' },
  { label: 'Or', token: '|' },
  { label: 'Unmarked Group', token: '(?:)' },
];

const REPLACE_TOKENS: { label: string; token: string }[] = [
  { label: 'Entire find text', token: '$0' },
  { label: 'Literal $ character', token: '$$' },
];

// Generic cursor-position token inserter — same shape as ExpressionStage's
// insertColumnRef and DateTimeStage's insertToken, parameterized over
// which input/setter pair it's inserting into.
function useTokenInserter(value: string, setValue: (v: string) => void) {
  const ref = useRef<HTMLInputElement | null>(null);
  const insert = (token: string) => {
    const el = ref.current;
    if (!el) {
      setValue(value + token);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    setValue(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };
  return { ref, insert };
}

export default function RegexStage({ value, onChange }: CustomStageProps) {
  const [column, setColumn] = useState<string | null>(() => (value?.column as string) ?? null);
  const [regex, setRegex] = useState(() => (value?.regex as string) ?? '');
  const [caseSensitive, setCaseSensitive] = useState(() => (value?.caseSensitive as boolean) ?? true);
  const [outputMethod, setOutputMethod] = useState<OutputMethod>(() => (value?.outputMethod as OutputMethod) ?? 'Replace');
  const [replaceWith, setReplaceWith] = useState(() => (value?.replaceWith as string) ?? '');
  const [copyUnmatched, setCopyUnmatched] = useState(() => (value?.copyUnmatched as boolean) ?? true);

  const [showRegexTokens, setShowRegexTokens] = useState(false);
  const [showReplaceTokens, setShowReplaceTokens] = useState(false);

  const regexInserter = useTokenInserter(regex, setRegex);
  const replaceInserter = useTokenInserter(replaceWith, setReplaceWith);

  const hasMarkedGroup = /\((?!\?:)/.test(regex);

  // Match mode. The auto-derive-from-column effects below skip their very
  // first run (didMount refs) — the initial useState already seeded the
  // right value (from `value` on a remount, or the fresh auto-default on a
  // truly new node), so re-running the derivation on mount would stomp a
  // persisted, user-customized name right back to the auto default.
  const [matchColumnName, setMatchColumnName] = useState(() => (value?.matchColumnName as string) ?? (column ? `${column}_Matched` : ''));
  const didMountMatchName = useRef(false);
  useEffect(() => {
    if (!didMountMatchName.current) { didMountMatchName.current = true; return; }
    setMatchColumnName(column ? `${column}_Matched` : '');
  }, [column]);
  const [errorIfNotMatch, setErrorIfNotMatch] = useState(() => (value?.errorIfNotMatch as boolean) ?? false);

  // Tokenize mode
  const [tokenizeSplit, setTokenizeSplit] = useState<TokenizeSplit>(() => (value?.tokenizeSplit as TokenizeSplit) ?? 'columns');
  const [outputColumnCount, setOutputColumnCount] = useState(() => (typeof value?.outputColumnCount === 'number' ? value.outputColumnCount : 3));
  const [tokenizeColumnName, setTokenizeColumnName] = useState(() => (value?.tokenizeColumnName as string) ?? (column ?? ''));
  const didMountTokenizeName = useRef(false);
  useEffect(() => {
    if (!didMountTokenizeName.current) { didMountTokenizeName.current = true; return; }
    setTokenizeColumnName(column ?? '');
  }, [column]);
  const [extraColumnsPolicy, setExtraColumnsPolicy] = useState((value?.extraColumnsPolicy as string) ?? EXTRA_COLUMNS_POLICIES[0]);

  useEffect(() => {
    onChange?.({
      column, regex, caseSensitive, outputMethod, replaceWith, copyUnmatched,
      matchColumnName, errorIfNotMatch,
      tokenizeSplit, outputColumnCount, tokenizeColumnName, extraColumnsPolicy,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    column, regex, caseSensitive, outputMethod, replaceWith, copyUnmatched,
    matchColumnName, errorIfNotMatch,
    tokenizeSplit, outputColumnCount, tokenizeColumnName, extraColumnsPolicy,
  ]);

  return (
    <div className={styles.regexStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column To Parse*</span>
        </div>
        <Dropdown
          id="regex-column"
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
          <span className={styles.fieldLabel}>Regular Expression*</span>
        </div>
        <div className={styles.regexFieldRow}>
          <TextInput
            id="regex-pattern"
            ref={regexInserter.ref}
            hideLabel
            labelText="Regular expression"
            placeholder="e.g. ^(\d{3})-(\d{4})$"
            value={regex}
            onChange={(e) => setRegex(e.target.value)}
          />
          <IconButton kind="ghost" size="md" label="Insert a token" onClick={() => setShowRegexTokens((v) => !v)}>
            <Add size={16} />
          </IconButton>
        </div>
        {showRegexTokens && (
          <Dropdown
            id="regex-token-picker"
            size="md"
            titleText=""
            hideLabel
            label="Insert a token…"
            items={REGEX_TOKENS.map((t) => t.token)}
            itemToString={(tok: string | null) => {
              const t = REGEX_TOKENS.find((x) => x.token === tok);
              return t ? `${t.label}  ${t.token}` : tok ?? '';
            }}
            selectedItem={null}
            onChange={(d: { selectedItem: string | null }) => {
              if (d.selectedItem) regexInserter.insert(d.selectedItem);
              setShowRegexTokens(false);
            }}
          />
        )}

        <Checkbox
          id="regex-case-sensitive"
          labelText="Case Sensitive"
          checked={caseSensitive}
          onChange={(_e, { checked }) => setCaseSensitive(checked)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Output Method</span>
        </div>
        <Dropdown
          id="regex-output-method"
          size="md"
          titleText=""
          hideLabel
          label="Select an output method"
          items={OUTPUT_METHODS}
          selectedItem={outputMethod}
          onChange={(d: { selectedItem: OutputMethod | null }) => setOutputMethod(d.selectedItem ?? 'Replace')}
        />

        {outputMethod === 'Parse' && !hasMarkedGroup && (
          <InlineNotification
            kind="error"
            lowContrast
            hideCloseButton
            title="No groups to parse. Include marked groups defined by parentheses in your expression to use the Parse output method."
          />
        )}

        {outputMethod === 'Replace' && (
          <>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Replace With</span>
            </div>
            <div className={styles.regexFieldRow}>
              <TextInput
                id="regex-replace-with"
                ref={replaceInserter.ref}
                hideLabel
                labelText="Replace with"
                value={replaceWith}
                onChange={(e) => setReplaceWith(e.target.value)}
              />
              <IconButton kind="ghost" size="md" label="Insert a token" onClick={() => setShowReplaceTokens((v) => !v)}>
                <Add size={16} />
              </IconButton>
            </div>
            {showReplaceTokens && (
              <Dropdown
                id="regex-replace-token-picker"
                size="md"
                titleText=""
                hideLabel
                label="Insert a token…"
                items={REPLACE_TOKENS.map((t) => t.token)}
                itemToString={(tok: string | null) => {
                  const t = REPLACE_TOKENS.find((x) => x.token === tok);
                  return t ? `${t.label}  ${t.token}` : tok ?? '';
                }}
                selectedItem={null}
                onChange={(d: { selectedItem: string | null }) => {
                  if (d.selectedItem) replaceInserter.insert(d.selectedItem);
                  setShowReplaceTokens(false);
                }}
              />
            )}

            <Checkbox
              id="regex-copy-unmatched"
              labelText="Copy unmatched text to output"
              checked={copyUnmatched}
              onChange={(_e, { checked }) => setCopyUnmatched(checked)}
            />
          </>
        )}

        {outputMethod === 'Match' && (
          <>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Column name for match status</span>
            </div>
            <TextInput
              id="regex-match-column-name"
              hideLabel
              labelText="Column name for match status"
              value={matchColumnName}
              onChange={(e) => setMatchColumnName(e.target.value)}
            />
            <Checkbox
              id="regex-error-if-not-match"
              labelText="Error if not match"
              checked={errorIfNotMatch}
              onChange={(_e, { checked }) => setErrorIfNotMatch(checked)}
            />
          </>
        )}

        {outputMethod === 'Tokenize' && (
          <>
            <div className={styles.checkboxStack}>
              <Checkbox
                id="regex-tokenize-split-columns"
                labelText="Split into columns"
                checked={tokenizeSplit === 'columns'}
                onChange={(_e, { checked }) => checked && setTokenizeSplit('columns')}
              />
              <Checkbox
                id="regex-tokenize-split-rows"
                labelText="Split into rows"
                checked={tokenizeSplit === 'rows'}
                onChange={(_e, { checked }) => checked && setTokenizeSplit('rows')}
              />
            </div>

            {tokenizeSplit === 'columns' && (
              <>
                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>Number of output columns</span>
                </div>
                <NumberInput
                  id="regex-tokenize-output-count"
                  hideLabel
                  label="Number of output columns"
                  value={outputColumnCount}
                  min={1}
                  step={1}
                  onChange={(_e, { value }) => setOutputColumnCount(Number(value) || 1)}
                />

                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>Output column name</span>
                </div>
                <TextInput
                  id="regex-tokenize-output-name"
                  hideLabel
                  labelText="Output column name"
                  value={tokenizeColumnName}
                  onChange={(e) => setTokenizeColumnName(e.target.value)}
                />

                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>If extra columns in output</span>
                </div>
                <Dropdown
                  id="regex-tokenize-extra-columns"
                  size="md"
                  titleText=""
                  hideLabel
                  direction="top"
                  label="Select a policy"
                  items={EXTRA_COLUMNS_POLICIES}
                  selectedItem={extraColumnsPolicy}
                  onChange={(d: { selectedItem: string | null }) => setExtraColumnsPolicy(d.selectedItem ?? EXTRA_COLUMNS_POLICIES[0])}
                />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
