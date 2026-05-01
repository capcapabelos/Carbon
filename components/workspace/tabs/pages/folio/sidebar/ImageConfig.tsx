'use client';
import React from 'react';
import styles from './sidebar.module.css';

export interface ImageSettings {
  url: string;
  altText: string;
}

interface ImageConfigProps {
  settings?: ImageSettings;
  onChange: (settings: ImageSettings) => void;
}

export default function ImageConfig({ settings, onChange }: ImageConfigProps) {
  const current = settings || { url: '', altText: '' };

  const handleChange = (field: keyof ImageSettings, value: string) => {
    onChange({ ...current, [field]: value });
  };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field}>
        <label className={styles.label}>Image URL</label>
        <input 
          className={styles.input} 
          value={current.url || ''} 
          onChange={(e) => handleChange('url', e.target.value)}
          placeholder="https://example.com/image.png"
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Alt Text</label>
        <input 
          className={styles.input} 
          value={current.altText || ''} 
          onChange={(e) => handleChange('altText', e.target.value)}
          placeholder="Description for accessibility"
        />
      </div>
    </div>
  );
}
