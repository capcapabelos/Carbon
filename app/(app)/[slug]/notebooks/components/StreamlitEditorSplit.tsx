// app/(app)/[slug]/notebooks/components/StreamlitEditorSplit.tsx
// Code editor (full-height, not cell-chrome) + live app preview, side by
// side — the streamlit_app.py tab's content area.
'use client';

import { useState } from 'react';
import type { PlainFile } from '../types';
import NotebookCellEditor from './NotebookCellEditor';
import StreamlitAppPreview from './StreamlitAppPreview';
import styles from '../notebooks.module.css';

interface StreamlitEditorSplitProps {
  file: PlainFile;
}

export default function StreamlitEditorSplit({ file }: StreamlitEditorSplitProps) {
  const [content, setContent] = useState(file.content);

  return (
    <div className={styles.streamlitSplit}>
      <div className={styles.streamlitCodePane}>
        <NotebookCellEditor
          type="python"
          value={content}
          onChange={setContent}
          onRunRequested={() => {}}
          fillHeight
        />
      </div>
      <StreamlitAppPreview />
    </div>
  );
}
