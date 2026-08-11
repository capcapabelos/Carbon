// app/(app)/[slug]/dataprep/components/DateTimeStage.tsx
// The "Date time" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'parse-date-time' now carries
// empty sections, same pattern as every other custom-stage operator).
//
// Four sections: which locale drives the localized parts of the format
// (month/day names), which column to convert, what format it's currently
// in, and what to name the converted output column. "Incoming format" is
// a fixed preset list (see Downloads/incoming format ,1.PNG and 2.PNG) —
// picking "Custom" swaps in a "Custom format" text input (built from the
// token vocabulary in Downloads/example output.PNG: day/dy/dd/MM/yyyy/…)
// plus a live "Example" / "Example output" preview computed from a fixed
// sample instant, the same way ExpressionStage's "Insert column
// reference" inserts at the formula's cursor — here inserting a token
// into the custom format string instead.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema — it has no distinct
// "date-time" type of its own (see its own header), so "Column to
// convert" filters to the `string` columns, the closest stand-in for both
// the string-to-date-time and date-time-to-string directions this
// operator supports. The token formatter below is real (self-contained)
// computation against a fixed example instant, not a fetch against real
// input data — same spirit as CreateSamplesStage's live Holdout math.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Dropdown, ComboBox, TextInput, IconButton } from '@carbon/react';
import { Add } from '@carbon/icons-react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

// The UN's six official languages — a fixed, uncontroversial set of
// exactly six, unlike "most spoken" rankings which shift depending on
// native vs. total speaker counts.
const INCOMING_LANGUAGES = ['English', 'Chinese (Mandarin)', 'French', 'Russian', 'Spanish', 'Arabic'];

const STRING_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'string').map((c) => c.name);

const CUSTOM_SENTINEL = 'Custom';
const INCOMING_FORMAT_PRESETS = [
  CUSTOM_SENTINEL,
  'yyyy-MM-dd hh:mm:ss',
  'yyyy-MM-dd hh:mm:ss.fff',
  'MM/dd/yyyy hh:mm:ss',
  'MM/dd/yy hh:mm:ss',
  'dd/MM/yyyy hh:mm:ss',
  'dd/MM/yy hh:mm:ss',
  'day, dd Month, yyyy',
  'dd-MM-yy',
  'dd-MM-yyyy',
  'dd-Mon.-yy',
  'dd/MM/yy',
  'dd/MM/yyyy',
  'dy., Month dd, yyyy',
  'MM-dd-yy',
  'MM-dd-yyyy',
  'MM/dd/yy',
  'MM/dd/yyyy',
  'Month dd, yyyy',
  'Month, yyyy',
  'yyyy-MM-dd',
  'yyyyMMdd',
];

const CUSTOM_FORMAT_TOKENS: { token: string; label: string }[] = [
  { token: 'day', label: 'Full day name' },
  { token: 'dy', label: '3-letter day abbreviation' },
  { token: '%u', label: '1-digit day (1-7)' },
  { token: 'dd', label: '2-digit day' },
  { token: '%w', label: '1-digit day of the week (0-6)' },
  { token: 'month', label: 'Full month name' },
  { token: 'mon', label: '3-letter month abbreviation' },
  { token: 'MM', label: '2-digit month' },
  { token: 'yy', label: '2-digit year' },
  { token: 'yyyy', label: '4-digit year' },
  { token: '%C', label: '2-digit century' },
  { token: '%l', label: '2-digit hour (00-12)' },
  { token: 'hh', label: '2-digit hour (00-23)' },
  { token: '%p', label: 'Add AM or PM' },
  { token: '%X', label: 'Hour, minute, second (AM/PM)' },
  { token: 'mm', label: '2-digit minute (00-59)' },
  { token: 'ss', label: '2-digit second (01-59)' },
  { token: 'fff', label: '3-digit millisecond (000-999)' },
  { token: '%j', label: '3-digit day of the year' },
  { token: '%W', label: '2-digit week number (00-53)' },
];

// Matches the longest known token at each position (so "yyyy" wins over
// "yy" and "month" wins over "mon") — anything that isn't a recognized
// token (literal "-", "/", ", ", …) passes through untouched.
const TOKEN_PATTERN = new RegExp(
  CUSTOM_FORMAT_TOKENS.map((t) => t.token)
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'g',
);

// A fixed sample instant, not "now" — deterministic so the preview reads
// the same on every render instead of drifting with the clock.
const EXAMPLE_DATE = new Date(2026, 7, 10, 14, 35, 7, 123);
const EXAMPLE_DISPLAY = '2026-08-10';

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

const DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatToken(token: string, d: Date): string {
  const dow = d.getDay();
  const isoDow = dow === 0 ? 7 : dow;
  const hours24 = d.getHours();
  const hours12 = ((hours24 + 11) % 12) + 1;
  const ampm = hours24 < 12 ? 'AM' : 'PM';
  const year = d.getFullYear();
  const startOfYear = new Date(year, 0, 1);
  const dayOfYear = Math.floor((d.getTime() - startOfYear.getTime()) / 86_400_000) + 1;
  const weekNumber = Math.ceil((dayOfYear + startOfYear.getDay()) / 7);

  switch (token) {
    case 'day': return DAY_NAMES_FULL[dow];
    case 'dy': return DAY_NAMES_SHORT[dow];
    case '%u': return String(isoDow);
    case 'dd': return pad(d.getDate());
    case '%w': return String(dow);
    case 'month': return MONTH_NAMES_FULL[d.getMonth()];
    case 'mon': return MONTH_NAMES_SHORT[d.getMonth()];
    case 'MM': return pad(d.getMonth() + 1);
    case 'yy': return pad(year % 100);
    case 'yyyy': return String(year);
    case '%C': return pad(Math.floor(year / 100));
    case '%l': return pad(hours12);
    case 'hh': return pad(hours24);
    case '%p': return ampm;
    case '%X': return `${pad(hours12)}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${ampm}`;
    case 'mm': return pad(d.getMinutes());
    case 'ss': return pad(d.getSeconds());
    case 'fff': return pad(d.getMilliseconds(), 3);
    case '%j': return pad(dayOfYear, 3);
    case '%W': return pad(weekNumber);
    default: return token;
  }
}

function renderCustomFormat(format: string, d: Date): string {
  if (!format) return '';
  return format.replace(TOKEN_PATTERN, (match) => formatToken(match, d));
}

export default function DateTimeStage({ value, onChange }: CustomStageProps) {
  const [incomingLanguage, setIncomingLanguage] = useState<string | null>(() => (value?.incomingLanguage as string) ?? INCOMING_LANGUAGES[0]);
  const [column, setColumn] = useState<string | null>(() => (value?.column as string) ?? null);
  const [incomingFormat, setIncomingFormat] = useState<string | null>(() => (value?.incomingFormat as string) ?? INCOMING_FORMAT_PRESETS[1]);
  const [customFormat, setCustomFormat] = useState(() => (value?.customFormat as string) ?? '');
  const [showTokenPicker, setShowTokenPicker] = useState(false);
  const customFormatRef = useRef<HTMLInputElement | null>(null);
  const [newColumnName, setNewColumnName] = useState(() => (value?.newColumnName as string) ?? 'date_time_out');

  const isCustom = incomingFormat === CUSTOM_SENTINEL;

  useEffect(() => {
    onChange?.({ incomingLanguage, column, incomingFormat, customFormat, newColumnName });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingLanguage, column, incomingFormat, customFormat, newColumnName]);

  const insertToken = (token: string) => {
    const el = customFormatRef.current;
    if (!el) {
      setCustomFormat((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? customFormat.length;
    const end = el.selectionEnd ?? customFormat.length;
    const next = customFormat.slice(0, start) + token + customFormat.slice(end);
    setCustomFormat(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className={styles.dateTimeStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Incoming language</span>
        </div>
        <p className={styles.stageHint}>Used to provide a localized option for date formats.</p>
        <Dropdown
          id="date-time-incoming-language"
          size="md"
          titleText=""
          hideLabel
          label="Select a language"
          items={INCOMING_LANGUAGES}
          selectedItem={incomingLanguage}
          onChange={(d: { selectedItem: string | null }) => setIncomingLanguage(d.selectedItem)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column to convert</span>
        </div>
        <p className={styles.stageHint}>
          Only date-time data types can be converted to a string, or string data types can be converted to a date-time format.
        </p>
        <Dropdown
          id="date-time-column"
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
          <span className={styles.fieldLabel}>Incoming format</span>
        </div>
        <ComboBox
          id="date-time-incoming-format"
          titleText=""
          placeholder="Select a format"
          items={INCOMING_FORMAT_PRESETS}
          selectedItem={incomingFormat}
          onChange={(d: { selectedItem?: string | null }) => setIncomingFormat(d.selectedItem ?? null)}
        />

        {isCustom && (
          <>
            <div className={styles.dateTimeExampleRow}>
              <div>
                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>Example</span>
                </div>
                <span className={styles.dateTimeExampleValue}>{EXAMPLE_DISPLAY}</span>
              </div>
              <div>
                <div className={styles.fieldLabelRow}>
                  <span className={styles.fieldLabel}>Example output</span>
                </div>
                <span className={styles.dateTimeExampleValue}>
                  {renderCustomFormat(customFormat, EXAMPLE_DATE) || '—'}
                </span>
              </div>
            </div>

            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Custom format*</span>
            </div>
            <div className={styles.dateTimeCustomFormatRow}>
              <TextInput
                id="date-time-custom-format"
                ref={customFormatRef}
                hideLabel
                labelText="Custom format"
                placeholder="e.g. yyyy-MM-dd"
                value={customFormat}
                onChange={(e) => setCustomFormat(e.target.value)}
              />
              <IconButton kind="ghost" size="md" label="Insert a token" onClick={() => setShowTokenPicker((v) => !v)}>
                <Add size={16} />
              </IconButton>
            </div>

            {showTokenPicker && (
              <Dropdown
                id="date-time-token-picker"
                size="md"
                titleText=""
                hideLabel
                label="Insert a token…"
                items={CUSTOM_FORMAT_TOKENS.map((t) => t.token)}
                itemToString={(tok: string | null) => {
                  const t = CUSTOM_FORMAT_TOKENS.find((x) => x.token === tok);
                  return t ? `${t.label} (${t.token})` : tok ?? '';
                }}
                selectedItem={null}
                onChange={(d: { selectedItem: string | null }) => {
                  if (d.selectedItem) insertToken(d.selectedItem);
                  setShowTokenPicker(false);
                }}
              />
            )}
          </>
        )}
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>New column name</span>
        </div>
        <TextInput
          id="date-time-new-column-name"
          hideLabel
          labelText="New column name"
          value={newColumnName}
          onChange={(e) => setNewColumnName(e.target.value)}
        />
      </div>
    </div>
  );
}
