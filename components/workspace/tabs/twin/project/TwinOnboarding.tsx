// components/workspace/tabs/twin/project/TwinOnboarding.tsx
// ═══════════════════════════════════════════════════════════════════
// First-time Digital Twin onboarding.
// Phase 1: Create project modal (centered, clean)
// Phase 2: Animated welcome (circle draw + check + text)
// After: calls onComplete(projectId) → parent stores & proceeds
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import styles from './twinOnboarding.module.css';

interface TwinOnboardingProps {
  userId: string;
  onComplete: (projectId: string, projectName: string) => void;
}

export default function TwinOnboarding({ userId, onComplete }: TwinOnboardingProps) {
  const [phase, setPhase] = useState<'create' | 'welcome'>('create');
  const [name, setName] = useState('My Digital Twin');
  const [desc, setDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');

  const handleCreate = useCallback(async () => {
    if (!name.trim()) return;
    setCreating(true);
    setError(null);

    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          type: 'project',
          name: name.trim(),
          description: desc.trim() || 'Digital Twin project — graph visualization and analysis',
          space: 'Default',
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Failed (${res.status})`);
      }

      const data = await res.json();
      const pid = data.project?.id;
      const pname = data.project?.name || name.trim();

      if (!pid) throw new Error('No project ID returned');

      setProjectId(pid);
      setProjectName(pname);
      setPhase('welcome');

      // Hold welcome for 3s, then complete
      setTimeout(() => onComplete(pid, pname), 3200);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }, [userId, name, desc, onComplete]);

  return (
    <div className={styles.backdrop}>
      {phase === 'create' && (
        <div className={styles.modal}>
          {/* Icon */}
          <div className={styles.iconWrap}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <circle cx="12" cy="12" r="9" opacity="0.2" />
              <circle cx="12" cy="12" r="5" />
              <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
              <path d="M12 3v2M12 19v2M3 12h2M19 12h2" opacity="0.3" />
            </svg>
          </div>

          <h2 className={styles.title}>Set up your Digital Twin</h2>
          <p className={styles.subtitle}>
            Your digital twin needs a dedicated project to store its graph data, 
            configurations, and analysis outputs.
          </p>

          {/* Form */}
          <div className={styles.field}>
            <label className={styles.label}>Project name</label>
            <input
              className={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My Digital Twin"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && name.trim() && handleCreate()}
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Description <span className={styles.optional}>(optional)</span></label>
            <textarea
              className={styles.textarea}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="What will this twin track?"
              rows={2}
            />
          </div>

          {error && (
            <div className={styles.error}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>
              {error}
            </div>
          )}

          <div className={styles.actions}>
            <button
              className={styles.createBtn}
              onClick={handleCreate}
              disabled={!name.trim() || creating}
            >
              {creating ? (
                <>
                  <div className={styles.btnSpinner} />
                  Creating…
                </>
              ) : (
                'Create project'
              )}
            </button>
          </div>
        </div>
      )}

      {phase === 'welcome' && (
        <div className={styles.modal}>
          {/* Animated success — same as AutoDetectWizard */}
          <div className={styles.successIcon}>
            <svg width="64" height="64" viewBox="0 0 64 64" className={styles.successCircleSvg}>
              <circle
                cx="32" cy="32" r="28"
                fill="none" stroke="#10b981" strokeWidth="2.5"
                strokeDasharray="175.9" strokeDashoffset="175.9"
                className={styles.successCircle}
              />
            </svg>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none"
              stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
              className={styles.successCheck}>
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>

          <h2 className={styles.welcomeTitle}>Success</h2>
          <p className={styles.welcomeSubtitle}>Explore your organization's digital twin</p>
        </div>
      )}
    </div>
  );
}