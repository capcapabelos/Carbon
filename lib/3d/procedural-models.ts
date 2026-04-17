// ═══════════════════════════════════════════════════════════════════════════
// lib/3d/procedural-models.ts — Procedural 3D Model Library v1.1
//
// High-quality procedural geometries for real-time object tracking.
// Each model is built by composing Three.js primitives (Box, Cylinder,
// Sphere, Cone, etc.) and merging them into a single BufferGeometry.
//
// v1.1 — Removed dependency on BufferGeometryUtils (not always available).
//         merge() now concatenates position/normal Float32Arrays directly.
//
// DESIGN PRINCIPLES:
//   1. Zero external assets — all geometry is code-generated
//   2. Only dependency: 'three' core (no examples/jsm imports)
//   3. Recognizable silhouettes — each type is instantly identifiable
//   4. InstancedMesh-ready — one geometry per type, 10,000+ instances
//   5. Correct normals — all models work with PBR lighting
//   6. Orientation: +Z forward, +Y up (heading = rotation around Y)
//   7. Scale: models fit in a ~2x2x2 bounding box (normalized)
//   8. Origin: center-bottom (Y=0 is ground plane)
//
// USAGE:
//   import { getModelGeometry, classifyModelType, MODEL_REGISTRY } from './procedural-models';
//   const geometry = getModelGeometry('aircraft');
//   const mesh = new THREE.InstancedMesh(geometry, material, count);
// ═══════════════════════════════════════════════════════════════════════════

import * as THREE from 'three';

// ─────────────────────────────────────────────────────────────────────────
// TYPES & REGISTRY
// ─────────────────────────────────────────────────────────────────────────

export type ModelType =
  | 'marker' | 'truck' | 'aircraft' | 'vessel' | 'bird' | 'train'
  | 'drone' | 'person' | 'package' | 'vehicle' | 'storm' | 'whale'
  | 'helicopter' | 'motorcycle' | 'bicycle';

export interface ModelRegistryEntry {
  type: ModelType;
  label: string;
  icon: string;
  keywords: string[];
  vertexCount: number;
  description: string;
}

export const MODEL_REGISTRY: Record<ModelType, ModelRegistryEntry> = {
  marker:      { type: 'marker',      label: 'Pin Marker',    icon: '📍', keywords: ['default', 'point', 'location', 'pin', 'waypoint', 'station', 'poi', 'landmark'], vertexCount: 200, description: 'Default map marker pin' },
  truck:       { type: 'truck',       label: 'Truck',         icon: '🚛', keywords: ['truck', 'lorry', 'cargo', 'freight', 'delivery truck', 'semi', 'trailer', 'hgv', 'pickup', 'van', 'camión', 'camion'], vertexCount: 400, description: 'Box truck with cab' },
  aircraft:    { type: 'aircraft',    label: 'Aircraft',      icon: '✈️', keywords: ['aircraft', 'airplane', 'plane', 'jet', 'airliner', 'flight', 'avion', 'avión', 'boeing', 'airbus', 'fighter'], vertexCount: 350, description: 'Fixed-wing aircraft' },
  vessel:      { type: 'vessel',      label: 'Ship/Vessel',   icon: '🚢', keywords: ['vessel', 'ship', 'boat', 'tanker', 'cargo ship', 'container ship', 'ferry', 'barge', 'buque', 'barco', 'yacht', 'naval', 'maritime', 'freighter', 'bulk carrier', 'cruise'], vertexCount: 450, description: 'Maritime vessel with hull and bridge' },
  bird:        { type: 'bird',        label: 'Bird',          icon: '🐦', keywords: ['bird', 'eagle', 'hawk', 'falcon', 'owl', 'stork', 'crane', 'goose', 'duck', 'pigeon', 'seagull', 'albatross', 'condor', 'vulture', 'parrot', 'sparrow', 'pájaro', 'ave', 'migration', 'flock', 'starling', 'swallow'], vertexCount: 300, description: 'Bird with spread wings' },
  train:       { type: 'train',       label: 'Train',         icon: '🚂', keywords: ['train', 'locomotive', 'railway', 'rail', 'metro', 'subway', 'tram', 'tren', 'wagon', 'rail car', 'freight train', 'bullet train'], vertexCount: 500, description: 'Locomotive with cars' },
  drone:       { type: 'drone',       label: 'Drone/UAV',     icon: '🤖', keywords: ['drone', 'uav', 'quadcopter', 'multirotor', 'dji', 'unmanned', 'aerial vehicle', 'dron', 'fpv', 'hexacopter'], vertexCount: 350, description: 'Quadcopter drone' },
  person:      { type: 'person',      label: 'Person',        icon: '🧑', keywords: ['person', 'human', 'people', 'worker', 'employee', 'courier', 'runner', 'hiker', 'persona', 'agent', 'pedestrian', 'walker', 'team member', 'staff'], vertexCount: 250, description: 'Human figure silhouette' },
  package:     { type: 'package',     label: 'Package',       icon: '📦', keywords: ['package', 'parcel', 'box', 'container', 'shipment', 'delivery', 'paquete', 'crate', 'pallet', 'cargo unit', 'asset', 'equipment'], vertexCount: 150, description: 'Delivery package box' },
  vehicle:     { type: 'vehicle',     label: 'Car/Vehicle',   icon: '🚗', keywords: ['car', 'vehicle', 'automobile', 'sedan', 'suv', 'taxi', 'coche', 'vehículo', 'auto', 'bus', 'minivan', 'ambulance', 'police car'], vertexCount: 400, description: 'Generic car/vehicle' },
  storm:       { type: 'storm',       label: 'Storm',         icon: '🌀', keywords: ['storm', 'hurricane', 'tornado', 'cyclone', 'typhoon', 'tormenta', 'huracán', 'weather', 'low pressure', 'tropical storm', 'atmospheric'], vertexCount: 400, description: 'Storm/hurricane vortex' },
  whale:       { type: 'whale',       label: 'Whale/Marine',  icon: '🐋', keywords: ['whale', 'dolphin', 'shark', 'marine mammal', 'ballena', 'delfín', 'tiburón', 'orca', 'humpback', 'blue whale', 'manatee', 'seal', 'sea turtle', 'marine animal'], vertexCount: 400, description: 'Whale/marine creature' },
  helicopter:  { type: 'helicopter',  label: 'Helicopter',    icon: '🚁', keywords: ['helicopter', 'chopper', 'heli', 'rotor', 'helicóptero', 'rotorcraft', 'medevac'], vertexCount: 400, description: 'Helicopter with rotor' },
  motorcycle:  { type: 'motorcycle',  label: 'Motorcycle',    icon: '🏍️', keywords: ['motorcycle', 'motorbike', 'moto', 'scooter', 'bike', 'motocicleta', 'vespa'], vertexCount: 350, description: 'Motorcycle' },
  bicycle:     { type: 'bicycle',     label: 'Bicycle',       icon: '🚲', keywords: ['bicycle', 'bike', 'cycling', 'bicicleta', 'e-bike', 'ebike', 'cycle'], vertexCount: 300, description: 'Bicycle' },
};

// ─────────────────────────────────────────────────────────────────────────
// GEOMETRY CACHE
// ─────────────────────────────────────────────────────────────────────────

const geometryCache = new Map<ModelType, THREE.BufferGeometry>();

export function getModelGeometry(type: ModelType): THREE.BufferGeometry {
  if (geometryCache.has(type)) return geometryCache.get(type)!;
  const builder = GEOMETRY_BUILDERS[type] || GEOMETRY_BUILDERS.marker;
  const geometry = builder();
  geometry.computeBoundingSphere();
  geometryCache.set(type, geometry);
  return geometry;
}

export function clearGeometryCache(): void {
  geometryCache.forEach(g => g.dispose());
  geometryCache.clear();
}

// ─────────────────────────────────────────────────────────────────────────
// HELPER UTILITIES — zero external deps beyond 'three' core
// ─────────────────────────────────────────────────────────────────────────

/** Apply transform to geometry in-place, return it */
function t(
  geo: THREE.BufferGeometry,
  opts?: { pos?: [number, number, number]; rot?: [number, number, number]; scale?: [number, number, number] }
): THREE.BufferGeometry {
  if (opts?.scale) geo.scale(opts.scale[0], opts.scale[1], opts.scale[2]);
  if (opts?.rot) {
    if (opts.rot[0]) geo.rotateX(opts.rot[0]);
    if (opts.rot[1]) geo.rotateY(opts.rot[1]);
    if (opts.rot[2]) geo.rotateZ(opts.rot[2]);
  }
  if (opts?.pos) geo.translate(opts.pos[0], opts.pos[1], opts.pos[2]);
  return geo;
}

/**
 * Merge multiple BufferGeometries into one by concatenating position + normal arrays.
 * NO dependency on three/examples/jsm — pure Float32Array concatenation.
 * Source geometries are disposed after merge.
 */
function merge(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];

  for (const geo of geometries) {
    // Ensure normals exist
    if (!geo.getAttribute('normal')) {
      geo.computeVertexNormals();
    }
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;

    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
    }
    geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

const PI = Math.PI;
const HP = PI / 2;

// ─────────────────────────────────────────────────────────────────────────
// GEOMETRY BUILDERS
// ─────────────────────────────────────────────────────────────────────────

const GEOMETRY_BUILDERS: Record<ModelType, () => THREE.BufferGeometry> = {

  // ═══ MARKER ═══
  marker: () => {
    const head = t(new THREE.SphereGeometry(0.35, 16, 12), { pos: [0, 1.4, 0] });
    const stalk = t(new THREE.ConeGeometry(0.22, 0.9, 8), { pos: [0, 0.7, 0] });
    const base = t(new THREE.CylinderGeometry(0.12, 0.16, 0.15, 8), { pos: [0, 0.18, 0] });
    return merge([head, stalk, base]);
  },

  // ═══ TRUCK ═══
  truck: () => {
    const cargo = t(new THREE.BoxGeometry(0.9, 0.7, 1.2), { pos: [0, 0.55, -0.15] });
    const cab = t(new THREE.BoxGeometry(0.85, 0.55, 0.5), { pos: [0, 0.48, 0.7] });
    const windshield = t(new THREE.BoxGeometry(0.78, 0.12, 0.15), { rot: [0.35, 0, 0], pos: [0, 0.82, 0.62] });
    const chassis = t(new THREE.BoxGeometry(0.7, 0.12, 1.9), { pos: [0, 0.12, 0.15] });
    const wg = () => new THREE.CylinderGeometry(0.15, 0.15, 0.1, 12);
    const wfl = t(wg(), { rot: [0, 0, HP], pos: [-0.45, 0.15, 0.6] });
    const wfr = t(wg(), { rot: [0, 0, HP], pos: [0.45, 0.15, 0.6] });
    const wrl = t(wg(), { rot: [0, 0, HP], pos: [-0.45, 0.15, -0.45] });
    const wrr = t(wg(), { rot: [0, 0, HP], pos: [0.45, 0.15, -0.45] });
    const exhaust = t(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6), { pos: [-0.4, 0.8, -0.7] });
    return merge([cargo, cab, windshield, chassis, wfl, wfr, wrl, wrr, exhaust]);
  },

  // ═══ AIRCRAFT ═══
  aircraft: () => {
    const fuselage = t(new THREE.CylinderGeometry(0.15, 0.12, 1.8, 12), { rot: [HP, 0, 0], pos: [0, 0.3, 0] });
    const nose = t(new THREE.ConeGeometry(0.15, 0.35, 12), { rot: [-HP, 0, 0], pos: [0, 0.3, 1.05] });
    const wingL = t(new THREE.BoxGeometry(1.3, 0.03, 0.35), { rot: [0, 0, -0.04], pos: [-0.65, 0.28, -0.05] });
    const wingR = t(new THREE.BoxGeometry(1.3, 0.03, 0.35), { rot: [0, 0, 0.04], pos: [0.65, 0.28, -0.05] });
    const tipL = t(new THREE.BoxGeometry(0.03, 0.12, 0.12), { pos: [-1.3, 0.34, -0.05] });
    const tipR = t(new THREE.BoxGeometry(0.03, 0.12, 0.12), { pos: [1.3, 0.34, -0.05] });
    const hStabL = t(new THREE.BoxGeometry(0.5, 0.02, 0.18), { pos: [-0.25, 0.35, -0.82] });
    const hStabR = t(new THREE.BoxGeometry(0.5, 0.02, 0.18), { pos: [0.25, 0.35, -0.82] });
    const vStab = t(new THREE.BoxGeometry(0.03, 0.35, 0.25), { pos: [0, 0.52, -0.78] });
    const eg = () => new THREE.CylinderGeometry(0.06, 0.08, 0.25, 8);
    const engL = t(eg(), { rot: [HP, 0, 0], pos: [-0.4, 0.18, 0.05] });
    const engR = t(eg(), { rot: [HP, 0, 0], pos: [0.4, 0.18, 0.05] });
    return merge([fuselage, nose, wingL, wingR, tipL, tipR, hStabL, hStabR, vStab, engL, engR]);
  },

  // ═══ VESSEL ═══
  vessel: () => {
    const hull = t(new THREE.BoxGeometry(0.7, 0.35, 1.8), { pos: [0, 0.18, 0] });
    const bow = t(new THREE.ConeGeometry(0.35, 0.45, 4), { rot: [HP, PI / 4, 0], pos: [0, 0.18, 1.05] });
    const deck = t(new THREE.BoxGeometry(0.65, 0.04, 1.6), { pos: [0, 0.38, -0.05] });
    const bridge = t(new THREE.BoxGeometry(0.5, 0.3, 0.35), { pos: [0, 0.55, -0.5] });
    const windows = t(new THREE.BoxGeometry(0.52, 0.08, 0.02), { pos: [0, 0.62, -0.32] });
    const roof = t(new THREE.BoxGeometry(0.54, 0.03, 0.38), { pos: [0, 0.72, -0.5] });
    const mast = t(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), { pos: [0, 0.92, -0.5] });
    const funnel = t(new THREE.CylinderGeometry(0.06, 0.08, 0.2, 8), { pos: [0.12, 0.8, -0.6] });
    const c1 = t(new THREE.BoxGeometry(0.25, 0.15, 0.3), { pos: [-0.15, 0.45, 0.2] });
    const c2 = t(new THREE.BoxGeometry(0.25, 0.15, 0.3), { pos: [0.15, 0.45, 0.2] });
    const c3 = t(new THREE.BoxGeometry(0.25, 0.15, 0.3), { pos: [0, 0.45, 0.55] });
    return merge([hull, bow, deck, bridge, windows, roof, mast, funnel, c1, c2, c3]);
  },

  // ═══ BIRD ═══
  bird: () => {
    const body = t(new THREE.SphereGeometry(0.2, 12, 8), { scale: [1, 0.7, 1.8], pos: [0, 0.5, 0] });
    const head = t(new THREE.SphereGeometry(0.12, 10, 8), { pos: [0, 0.58, 0.4] });
    const beak = t(new THREE.ConeGeometry(0.04, 0.15, 6), { rot: [HP, 0, 0], pos: [0, 0.56, 0.55] });
    const wingL = t(new THREE.BoxGeometry(1.1, 0.02, 0.3), { rot: [0, 0, 0.12], pos: [-0.6, 0.55, -0.05] });
    const wingR = t(new THREE.BoxGeometry(1.1, 0.02, 0.3), { rot: [0, 0, -0.12], pos: [0.6, 0.55, -0.05] });
    const tipL = t(new THREE.BoxGeometry(0.25, 0.015, 0.18), { rot: [0, 0, 0.2], pos: [-1.2, 0.62, -0.05] });
    const tipR = t(new THREE.BoxGeometry(0.25, 0.015, 0.18), { rot: [0, 0, -0.2], pos: [1.2, 0.62, -0.05] });
    const tail = t(new THREE.BoxGeometry(0.35, 0.015, 0.25), { pos: [0, 0.48, -0.45] });
    return merge([body, head, beak, wingL, wingR, tipL, tipR, tail]);
  },

  // ═══ TRAIN ═══
  train: () => {
    const boiler = t(new THREE.CylinderGeometry(0.28, 0.28, 1.1, 14), { rot: [HP, 0, 0], pos: [0, 0.42, 0.2] });
    const cab = t(new THREE.BoxGeometry(0.65, 0.5, 0.4), { pos: [0, 0.5, -0.45] });
    const cabRoof = t(new THREE.BoxGeometry(0.72, 0.04, 0.48), { pos: [0, 0.78, -0.45] });
    const chimney = t(new THREE.CylinderGeometry(0.06, 0.09, 0.25, 8), { pos: [0, 0.82, 0.5] });
    const smokebox = t(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 14), { rot: [HP, 0, 0], pos: [0, 0.42, 0.76] });
    const cowcatcher = t(new THREE.BoxGeometry(0.55, 0.08, 0.2), { rot: [-0.2, 0, 0], pos: [0, 0.15, 0.85] });
    const chassis = t(new THREE.BoxGeometry(0.6, 0.1, 1.6), { pos: [0, 0.1, 0.05] });
    const wg = () => new THREE.CylinderGeometry(0.12, 0.12, 0.06, 10);
    const w1l = t(wg(), { rot: [0, 0, HP], pos: [-0.33, 0.12, 0.5] });
    const w1r = t(wg(), { rot: [0, 0, HP], pos: [0.33, 0.12, 0.5] });
    const w2l = t(wg(), { rot: [0, 0, HP], pos: [-0.33, 0.12, 0.1] });
    const w2r = t(wg(), { rot: [0, 0, HP], pos: [0.33, 0.12, 0.1] });
    const w3l = t(wg(), { rot: [0, 0, HP], pos: [-0.33, 0.12, -0.35] });
    const w3r = t(wg(), { rot: [0, 0, HP], pos: [0.33, 0.12, -0.35] });
    return merge([boiler, cab, cabRoof, chimney, smokebox, cowcatcher, chassis, w1l, w1r, w2l, w2r, w3l, w3r]);
  },

  // ═══ DRONE ═══
  drone: () => {
    const body = t(new THREE.BoxGeometry(0.35, 0.12, 0.35), { pos: [0, 0.4, 0] });
    const bodyTop = t(new THREE.CylinderGeometry(0.16, 0.18, 0.06, 12), { pos: [0, 0.47, 0] });
    const arm1 = t(new THREE.BoxGeometry(0.08, 0.05, 0.55), { rot: [0, PI / 4, 0], pos: [0, 0.38, 0] });
    const arm2 = t(new THREE.BoxGeometry(0.08, 0.05, 0.55), { rot: [0, -PI / 4, 0], pos: [0, 0.38, 0] });
    const mg = () => new THREE.CylinderGeometry(0.06, 0.06, 0.06, 8);
    const m1 = t(mg(), { pos: [-0.35, 0.42, 0.35] }); const m2 = t(mg(), { pos: [0.35, 0.42, 0.35] });
    const m3 = t(mg(), { pos: [-0.35, 0.42, -0.35] }); const m4 = t(mg(), { pos: [0.35, 0.42, -0.35] });
    const rg = () => new THREE.CylinderGeometry(0.18, 0.18, 0.01, 12);
    const r1 = t(rg(), { pos: [-0.35, 0.47, 0.35] }); const r2 = t(rg(), { pos: [0.35, 0.47, 0.35] });
    const r3 = t(rg(), { pos: [-0.35, 0.47, -0.35] }); const r4 = t(rg(), { pos: [0.35, 0.47, -0.35] });
    const lg = () => new THREE.CylinderGeometry(0.015, 0.015, 0.18, 4);
    const l1 = t(lg(), { pos: [-0.15, 0.25, 0.15] }); const l2 = t(lg(), { pos: [0.15, 0.25, 0.15] });
    const l3 = t(lg(), { pos: [-0.15, 0.25, -0.15] }); const l4 = t(lg(), { pos: [0.15, 0.25, -0.15] });
    const cam = t(new THREE.SphereGeometry(0.04, 8, 6), { pos: [0, 0.3, 0.1] });
    return merge([body, bodyTop, arm1, arm2, m1, m2, m3, m4, r1, r2, r3, r4, l1, l2, l3, l4, cam]);
  },

  // ═══ PERSON ═══
  person: () => {
    const head = t(new THREE.SphereGeometry(0.14, 12, 10), { pos: [0, 1.55, 0] });
    const neck = t(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), { pos: [0, 1.38, 0] });
    const torso = t(new THREE.BoxGeometry(0.4, 0.5, 0.22), { pos: [0, 1.05, 0] });
    const shoulders = t(new THREE.CylinderGeometry(0.22, 0.2, 0.08, 10), { pos: [0, 1.32, 0] });
    const armL = t(new THREE.CylinderGeometry(0.05, 0.04, 0.5, 8), { rot: [0, 0, 0.15], pos: [-0.28, 0.98, 0] });
    const armR = t(new THREE.CylinderGeometry(0.05, 0.04, 0.5, 8), { rot: [0, 0, -0.15], pos: [0.28, 0.98, 0] });
    const hips = t(new THREE.BoxGeometry(0.35, 0.12, 0.2), { pos: [0, 0.74, 0] });
    const legL = t(new THREE.CylinderGeometry(0.06, 0.05, 0.6, 8), { pos: [-0.1, 0.38, 0] });
    const legR = t(new THREE.CylinderGeometry(0.06, 0.05, 0.6, 8), { pos: [0.1, 0.38, 0] });
    const footL = t(new THREE.BoxGeometry(0.1, 0.06, 0.18), { pos: [-0.1, 0.05, 0.03] });
    const footR = t(new THREE.BoxGeometry(0.1, 0.06, 0.18), { pos: [0.1, 0.05, 0.03] });
    return merge([head, neck, torso, shoulders, armL, armR, hips, legL, legR, footL, footR]);
  },

  // ═══ PACKAGE ═══
  package: () => {
    const box = t(new THREE.BoxGeometry(0.7, 0.5, 0.6), { pos: [0, 0.25, 0] });
    const tape = t(new THREE.BoxGeometry(0.1, 0.015, 0.62), { pos: [0, 0.51, 0] });
    const tape2 = t(new THREE.BoxGeometry(0.72, 0.015, 0.1), { pos: [0, 0.51, 0] });
    const label = t(new THREE.BoxGeometry(0.25, 0.18, 0.01), { pos: [0.1, 0.32, 0.31] });
    return merge([box, tape, tape2, label]);
  },

  // ═══ VEHICLE ═══
  vehicle: () => {
    const body = t(new THREE.BoxGeometry(0.7, 0.22, 1.4), { pos: [0, 0.22, 0] });
    const cabin = t(new THREE.BoxGeometry(0.6, 0.25, 0.7), { pos: [0, 0.46, -0.05] });
    const windshield = t(new THREE.BoxGeometry(0.55, 0.2, 0.04), { rot: [0.45, 0, 0], pos: [0, 0.5, 0.32] });
    const rearWindow = t(new THREE.BoxGeometry(0.55, 0.18, 0.04), { rot: [-0.35, 0, 0], pos: [0, 0.5, -0.38] });
    const hood = t(new THREE.BoxGeometry(0.65, 0.04, 0.35), { rot: [-0.05, 0, 0], pos: [0, 0.34, 0.52] });
    const trunk = t(new THREE.BoxGeometry(0.65, 0.04, 0.25), { pos: [0, 0.34, -0.55] });
    const wg = () => new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12);
    const wfl = t(wg(), { rot: [0, 0, HP], pos: [-0.38, 0.12, 0.4] });
    const wfr = t(wg(), { rot: [0, 0, HP], pos: [0.38, 0.12, 0.4] });
    const wrl = t(wg(), { rot: [0, 0, HP], pos: [-0.38, 0.12, -0.4] });
    const wrr = t(wg(), { rot: [0, 0, HP], pos: [0.38, 0.12, -0.4] });
    const hlL = t(new THREE.SphereGeometry(0.04, 6, 6), { pos: [-0.25, 0.25, 0.71] });
    const hlR = t(new THREE.SphereGeometry(0.04, 6, 6), { pos: [0.25, 0.25, 0.71] });
    return merge([body, cabin, windshield, rearWindow, hood, trunk, wfl, wfr, wrl, wrr, hlL, hlR]);
  },

  // ═══ STORM ═══
  storm: () => {
    const layers: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      layers.push(t(new THREE.CylinderGeometry(0.8 - i * 0.08, 0.85 - i * 0.08, 0.06, 20), { rot: [0, i * 0.4, 0], pos: [0, 0.3 + i * 0.12, 0] }));
    }
    const eye = t(new THREE.CylinderGeometry(0.08, 0.08, 0.7, 10), { pos: [0, 0.55, 0] });
    const sg = () => new THREE.BoxGeometry(0.08, 0.04, 0.6);
    const s1 = t(sg(), { pos: [0, 0.5, 0.5] });
    const s2 = t(sg(), { rot: [0, PI * 2 / 3, 0], pos: [0, 0.5, 0.5] });
    const s3 = t(sg(), { rot: [0, PI * 4 / 3, 0], pos: [0, 0.5, 0.5] });
    return merge([...layers, eye, s1, s2, s3]);
  },

  // ═══ WHALE ═══
  whale: () => {
    const body = t(new THREE.SphereGeometry(0.3, 14, 10), { scale: [1, 0.65, 2.5], pos: [0, 0.4, 0] });
    const head = t(new THREE.SphereGeometry(0.22, 12, 10), { scale: [1, 0.8, 1.2], pos: [0, 0.42, 0.65] });
    const jaw = t(new THREE.SphereGeometry(0.18, 10, 8), { scale: [0.9, 0.4, 1.1], pos: [0, 0.3, 0.6] });
    const dorsal = t(new THREE.ConeGeometry(0.08, 0.2, 6), { rot: [0.2, 0, 0], pos: [0, 0.62, -0.15] });
    const finL = t(new THREE.BoxGeometry(0.45, 0.02, 0.2), { rot: [0, 0.2, -0.3], pos: [-0.3, 0.3, 0.15] });
    const finR = t(new THREE.BoxGeometry(0.45, 0.02, 0.2), { rot: [0, -0.2, 0.3], pos: [0.3, 0.3, 0.15] });
    const tailStock = t(new THREE.CylinderGeometry(0.06, 0.15, 0.4, 8), { rot: [HP, 0, 0], pos: [0, 0.38, -0.85] });
    const flukeL = t(new THREE.BoxGeometry(0.35, 0.02, 0.18), { rot: [0, 0.15, 0], pos: [-0.18, 0.38, -1.1] });
    const flukeR = t(new THREE.BoxGeometry(0.35, 0.02, 0.18), { rot: [0, -0.15, 0], pos: [0.18, 0.38, -1.1] });
    return merge([body, head, jaw, dorsal, finL, finR, tailStock, flukeL, flukeR]);
  },

  // ═══ HELICOPTER ═══
  helicopter: () => {
    const body = t(new THREE.SphereGeometry(0.25, 12, 10), { scale: [1, 0.7, 1.6], pos: [0, 0.45, 0.1] });
    const cockpit = t(new THREE.SphereGeometry(0.18, 10, 8), { scale: [1, 0.8, 1], pos: [0, 0.45, 0.4] });
    const tailBoom = t(new THREE.CylinderGeometry(0.04, 0.08, 0.8, 8), { rot: [HP, 0, 0], pos: [0, 0.48, -0.65] });
    const tailFin = t(new THREE.BoxGeometry(0.03, 0.2, 0.15), { pos: [0, 0.58, -1.0] });
    const tailRotor = t(new THREE.CylinderGeometry(0.1, 0.1, 0.015, 10), { rot: [0, 0, HP], pos: [0.02, 0.55, -1.05] });
    const mast = t(new THREE.CylinderGeometry(0.03, 0.03, 0.15, 6), { pos: [0, 0.68, 0.1] });
    const blade1 = t(new THREE.BoxGeometry(1.4, 0.01, 0.08), { pos: [0, 0.76, 0.1] });
    const blade2 = t(new THREE.BoxGeometry(0.08, 0.01, 1.4), { pos: [0, 0.76, 0.1] });
    const sg = () => new THREE.CylinderGeometry(0.015, 0.015, 0.8, 6);
    const skidL = t(sg(), { rot: [HP, 0, 0], pos: [-0.2, 0.08, 0.05] });
    const skidR = t(sg(), { rot: [HP, 0, 0], pos: [0.2, 0.08, 0.05] });
    const supG = () => new THREE.CylinderGeometry(0.012, 0.012, 0.25, 4);
    const s1 = t(supG(), { pos: [-0.2, 0.22, 0.2] }); const s2 = t(supG(), { pos: [0.2, 0.22, 0.2] });
    const s3 = t(supG(), { pos: [-0.2, 0.22, -0.15] }); const s4 = t(supG(), { pos: [0.2, 0.22, -0.15] });
    return merge([body, cockpit, tailBoom, tailFin, tailRotor, mast, blade1, blade2, skidL, skidR, s1, s2, s3, s4]);
  },

  // ═══ MOTORCYCLE ═══
  motorcycle: () => {
    const frame = t(new THREE.BoxGeometry(0.08, 0.15, 0.7), { rot: [0.15, 0, 0], pos: [0, 0.4, 0.05] });
    const engine = t(new THREE.BoxGeometry(0.2, 0.18, 0.25), { pos: [0, 0.28, 0.1] });
    const tank = t(new THREE.SphereGeometry(0.1, 10, 8), { scale: [0.8, 0.6, 1.5], pos: [0, 0.48, 0.12] });
    const seat = t(new THREE.BoxGeometry(0.14, 0.06, 0.3), { pos: [0, 0.45, -0.2] });
    const fWheel = t(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 14), { rot: [0, 0, HP], pos: [0, 0.17, 0.5] });
    const rWheel = t(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 14), { rot: [0, 0, HP], pos: [0, 0.17, -0.35] });
    const forkL = t(new THREE.CylinderGeometry(0.015, 0.015, 0.4, 4), { rot: [0.3, 0, 0], pos: [-0.06, 0.37, 0.42] });
    const forkR = t(new THREE.CylinderGeometry(0.015, 0.015, 0.4, 4), { rot: [0.3, 0, 0], pos: [0.06, 0.37, 0.42] });
    const bars = t(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 6), { rot: [0, 0, HP], pos: [0, 0.58, 0.35] });
    const exhaust = t(new THREE.CylinderGeometry(0.02, 0.025, 0.5, 6), { rot: [HP, 0, 0], pos: [0.12, 0.2, -0.08] });
    return merge([frame, engine, tank, seat, fWheel, rWheel, forkL, forkR, bars, exhaust]);
  },

  // ═══ BICYCLE ═══
  bicycle: () => {
    const topTube = t(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), { rot: [0, 0, -0.1], pos: [0, 0.52, 0.05] });
    const downTube = t(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), { rot: [0.6, 0, 0], pos: [0, 0.38, 0.2] });
    const seatTube = t(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 4), { pos: [0, 0.42, -0.18] });
    const seatStay = t(new THREE.CylinderGeometry(0.01, 0.01, 0.45, 4), { rot: [0.55, 0, 0], pos: [0, 0.35, -0.28] });
    const fWheel = t(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 18), { rot: [0, 0, HP], pos: [0, 0.2, 0.45] });
    const rWheel = t(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 18), { rot: [0, 0, HP], pos: [0, 0.2, -0.4] });
    const fork = t(new THREE.CylinderGeometry(0.01, 0.01, 0.35, 4), { rot: [0.15, 0, 0], pos: [0, 0.38, 0.42] });
    const bars = t(new THREE.CylinderGeometry(0.008, 0.008, 0.22, 6), { rot: [0, 0, HP], pos: [0, 0.58, 0.4] });
    const seat = t(new THREE.BoxGeometry(0.08, 0.03, 0.14), { pos: [0, 0.62, -0.18] });
    const seatPost = t(new THREE.CylinderGeometry(0.008, 0.008, 0.12, 4), { pos: [0, 0.57, -0.18] });
    const crank = t(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 10), { pos: [0, 0.22, 0.05] });
    return merge([topTube, downTube, seatTube, seatStay, fWheel, rWheel, fork, bars, seat, seatPost, crank]);
  },
};

// ─────────────────────────────────────────────────────────────────────────
// AI AUTO-CLASSIFICATION
// ─────────────────────────────────────────────────────────────────────────

export function classifyModelType(objectTypeName: string): ModelType {
  const input = objectTypeName.toLowerCase().trim();
  let bestType: ModelType = 'marker';
  let bestScore = 0;

  for (const [type, entry] of Object.entries(MODEL_REGISTRY)) {
    let score = 0;
    for (const keyword of entry.keywords) {
      const kw = keyword.toLowerCase();
      if (input.includes(kw)) { score += kw.length * 3; }
      const kwWords = kw.split(' ');
      const inputWords = input.split(/[\s_\-]+/);
      let wordMatches = 0;
      for (const w of kwWords) {
        if (inputWords.some(iw => iw === w || iw.startsWith(w) || w.startsWith(iw))) wordMatches++;
      }
      if (wordMatches > 0) score += wordMatches * 2;
    }
    if (score > bestScore) { bestScore = score; bestType = type as ModelType; }
  }
  return bestType;
}

export function getModelTypes(): ModelRegistryEntry[] { return Object.values(MODEL_REGISTRY); }
export function getModelInfo(type: ModelType): ModelRegistryEntry { return MODEL_REGISTRY[type] || MODEL_REGISTRY.marker; }

// ─────────────────────────────────────────────────────────────────────────
// MATERIAL FACTORY
// ─────────────────────────────────────────────────────────────────────────

export function createModelMaterial(opts?: {
  color?: string | number; opacity?: number; wireframe?: boolean;
  emissive?: string | number; emissiveIntensity?: number;
}): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    color: opts?.color ?? 0xffffff,
    transparent: opts?.opacity != null && opts.opacity < 1,
    opacity: opts?.opacity ?? 1,
    wireframe: opts?.wireframe ?? false,
    emissive: opts?.emissive ? new THREE.Color(opts.emissive) : undefined,
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
  });
}

export function createAlertMaterial(severity: 'info' | 'warning' | 'critical'): THREE.MeshLambertMaterial {
  const colors = { info: 0x3b82f6, warning: 0xf59e0b, critical: 0xef4444 };
  return new THREE.MeshLambertMaterial({
    color: colors[severity],
    emissive: new THREE.Color(colors[severity]),
    emissiveIntensity: 0.4,
  });
}
