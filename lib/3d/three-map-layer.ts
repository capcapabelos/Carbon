// ═══════════════════════════════════════════════════════════════════════════
// lib/3d/three-map-layer.ts — Three.js Custom Layer for MapLibre GL
//
// Renders procedural 3D models directly in the MapLibre WebGL context.
// Uses MapLibre's CustomLayerInterface to share the GL canvas.
//
// ARCHITECTURE:
//   MapLibre renders basemap → CustomLayer.render() called each frame →
//   Three.js renders InstancedMesh models at projected positions →
//   Models rotate to heading, scale with zoom, animate smoothly
//
// USAGE (in React component):
//   const layer = useThreeJsObjectLayer({
//     modelType: 'aircraft',
//     entities: animatedEntities,
//     color: '#3b82f6',
//   });
//   // Add layer to map via map.addLayer(layer)
//
// INTEGRATION:
//   This layer works ALONGSIDE existing deck.gl layers.
//   deck.gl handles trails (PathLayer) and labels (TextLayer).
//   Three.js handles 3D model rendering at marker positions.
// ═══════════════════════════════════════════════════════════════════════════

import * as THREE from 'three';
import type { Map as MapLibreMap, CustomLayerInterface, CustomRenderMethodInput } from 'maplibre-gl';
import {
  getModelGeometry,
  createModelMaterial,
  classifyModelType,
  type ModelType,
} from './procedural-models';

// ─────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────

export interface TrackedEntity {
  id: string;
  name: string;
  lat: number;
  lng: number;
  animLat?: number;
  animLng?: number;
  heading?: number;
  speed?: number;
  altitude?: number;
  isLive?: boolean;
  isSelected?: boolean;
  alertSeverity?: 'info' | 'warning' | 'critical' | null;
}

export interface ThreeLayerConfig {
  modelType: ModelType;
  color: string | number;
  maxInstances?: number;        // Default: 2000
  modelScale?: number;          // Default: auto-calculated from zoom
  altitudeScale?: number;       // Meters per unit altitude. Default: 0 (flat)
  orientToHeading?: boolean;    // Rotate models to heading. Default: true
  showShadows?: boolean;        // Ground shadows. Default: false
  selectedColor?: string;       // Highlight color for selected entity
  alertColors?: { info: string; warning: string; critical: string };
}

// ─────────────────────────────────────────────────────────────────────────
// MAPLIBRE → THREE.JS COORDINATE PROJECTION
// ─────────────────────────────────────────────────────────────────────────

/**
 * Convert (lat, lng) to MapLibre's Mercator coordinate system.
 * MapLibre uses MercatorCoordinate where:
 *   x: 0..1 (longitude -180..180)
 *   y: 0..1 (latitude ~85..-85, inverted)
 *   z: altitude in meters → Mercator meters
 * We then multiply by the map's transform to get GL clip space.
 */
function lngLatToMercator(lng: number, lat: number): { x: number; y: number } {
  const x = (lng + 180) / 360;
  const latRad = (lat * Math.PI) / 180;
  const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;
  return { x, y };
}

// ─────────────────────────────────────────────────────────────────────────
// THREE.JS MAP LAYER — MapLibre CustomLayerInterface
// ─────────────────────────────────────────────────────────────────────────

export function createThreeMapLayer(
  layerId: string,
  config: ThreeLayerConfig,
): CustomLayerInterface & {
  updateEntities: (entities: TrackedEntity[]) => void;
  dispose: () => void;
} {
  const {
    modelType,
    color,
    maxInstances = 2000,
    orientToHeading = true,
    selectedColor = '#ffffff',
    alertColors = { info: '#3b82f6', warning: '#f59e0b', critical: '#ef4444' },
  } = config;

  // Three.js objects (initialized in onAdd)
  let camera: THREE.Camera;
  let scene: THREE.Scene;
  let renderer: THREE.WebGLRenderer;
  let instancedMesh: THREE.InstancedMesh;
  let material: THREE.MeshLambertMaterial;
  let map: MapLibreMap;

  // State
  let currentEntities: TrackedEntity[] = [];
  const dummy = new THREE.Object3D();
  const tempColor = new THREE.Color();

  const layer: CustomLayerInterface & {
    updateEntities: (entities: TrackedEntity[]) => void;
    dispose: () => void;
  } = {
    id: layerId,
    type: 'custom',
    renderingMode: '3d',

    // ─── onAdd: Initialize Three.js scene ───
    onAdd(mapInstance: MapLibreMap, gl: WebGLRenderingContext) {
      map = mapInstance;

      // Camera — will be replaced each frame by MapLibre's matrix
      camera = new THREE.Camera();

      // Scene
      scene = new THREE.Scene();

      // Lighting
      const ambient = new THREE.AmbientLight(0xffffff, 0.6);
      scene.add(ambient);

      const directional = new THREE.DirectionalLight(0xffffff, 0.8);
      directional.position.set(0.5, 1, 0.3).normalize();
      scene.add(directional);

      const fill = new THREE.DirectionalLight(0x8899bb, 0.3);
      fill.position.set(-0.3, 0.5, -0.5).normalize();
      scene.add(fill);

      // Material
      material = createModelMaterial({ color });

      // Geometry
      const geometry = getModelGeometry(modelType);

      // InstancedMesh
      instancedMesh = new THREE.InstancedMesh(geometry, material, maxInstances);
      instancedMesh.count = 0;
      instancedMesh.frustumCulled = false;
      instancedMesh.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(maxInstances * 3), 3
      );
      scene.add(instancedMesh);

      // Renderer — reuse MapLibre's GL context
      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl as unknown as WebGL2RenderingContext,
        antialias: true,
      });
      renderer.autoClear = false;
    },

    // ─── render: Called every frame by MapLibre ───
    // MapLibre v4+ passes CustomRenderMethodInput instead of raw (gl, matrix)
    render(_gl: WebGLRenderingContext, options: CustomRenderMethodInput) {
      if (!instancedMesh || currentEntities.length === 0) return;

      // Extract projection matrix from MapLibre v4+ render options
      const matrix = options.defaultProjectionData.mainMatrix;

      // Update camera from MapLibre's projection matrix
      const m = new THREE.Matrix4().fromArray(matrix);
      camera.projectionMatrix = m;
      camera.projectionMatrixInverse.copy(m).invert();

      // Get map center for scale reference
      const zoom = map.getZoom();
      // Model scale: larger at low zoom, smaller when zoomed in
      // At zoom 2 (world view): scale ~0.00008
      // At zoom 10 (city view): scale ~0.000003
      const baseScale = config.modelScale || (1 / Math.pow(2, zoom)) * 0.01;

      // Update instance transforms
      const count = Math.min(currentEntities.length, maxInstances);
      instancedMesh.count = count;

      for (let i = 0; i < count; i++) {
        const entity = currentEntities[i];
        const lat = entity.animLat ?? entity.lat;
        const lng = entity.animLng ?? entity.lng;

        // Project lat/lng to Mercator
        const merc = lngLatToMercator(lng, lat);

        // MapLibre's matrix expects coordinates in the range [0, 1]
        // The model matrix (from the projection matrix) handles the transform
        dummy.position.set(merc.x, merc.y, entity.altitude ? entity.altitude * 0.000001 : 0);

        // Heading rotation (around Z axis in Mercator space — up is -Y)
        if (orientToHeading && entity.heading != null) {
          dummy.rotation.set(0, 0, -THREE.MathUtils.degToRad(entity.heading));
        } else {
          dummy.rotation.set(0, 0, 0);
        }

        dummy.scale.setScalar(baseScale);
        dummy.updateMatrix();
        instancedMesh.setMatrixAt(i, dummy.matrix);

        // Per-instance color
        if (entity.isSelected) {
          tempColor.set(selectedColor);
        } else if (entity.alertSeverity) {
          tempColor.set(alertColors[entity.alertSeverity]);
        } else {
          tempColor.set(color as any);
        }
        instancedMesh.setColorAt(i, tempColor);
      }

      instancedMesh.instanceMatrix.needsUpdate = true;
      if (instancedMesh.instanceColor) {
        (instancedMesh.instanceColor as THREE.InstancedBufferAttribute).needsUpdate = true;
      }

      // Render
      renderer.resetState();
      renderer.render(scene, camera);
    },

    // ─── updateEntities: Called by React component ───
    updateEntities(entities: TrackedEntity[]) {
      currentEntities = entities;
      if (map) map.triggerRepaint();
    },

    // ─── dispose: Cleanup ───
    dispose() {
      if (instancedMesh) {
        instancedMesh.geometry.dispose();
        (instancedMesh.material as THREE.Material).dispose();
        scene?.remove(instancedMesh);
      }
      renderer?.dispose();
    },

    // ─── onRemove: MapLibre callback ───
    onRemove() {
      this.dispose();
    },
  };

  return layer;
}

// ─────────────────────────────────────────────────────────────────────────
// REACT HOOK — useThreeJsObjectLayer
// ─────────────────────────────────────────────────────────────────────────
// 
// Usage inside ObjectTypeMapView:
//
//   const threeLayer = useThreeJsObjectLayer({
//     map: mapRef.current?.getMap(),
//     modelType: 'aircraft',
//     entities: animatedEntities,
//     color: objectTypeColor,
//     enabled: has3DConfig,
//   });
//
// The hook manages the layer lifecycle, adding/removing from the map,
// and updating entities on each render cycle.
// ─────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, useCallback } from 'react';

export function useThreeJsObjectLayer(opts: {
  map: MapLibreMap | null | undefined;
  modelType: ModelType | string;
  entities: TrackedEntity[];
  color: string;
  enabled?: boolean;
  maxInstances?: number;
  modelScale?: number;
  selectedId?: string | null;
}) {
  const {
    map, modelType, entities, color, enabled = true,
    maxInstances = 2000, modelScale, selectedId,
  } = opts;

  const layerRef = useRef<ReturnType<typeof createThreeMapLayer> | null>(null);
  const layerIdRef = useRef(`three-objects-${Date.now()}`);

  // Add/remove layer from map
  useEffect(() => {
    if (!map || !enabled) return;

    const resolvedType: ModelType = (
      Object.keys({
        marker: 1, truck: 1, aircraft: 1, vessel: 1, bird: 1, train: 1,
        drone: 1, person: 1, package: 1, vehicle: 1, storm: 1, whale: 1,
        helicopter: 1, motorcycle: 1, bicycle: 1,
      }).includes(modelType)
        ? modelType
        : classifyModelType(modelType)
    ) as ModelType;

    const layer = createThreeMapLayer(layerIdRef.current, {
      modelType: resolvedType,
      color,
      maxInstances,
      modelScale,
    });

    layerRef.current = layer;

    // Add layer to map (after basemap layers)
    try {
      map.addLayer(layer);
    } catch (err) {
      console.warn('[ThreeLayer] Failed to add layer:', err);
    }

    return () => {
      try {
        if (map.getLayer(layerIdRef.current)) {
          map.removeLayer(layerIdRef.current);
        }
      } catch {}
      layer.dispose();
      layerRef.current = null;
    };
  }, [map, enabled, modelType, color, maxInstances, modelScale]);

  // Update entities on each render
  useEffect(() => {
    if (!layerRef.current) return;

    const enriched: TrackedEntity[] = entities.map(e => ({
      ...e,
      isSelected: e.id === selectedId,
    }));

    layerRef.current.updateEntities(enriched);
  }, [entities, selectedId]);
}

// ─────────────────────────────────────────────────────────────────────────
// AUTO-DETECT 3D CAPABILITY
// ─────────────────────────────────────────────────────────────────────────

/**
 * Check if an object type has 3D config and return the model type.
 * Falls back to AI classification from the type name.
 */
export async function detect3DModelType(
  objectTypeId: string,
  objectTypeName: string,
  userId: string,
): Promise<{ modelType: ModelType; isConfigured: boolean }> {
  try {
    const res = await fetch(
      `/api/positions?userId=${userId}&resource=3d_config&objectTypeId=${objectTypeId}`
    );
    if (res.ok) {
      const { config } = await res.json();
      if (config?.model_type) {
        return { modelType: config.model_type as ModelType, isConfigured: true };
      }
    }
  } catch {}

  // Fallback: classify from name
  return { modelType: classifyModelType(objectTypeName), isConfigured: false };
}
