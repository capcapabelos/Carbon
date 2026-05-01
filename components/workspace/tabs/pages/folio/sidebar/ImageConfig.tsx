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

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const base64 = ev.target?.result as string;
      handleChange('url', base64);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className={styles.configGroup}>
      <div className={styles.field} style={{ marginBottom: '12px' }}>
        <label className={styles.label}>Upload Image (Local File)</label>
        <button 
          className={styles.input} 
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'var(--ws-bg-subtle)', fontWeight: 500 }}
          onClick={() => document.getElementById('image-config-upload')?.click()}
        >
          <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginRight: '8px' }}>
            <path d="M4 12v-2m4 2v-4m4 4V6M2 14h12" />
            <path d="M8 2L4 6h8L8 2z" />
          </svg>
          Browse from Computer...
        </button>
        <input 
          id="image-config-upload" 
          type="file" 
          accept="image/png, image/jpeg, image/gif, image/webp" 
          style={{ display: 'none' }} 
          onChange={handleFileUpload} 
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label}>Or paste Image URL</label>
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
