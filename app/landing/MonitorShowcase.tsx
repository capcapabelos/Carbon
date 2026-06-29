'use client'

/**
 * MonitorShowcase — RENDER RIG (asset generation only)
 * ----------------------------------------------------------------------------
 * This is NOT the component shipped on the landing page. The landing uses the
 * lightweight CSS composite <MonitorVideo>. This rig exists only to PRE-RENDER
 * the monitor once into a transparent PNG that <MonitorVideo> overlays a video
 * onto.
 *
 * It renders the Tripo monitor (/renders/main.glb) straight-on with:
 *   · a clean silver material (the baked Tripo texture is noisy — discarded)
 *   · the screen as a flat pure-green chroma plane (?key=1) so it can be
 *     knocked out to a transparent hole, OR the live video (?key=0) to preview
 *     screen alignment
 *   · a transparent background and NO post-processing, so the captured pixels
 *     are clean and keyable.
 *
 * Capture pipeline: scripts/_shot.mjs reads the canvas pixels, keys out green,
 * and writes public/renders/monitor-frame.png + the screen bounding box.
 */

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { useGLTF, Environment, Lightformer, Center } from '@react-three/drei'
import * as THREE from 'three'

// ============================================================================
// CONFIG — fixed camera, so these are stable once dialed in
// ============================================================================

const MODEL_URL = '/renders/main.glb'
const DEFAULT_VIDEO = '/hero-sequence.mp4'

const CAMERA = {
  position: [0.0, 0.04, 2.2] as [number, number, number],
  fov: 28,
}

// Screen faces +X on the Tripo export → rotate model -90° about Y to face cam.
const MODEL = {
  rotation: [0, -Math.PI / 2, 0] as [number, number, number],
  scale: 1,
}

// Chroma-green screen plane (model-local, pre-rotation space).
const SCREEN = {
  position: [0.198, 0.0, 0.0] as [number, number, number],
  rotation: [0, Math.PI / 2, 0] as [number, number, number],
  width: 0.92,
  height: 0.73,
}

const KEY_GREEN = '#00ff00'

// Clean replacement material for the whole monitor body (bezel + stand).
// Low metalness + mid roughness keeps it matte enough to hide the lumpy
// Tripo geometry while still catching soft studio highlights.
const BODY_MATERIAL = new THREE.MeshStandardMaterial({
  color: '#e7e8ee',
  metalness: 0.1,
  roughness: 0.55,
  envMapIntensity: 0.9,
})

// ============================================================================
// VIDEO TEXTURE (preview mode only)
// ============================================================================

function useVideoTexture(src: string, enabled: boolean) {
  const [texture, setTexture] = useState<THREE.VideoTexture | null>(null)

  useEffect(() => {
    if (!enabled) return
    const video = document.createElement('video')
    video.src = src
    video.crossOrigin = 'anonymous'
    video.loop = true
    video.muted = true
    video.playsInline = true
    video.autoplay = true
    video.preload = 'auto'

    const tex = new THREE.VideoTexture(video)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.minFilter = THREE.LinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.generateMipmaps = false

    const play = () => video.play().catch(() => {})
    video.addEventListener('canplay', play)
    play()
    setTexture(tex)

    return () => {
      video.removeEventListener('canplay', play)
      video.pause()
      video.src = ''
      tex.dispose()
    }
  }, [src, enabled])

  return texture
}

// ============================================================================
// MONITOR
// ============================================================================

function Monitor({ mode, videoSrc }: { mode: string; videoSrc: string }) {
  const { scene } = useGLTF(MODEL_URL)
  const videoTex = useVideoTexture(videoSrc, mode === 'video')

  // Clone + swap in the clean material (discard the noisy Tripo texture).
  const model = useMemo(() => {
    const root = scene.clone(true)
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh
        m.castShadow = false
        m.receiveShadow = false
        m.material = BODY_MATERIAL
      }
    })
    return root
  }, [scene])

  return (
    <Center>
      <group rotation={MODEL.rotation} scale={MODEL.scale}>
        <primitive object={model} />

        {/* Screen plane. mode:
            · 'key'   → opaque green for chroma knockout (asset render)
            · 'fit'   → translucent magenta to eyeball the bezel opening
            · 'video' → live video (alignment preview) */}
        <mesh position={SCREEN.position} rotation={SCREEN.rotation}>
          <planeGeometry args={[SCREEN.width, SCREEN.height]} />
          {mode === 'fit' ? (
            <meshBasicMaterial color="#ff00ff" transparent opacity={0.5} toneMapped={false} />
          ) : mode === 'video' && videoTex ? (
            <meshBasicMaterial map={videoTex} toneMapped={false} />
          ) : (
            <meshBasicMaterial color={KEY_GREEN} toneMapped={false} />
          )}
        </mesh>
      </group>
    </Center>
  )
}

// ============================================================================
// SCENE
// ============================================================================

function Scene({ mode, videoSrc }: { mode: string; videoSrc: string }) {
  return (
    <>
      <ambientLight intensity={0.4} />
      <directionalLight position={[2.5, 3, 3]} intensity={2.4} />
      <directionalLight position={[-3, 1, -2]} intensity={0.7} color="#bcd2ff" />

      <Suspense fallback={null}>
        <Monitor mode={mode} videoSrc={videoSrc} />

        {/* CSP-safe studio reflections (no remote HDRI). */}
        <Environment resolution={256} environmentIntensity={0.85}>
          <Lightformer intensity={2.2} position={[0, 1.6, 1.4]} scale={[4, 1.6, 1]} color="#ffffff" />
          <Lightformer intensity={1.1} position={[-2.4, 0.4, 1]} scale={[2, 3, 1]} color="#cfe0ff" />
          <Lightformer intensity={1.3} position={[2.4, 0.2, 0.5]} scale={[2, 3, 1]} color="#ffffff" />
          <Lightformer intensity={0.6} position={[0, -1.6, 0.5]} scale={[5, 2, 1]} color="#8899bb" />
        </Environment>
      </Suspense>
    </>
  )
}

// ============================================================================
// PUBLIC COMPONENT (asset-rendering rig)
// ============================================================================

export default function MonitorShowcase({
  videoSrc = DEFAULT_VIDEO,
}: {
  videoSrc?: string
  title?: string
}) {
  // ?m=key (green knockout) | fit (magenta overlay) | video (live preview)
  const [mode, setMode] = useState('key')
  useEffect(() => {
    setMode(new URLSearchParams(window.location.search).get('m') || 'key')
  }, [])
  const keyMode = mode === 'key'

  return (
    <section
      style={{
        position: 'relative',
        width: '100%',
        minHeight: '100vh',
        // Neutral mid-grey only as a backdrop for eyeballing the preview; the
        // capture reads the transparent canvas, not this.
        background: keyMode ? '#202024' : '#16121f',
        overflow: 'hidden',
      }}
    >
      <Canvas
        dpr={[1, 2]}
        gl={{
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.0,
          powerPreference: 'high-performance',
        }}
        camera={{ position: CAMERA.position, fov: CAMERA.fov }}
        style={{ position: 'absolute', inset: 0 }}
      >
        <Scene mode={mode} videoSrc={videoSrc} />
      </Canvas>
    </section>
  )
}

useGLTF.preload(MODEL_URL)
