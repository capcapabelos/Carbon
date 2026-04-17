// components/workspace/tabs/pages/folio/blocks/BlockHandle.tsx
/**
 * Block Handle — floating at top-left of the selected block.
 * Grip dots for drag, dropdown arrow for Delete.
 * Drag shows a blue indicator line for drop position.
 */

'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import styles from './blockHandle.module.css';

interface BlockHandleProps {
  blockEl: HTMLElement;
  onDelete: () => void;
  onMove: (targetNode: Node | null) => void;
  scrollContainer: HTMLElement | null;
}

export default function BlockHandle({ blockEl, onDelete, onMove, scrollContainer }: BlockHandleProps) {
  const [showMenu, setShowMenu] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const handleRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // ── Position: top-right corner of the block ──
  const updatePos = useCallback(() => {
    if (!blockEl || !scrollContainer) return;
    const blockRect = blockEl.getBoundingClientRect();
    const containerRect = scrollContainer.getBoundingClientRect();
    setPos({
      top: blockRect.top - containerRect.top + scrollContainer.scrollTop - 2,
      left: blockRect.right - containerRect.left + scrollContainer.scrollLeft - 52,
    });
  }, [blockEl, scrollContainer]);

  useEffect(() => {
    updatePos();
    const sc = scrollContainer;
    if (sc) {
      sc.addEventListener('scroll', updatePos, { passive: true });
      return () => sc.removeEventListener('scroll', updatePos);
    }
  }, [updatePos, scrollContainer]);

  useEffect(() => {
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [updatePos]);

  // Close menu on outside click
  useEffect(() => {
    if (!showMenu) return;
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node) &&
          handleRef.current && !handleRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', h), 10);
    return () => document.removeEventListener('mousedown', h);
  }, [showMenu]);

  // ── Drag ──
  const isDragging = useRef(false);
  const dropIndicator = useRef<HTMLDivElement | null>(null);
  const dropTarget = useRef<Node | null>(null);

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;

    // Create blue drop line
    const indicator = document.createElement('div');
    indicator.style.cssText = `
      position: absolute;
      height: 3px;
      background: #2d72d2;
      border-radius: 2px;
      pointer-events: none;
      z-index: 50;
      display: none;
      box-shadow: 0 0 6px rgba(45, 114, 210, 0.5);
      transition: top 0.06s ease;
    `;
    scrollContainer?.appendChild(indicator);
    dropIndicator.current = indicator;

    // Dim the block
    blockEl.style.opacity = '0.4';

    const editor = blockEl.closest('[contenteditable]') as HTMLElement;
    if (!editor || !scrollContainer) return;

    const handleMouseMove = (ev: MouseEvent) => {
      if (!isDragging.current || !indicator) return;

      const containerRect = scrollContainer.getBoundingClientRect();
      const mouseY = ev.clientY;

      // Find nearest drop target among top-level children
      let closestEl: Element | null = null;
      let closestDist = Infinity;
      let above = true;

      for (const child of Array.from(editor.children)) {
        if (child === blockEl) continue;
        if ((child as HTMLElement).hasAttribute?.('data-page-break')) continue;

        const rect = child.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;

        // Check above
        if (Math.abs(mouseY - rect.top) < closestDist) {
          closestDist = Math.abs(mouseY - rect.top);
          closestEl = child;
          above = true;
        }
        // Check below
        if (Math.abs(mouseY - rect.bottom) < closestDist) {
          closestDist = Math.abs(mouseY - rect.bottom);
          closestEl = child;
          above = false;
        }
      }

      if (closestEl) {
        const rect = closestEl.getBoundingClientRect();
        const lineY = above ? rect.top : rect.bottom;
        const editorRect = editor.getBoundingClientRect();

        indicator.style.display = 'block';
        indicator.style.top = `${lineY - containerRect.top + scrollContainer.scrollTop}px`;
        indicator.style.left = `${editorRect.left - containerRect.left + scrollContainer.scrollLeft + 72}px`;
        indicator.style.width = `${editorRect.width - 144}px`;

        dropTarget.current = above ? closestEl : closestEl.nextSibling;
      }
    };

    const handleMouseUp = () => {
      isDragging.current = false;
      blockEl.style.opacity = '';

      if (dropIndicator.current) {
        dropIndicator.current.remove();
        dropIndicator.current = null;
      }

      if (dropTarget.current !== undefined) {
        onMove(dropTarget.current);
        dropTarget.current = null;
      }

      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [blockEl, scrollContainer, onMove]);

  return (
    <div
      ref={handleRef}
      className={styles.handle}
      style={{ top: pos.top, left: pos.left }}
    >
      {/* Grip dots */}
      <button
        className={styles.gripBtn}
        title="Drag to move"
        onMouseDown={handleDragStart}
      >
        <svg width={12} height={14} viewBox="0 0 12 14" fill="currentColor">
          <circle cx="3.5" cy="2.5" r="1.3" />
          <circle cx="8.5" cy="2.5" r="1.3" />
          <circle cx="3.5" cy="7" r="1.3" />
          <circle cx="8.5" cy="7" r="1.3" />
          <circle cx="3.5" cy="11.5" r="1.3" />
          <circle cx="8.5" cy="11.5" r="1.3" />
        </svg>
      </button>

      {/* Dropdown arrow */}
      <button
        className={styles.menuBtn}
        onClick={() => setShowMenu(p => !p)}
      >
        <svg width={8} height={8} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M2 3l2 2 2-2" />
        </svg>
      </button>

      {/* Menu */}
      {showMenu && (
        <div ref={menuRef} className={styles.dropdown}>
          <button
            className={styles.dropdownItemDanger}
            onClick={() => { setShowMenu(false); onDelete(); }}
          >
            <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M2 4h12M5 4V2.5A.5.5 0 015.5 2h5a.5.5 0 01.5.5V4M6.5 7v4M9.5 7v4" />
              <path d="M3.5 4l.5 9.5a1 1 0 001 .5h6a1 1 0 001-.5L12.5 4" />
            </svg>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
