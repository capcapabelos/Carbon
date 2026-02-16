// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/SettingsTab.tsx — v1.0
// ═══════════════════════════════════════════════════════════════════
// Carbon-style settings: clean sections, toggles, grouped controls.
// In Palantir Carbon, settings is typically a side panel or overlay,
// but for our workspace it works well as a pinned utility tab.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback } from 'react';
import { useUser, useClerk } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import {
  Moon, Sun, Monitor, Palette, Layout, Bell, Shield, Database,
  LogOut, ChevronRight, Check, User, Globe, Zap, ExternalLink,
} from 'lucide-react';

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

// ============================================================================
// SETTINGS TAB
// ============================================================================

export default function SettingsTab() {
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { user } = useUser();
  const { signOut } = useClerk();
  const ws = useWorkspace();

  return (
    <div style={{
      height: '100%', overflow: 'auto', padding: '24px 32px 48px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif',
      maxWidth: 640, margin: '0 auto',
    }}>
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <h1 style={{
          fontSize: 22, fontWeight: 700, letterSpacing: '-0.03em',
          color: darkMode ? '#f5f5f7' : '#1d1d1f', margin: 0,
        }}>Settings</h1>
        <p style={{
          fontSize: 13, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)',
          marginTop: 6,
        }}>
          Configure your workspace preferences and account settings.
        </p>
      </div>

      {/* ═══ APPEARANCE ═══ */}
      <SettingsSection title="Appearance" icon={Palette} darkMode={darkMode}>
        <SettingsRow label="Theme" description="Choose between light and dark mode" darkMode={darkMode}>
          <ThemeSelector darkMode={darkMode} onToggle={toggleDarkMode} />
        </SettingsRow>
      </SettingsSection>

      {/* ═══ WORKSPACE ═══ */}
      <SettingsSection title="Workspace" icon={Layout} darkMode={darkMode}>
        <SettingsRow label="Default view" description="Tab shown when opening the workspace" darkMode={darkMode}>
          <MiniSelect options={['Home', 'Graph', 'Explorer']} value="Home" darkMode={darkMode} />
        </SettingsRow>
        <SettingsRow label="Show tab close button" description="Display X button on each tab" darkMode={darkMode}>
          <Toggle checked={true} darkMode={darkMode} />
        </SettingsRow>
        <SettingsRow label="Confirm before closing" description="Ask before closing modified tabs" darkMode={darkMode}>
          <Toggle checked={false} darkMode={darkMode} />
        </SettingsRow>
      </SettingsSection>

      {/* ═══ NOTIFICATIONS ═══ */}
      <SettingsSection title="Notifications" icon={Bell} darkMode={darkMode}>
        <SettingsRow label="Workflow alerts" description="Notify when workflows complete or fail" darkMode={darkMode}>
          <Toggle checked={true} darkMode={darkMode} />
        </SettingsRow>
        <SettingsRow label="AI suggestions" description="Show AI-generated recommendations" darkMode={darkMode}>
          <Toggle checked={true} darkMode={darkMode} />
        </SettingsRow>
        <SettingsRow label="Integration errors" description="Alert on sync failures and errors" darkMode={darkMode}>
          <Toggle checked={true} darkMode={darkMode} />
        </SettingsRow>
      </SettingsSection>

      {/* ═══ DATA ═══ */}
      <SettingsSection title="Data" icon={Database} darkMode={darkMode}>
        <SettingsRow label="Auto-refresh interval" description="How often to poll for new data" darkMode={darkMode}>
          <MiniSelect options={['Off', '30s', '1m', '5m', '15m']} value="5m" darkMode={darkMode} />
        </SettingsRow>
        <SettingsRow label="Graph layout" description="Default layout algorithm for the graph" darkMode={darkMode}>
          <MiniSelect options={['Force', 'Hierarchy', 'Clustered', 'Radial']} value="Force" darkMode={darkMode} />
        </SettingsRow>
      </SettingsSection>

      {/* ═══ ACCOUNT ═══ */}
      <SettingsSection title="Account" icon={User} darkMode={darkMode}>
        {user && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 14, padding: '14px 0',
            borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
          }}>
            {user.imageUrl ? (
              <img src={user.imageUrl} alt="" style={{
                width: 40, height: 40, borderRadius: 12, objectFit: 'cover',
                border: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}`,
              }} />
            ) : (
              <div style={{
                width: 40, height: 40, borderRadius: 12, display: 'flex',
                alignItems: 'center', justifyContent: 'center',
                background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)',
                color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)',
                fontSize: 16, fontWeight: 600,
              }}>
                {(user.firstName?.[0] || user.emailAddresses?.[0]?.emailAddress?.[0] || '?').toUpperCase()}
              </div>
            )}
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: darkMode ? '#eee' : '#1d1d1f' }}>
                {user.fullName || user.emailAddresses?.[0]?.emailAddress}
              </div>
              <div style={{ fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)', marginTop: 2 }}>
                {user.emailAddresses?.[0]?.emailAddress}
              </div>
            </div>
          </div>
        )}

        <button onClick={() => signOut()} style={{
          display: 'flex', alignItems: 'center', gap: 8, width: '100%',
          padding: '12px 0', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
          background: 'transparent', fontSize: 13, fontWeight: 550,
          color: '#ef4444', textAlign: 'left',
          transition: `opacity 0.15s ${EASE}`,
        }}
          onMouseEnter={e => (e.currentTarget.style.opacity = '0.7')}
          onMouseLeave={e => (e.currentTarget.style.opacity = '1')}>
          <LogOut size={15} /> Sign out
        </button>
      </SettingsSection>

      {/* ═══ ABOUT ═══ */}
      <div style={{
        marginTop: 32, padding: '16px 0', textAlign: 'center',
        borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
      }}>
        <div style={{
          fontSize: 12, fontWeight: 600, letterSpacing: '0.02em',
          color: darkMode ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)',
        }}>
          StorelyAI Workspace v1.0
        </div>
        <div style={{
          fontSize: 11, color: darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)',
          marginTop: 4,
        }}>
          Carbon Architecture · Built with Next.js
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

function SettingsSection({ title, icon: Icon, darkMode, children }: {
  title: string; icon: any; darkMode: boolean; children: React.ReactNode;
}) {
  return (
    <section style={{ marginBottom: 28 }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12,
      }}>
        <Icon size={15} style={{ color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)' }} />
        <h2 style={{
          fontSize: 13, fontWeight: 700, letterSpacing: '0.01em', textTransform: 'uppercase',
          color: darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)', margin: 0,
        }}>{title}</h2>
      </div>
      <div style={{
        padding: '4px 16px', borderRadius: 14,
        background: darkMode ? 'rgba(255,255,255,0.018)' : 'rgba(255,255,255,0.5)',
        border: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
      }}>
        {children}
      </div>
    </section>
  );
}

function SettingsRow({ label, description, darkMode, children }: {
  label: string; description?: string; darkMode: boolean; children: React.ReactNode;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
      padding: '14px 0',
      borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.025)'}`,
    }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13.5, fontWeight: 550, color: darkMode ? '#eee' : '#1d1d1f' }}>
          {label}
        </div>
        {description && (
          <div style={{ fontSize: 11.5, color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)', marginTop: 3 }}>
            {description}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function ThemeSelector({ darkMode, onToggle }: { darkMode: boolean; onToggle: () => void }) {
  const options = [
    { id: 'light', icon: Sun, label: 'Light' },
    { id: 'dark', icon: Moon, label: 'Dark' },
  ];
  const active = darkMode ? 'dark' : 'light';

  return (
    <div style={{
      display: 'flex', gap: 2, padding: 2, borderRadius: 9,
      background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
    }}>
      {options.map(opt => {
        const isActive = opt.id === active;
        return (
          <button key={opt.id} onClick={isActive ? undefined : onToggle} style={{
            display: 'flex', alignItems: 'center', gap: 5,
            padding: '5px 12px', borderRadius: 7, border: 'none', cursor: 'pointer',
            fontFamily: 'inherit', fontSize: 12, fontWeight: isActive ? 600 : 450,
            background: isActive ? (darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.9)') : 'transparent',
            color: isActive ? (darkMode ? '#fff' : '#1d1d1f') : (darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)'),
            boxShadow: isActive ? (darkMode ? 'none' : '0 1px 3px rgba(0,0,0,0.06)') : 'none',
            transition: `all 0.15s ${EASE}`,
          }}>
            <opt.icon size={13} />{opt.label}
          </button>
        );
      })}
    </div>
  );
}

function Toggle({ checked, darkMode, onChange }: { checked: boolean; darkMode: boolean; onChange?: (v: boolean) => void }) {
  const [on, setOn] = useState(checked);
  const toggle = () => { setOn(!on); onChange?.(!on); };

  return (
    <button onClick={toggle} style={{
      width: 40, height: 22, borderRadius: 11, border: 'none', cursor: 'pointer',
      background: on ? '#6366f1' : (darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'),
      position: 'relative', transition: `background 0.2s ${EASE}`, flexShrink: 0,
    }}>
      <div style={{
        width: 16, height: 16, borderRadius: 8, position: 'absolute', top: 3,
        left: on ? 21 : 3,
        background: '#fff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
        transition: `left 0.2s ${EASE}`,
      }} />
    </button>
  );
}

function MiniSelect({ options, value, darkMode, onChange }: {
  options: string[]; value: string; darkMode: boolean; onChange?: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(value);

  return (
    <div style={{ position: 'relative' }}>
      <button onClick={() => setOpen(!open)} style={{
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '5px 10px', borderRadius: 7, border: 'none', cursor: 'pointer',
        fontFamily: 'inherit', fontSize: 12, fontWeight: 550,
        background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)',
        color: darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)',
        transition: `background 0.1s ${EASE}`,
      }}>
        {selected}
        <ChevronRight size={11} style={{
          transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
          transition: `transform 0.15s ${EASE}`,
        }} />
      </button>
      {open && (
        <div style={{
          position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 50,
          minWidth: 120, padding: 3, borderRadius: 9,
          background: darkMode ? 'rgba(30,30,32,0.98)' : 'rgba(255,255,255,0.98)',
          backdropFilter: 'blur(20px)',
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}`,
          boxShadow: darkMode ? '0 6px 20px rgba(0,0,0,0.35)' : '0 6px 20px rgba(0,0,0,0.08)',
        }}>
          {options.map(opt => (
            <button key={opt} onClick={() => { setSelected(opt); setOpen(false); onChange?.(opt); }}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                width: '100%', padding: '5px 9px', borderRadius: 6, border: 'none',
                cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: opt === selected ? 600 : 450,
                background: opt === selected ? 'rgba(99,102,241,0.1)' : 'transparent',
                color: opt === selected ? '#6366f1' : (darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)'),
                textAlign: 'left',
              }}>
              {opt}
              {opt === selected && <Check size={12} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}