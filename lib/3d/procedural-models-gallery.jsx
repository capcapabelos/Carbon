import { useState, useEffect, useRef, useCallback } from "react";
import * as THREE from "three";

// ═══════════════════════════════════════════════════════════════════
// PROCEDURAL MODELS — Inlined for artifact (same logic as lib file)
// ═══════════════════════════════════════════════════════════════════

const PI = Math.PI;
const HP = PI / 2;

function g(geo, opts) {
  if (opts?.scale) geo.scale(opts.scale[0], opts.scale[1], opts.scale[2]);
  if (opts?.rot) {
    if (opts.rot[0]) geo.rotateX(opts.rot[0]);
    if (opts.rot[1]) geo.rotateY(opts.rot[1]);
    if (opts.rot[2]) geo.rotateZ(opts.rot[2]);
  }
  if (opts?.pos) geo.translate(opts.pos[0], opts.pos[1], opts.pos[2]);
  return geo;
}

function mergeGeos(geometries) {
  const positions = [], normals = [];
  for (const geo of geometries) {
    const posAttr = geo.getAttribute("position");
    geo.computeVertexNormals();
    const normAttr = geo.getAttribute("normal");
    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
    }
    geo.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

const MODELS = {
  marker: () => {
    const head = g(new THREE.SphereGeometry(0.35, 16, 12), { pos: [0, 1.4, 0] });
    const stalk = g(new THREE.ConeGeometry(0.22, 0.9, 8), { pos: [0, 0.7, 0] });
    const base = g(new THREE.CylinderGeometry(0.12, 0.16, 0.15, 8), { pos: [0, 0.18, 0] });
    return mergeGeos([head, stalk, base]);
  },
  truck: () => {
    const cargo = g(new THREE.BoxGeometry(0.9, 0.7, 1.2), { pos: [0, 0.55, -0.15] });
    const cab = g(new THREE.BoxGeometry(0.85, 0.55, 0.5), { pos: [0, 0.48, 0.7] });
    const ws = g(new THREE.BoxGeometry(0.78, 0.12, 0.15), { rot: [0.35, 0, 0], pos: [0, 0.82, 0.62] });
    const ch = g(new THREE.BoxGeometry(0.7, 0.12, 1.9), { pos: [0, 0.12, 0.15] });
    const wg = () => new THREE.CylinderGeometry(0.15, 0.15, 0.1, 12);
    const w1 = g(wg(), { rot: [0, 0, HP], pos: [-0.45, 0.15, 0.6] });
    const w2 = g(wg(), { rot: [0, 0, HP], pos: [0.45, 0.15, 0.6] });
    const w3 = g(wg(), { rot: [0, 0, HP], pos: [-0.45, 0.15, -0.45] });
    const w4 = g(wg(), { rot: [0, 0, HP], pos: [0.45, 0.15, -0.45] });
    const ex = g(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6), { pos: [-0.4, 0.8, -0.7] });
    return mergeGeos([cargo, cab, ws, ch, w1, w2, w3, w4, ex]);
  },
  aircraft: () => {
    const f = g(new THREE.CylinderGeometry(0.15, 0.12, 1.8, 12), { rot: [HP, 0, 0], pos: [0, 0.3, 0] });
    const n = g(new THREE.ConeGeometry(0.15, 0.35, 12), { rot: [-HP, 0, 0], pos: [0, 0.3, 1.05] });
    const wL = g(new THREE.BoxGeometry(1.3, 0.03, 0.35), { rot: [0, 0, -0.04], pos: [-0.65, 0.28, -0.05] });
    const wR = g(new THREE.BoxGeometry(1.3, 0.03, 0.35), { rot: [0, 0, 0.04], pos: [0.65, 0.28, -0.05] });
    const tL = g(new THREE.BoxGeometry(0.03, 0.12, 0.12), { pos: [-1.3, 0.34, -0.05] });
    const tR = g(new THREE.BoxGeometry(0.03, 0.12, 0.12), { pos: [1.3, 0.34, -0.05] });
    const hL = g(new THREE.BoxGeometry(0.5, 0.02, 0.18), { pos: [-0.25, 0.35, -0.82] });
    const hR = g(new THREE.BoxGeometry(0.5, 0.02, 0.18), { pos: [0.25, 0.35, -0.82] });
    const vs = g(new THREE.BoxGeometry(0.03, 0.35, 0.25), { pos: [0, 0.52, -0.78] });
    const eg = () => new THREE.CylinderGeometry(0.06, 0.08, 0.25, 8);
    const eL = g(eg(), { rot: [HP, 0, 0], pos: [-0.4, 0.18, 0.05] });
    const eR = g(eg(), { rot: [HP, 0, 0], pos: [0.4, 0.18, 0.05] });
    return mergeGeos([f, n, wL, wR, tL, tR, hL, hR, vs, eL, eR]);
  },
  vessel: () => {
    const hull = g(new THREE.BoxGeometry(0.7, 0.35, 1.8), { pos: [0, 0.18, 0] });
    const bow = g(new THREE.ConeGeometry(0.35, 0.45, 4), { rot: [HP, PI / 4, 0], pos: [0, 0.18, 1.05] });
    const deck = g(new THREE.BoxGeometry(0.65, 0.04, 1.6), { pos: [0, 0.38, -0.05] });
    const br = g(new THREE.BoxGeometry(0.5, 0.3, 0.35), { pos: [0, 0.55, -0.5] });
    const win = g(new THREE.BoxGeometry(0.52, 0.08, 0.02), { pos: [0, 0.62, -0.32] });
    const rf = g(new THREE.BoxGeometry(0.54, 0.03, 0.38), { pos: [0, 0.72, -0.5] });
    const ma = g(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), { pos: [0, 0.92, -0.5] });
    const fn = g(new THREE.CylinderGeometry(0.06, 0.08, 0.2, 8), { pos: [0.12, 0.8, -0.6] });
    const c1 = g(new THREE.BoxGeometry(0.25, 0.15, 0.3), { pos: [-0.15, 0.45, 0.2] });
    const c2 = g(new THREE.BoxGeometry(0.25, 0.15, 0.3), { pos: [0.15, 0.45, 0.2] });
    const c3 = g(new THREE.BoxGeometry(0.25, 0.15, 0.3), { pos: [0, 0.45, 0.55] });
    return mergeGeos([hull, bow, deck, br, win, rf, ma, fn, c1, c2, c3]);
  },
  bird: () => {
    const body = g(new THREE.SphereGeometry(0.2, 12, 8), { scale: [1, 0.7, 1.8], pos: [0, 0.5, 0] });
    const head = g(new THREE.SphereGeometry(0.12, 10, 8), { pos: [0, 0.58, 0.4] });
    const bk = g(new THREE.ConeGeometry(0.04, 0.15, 6), { rot: [HP, 0, 0], pos: [0, 0.56, 0.55] });
    const wL = g(new THREE.BoxGeometry(1.1, 0.02, 0.3), { rot: [0, 0, 0.12], pos: [-0.6, 0.55, -0.05] });
    const wR = g(new THREE.BoxGeometry(1.1, 0.02, 0.3), { rot: [0, 0, -0.12], pos: [0.6, 0.55, -0.05] });
    const tL = g(new THREE.BoxGeometry(0.25, 0.015, 0.18), { rot: [0, 0, 0.2], pos: [-1.2, 0.62, -0.05] });
    const tR = g(new THREE.BoxGeometry(0.25, 0.015, 0.18), { rot: [0, 0, -0.2], pos: [1.2, 0.62, -0.05] });
    const tail = g(new THREE.BoxGeometry(0.35, 0.015, 0.25), { pos: [0, 0.48, -0.45] });
    return mergeGeos([body, head, bk, wL, wR, tL, tR, tail]);
  },
  train: () => {
    const bo = g(new THREE.CylinderGeometry(0.28, 0.28, 1.1, 14), { rot: [HP, 0, 0], pos: [0, 0.42, 0.2] });
    const cab = g(new THREE.BoxGeometry(0.65, 0.5, 0.4), { pos: [0, 0.5, -0.45] });
    const cr = g(new THREE.BoxGeometry(0.72, 0.04, 0.48), { pos: [0, 0.78, -0.45] });
    const ch = g(new THREE.CylinderGeometry(0.06, 0.09, 0.25, 8), { pos: [0, 0.82, 0.5] });
    const sm = g(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 14), { rot: [HP, 0, 0], pos: [0, 0.42, 0.76] });
    const cw = g(new THREE.BoxGeometry(0.55, 0.08, 0.2), { rot: [-0.2, 0, 0], pos: [0, 0.15, 0.85] });
    const cs = g(new THREE.BoxGeometry(0.6, 0.1, 1.6), { pos: [0, 0.1, 0.05] });
    const wg = () => new THREE.CylinderGeometry(0.12, 0.12, 0.06, 10);
    return mergeGeos([bo, cab, cr, ch, sm, cw, cs, g(wg(),{rot:[0,0,HP],pos:[-0.33,0.12,0.5]}), g(wg(),{rot:[0,0,HP],pos:[0.33,0.12,0.5]}), g(wg(),{rot:[0,0,HP],pos:[-0.33,0.12,0.1]}), g(wg(),{rot:[0,0,HP],pos:[0.33,0.12,0.1]}), g(wg(),{rot:[0,0,HP],pos:[-0.33,0.12,-0.35]}), g(wg(),{rot:[0,0,HP],pos:[0.33,0.12,-0.35]})]);
  },
  drone: () => {
    const body = g(new THREE.BoxGeometry(0.35, 0.12, 0.35), { pos: [0, 0.4, 0] });
    const top = g(new THREE.CylinderGeometry(0.16, 0.18, 0.06, 12), { pos: [0, 0.47, 0] });
    const a1 = g(new THREE.BoxGeometry(0.08, 0.05, 0.55), { rot: [0, PI/4, 0], pos: [0, 0.38, 0] });
    const a2 = g(new THREE.BoxGeometry(0.08, 0.05, 0.55), { rot: [0, -PI/4, 0], pos: [0, 0.38, 0] });
    const mg = () => new THREE.CylinderGeometry(0.06, 0.06, 0.06, 8);
    const rg = () => new THREE.CylinderGeometry(0.18, 0.18, 0.01, 12);
    return mergeGeos([body, top, a1, a2, g(mg(),{pos:[-0.35,0.42,0.35]}), g(mg(),{pos:[0.35,0.42,0.35]}), g(mg(),{pos:[-0.35,0.42,-0.35]}), g(mg(),{pos:[0.35,0.42,-0.35]}), g(rg(),{pos:[-0.35,0.47,0.35]}), g(rg(),{pos:[0.35,0.47,0.35]}), g(rg(),{pos:[-0.35,0.47,-0.35]}), g(rg(),{pos:[0.35,0.47,-0.35]}), g(new THREE.SphereGeometry(0.04,8,6),{pos:[0,0.3,0.1]})]);
  },
  person: () => {
    const hd = g(new THREE.SphereGeometry(0.14, 12, 10), { pos: [0, 1.55, 0] });
    const nk = g(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), { pos: [0, 1.38, 0] });
    const to = g(new THREE.BoxGeometry(0.4, 0.5, 0.22), { pos: [0, 1.05, 0] });
    const sh = g(new THREE.CylinderGeometry(0.22, 0.2, 0.08, 10), { pos: [0, 1.32, 0] });
    const aL = g(new THREE.CylinderGeometry(0.05, 0.04, 0.5, 8), { rot: [0, 0, 0.15], pos: [-0.28, 0.98, 0] });
    const aR = g(new THREE.CylinderGeometry(0.05, 0.04, 0.5, 8), { rot: [0, 0, -0.15], pos: [0.28, 0.98, 0] });
    const hp = g(new THREE.BoxGeometry(0.35, 0.12, 0.2), { pos: [0, 0.74, 0] });
    const lL = g(new THREE.CylinderGeometry(0.06, 0.05, 0.6, 8), { pos: [-0.1, 0.38, 0] });
    const lR = g(new THREE.CylinderGeometry(0.06, 0.05, 0.6, 8), { pos: [0.1, 0.38, 0] });
    const fL = g(new THREE.BoxGeometry(0.1, 0.06, 0.18), { pos: [-0.1, 0.05, 0.03] });
    const fR = g(new THREE.BoxGeometry(0.1, 0.06, 0.18), { pos: [0.1, 0.05, 0.03] });
    return mergeGeos([hd, nk, to, sh, aL, aR, hp, lL, lR, fL, fR]);
  },
  package: () => {
    const b = g(new THREE.BoxGeometry(0.7, 0.5, 0.6), { pos: [0, 0.25, 0] });
    const t1 = g(new THREE.BoxGeometry(0.1, 0.015, 0.62), { pos: [0, 0.51, 0] });
    const t2 = g(new THREE.BoxGeometry(0.72, 0.015, 0.1), { pos: [0, 0.51, 0] });
    const lb = g(new THREE.BoxGeometry(0.25, 0.18, 0.01), { pos: [0.1, 0.32, 0.31] });
    return mergeGeos([b, t1, t2, lb]);
  },
  vehicle: () => {
    const body = g(new THREE.BoxGeometry(0.7, 0.22, 1.4), { pos: [0, 0.22, 0] });
    const cab = g(new THREE.BoxGeometry(0.6, 0.25, 0.7), { pos: [0, 0.46, -0.05] });
    const ws = g(new THREE.BoxGeometry(0.55, 0.2, 0.04), { rot: [0.45, 0, 0], pos: [0, 0.5, 0.32] });
    const hd = g(new THREE.BoxGeometry(0.65, 0.04, 0.35), { rot: [-0.05, 0, 0], pos: [0, 0.34, 0.52] });
    const wg = () => new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12);
    return mergeGeos([body, cab, ws, hd, g(wg(),{rot:[0,0,HP],pos:[-0.38,0.12,0.4]}), g(wg(),{rot:[0,0,HP],pos:[0.38,0.12,0.4]}), g(wg(),{rot:[0,0,HP],pos:[-0.38,0.12,-0.4]}), g(wg(),{rot:[0,0,HP],pos:[0.38,0.12,-0.4]}), g(new THREE.SphereGeometry(0.04,6,6),{pos:[-0.25,0.25,0.71]}), g(new THREE.SphereGeometry(0.04,6,6),{pos:[0.25,0.25,0.71]})]);
  },
  storm: () => {
    const layers = [];
    for (let i = 0; i < 5; i++) {
      layers.push(g(new THREE.CylinderGeometry(0.8-i*0.08, 0.85-i*0.08, 0.06, 20), { rot: [0, i*0.4, 0], pos: [0, 0.3+i*0.12, 0] }));
    }
    const eye = g(new THREE.CylinderGeometry(0.08, 0.08, 0.7, 10), { pos: [0, 0.55, 0] });
    const sg = () => new THREE.BoxGeometry(0.08, 0.04, 0.6);
    return mergeGeos([...layers, eye, g(sg(),{pos:[0,0.5,0.5]}), g(sg(),{rot:[0,PI*2/3,0],pos:[0,0.5,0.5]}), g(sg(),{rot:[0,PI*4/3,0],pos:[0,0.5,0.5]})]);
  },
  whale: () => {
    const body = g(new THREE.SphereGeometry(0.3, 14, 10), { scale: [1, 0.65, 2.5], pos: [0, 0.4, 0] });
    const head = g(new THREE.SphereGeometry(0.22, 12, 10), { scale: [1, 0.8, 1.2], pos: [0, 0.42, 0.65] });
    const jaw = g(new THREE.SphereGeometry(0.18, 10, 8), { scale: [0.9, 0.4, 1.1], pos: [0, 0.3, 0.6] });
    const dor = g(new THREE.ConeGeometry(0.08, 0.2, 6), { rot: [0.2, 0, 0], pos: [0, 0.62, -0.15] });
    const fL = g(new THREE.BoxGeometry(0.45, 0.02, 0.2), { rot: [0, 0.2, -0.3], pos: [-0.3, 0.3, 0.15] });
    const fR = g(new THREE.BoxGeometry(0.45, 0.02, 0.2), { rot: [0, -0.2, 0.3], pos: [0.3, 0.3, 0.15] });
    const ts = g(new THREE.CylinderGeometry(0.06, 0.15, 0.4, 8), { rot: [HP, 0, 0], pos: [0, 0.38, -0.85] });
    const flL = g(new THREE.BoxGeometry(0.35, 0.02, 0.18), { rot: [0, 0.15, 0], pos: [-0.18, 0.38, -1.1] });
    const flR = g(new THREE.BoxGeometry(0.35, 0.02, 0.18), { rot: [0, -0.15, 0], pos: [0.18, 0.38, -1.1] });
    return mergeGeos([body, head, jaw, dor, fL, fR, ts, flL, flR]);
  },
  helicopter: () => {
    const body = g(new THREE.SphereGeometry(0.25, 12, 10), { scale: [1, 0.7, 1.6], pos: [0, 0.45, 0.1] });
    const ck = g(new THREE.SphereGeometry(0.18, 10, 8), { scale: [1, 0.8, 1], pos: [0, 0.45, 0.4] });
    const tb = g(new THREE.CylinderGeometry(0.04, 0.08, 0.8, 8), { rot: [HP, 0, 0], pos: [0, 0.48, -0.65] });
    const tf = g(new THREE.BoxGeometry(0.03, 0.2, 0.15), { pos: [0, 0.58, -1.0] });
    const tr = g(new THREE.CylinderGeometry(0.1, 0.1, 0.015, 10), { rot: [0, 0, HP], pos: [0.02, 0.55, -1.05] });
    const ms = g(new THREE.CylinderGeometry(0.03, 0.03, 0.15, 6), { pos: [0, 0.68, 0.1] });
    const b1 = g(new THREE.BoxGeometry(1.4, 0.01, 0.08), { pos: [0, 0.76, 0.1] });
    const b2 = g(new THREE.BoxGeometry(0.08, 0.01, 1.4), { pos: [0, 0.76, 0.1] });
    const sg = () => new THREE.CylinderGeometry(0.015, 0.015, 0.8, 6);
    const sL = g(sg(), { rot: [HP, 0, 0], pos: [-0.2, 0.08, 0.05] });
    const sR = g(sg(), { rot: [HP, 0, 0], pos: [0.2, 0.08, 0.05] });
    return mergeGeos([body, ck, tb, tf, tr, ms, b1, b2, sL, sR]);
  },
  motorcycle: () => {
    const fr = g(new THREE.BoxGeometry(0.08, 0.15, 0.7), { rot: [0.15, 0, 0], pos: [0, 0.4, 0.05] });
    const en = g(new THREE.BoxGeometry(0.2, 0.18, 0.25), { pos: [0, 0.28, 0.1] });
    const tk = g(new THREE.SphereGeometry(0.1, 10, 8), { scale: [0.8, 0.6, 1.5], pos: [0, 0.48, 0.12] });
    const se = g(new THREE.BoxGeometry(0.14, 0.06, 0.3), { pos: [0, 0.45, -0.2] });
    const fw = g(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 14), { rot: [0, 0, HP], pos: [0, 0.17, 0.5] });
    const rw = g(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 14), { rot: [0, 0, HP], pos: [0, 0.17, -0.35] });
    const fkL = g(new THREE.CylinderGeometry(0.015, 0.015, 0.4, 4), { rot: [0.3, 0, 0], pos: [-0.06, 0.37, 0.42] });
    const fkR = g(new THREE.CylinderGeometry(0.015, 0.015, 0.4, 4), { rot: [0.3, 0, 0], pos: [0.06, 0.37, 0.42] });
    const br = g(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 6), { rot: [0, 0, HP], pos: [0, 0.58, 0.35] });
    const ex = g(new THREE.CylinderGeometry(0.02, 0.025, 0.5, 6), { rot: [HP, 0, 0], pos: [0.12, 0.2, -0.08] });
    return mergeGeos([fr, en, tk, se, fw, rw, fkL, fkR, br, ex]);
  },
  bicycle: () => {
    const tt = g(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), { rot: [0, 0, -0.1], pos: [0, 0.52, 0.05] });
    const dt = g(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 4), { rot: [0.6, 0, 0], pos: [0, 0.38, 0.2] });
    const st = g(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 4), { pos: [0, 0.42, -0.18] });
    const ss = g(new THREE.CylinderGeometry(0.01, 0.01, 0.45, 4), { rot: [0.55, 0, 0], pos: [0, 0.35, -0.28] });
    const fw = g(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 18), { rot: [0, 0, HP], pos: [0, 0.2, 0.45] });
    const rw = g(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 18), { rot: [0, 0, HP], pos: [0, 0.2, -0.4] });
    const fk = g(new THREE.CylinderGeometry(0.01, 0.01, 0.35, 4), { rot: [0.15, 0, 0], pos: [0, 0.38, 0.42] });
    const br = g(new THREE.CylinderGeometry(0.008, 0.008, 0.22, 6), { rot: [0, 0, HP], pos: [0, 0.58, 0.4] });
    const se = g(new THREE.BoxGeometry(0.08, 0.03, 0.14), { pos: [0, 0.62, -0.18] });
    const ck = g(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 10), { pos: [0, 0.22, 0.05] });
    return mergeGeos([tt, dt, st, ss, fw, rw, fk, br, se, ck]);
  },
};

const MODEL_META = {
  marker: { icon: "📍", color: "#ef4444" }, truck: { icon: "🚛", color: "#f97316" },
  aircraft: { icon: "✈️", color: "#3b82f6" }, vessel: { icon: "🚢", color: "#06b6d4" },
  bird: { icon: "🐦", color: "#84cc16" }, train: { icon: "🚂", color: "#8b5cf6" },
  drone: { icon: "🤖", color: "#6366f1" }, person: { icon: "🧑", color: "#ec4899" },
  package: { icon: "📦", color: "#d97706" }, vehicle: { icon: "🚗", color: "#14b8a6" },
  storm: { icon: "🌀", color: "#64748b" }, whale: { icon: "🐋", color: "#0ea5e9" },
  helicopter: { icon: "🚁", color: "#f43f5e" }, motorcycle: { icon: "🏍️", color: "#a855f7" },
  bicycle: { icon: "🚲", color: "#22c55e" },
};

// ═══════════════════════════════════════════════════════════════════
// 3D VIEWER COMPONENT
// ═══════════════════════════════════════════════════════════════════

function ModelViewer({ modelKey, color }) {
  const containerRef = useRef(null);
  const sceneRef = useRef(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const w = el.clientWidth, h = el.clientHeight;

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(35, w / h, 0.1, 50);
    cam.position.set(2.2, 1.8, 2.2);
    cam.lookAt(0, 0.4, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambient);
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(3, 5, 4);
    scene.add(dir);
    const rim = new THREE.DirectionalLight(0x88aaff, 0.3);
    rim.position.set(-2, 2, -3);
    scene.add(rim);

    // Ground grid
    const gridHelper = new THREE.GridHelper(3, 12, 0x333344, 0x222233);
    gridHelper.material.opacity = 0.4;
    gridHelper.material.transparent = true;
    scene.add(gridHelper);

    // Model
    const geo = MODELS[modelKey]();
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(color) });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);
    sceneRef.current = { scene, cam, renderer, mesh };

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      mesh.rotation.y += 0.008;
      renderer.render(scene, cam);
    };
    animate();

    return () => {
      cancelAnimationFrame(frame);
      renderer.dispose();
      geo.dispose();
      mat.dispose();
      if (el.contains(renderer.domElement)) el.removeChild(renderer.domElement);
    };
  }, [modelKey, color]);

  return <div ref={containerRef} style={{ width: "100%", height: "100%", borderRadius: 10, overflow: "hidden" }} />;
}

// ═══════════════════════════════════════════════════════════════════
// MAIN APP
// ═══════════════════════════════════════════════════════════════════

export default function App() {
  const [selected, setSelected] = useState(null);
  const models = Object.keys(MODELS);

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(135deg, #0a0a12 0%, #12121f 50%, #0d0d18 100%)", padding: "32px 24px", fontFamily: "'SF Pro Display', -apple-system, sans-serif" }}>
      <div style={{ maxWidth: 1200, margin: "0 auto" }}>
        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <h1 style={{ fontSize: 28, fontWeight: 700, color: "#f0f0f5", margin: 0, letterSpacing: "-0.02em" }}>
            Procedural 3D Models
          </h1>
          <p style={{ fontSize: 14, color: "#666680", marginTop: 6 }}>
            15 model types · zero external assets · InstancedMesh ready
          </p>
        </div>

        {/* Grid */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 16 }}>
          {models.map(key => {
            const meta = MODEL_META[key];
            const isSelected = selected === key;
            return (
              <div
                key={key}
                onClick={() => setSelected(isSelected ? null : key)}
                style={{
                  background: isSelected ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.02)",
                  border: `1px solid ${isSelected ? meta.color + "60" : "rgba(255,255,255,0.06)"}`,
                  borderRadius: 14,
                  overflow: "hidden",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                  transform: isSelected ? "scale(1.02)" : "scale(1)",
                }}
              >
                <div style={{ height: 180, position: "relative" }}>
                  <ModelViewer modelKey={key} color={meta.color} />
                  {/* Glow overlay */}
                  <div style={{
                    position: "absolute", bottom: 0, left: 0, right: 0, height: 60,
                    background: `linear-gradient(transparent, ${meta.color}08)`,
                    pointerEvents: "none",
                  }} />
                </div>
                <div style={{ padding: "10px 14px 14px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 18 }}>{meta.icon}</span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: "#e0e0ee", textTransform: "capitalize" }}>
                      {key}
                    </span>
                  </div>
                  <div style={{
                    marginTop: 6, display: "inline-block", padding: "2px 8px",
                    borderRadius: 4, fontSize: 10, fontWeight: 600,
                    background: meta.color + "18", color: meta.color,
                    letterSpacing: "0.04em",
                  }}>
                    {MODELS[key] ? "PROCEDURAL" : "—"}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div style={{ textAlign: "center", marginTop: 40, fontSize: 11, color: "#444455" }}>
          Built with Three.js r128 · BufferGeometry composition · MeshLambertMaterial
        </div>
      </div>
    </div>
  );
}
