'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useUser, SignOutButton } from '@clerk/nextjs'

export default function NewNavbar() {
    const router = useRouter()
    const { user } = useUser()
    const [menuOpen, setMenuOpen] = useState(false)

    const handleClick = (callback: () => void) => {
        setMenuOpen(false)
        callback()
    }

    // Define the vibrant blue-white color for the 'Get Started' button
    const getStartedButtonColor = '#E0FFFF'; // A light, vibrant blue-white (like Azure or LightCyan)

    // The specified mist color (now applied to the new button color)
    const getStartedButtonMist = 'rgba(255, 255, 200, 0.35)';
    
    // COLORES DORADOS MÁS CLAROS para 'ly'
    const startGold = '#DAA520'; // Goldenrod (Brillante)
    const endGold = '#FFD700';    // Gold (Más claro y vibrante)

    return (
        <header className="navbar">
            <Link href="/">
                <span className="logo">
                    <span className="logo-store">Store</span>
                    {/* CORRECCIÓN: Se reemplaza 'background' por 'backgroundImage' para evitar el conflicto. */}
                    <span 
                        className="logo-ly" 
                        style={{ 
                            // Se usa backgroundImage en lugar de background para ser más específico
                            backgroundImage: `linear-gradient(to right, ${startGold}, ${endGold})`, 
                            WebkitBackgroundClip: 'text',
                            WebkitTextFillColor: 'transparent', // This is the correct property
                            backgroundClip: 'text',
                            // textFillColor: 'transparent', <-- Removed this line
                        }}
                    >
                        ly
                    </span>
                </span>
            </Link>

            <button
                onClick={() => setMenuOpen(!menuOpen)}
                className="menu-toggle"
                aria-label="Toggle menu"
            >
                <span />
                <span />
                <span />
            </button>

            <nav className="nav-desktop">
                {/* ❌ ELIMINADO: Link a Pricing */}
                {/* <Link href="/precios">
                    <span className="nav-link">Pricing</span>
                </Link> */}

                {user ? (
                    <>
                        <button className="nav-link" onClick={() => router.push('/dashboard')}>
                            Dashboard
                        </button>
                        <SignOutButton>
                            <button className="nav-link">Log Out</button>
                        </SignOutButton>
                    </>
                ) : (
                    <>
                        {/* Botón Sign In restaurado */}
                        <button className="nav-link" onClick={() => router.push('/sign-in')}>
                            Log in
                        </button>
                        <button
                            className="get-started-button"
                            onClick={() => router.push('/sign-up')}
                            style={{
                                backgroundColor: getStartedButtonColor, // New button color
                                boxShadow: `0 0 15px ${getStartedButtonMist}, inset 0 0 8px ${getStartedButtonMist}` // Mist effect
                            }}
                        >
                            GET STARTED
                        </button>
                    </>
                )}
            </nav>

            {menuOpen && (
                <div className="mobile-menu">
                    {/* ❌ ELIMINADO: Link a Pricing en el menú móvil */}
                    {/* <Link href="/precios">
                        <span className="mobile-button">Pricing</span>
                    </Link> */}

                    {user ? (
                        <>
                            <button onClick={() => handleClick(() => router.push('/dashboard'))} className="mobile-button">
                                Dashboard
                            </button>
                            <SignOutButton>
                                <button onClick={() => setMenuOpen(false)} className="mobile-button">
                                    Log Out
                                </button>
                            </SignOutButton>
                        </>
                    ) : (
                        <>
                            {/* Botón Sign In restaurado en el menú móvil */}
                            <button onClick={() => handleClick(() => router.push('/sign-in'))} className="mobile-button">
                                Log in
                            </button>
                            <button
                                onClick={() => handleClick(() => router.push('/sign-up'))}
                                className="get-started-button"
                                style={{
                                    backgroundColor: getStartedButtonColor, // New button color
                                    boxShadow: `0 0 15px ${getStartedButtonMist}, inset 0 0 8px ${getStartedButtonMist}`
                                }}
                            >
                                GET STARTED
                            </button>
                        </>
                    )}
                </div>
            )}

            <style jsx>{`
                .navbar {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: 1.2rem 2rem;
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    z-index: 100;
                    background: transparent;
                    backdrop-filter: none;
                    -webkit-backdrop-filter: none;
                }

                .logo {
                    font-size: 2.4rem;
                    font-weight: 900;
                    color: #fff !important;
                    font-family: 'Segoe UI', 'Helvetica Neue', sans-serif;
                    text-decoration: none;
                    letter-spacing: -1px;
                    display: inline-block;
                    /* Corrección de la "y" cortada: Añadimos un pequeño padding al contenedor del logo para dar espacio */
                    padding-bottom: 3px; 
                }
                
                .logo-store {
                    color: #fff; /* Explicitly ensure 'Store' is white */
                }
                
                .logo-ly {
                    /* El gradiente se aplica inline */
                    display: inline;
                    font-weight: inherit; /* Maintain the bold style */
                    font-size: inherit; /* Maintain the font size */
                    /* Corrección de la "y" cortada: Se añade un pequeño padding a la derecha */
                    padding-right: 2px;
                }

                .nav-desktop {
                    display: flex;
                    align-items: center;
                    gap: 1.6rem;
                }

                .nav-link {
                    color: #fff !important;
                    font-weight: 600;
                    font-size: 1.1rem;
                    background: none;
                    border: none;
                    cursor: pointer;
                    padding: 0.7rem 1.3rem;
                    border-radius: 8px;
                    font-family: 'Segoe UI', 'Helvetica Neue', sans-serif;
                    transition: color 0.2s ease;
                    display: inline-block;
                }

                .nav-link:hover {
                    background-color: transparent;
                    color: #A9A9A9 !important;
                }

                .get-started-button {
                    color: #000;
                    font-weight: 700;
                    font-size: 0.95rem;
                    padding: 0.6rem 1.2rem;
                    border-radius: 10px;
                    border: none;
                    font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
                    letter-spacing: 0.05em;
                    cursor: pointer;
                    transition: all 0.3s ease-in-out;
                    text-transform: uppercase;
                }

                .get-started-button:hover {
                    box-shadow: 0 0 20px ${getStartedButtonMist}, inset 0 0 10px ${getStartedButtonMist};
                    transform: translateY(-1px);
                    filter: brightness(1.05);
                }

                .menu-toggle {
                    display: none;
                    flex-direction: column;
                    justify-content: center;
                    gap: 5px;
                    background: transparent;
                    border: none;
                    cursor: pointer;
                }

                .menu-toggle span {
                    width: 24px;
                    height: 2px;
                    background-color: #fff;
                    display: block;
                }

                .mobile-menu {
                    position: absolute;
                    top: 100%;
                    right: 1rem;
                    background-color: #15102b;
                    border-radius: 1rem;
                    padding: 1.2rem;
                    display: flex;
                    flex-direction: column;
                    gap: 1rem;
                    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
                    z-index: 999;
                    min-width: 180px;
                }

                .mobile-button {
                    background: none;
                    color: #fff !important;
                    font-size: 1.1rem;
                    font-weight: 600;
                    border: none;
                    padding: 0.7rem 1.2rem;
                    border-radius: 8px;
                    text-align: left;
                    font-family: 'Segoe UI', 'Helvetica Neue', sans-serif;
                    transition: color 0.2s ease;
                }

                .mobile-button:hover {
                    background-color: transparent;
                    color: #A9A9A9 !important;
                }

                @media (max-width: 768px) {
                    .menu-toggle {
                        display: flex;
                    }

                    .nav-desktop {
                        display: none;
                    }
                }

                @media (min-width: 769px) {
                    .mobile-menu {
                        display: none;
                    }
                }
            `}</style>
        </header>
    )
}