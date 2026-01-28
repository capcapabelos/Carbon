'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useUser, SignOutButton } from '@clerk/nextjs'
import Image from 'next/image'
import ChamaLogo from '@/components/landing/ChamaLogo'
import '@/styles/navbar.css'

export default function Navbar() {
    const router = useRouter()
    const { user, isLoaded } = useUser()
    const [menuOpen, setMenuOpen] = useState(false)
    const [scrolled, setScrolled] = useState(false)

    // Detectar scroll para efecto de transformación
    useEffect(() => {
        const handleScroll = () => {
            setScrolled(window.scrollY > 20)
        }
        
        window.addEventListener('scroll', handleScroll, { passive: true })
        return () => window.removeEventListener('scroll', handleScroll)
    }, [])

    // Cerrar menú al hacer click fuera
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            const target = e.target as HTMLElement
            if (menuOpen && !target.closest('.navbar-island')) {
                setMenuOpen(false)
            }
        }

        document.addEventListener('click', handleClickOutside)
        return () => document.removeEventListener('click', handleClickOutside)
    }, [menuOpen])

    // Cerrar menú al cambiar tamaño de ventana
    useEffect(() => {
        const handleResize = () => {
            if (window.innerWidth > 768 && menuOpen) {
                setMenuOpen(false)
            }
        }

        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [menuOpen])

    // Prevenir scroll cuando el menú está abierto
    useEffect(() => {
        if (menuOpen) {
            document.body.style.overflow = 'hidden'
        } else {
            document.body.style.overflow = ''
        }
        return () => {
            document.body.style.overflow = ''
        }
    }, [menuOpen])

    return (
        <>
            <header className={`navbar-container ${scrolled ? 'scrolled' : ''}`}>
                <div className="navbar-island">
                    {/* Logo Section */}
                    <Link href="/" className="navbar-brand" onClick={() => setMenuOpen(false)}>
                        <div className="brand-icon">
                            <Image
                                src="/icons/chama.png"
                                alt="Storely"
                                width={32}
                                height={32}
                                priority
                            />
                        </div>
                        <ChamaLogo className="brand-logo" />
                    </Link>

                    {/* Desktop Navigation */}
                    <nav className="navbar-nav">
                        {isLoaded && user ? (
                            <>
                                <button 
                                    className="nav-item"
                                    onClick={() => router.push('/dashboard')}
                                >
                                    <span className="nav-item-text">Dashboard</span>
                                </button>
                                <SignOutButton>
                                    <button className="nav-item nav-item--secondary">
                                        <span className="nav-item-text">Log Out</span>
                                    </button>
                                </SignOutButton>
                            </>
                        ) : isLoaded ? (
                            <>
                                <button 
                                    className="nav-item"
                                    onClick={() => router.push('/sign-in')}
                                >
                                    <span className="nav-item-text">Log In</span>
                                </button>
                                <button
                                    className="nav-cta"
                                    onClick={() => router.push('/sign-up')}
                                >
                                    <span className="nav-cta-text">Get Started</span>
                                    <svg 
                                        className="nav-cta-arrow" 
                                        viewBox="0 0 16 16" 
                                        fill="none"
                                        aria-hidden="true"
                                    >
                                        <path 
                                            d="M3 8h10M9 4l4 4-4 4" 
                                            stroke="currentColor" 
                                            strokeWidth="1.5" 
                                            strokeLinecap="round" 
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                </button>
                            </>
                        ) : (
                            <div className="nav-skeleton" />
                        )}
                    </nav>

                    {/* Mobile Menu Toggle */}
                    <button
                        className={`navbar-toggle ${menuOpen ? 'active' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation()
                            setMenuOpen(!menuOpen)
                        }}
                        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                        aria-expanded={menuOpen}
                    >
                        <span className="toggle-bar" />
                        <span className="toggle-bar" />
                        <span className="toggle-bar" />
                    </button>
                </div>
            </header>

            {/* Mobile Menu Overlay */}
            <div 
                className={`mobile-overlay ${menuOpen ? 'active' : ''}`}
                onClick={() => setMenuOpen(false)}
                aria-hidden="true"
            />

            {/* Mobile Menu Panel */}
            <nav 
                className={`mobile-panel ${menuOpen ? 'active' : ''}`}
                aria-label="Mobile navigation"
            >
                <div className="mobile-panel-content">
                    {isLoaded && user ? (
                        <>
                            <button 
                                className="mobile-item"
                                onClick={() => {
                                    router.push('/dashboard')
                                    setMenuOpen(false)
                                }}
                            >
                                <svg viewBox="0 0 24 24" fill="none" className="mobile-item-icon">
                                    <path d="M4 13h6a1 1 0 001-1V4a1 1 0 00-1-1H4a1 1 0 00-1 1v8a1 1 0 001 1zm10 8h6a1 1 0 001-1v-8a1 1 0 00-1-1h-6a1 1 0 00-1 1v8a1 1 0 001 1zm-10 0h6a1 1 0 001-1v-4a1 1 0 00-1-1H4a1 1 0 00-1 1v4a1 1 0 001 1zm10-12h6a1 1 0 001-1V4a1 1 0 00-1-1h-6a1 1 0 00-1 1v4a1 1 0 001 1z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                </svg>
                                Dashboard
                            </button>
                            <SignOutButton>
                                <button 
                                    className="mobile-item mobile-item--logout"
                                    onClick={() => setMenuOpen(false)}
                                >
                                    <svg viewBox="0 0 24 24" fill="none" className="mobile-item-icon">
                                        <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                    </svg>
                                    Log Out
                                </button>
                            </SignOutButton>
                        </>
                    ) : isLoaded ? (
                        <>
                            <button 
                                className="mobile-item"
                                onClick={() => {
                                    router.push('/sign-in')
                                    setMenuOpen(false)
                                }}
                            >
                                <svg viewBox="0 0 24 24" fill="none" className="mobile-item-icon">
                                    <path d="M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                </svg>
                                Log In
                            </button>
                            <button 
                                className="mobile-cta"
                                onClick={() => {
                                    router.push('/sign-up')
                                    setMenuOpen(false)
                                }}
                            >
                                Get Started
                                <svg viewBox="0 0 16 16" fill="none" className="mobile-cta-arrow">
                                    <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                                </svg>
                            </button>
                        </>
                    ) : null}
                </div>
            </nav>
        </>
    )
}