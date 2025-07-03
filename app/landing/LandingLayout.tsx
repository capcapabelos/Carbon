import NewNavbar from '@/components/landing/Navbar'
import NewHero from './Hero'
import NewCTA from './CTA'
import ChamaTeamSection from '@/components/landing/ChamaTeamSection'
import ChamaIntroSection from '@/components/landing/ChamaIntroSection'
import ChamaFeatureSection from '@/components/landing/ChamaFeatureSection'
import ImageBannerSection from '@/components/landing/ImageBannerSection'
import IntegrationSection from '@/components/landing/IntegrationSection'
import TestimonialsSection from '@/components/landing/TestimonialsSection'
import Footer from '@/components/landing/Footer'

export default function NewLandingLayout() {
  return (
    <div>
      <NewNavbar />
      <main
        // ¡¡¡AQUÍ ES DONDE DEBEMOS ELIMINAR EL FONDO NEGRO!!!
        style={{
          // Elimina la línea 'background-color: rgb(0, 0, 0);' o 'background-color: #000;'
          // O cualquier propiedad 'background' que tenga un valor sólido como rgb(0,0,0)
          // Si tiene otras propiedades aquí, mantenlas, pero borra solo la del background.
          // Por ejemplo, si tienes esto:
          // background: 'rgb(0,0,0)',
          // position: 'relative',
          // height: '100vh',
          // width: '100vw',
          // ...
          // Simplemente borra la línea que define el 'background' o 'background-color'.
        }}
      >
        <NewHero />
        <ChamaIntroSection /> {/* 👈 esto debe estar */}
        <ChamaTeamSection />
        <ChamaFeatureSection /> {/* 👈 nueva sección con los Chamas */}
        <ImageBannerSection />
        <IntegrationSection />
        <TestimonialsSection />
        <NewCTA />
        <Footer />
      </main>
    </div>
  )
}