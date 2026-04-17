import NewNavbar from '@/components/landing/Navbar'
import NewHero from './Hero'
import Footer from '@/components/landing/Footer'

export default function NewLandingLayout() {
  return (
    <div>
      <NewNavbar forceDark />
      <main>
        <NewHero />
        <Footer />
      </main>
    </div>
  )
}
