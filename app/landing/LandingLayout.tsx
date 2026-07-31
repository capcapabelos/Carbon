import NewNavbar from '@/components/landing/Navbar'
import NewHero from './Hero'
import Footer from '@/components/landing/Footer'
import UnderDevelopmentBanner from '@/components/landing/UnderDevelopmentBanner'
import { landingFont } from './landingFont'

// ── Sticky stacking ─────────────────────────────────────────────────────────
// The hero pins to the top and the sections below scroll OVER it, each with a
// higher z-index and an opaque background, so the incoming panel reads as
// sliding onto the one above. No JavaScript and no scroll listener: it is
// `position: sticky` plus paint order.
//
// Two things this depends on, both true today and both easy to break:
//  · the hero is exactly 100vh, so it pins with nothing left below the fold;
//  · no ancestor may have `overflow` set — an overflowing ancestor silently
//    kills `position: sticky` on everything inside it.
//
// Only the hero pins. The cards section is ~1300px, far taller than the
// viewport, so sticking it at top:0 would hide its own bottom half. The footer
// therefore follows in normal flow rather than stacking over the cards; making
// it stack too would mean constraining the cards section to one viewport.
const RADIUS = '28px'

export default function NewLandingLayout() {
  // The typeface is set once, here, and everything below inherits it — see
  // ./landingFont.ts. Anything that declares its own font-family inside the
  // landing is overriding this on purpose.
  return (
    <div className={landingFont.className}>
      <NewNavbar forceDark />
      <main>
        <div style={{ position: 'sticky', top: 0, zIndex: 0 }}>
          <NewHero />
        </div>

        <div
          style={{
            position: 'relative',
            zIndex: 1,
            borderTopLeftRadius: RADIUS,
            borderTopRightRadius: RADIUS,
            overflow: 'hidden',
            backgroundColor: '#ffffff',
            boxShadow: '0 -24px 48px rgba(0,0,0,0.18)',
          }}
        >
          <UnderDevelopmentBanner />
        </div>

        <div style={{ position: 'relative', zIndex: 2, backgroundColor: '#ffffff' }}>
          <Footer />
        </div>
      </main>
    </div>
  )
}
