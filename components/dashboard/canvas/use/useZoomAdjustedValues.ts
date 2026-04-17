// components/dashboard/canvas/use/useZoomAdjustedValues.ts
// Hook para calcular valores visuales ajustados al nivel de zoom
// Usa corrección gamma para transiciones perceptualmente suaves

import { useMemo } from 'react';
import type { Viewport } from 'reactflow';

// ============================================================================
// TYPES
// ============================================================================

export interface ZoomAdjustedLightness {
  light: string;
  dark: string;
}

export interface UseZoomAdjustedValuesReturn {
  calculateZoomAdjustedValue: (
    zoom: number,
    baseValue: number,
    maxValue: number,
    minZoom?: number,
    gamma?: number
  ) => number;
  calculateEdgeLightness: (hovered?: boolean) => ZoomAdjustedLightness;
  calculateHandleLightness: () => ZoomAdjustedLightness;
  calculateNodeBorderOpacity: () => ZoomAdjustedLightness;
}

// ============================================================================
// CORE CALCULATION
// ============================================================================

/**
 * Función de cálculo con corrección gamma
 * 
 * @param zoom - Nivel de zoom actual
 * @param baseValue - Valor al 100% de zoom
 * @param maxValue - Valor al zoom mínimo
 * @param minZoom - Umbral de zoom mínimo (default: 0.2)
 * @param gamma - Corrección gamma para suavidad perceptual (default: 2.2)
 */
function calculateZoomAdjustedValue(
  zoom: number,
  baseValue: number,
  maxValue: number,
  minZoom: number = 0.2,
  gamma: number = 2.2
): number {
  if (zoom >= 1.0) {
    return baseValue;
  } else if (zoom <= minZoom) {
    return maxValue;
  } else {
    const t = (1.0 - zoom) / (1.0 - minZoom);
    const tGamma = Math.pow(t, gamma);
    return baseValue + tGamma * (maxValue - baseValue);
  }
}

// ============================================================================
// HOOK
// ============================================================================

/**
 * Hook para calcular valores visuales ajustados al zoom
 * 
 * Proporciona funciones para calcular lightness de edges, handles
 * y opacidad de bordes de nodos que se adaptan al nivel de zoom.
 * 
 * @example
 * ```tsx
 * const { calculateHandleLightness } = useZoomAdjustedValues(viewport);
 * const lightness = calculateHandleLightness();
 * // { light: '0.680', dark: '0.500' }
 * ```
 */
export function useZoomAdjustedValues(viewport: Viewport): UseZoomAdjustedValuesReturn {
  const zoom = viewport.zoom;

  /**
   * Calcula lightness para edges (conexiones)
   * @param hovered - Si el edge está hover (oscurece/aclara)
   */
  const calculateEdgeLightness = useMemo(() => {
    return (hovered: boolean = false): ZoomAdjustedLightness => {
      let lightnessLight = calculateZoomAdjustedValue(zoom, 0.84, 0.6);
      let lightnessDark = calculateZoomAdjustedValue(zoom, 0.42, 0.66);

      if (hovered) {
        lightnessLight = Math.max(0, lightnessLight - 0.3); // Oscurecer 30%
        lightnessDark = Math.min(1, lightnessDark + 0.2);   // Aclarar 20%
      }

      return {
        light: lightnessLight.toFixed(3),
        dark: lightnessDark.toFixed(3),
      };
    };
  }, [zoom]);

  /**
   * Calcula lightness para handles (puntos de conexión)
   */
  const calculateHandleLightness = useMemo(() => {
    return (): ZoomAdjustedLightness => {
      const lightnessLight = calculateZoomAdjustedValue(zoom, 0.68, 0.3);
      const lightnessDark = calculateZoomAdjustedValue(zoom, 0.5, 0.7);

      return {
        light: lightnessLight.toFixed(3),
        dark: lightnessDark.toFixed(3),
      };
    };
  }, [zoom]);

  /**
   * Calcula opacidad para bordes de nodos
   */
  const calculateNodeBorderOpacity = useMemo(() => {
    return (): ZoomAdjustedLightness => {
      const opacityLight = calculateZoomAdjustedValue(zoom, 0.1, 0.7);
      const opacityDark = calculateZoomAdjustedValue(zoom, 0.2, 0.7);

      return {
        light: opacityLight.toFixed(3),
        dark: opacityDark.toFixed(3),
      };
    };
  }, [zoom]);

  return {
    calculateZoomAdjustedValue,
    calculateEdgeLightness,
    calculateHandleLightness,
    calculateNodeBorderOpacity,
  };
}

export default useZoomAdjustedValues;
