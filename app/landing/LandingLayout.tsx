import NewNavbar from '@/components/landing/Navbar'
import NewHero from './Hero'
import Footer from '@/components/landing/Footer'
import { SHELL_STYLES } from './sections/Shell'
import StandardsStrip from './sections/StandardsStrip'
import Problem from './sections/Problem'
import CatalogInTheMiddle from './sections/CatalogInTheMiddle'
import HowItWorks from './sections/HowItWorks'
import Integrations from './sections/Integrations'
import Guarantees from './sections/Guarantees'
import ProductCards from './sections/ProductCards'
import FinalCta from './sections/FinalCta'
import { landingFont } from './landingFont'

// ── El orden de la página ───────────────────────────────────────────────────
// Es el patrón que comparten las landings de infraestructura que funcionan
// (ClickHouse, Neon, Temporal, Fivetran), con una sola sustitución nuestra:
//
//   héroe → prueba de confianza → PROBLEMA → por qué somos distintos →
//   cómo funciona → alcance de conexión → qué te llevas → producto → cierre
//
// La sustitución es la segunda pieza. Ahí ellos ponen logos de clientes; sin
// clientes que enseñar, un logo prestado destruye la credibilidad ante el
// comprador técnico, así que ponemos los ESTÁNDARES sobre los que está
// construido — que para este público es la misma señal de confianza.
//
// ⚠️ TONO (decisión del owner): funcional, no épico. El lector objetivo es una
// empresa grande que tiene que pensar «esto me resuelve un problema y me ahorra
// horas», no «esto es tecnología de la NASA». En la práctica eso significa:
// frases cortas, verbos normales, el problema dicho como lo diría el cliente, y
// ninguna promesa que no se pueda comprobar en una demo. Si una frase suena a
// manifiesto, está mal.
//
// EXCEPCIÓN, también del owner: `CatalogInTheMiddle` va en registro TÉCNICO.
// Donde hay que entrar en materia, se entra — quien llega a esa sección ya
// compró el problema y viene a por la mecánica. Tono llano ≠ tono vago.
//
// Las dos secciones oscuras (el diagrama y el cierre) marcan el ritmo entre los
// bloques claros y devuelven el negro del héroe al final.

// ── Sticky stacking ─────────────────────────────────────────────────────────
// El héroe se fija arriba y las secciones de abajo pasan POR ENCIMA, cada una
// con un z-index mayor y fondo opaco, así que el panel entrante se lee como si
// se deslizara sobre el anterior. Sin JavaScript ni scroll listener: es
// `position: sticky` más orden de pintado.
//
// Dos cosas de las que depende, ciertas hoy y fáciles de romper:
//  · el héroe mide exactamente 100vh, así que se fija sin dejar nada debajo;
//  · ningún ancestro puede tener `overflow` — un ancestro con overflow mata
//    `position: sticky` de todo lo que lleva dentro, en silencio.
//
// Sólo el héroe se fija. El resto va en flujo normal: una sección más alta que
// el viewport fijada a top:0 escondería su propia mitad inferior.
const RADIUS = '28px'

export default function NewLandingLayout() {
  // La tipografía se fija una vez, aquí, y todo lo de abajo la hereda — ver
  // ./landingFont.ts. Lo que declare su propia font-family dentro de la
  // landing está sobreescribiendo esto a propósito.
  return (
    <div className={landingFont.className}>
      <style dangerouslySetInnerHTML={{ __html: SHELL_STYLES }} />
      <NewNavbar forceDark />
      <main>
        <div style={{ position: 'sticky', top: 0, zIndex: 0 }}>
          <NewHero />
        </div>

        {/* El primer panel que sube sobre el héroe: es el único que lleva las
            esquinas redondeadas y la sombra que vende el deslizamiento. */}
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
          <StandardsStrip />
        </div>

        <div style={{ position: 'relative', zIndex: 2, backgroundColor: '#ffffff' }}>
          <Problem />
          <CatalogInTheMiddle />
          <HowItWorks />
          <Integrations />
          <Guarantees />
          <ProductCards />
          <FinalCta />
          <Footer />
        </div>
      </main>
    </div>
  )
}
