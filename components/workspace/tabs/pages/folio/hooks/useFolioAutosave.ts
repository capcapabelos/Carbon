import { useState, useRef, useCallback, useEffect } from 'react';

const SAVE_URL = '/api/pages/save';

export function useFolioAutosave({ 
  docId, 
  initialContent, 
  userId, 
  readOnly, 
  editorRef 
}: { 
  docId: string; 
  initialContent?: string; 
  userId: string; 
  readOnly?: boolean; 
  editorRef: React.RefObject<HTMLDivElement | null>; 
}) {
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSaving = useRef(false);
  const pendingSave = useRef(false);
  const isDirty = useRef(false);
  const latestContent = useRef<string>(initialContent || '');

  /** Get editor content as clean HTML */
  const getCleanContent = useCallback((): string => {
    const el = editorRef.current;
    if (!el) return '';
    // Strip zero-width spaces used as cursor landing zones
    return el.innerHTML.replace(/\u200B/g, '');
  }, [editorRef]);

  /** Validate and clean content before saving */
  const validateFolioContent = useCallback((htmlString: string): string => {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlString, 'text/html');

      // 1. Strip all scripts
      const scripts = doc.querySelectorAll('script');
      scripts.forEach(s => s.remove());

      const allowedBlocks = ['quote', 'toggle', 'code-block', 'math-equation', 'latex', 'table', 'checklist', 'page-break', 'callout', 'image', 'video', 'file', 'bookmark', 'mermaid', 'chart', 'columns', 'current-date', 'resource-link', 'object-property', 'object-property-md', 'object-card', 'object-media'];

      // 2. Validate block schema
      const blocks = doc.querySelectorAll('[data-block-id]');
      blocks.forEach(block => {
        const type = block.getAttribute('data-block-type');
        
        if (!type || !allowedBlocks.includes(type)) {
          block.remove();
          return;
        }

        const settingsStr = block.getAttribute('data-block-settings');
        if (settingsStr) {
          try {
            const settings = JSON.parse(settingsStr);
            if (['image', 'video', 'file', 'bookmark'].includes(type) && settings.url === undefined) {
              block.remove(); 
              return;
            }
            if (type === 'math-equation' && typeof settings.expression !== 'string') {
               block.setAttribute('data-block-settings', JSON.stringify({ expression: '' }));
            }
          } catch (e) {
            block.remove();
            return;
          }
        }

        block.setAttribute('data-block-selected', 'false');
        block.removeAttribute('data-math-editing');
      });

      return doc.body.innerHTML;
    } catch {
      return htmlString;
    }
  }, []);

  const snapshotContent = useCallback(() => {
    latestContent.current = validateFolioContent(getCleanContent());
  }, [getCleanContent, validateFolioContent]);

  const sendSave = useCallback(async (content: string): Promise<boolean> => {
    try {
      const res = await fetch(SAVE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: docId, userId, content }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [docId, userId]);

  const flushSave = useCallback(async () => {
    if (isSaving.current || !pendingSave.current) return;
    if (!userId || !docId) return;

    isSaving.current = true;
    pendingSave.current = false;
    setSaveStatus('saving');

    const ok = await sendSave(latestContent.current);

    isSaving.current = false;

    if (ok) {
      isDirty.current = false;
      setSaveStatus('saved');
      if (pendingSave.current) {
        queueMicrotask(() => flushSave());
      }
    } else {
      pendingSave.current = true;
      setSaveStatus('unsaved');
      saveTimer.current = setTimeout(() => flushSave(), 1000);
    }
  }, [userId, docId, sendSave]);

  const triggerAutoSave = useCallback(() => {
    if (readOnly) return;
    isDirty.current = true;
    pendingSave.current = true;
    snapshotContent(); 
    setSaveStatus('unsaved');
    flushSave();
  }, [flushSave, snapshotContent, readOnly]);

  const manualSave = useCallback(() => {
    if (readOnly) return;
    snapshotContent();
    pendingSave.current = true;
    flushSave();
  }, [flushSave, snapshotContent, readOnly]);

  const doBeaconSave = useCallback(() => {
    if (readOnly) return; 
    if (!userId || !docId) return;
    const payload = JSON.stringify({ fileId: docId, userId, content: latestContent.current });
    try {
      navigator.sendBeacon(SAVE_URL, new Blob([payload], { type: 'application/json' }));
    } catch {
      try { fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }); } catch { }
    }
  }, [userId, docId, readOnly]);

  useEffect(() => {
    const h = () => {
      if (document.visibilityState === 'hidden') {
        snapshotContent(); 
        doBeaconSave();
      }
    };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, [doBeaconSave, snapshotContent]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      snapshotContent();
      doBeaconSave();
      if (isDirty.current) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [doBeaconSave, snapshotContent, isDirty]);

  useEffect(() => {
    const h = () => { snapshotContent(); doBeaconSave(); };
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, [doBeaconSave, snapshotContent]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (readOnly) return; 
      if (userId && docId && latestContent.current) {
        const payload = JSON.stringify({ fileId: docId, userId, content: latestContent.current });
        try {
          navigator.sendBeacon(SAVE_URL, new Blob([payload], { type: 'application/json' }));
        } catch {
          try { fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }); } catch { }
        }
      }
    };
  }, [docId, userId, readOnly]);

  return {
    saveStatus,
    isDirty,
    latestContent,
    triggerAutoSave,
    manualSave,
    snapshotContent,
    flushSave
  };
}
