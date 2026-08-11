// app/(app)/[slug]/notebooks/components/StreamlitAppPreview.tsx
//
// The right-hand "what the app looks like" panel — collapsible and
// horizontally resizable (drag the left edge), matching the reference
// layout. Mock content only this pass: there's no Streamlit runtime behind
// it yet, so the rendered title/text/slider/chart are static placeholders,
// not a live run of streamlit_app.py's actual source. See
// NotebooksClient.tsx header comment for the pass's scope.
'use client';

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { IconButton, Slider } from '@carbon/react';
import { ChevronUp, ChevronDown, SidePanelClose, SidePanelOpen } from '@carbon/icons-react';
import styles from '../notebooks.module.css';

const CHART_BARS: { label: string; value: number }[] = [
  { label: 'Q1', value: 50 },
  { label: 'Q2', value: 35 },
  { label: 'Q3', value: 60 },
];
const CHART_MAX = 60;

const MIN_WIDTH = 280;
const MAX_WIDTH = 720;

export default function StreamlitAppPreview() {
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(420);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    const handleMove = (e: globalThis.MouseEvent) => {
      if (!resizeRef.current) return;
      // Panel sits on the right edge, so dragging left (negative delta)
      // widens it — the sign is inverted relative to a left-edge resizer.
      const delta = resizeRef.current.startX - e.clientX;
      setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, resizeRef.current.startWidth + delta)));
    };
    const handleUp = () => {
      resizeRef.current = null;
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, []);

  const handleResizeStart = (e: ReactMouseEvent) => {
    resizeRef.current = { startX: e.clientX, startWidth: width };
  };

  if (collapsed) {
    return (
      <div className={styles.streamlitPreviewCollapsed}>
        <IconButton kind="ghost" size="sm" label="Expand app preview" onClick={() => setCollapsed(false)}>
          <SidePanelOpen size={16} />
        </IconButton>
      </div>
    );
  }

  return (
    <div className={styles.streamlitPreview} style={{ width }}>
      <div className={styles.streamlitResizeHandle} onMouseDown={handleResizeStart} />

      <div className={styles.streamlitPreviewHeader}>
        <span className={styles.streamlitPreviewTitle}>Preview</span>
        <IconButton kind="ghost" size="sm" label="Collapse app preview" onClick={() => setCollapsed(true)}>
          <SidePanelClose size={16} />
        </IconButton>
      </div>

      <div className={styles.streamlitPreviewBody}>
        <h1 className={styles.streamlitAppTitle}>Example Streamlit App 🎈</h1>
        <p className={styles.streamlitAppText}>
          Replace this example with your own code! And if you&apos;re new to Streamlit, check out the docs.
        </p>

        <div className={styles.streamlitAppControl}>
          <Slider
            id="streamlit-preview-slider"
            labelText="Number of high-fives in Q3"
            min={0}
            max={90}
            value={60}
            disabled
            hideTextInput
          />
        </div>

        <h2 className={styles.streamlitChartTitle}>Number of high-fives</h2>
        <div className={styles.streamlitChart}>
          {CHART_BARS.map((bar) => (
            <div key={bar.label} className={styles.streamlitChartBarCol}>
              <div className={styles.streamlitChartBar} style={{ height: `${(bar.value / CHART_MAX) * 100}%` }} />
              <span className={styles.streamlitChartLabel}>{bar.label}</span>
            </div>
          ))}
        </div>
      </div>

      <div className={styles.streamlitLogs}>
        <button type="button" className={styles.streamlitLogsToggle} onClick={() => setLogsExpanded((v) => !v)}>
          Logs
          {logsExpanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
        {logsExpanded && (
          <div className={styles.streamlitLogsBody}>
            <p>Preview only — no app is running yet.</p>
          </div>
        )}
      </div>
    </div>
  );
}
