'use client';

import { useRef } from 'react';
import styles from './Graph.module.css';

/**
 * ParticleOverlay - Versión de Ultra-Bajo Consumo (Zero GPU/CPU)
 * * Esta versión mantiene la firma del componente para no romper la arquitectura del Dashboard,
 * pero ha eliminado todos los side-effects, listeners de Store y bucles de requestAnimationFrame.
 * El impacto en el rendimiento es nulo (0% GPU usage).
 */

interface ParticleOverlayProps {
  darkMode: boolean;
  selectedObjectId: string | null;
  particleDensity?: number;
  enabled?: boolean;
}

export default function ParticleOverlay({
  enabled = false, // Por defecto desactivado
}: ParticleOverlayProps) {
  // Mantenemos la referencia al canvas por si otros componentes esperan que exista en el DOM,
  // pero no inicializamos contextos ni bucles de renderizado.
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // 1. ELIMINADA: La lógica de suscripción a ReactFlow (useStore).
  // 2. ELIMINADO: El useEffect que reconcilia partículas.
  // 3. ELIMINADO: El loop de renderizado (requestAnimationFrame).
  // 4. ELIMINADA: La función sampleEdgePath que realizaba consultas pesadas al DOM (getPointAtLength).

  // Si el componente no está habilitado o queremos consumo cero, 
  // devolvemos null para que React ni siquiera lo monte en el árbol del DOM real.
  if (!enabled) {
    return null;
  }

  // En caso de estar "enabled" pero querer consumo cero, renderizamos un canvas vacío 
  // sin lógica asociada. Es solo un elemento estático.
  return (
    <canvas 
      ref={canvasRef} 
      className={styles.particleCanvas} 
      style={{ pointerEvents: 'none', display: 'none' }} 
    />
  );
}