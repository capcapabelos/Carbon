// components/dashboard/canvas/CanvasControlButtons/CanvasControlButtons.tsx
// Controles de zoom y layout del canvas - Inspirado en n8n

'use client';

import React, { useMemo } from 'react';
import { Panel, type PanelPosition } from 'reactflow';
import {
  Maximize,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  LayoutGrid,
  Crosshair,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import styles from './CanvasControlButtons.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface CanvasControlButtonsProps {
  /** Nivel de zoom actual (0-4, donde 1 = 100%) */
  zoom?: number;
  /** Modo solo lectura */
  readOnly?: boolean;
  /** Posición del panel */
  position?: PanelPosition;
  /** Callbacks */
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
  onFitView?: () => void;
  onTidyUp?: () => void;
  /** Modo zoom experimental */
  onToggleZoomMode?: () => void;
  isZoomModeEnabled?: boolean;
  isZoomModeActive?: boolean;
  /** Expandir/colapsar nodos (modo zoom) */
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  /** Clase CSS adicional */
  className?: string;
}

interface TooltipButtonProps {
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  'data-testid'?: string;
}

// ============================================================================
// TOOLTIP BUTTON
// ============================================================================

function TooltipButton({
  icon,
  label,
  shortcut,
  onClick,
  disabled,
  active,
  'data-testid': testId,
}: TooltipButtonProps) {
  return (
    <div className={styles.tooltipWrapper}>
      <button
        className={`${styles.controlButton} ${active ? styles.active : ''}`}
        onClick={onClick}
        disabled={disabled}
        data-testid={testId}
        type="button"
        aria-label={label}
      >
        {icon}
      </button>
      <div className={styles.tooltip} role="tooltip">
        <span className={styles.tooltipLabel}>{label}</span>
        {shortcut && (
          <span className={styles.tooltipShortcut}>{shortcut}</span>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function CanvasControlButtons({
  zoom = 1,
  readOnly = false,
  position = 'bottom-left',
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFitView,
  onTidyUp,
  onToggleZoomMode,
  isZoomModeEnabled = false,
  isZoomModeActive = false,
  onExpandAll,
  onCollapseAll,
  className,
}: CanvasControlButtonsProps) {
  
  // Calcular porcentaje de zoom
  const zoomPercentage = useMemo(() => Math.round(zoom * 100), [zoom]);
  
  // Mostrar reset solo si no está en 100% y el modo zoom no está activo
  const showResetZoom = !isZoomModeEnabled && zoom !== 1;

  return (
    <Panel 
      position={position} 
      className={`${styles.controlsPanel} ${className || ''}`}
    >
      {/* Container principal */}
      <div className={styles.controlsContainer}>
        
        {/* Fit to View */}
        <TooltipButton
          icon={<Maximize size={18} />}
          label="Fit to View"
          shortcut="1"
          onClick={onFitView}
          data-testid="zoom-to-fit"
        />

        {/* Zoom In */}
        <TooltipButton
          icon={<ZoomIn size={18} />}
          label="Zoom In"
          shortcut="+"
          onClick={onZoomIn}
          data-testid="zoom-in-button"
        />

        {/* Zoom Out */}
        <TooltipButton
          icon={<ZoomOut size={18} />}
          label="Zoom Out"
          shortcut="-"
          onClick={onZoomOut}
          data-testid="zoom-out-button"
        />

        {/* Toggle Zoom Mode (si está habilitado) */}
        {isZoomModeEnabled && (
          <TooltipButton
            icon={isZoomModeActive ? <RotateCcw size={18} /> : <Crosshair size={18} />}
            label={isZoomModeActive ? 'Exit Zoom Mode' : 'Enter Zoom Mode'}
            shortcut="Z"
            onClick={onToggleZoomMode}
            active={isZoomModeActive}
          />
        )}

        {/* Reset Zoom (si no está en 100% y zoom mode no está activo) */}
        {showResetZoom && (
          <TooltipButton
            icon={<RotateCcw size={18} />}
            label="Reset Zoom"
            shortcut="0"
            onClick={onResetZoom}
            data-testid="reset-zoom-button"
          />
        )}

        {/* Tidy Up (solo si no es read only) */}
        {!readOnly && (
          <TooltipButton
            icon={<LayoutGrid size={18} />}
            label="Tidy Up"
            shortcut="⇧⌥T"
            onClick={onTidyUp}
            data-testid="tidy-up-button"
          />
        )}

        {/* Expand/Collapse All (solo en zoom mode) */}
        {isZoomModeActive && (
          <>
            <TooltipButton
              icon={<Maximize2 size={18} />}
              label="Expand All Nodes"
              onClick={onExpandAll}
            />
            <TooltipButton
              icon={<Minimize2 size={18} />}
              label="Collapse All Nodes"
              onClick={onCollapseAll}
            />
          </>
        )}
      </div>

      {/* Indicador de Zoom */}
      <div className={styles.zoomIndicator}>
        {zoomPercentage}%
      </div>
    </Panel>
  );
}
