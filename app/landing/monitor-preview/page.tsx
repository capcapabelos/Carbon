'use client'

// Standalone full-viewport preview of the MonitorShowcase 3D scene.
// Lives under /landing/* so it's a public route (no Clerk auth gate).
// Used for visual iteration / QA of the monitor render.

import dynamic from 'next/dynamic'

const MonitorShowcase = dynamic(() => import('../MonitorShowcase'), {
  ssr: false,
})

export default function MonitorPreviewPage() {
  return <MonitorShowcase title="" />
}
