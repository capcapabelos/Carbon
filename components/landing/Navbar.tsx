'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useUser, SignOutButton } from '@clerk/nextjs'
import StorelyLogo from '@/components/landing/ChamaLogo' // Importación actualizada
import '@/styles/navbar.css' 

export default function NewNavbar() {
    const router = useRouter()
    const { user } = useUser()
    const [menuOpen, setMenuOpen] = useState(false)

    return (
        <header className="navbar">
            {/* Contenedor centralizado para evitar que se pegue a los bordes */}
            <div className="navbar-wrapper">
                
                <Link href="/" className="logo-link">
                    <StorelyLogo /> 
                </Link>

                <nav className="nav-desktop">
                    {user ? (
                        <>
                            <button className="nav-link" onClick={() => router.push('/dashboard')}>
                                Dashboard
                            </button>
                            <SignOutButton>
                                <button className="nav-link-logout">Log Out</button>
                            </SignOutButton>
                        </>
                    ) : (
                        <>
                            <button className="nav-link" onClick={() => router.push('/sign-in')}>
                                Log in
                            </button>
                            <button
                                className="get-started-button"
                                onClick={() => router.push('/sign-up')}
                            >
                                GET STARTED
                            </button>
                        </>
                    )}
                </nav>

                <button
                    onClick={() => setMenuOpen(!menuOpen)}
                    className="menu-toggle"
                    aria-label="Toggle menu"
                >
                    <span />
                    <span />
                    <span />
                </button>
            </div>

            {/* Menú Móvil */}
            {menuOpen && (
                <div className="mobile-menu">
                    <nav className="mobile-nav-links">
                        {user ? (
                            <>
                                <button className="mobile-nav-link" onClick={() => { router.push('/dashboard'); setMenuOpen(false); }}>
                                    Dashboard
                                </button>
                                <SignOutButton>
                                    <button className="mobile-nav-link-logout">Log Out</button>
                                </SignOutButton>
                            </>
                        ) : (
                            <>
                                <button className="mobile-nav-link" onClick={() => { router.push('/sign-in'); setMenuOpen(false); }}>
                                    Log in
                                </button>
                                <button className="mobile-get-started" onClick={() => { router.push('/sign-up'); setMenuOpen(false); }}>
                                    GET STARTED
                                </button>
                            </>
                        )}
                    </nav>
                </div>
            )}
        </header>
    )
}