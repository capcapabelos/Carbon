'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface VideoSettings {
  url: string;
}

interface VideoConfigProps {
  settings?: VideoSettings;
  onChange: (settings: VideoSettings) => void;
}

export default function VideoConfig({ settings, onChange }: VideoConfigProps) {
  const current = settings || { url: '' };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field}>
        <label className={styles.label}>Video URL (YouTube/Vimeo/MP4)</label>
        <input 
          className={styles.input} 
          value={current.url || ''} 
          onChange={(e) => onChange({ ...current, url: e.target.value })}
          placeholder="https://www.youtube.com/watch?v=..."
        />
      </div>
    </div>
  );
}
