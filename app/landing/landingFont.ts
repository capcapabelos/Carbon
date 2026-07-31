// app/landing/landingFont.ts
// The landing's single typeface, declared once and shared.
//
// Plus Jakarta Sans — the same geometric grotesque the BI section already uses
// (components/workspace/tabs/bi/BIHome.tsx). Applied on the landing root so
// everything inherits it: the Navbar already declares fontFamily:'inherit' on
// all of its type, the Footer declares nothing, and the cards inherit too.
//
// Weights: 400/500 are what the BI home uses; 600/700 cover the Navbar's
// existing weights; 800 replaces Archivo Black on the hero headline, which is
// the only place that needs display weight.
//
// next/font must be called at module scope, so it lives here rather than being
// re-declared in each file — two declarations would mean two font instances.
import { Plus_Jakarta_Sans } from 'next/font/google'

export const landingFont = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
})
