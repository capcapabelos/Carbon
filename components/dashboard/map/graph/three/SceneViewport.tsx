// components/dashboard/map/graph/three/SceneViewport.tsx
// R3F Viewport — Base 3D scene for all spatial rendering
// Camera rig, post-processing, environment, grid plane
// v1.0 — Step 3 v2 Part 2

'use client';

import React, { useRef, useMemo, Suspense } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  OrbitControls,
  Stars,
  Grid,
  Environment,
  PerspectiveCamera,
  Html,
} from '@react-three/drei';
import {
  EffectComposer,
  Bloom,
  Vignette,
  ChromaticAberration,
} from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import * as THREE from 'three';

// ============================================================================
// TYPES
// ============================================================================

export interface SceneViewportProps {
  children: React.ReactNode;
  darkMode: boolean;
  cameraPosition?: [number, number, number];
  cameraTarget?: [number, number, number];
  enableBloom?: boolean;
  enableGrid?: boolean;
  enableStars?: boolean;
  enableControls?: boolean;
  controlsMinDistance?: number;
  controlsMaxDistance?: number;
  onReady?: () => void;
  className?: string;
  style?: React.CSSProperties;
}

// ============================================================================
// AMBIENT PARTICLES — floating dust/data particles in the scene
// ============================================================================

function AmbientParticles({ count = 200, darkMode }: { count?: number; darkMode: boolean }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const particles = useMemo(() => {
    const positions: number[] = [];
    const speeds: number[] = [];
    const sizes: number[] = [];

    for (let i = 0; i < count; i++) {
      positions.push(
        (Math.random() - 0.5) * 80,
        (Math.random() - 0.5) * 40,
        (Math.random() - 0.5) * 80,
      );
      speeds.push(0.01 + Math.random() * 0.03);
      sizes.push(0.02 + Math.random() * 0.04);
    }

    return { positions, speeds, sizes };
  }, [count]);

  useFrame((state) => {
    if (!meshRef.current) return;
    const time = state.clock.elapsedTime;
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const px = particles.positions[i * 3];
      const py = particles.positions[i * 3 + 1];
      const pz = particles.positions[i * 3 + 2];
      const speed = particles.speeds[i];
      const size = particles.sizes[i];

      dummy.position.set(
        px + Math.sin(time * speed + i) * 2,
        py + Math.cos(time * speed * 0.7 + i * 0.5) * 1.5,
        pz + Math.sin(time * speed * 0.5 + i * 0.3) * 2,
      );
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }

    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial
        color={darkMode ? '#4FC3F7' : '#3b82f6'}
        transparent
        opacity={0.15}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

// ============================================================================
// GRID PLANE — subtle floor grid for spatial reference
// ============================================================================

function SceneGrid({ darkMode }: { darkMode: boolean }) {
  return (
    <Grid
      position={[0, -10, 0]}
      args={[200, 200]}
      cellSize={2}
      cellThickness={0.5}
      cellColor={darkMode ? '#1a1d2a' : '#e5e7eb'}
      sectionSize={10}
      sectionThickness={1}
      sectionColor={darkMode ? '#252838' : '#d1d5db'}
      fadeDistance={80}
      fadeStrength={1.5}
      infiniteGrid
    />
  );
}

// ============================================================================
// CAMERA CONTROLLER — smooth auto-rotate with orbit controls
// ============================================================================

function CameraController({
  target,
  minDistance,
  maxDistance,
  enableControls,
}: {
  target: [number, number, number];
  minDistance: number;
  maxDistance: number;
  enableControls: boolean;
}) {
  const controlsRef = useRef<any>(null);

  useFrame(() => {
    if (controlsRef.current) {
      controlsRef.current.update();
    }
  });

  if (!enableControls) return null;

  return (
    <OrbitControls
      ref={controlsRef}
      target={target}
      minDistance={minDistance}
      maxDistance={maxDistance}
      enableDamping
      dampingFactor={0.05}
      rotateSpeed={0.5}
      zoomSpeed={0.8}
      panSpeed={0.5}
      autoRotate={false}
      autoRotateSpeed={0.3}
      maxPolarAngle={Math.PI * 0.85}
      minPolarAngle={Math.PI * 0.15}
      makeDefault
    />
  );
}

// ============================================================================
// POST PROCESSING — Palantir-grade visual effects
// ============================================================================

function PostProcessing({ enableBloom, darkMode }: { enableBloom: boolean; darkMode: boolean }) {
  if (!enableBloom) return null;

  return (
    <EffectComposer multisampling={4}>
      <Bloom
        intensity={darkMode ? 0.8 : 0.3}
        luminanceThreshold={0.6}
        luminanceSmoothing={0.9}
        radius={0.8}
      />
      <Vignette
        offset={0.3}
        darkness={darkMode ? 0.6 : 0.2}
        blendFunction={BlendFunction.NORMAL}
      />
      <ChromaticAberration
        offset={new THREE.Vector2(0.0005, 0.0005)}
        blendFunction={BlendFunction.NORMAL}
        radialModulation={false}
        modulationOffset={0}
      />
    </EffectComposer>
  );
}

// ============================================================================
// LOADING FALLBACK
// ============================================================================

function LoadingFallback() {
  return (
    <Html center>
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '12px',
        color: '#8b8fa3',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: '11px',
      }}>
        <div style={{
          width: '32px',
          height: '32px',
          border: '2px solid rgba(79, 195, 247, 0.2)',
          borderTopColor: '#4FC3F7',
          borderRadius: '50%',
          animation: 'spin 1s linear infinite',
        }} />
        <span>Initializing 3D viewport…</span>
      </div>
    </Html>
  );
}

// ============================================================================
// MAIN VIEWPORT
// ============================================================================

export default function SceneViewport({
  children,
  darkMode,
  cameraPosition = [0, 15, 35],
  cameraTarget = [0, 0, 0],
  enableBloom = true,
  enableGrid = true,
  enableStars = true,
  enableControls = true,
  controlsMinDistance = 5,
  controlsMaxDistance = 100,
  onReady,
  className,
  style,
}: SceneViewportProps) {

  const bgColor = darkMode ? '#0a0c10' : '#f8f9fb';

  return (
    <div
      className={className}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        ...style,
      }}
    >
      <Canvas
        gl={{
          antialias: true,
          alpha: false,
          powerPreference: 'high-performance',
          stencil: false,
        }}
        dpr={[1, 2]}
        shadows={false}
        onCreated={({ gl }) => {
          gl.setClearColor(bgColor);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = darkMode ? 1.2 : 1.0;
          onReady?.();
        }}
      >
        {/* Camera */}
        <PerspectiveCamera
          makeDefault
          position={cameraPosition}
          fov={50}
          near={0.1}
          far={1000}
        />

        {/* Controls */}
        <CameraController
          target={cameraTarget}
          minDistance={controlsMinDistance}
          maxDistance={controlsMaxDistance}
          enableControls={enableControls}
        />

        {/* Lighting */}
        <ambientLight intensity={darkMode ? 0.15 : 0.4} />
        <directionalLight
          position={[20, 30, 10]}
          intensity={darkMode ? 0.4 : 0.8}
          color={darkMode ? '#c8d6e5' : '#ffffff'}
        />
        <pointLight
          position={[-15, 10, -15]}
          intensity={darkMode ? 0.15 : 0.3}
          color="#4FC3F7"
          distance={50}
        />

        {/* Environment */}
        {enableStars && darkMode && (
          <Stars
            radius={80}
            depth={60}
            count={1500}
            factor={3}
            saturation={0}
            fade
            speed={0.5}
          />
        )}

        {/* Grid */}
        {enableGrid && <SceneGrid darkMode={darkMode} />}

        {/* Ambient particles */}
        {darkMode && <AmbientParticles count={150} darkMode={darkMode} />}

        {/* Content */}
        <Suspense fallback={<LoadingFallback />}>
          {children}
        </Suspense>

        {/* Post-processing */}
        <PostProcessing enableBloom={enableBloom} darkMode={darkMode} />
      </Canvas>
    </div>
  );
}