'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface BookmarkSettings {
  url: string;
  title: string;
  description: string;
}

interface BookmarkConfigProps {
  settings?: BookmarkSettings;
  onChange: (settings: BookmarkSettings) => void;
}

export default function BookmarkConfig({ settings, onChange }: BookmarkConfigProps) {
  const current = settings || { url: '', title: '', description: '' };

  const handleChange = (field: keyof BookmarkSettings, value: string) => {
    onChange({ ...current, [field]: value });
  };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field}>
        <label className={styles.label}>Link URL</label>
        <input 
          className={styles.input} 
          value={current.url || ''} 
          onChange={(e) => handleChange('url', e.target.value)}
          placeholder="https://example.com"
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Title</label>
        <input 
          className={styles.input} 
          value={current.title || ''} 
          onChange={(e) => handleChange('title', e.target.value)}
          placeholder="Page Title"
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Description</label>
        <textarea 
          className={styles.textarea} 
          value={current.description || ''} 
          onChange={(e) => handleChange('description', e.target.value)}
          placeholder="Short description..."
          rows={3}
        />
      </div>
    </div>
  );
}
