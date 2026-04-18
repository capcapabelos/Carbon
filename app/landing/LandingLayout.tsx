import NewNavbar from '@/components/landing/Navbar'
import NewHero from './Hero'
import Footer from '@/components/landing/Footer'
import UnderDevelopmentBanner from '@/components/landing/UnderDevelopmentBanner'

export default function NewLandingLayout() {
  return (
    <div>
      <NewNavbar forceDark />
      <main>
        <NewHero />
        <UnderDevelopmentBanner />
        <Footer />
      </main>
    </div>
  )
}
