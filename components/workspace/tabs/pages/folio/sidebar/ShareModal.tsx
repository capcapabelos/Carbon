'use client';

import React, { useState, useEffect } from 'react';
import { useOrganization } from '@clerk/nextjs';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

interface ShareModalProps {
  pageId: string;
  onClose: () => void;
  canManage: boolean;
}

export function ShareModal({ pageId, onClose, canManage }: ShareModalProps) {
  const { organization } = useOrganization();
  const [shares, setShares] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<any[]>([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [selectedPermission, setSelectedPermission] = useState('view');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    // Fetch current shares
    fetch(`/api/pages/share?pageId=${pageId}`)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(data => {
        setShares(data || []);
        setLoading(false);
      })
      .catch(err => {
        console.error('Failed to fetch page shares:', err);
        setLoading(false);
      });

    // Fetch org members for the dropdown
    if (organization) {
      organization.getMemberships({ pageSize: 100 } as any)
        .then((res: any) => setMembers(res.data || []));
    }
  }, [pageId, organization]);

  const handleAddShare = async () => {
    if (!canManage) return;
    setIsSaving(true);
    
    // If selectedUser is empty string, it means "entire workspace" (shared_with_user_id = null)
    const payload = {
      pageId,
      sharedWithUserId: selectedUser || null,
      permission: selectedPermission
    };

    try {
      const res = await fetch('/api/pages/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      if (res.ok) {
        const newShare = await res.json();
        setShares(prev => {
          const filtered = prev.filter(s => s.shared_with_user_id !== newShare.shared_with_user_id);
          return [...filtered, newShare];
        });
        setSelectedUser('');
        const targetName = selectedUser ? getMemberName(selectedUser) : 'Everyone in Workspace';
        toast.success(`Shared with ${targetName}`, { description: `Permission: Can ${selectedPermission}` });
      } else {
        const errText = await res.text().catch(() => 'Unknown error');
        toast.error('Failed to share', { description: errText });
      }
    } catch (err) {
      toast.error('Network error', { description: 'Could not reach the server. Please try again.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveShare = async (shareId: string) => {
    if (!canManage) return;
    
    try {
      const res = await fetch('/api/pages/share', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareId })
      });
      
      if (res.ok) {
        setShares(prev => prev.filter(s => s.id !== shareId));
        toast.success('Access removed');
      } else {
        toast.error('Failed to remove access');
      }
    } catch (e) {
      console.error(e);
      toast.error('Network error', { description: 'Could not reach the server.' });
    }
  };

  const getMemberName = (userId: string | null) => {
    if (!userId) return 'Everyone in Workspace';
    const m = members.find((m: any) => m.publicUserData?.userId === userId);
    if (m) {
      return m.publicUserData.firstName || m.publicUserData.identifier || 'Unknown User';
    }
    return userId;
  };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
      <div style={{ background: 'var(--ws-bg)', width: 480, borderRadius: 12, boxShadow: '0 10px 40px rgba(0,0,0,0.2)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        
        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--ws-border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--ws-text)' }}>Share Document</h2>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ws-text-muted)' }}>
            <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>

        <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
          
          {canManage && (
            <div style={{ display: 'flex', gap: 12 }}>
              <select 
                value={selectedUser} 
                onChange={e => setSelectedUser(e.target.value)}
                style={{ flex: 1, padding: '8px 12px', borderRadius: 6, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', fontSize: 14 }}
              >
                <option value="">Everyone in Workspace</option>
                {members.map((m: any) => (
                  <option key={m.id} value={m.publicUserData.userId}>
                    {m.publicUserData.firstName || m.publicUserData.identifier}
                  </option>
                ))}
              </select>
              
              <select
                value={selectedPermission}
                onChange={e => setSelectedPermission(e.target.value)}
                style={{ width: 100, padding: '8px 12px', borderRadius: 6, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', fontSize: 14 }}
              >
                <option value="view">View</option>
                <option value="comment">Comment</option>
                <option value="edit">Edit</option>
              </select>

              <button 
                onClick={handleAddShare}
                disabled={isSaving}
                style={{ padding: '8px 16px', background: 'var(--ws-primary)', color: 'white', border: 'none', borderRadius: 6, fontWeight: 500, cursor: isSaving ? 'wait' : 'pointer' }}
              >
                Share
              </button>
            </div>
          )}

          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', marginBottom: 12 }}>People with access</div>
            
            {loading ? (
              <div style={{ color: 'var(--ws-text-muted)', fontSize: 14 }}>Loading...</div>
            ) : shares.length === 0 ? (
              <div style={{ color: 'var(--ws-text-muted)', fontSize: 14, fontStyle: 'italic' }}>Only workspace owners and admins currently have access.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {shares.map(share => (
                  <div key={share.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600, color: 'var(--ws-text-secondary)', fontSize: 12 }}>
                        {getMemberName(share.shared_with_user_id).charAt(0).toUpperCase()}
                      </div>
                      <div style={{ fontSize: 14, color: 'var(--ws-text)', fontWeight: 500 }}>
                        {getMemberName(share.shared_with_user_id)}
                      </div>
                    </div>
                    
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>
                        Can {share.permission}
                      </span>
                      {canManage && (
                        <button 
                          onClick={() => handleRemoveShare(share.id)}
                          style={{ background: 'none', border: 'none', color: 'var(--ws-danger)', cursor: 'pointer', padding: 4 }}
                          title="Remove access"
                        >
                          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          
        </div>
        
        <div style={{ padding: '16px 24px', background: 'var(--ws-bg-elevated)', borderTop: '1px solid var(--ws-border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: '1px solid var(--ws-border)', padding: '6px 12px', borderRadius: 6, color: 'var(--ws-text)', fontSize: 13, fontWeight: 500, cursor: 'pointer' }} onClick={() => { navigator.clipboard.writeText(window.location.href).then(() => toast.success('Link copied to clipboard')).catch(() => toast.error('Failed to copy link')); }}>
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
            Copy link
          </button>
          <button onClick={onClose} style={{ padding: '8px 16px', background: 'var(--ws-primary)', color: 'white', border: 'none', borderRadius: 6, fontWeight: 500, cursor: 'pointer' }}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
