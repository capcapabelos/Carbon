// components/workspace/tabs/pipelines/rightRail/PipelineOutputTimeSeriesDetail.tsx
// Detail view for a time-series-kind pipeline output. Loads upstream
// columns and exposes three required field bindings — Series ID,
// Time, Value — each gated to the column types the sink accepts.

import { useState } from 'react';
import {
  ArrowLeft, Crosshair, MoreHorizontal, ChevronDown, AlertCircle, HelpCircle,
} from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import { useUpstreamSchema, type PipelineOutputSummary } from '../pipelineCanvasContext';
import { ColumnTypeDropdown, type TypeCategory } from './ColumnTypeDropdown';
import styles from './pipelineOutputTimeSeriesDetail.module.css';

interface Props {
  output: PipelineOutputSummary;
  onBack: () => void;
}

interface FieldSpec {
  id: 'seriesId' | 'time' | 'value';
  label: string;
  /** Column-type categories the sink accepts for this slot. */
  allow: TypeCategory[];
  /** Helper text echoed under the dropdown — same wording Foundry
   *  uses so users coming from there recognise the constraint. */
  helper: string;
}

const FIELDS: FieldSpec[] = [
  {
    id: 'seriesId',
    label: 'Series ID',
    allow: ['string'],
    helper: "Must be a column of type 'String'",
  },
  {
    id: 'time',
    label: 'Time',
    allow: ['timestamp', 'long'],
    helper: "Must be a column of type 'Timestamp' or 'Long'.",
  },
  {
    id: 'value',
    label: 'Value',
    allow: ['float', 'integer', 'string'],
    helper: "Must be a column of type 'Double', 'Float', 'Integer', or 'String'",
  },
];

type Bindings = Record<FieldSpec['id'], string | null>;

const INITIAL: Bindings = { seriesId: null, time: null, value: null };

export function PipelineOutputTimeSeriesDetail({ output, onBack }: Props) {
  // Read upstream schema from the canvas-wide cache (same source the
  // bottom-panel error collector + node border read from).
  const cachedSchema = useUpstreamSchema(output.sourceDatasetId);
  const columns = cachedSchema ?? [];
  const loading = cachedSchema === undefined;
  const error: string | null = null;

  const [bindings, setBindings] = useState<Bindings>(INITIAL);
  const [markingsOpen, setMarkingsOpen] = useState(false);

  return (
    <section className={styles.detail}>
      <header className={styles.topBar}>
        <button type="button" className={styles.backBtn} onClick={onBack}>
          <ArrowLeft size={14} />
          <span>Back to outputs</span>
        </button>
        <div className={styles.topBarActions}>
          <span className={styles.setupChip}>
            <span>Setup</span>
            <HelpCircle size={12} />
          </span>
          <button type="button" className={styles.iconBtn} aria-label="Focus on canvas">
            <Crosshair size={14} />
          </button>
          <button type="button" className={styles.iconBtn} aria-label="More">
            <MoreHorizontal size={14} />
          </button>
        </div>
      </header>

      <div className={styles.body}>
        <div className={styles.summaryCard}>
          <div className={styles.summaryTop}>
            <span className={styles.iconBox}>
              {renderIconByName('timeline-line-chart', 16, '#dc2626')}
            </span>
            <input
              className={styles.nameInput}
              defaultValue={output.name}
              spellCheck={false}
            />
          </div>
          <button type="button" className={styles.summaryHint}>
            Output will be created after first build
          </button>
        </div>

        <button
          type="button"
          className={styles.markingsHeader}
          onClick={() => setMarkingsOpen((v) => !v)}
          aria-expanded={markingsOpen}
        >
          <span className={styles.markingsIcon}>
            {renderIconByName('shield', 13, '#6b7280')}
          </span>
          <span className={styles.markingsLabel}>Configure markings</span>
          <ChevronDown
            size={13}
            className={`${styles.markingsChevron} ${markingsOpen ? styles.markingsChevronOpen : ''}`}
          />
        </button>
        {markingsOpen && (
          <div className={styles.markingsBody}>
            <span className={styles.placeholder}>Coming soon</span>
          </div>
        )}

        {error && <div className={styles.errorState}>{error}</div>}
        {loading && <div className={styles.muted}>Loading columns…</div>}

        {!loading && !error && (
          <div className={styles.fields}>
            {FIELDS.map((f) => {
              const value = bindings[f.id];
              const missing = value == null;
              return (
                <div key={f.id} className={styles.field}>
                  <label className={styles.fieldLabel}>
                    <span>{f.label}</span>
                    {missing && <AlertCircle size={13} className={styles.fieldWarn} />}
                  </label>
                  <ColumnTypeDropdown
                    columns={columns}
                    allow={f.allow}
                    value={value}
                    onChange={(name) => setBindings((b) => ({ ...b, [f.id]: name }))}
                    ariaLabel={f.label}
                  />
                  <p className={styles.fieldHelper}>{f.helper}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
