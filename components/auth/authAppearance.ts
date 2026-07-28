/**
 * Clerk appearance overrides for the auth PAGES only (sign-in / sign-up).
 *
 * The global `<ClerkProvider>` in app/providers.tsx keeps sensible dark
 * defaults for every Clerk surface across the app (UserButton dropdown,
 * OrganizationSwitcher, UserProfile …). Those surfaces render as small
 * bordered cards and MUST keep their chrome.
 *
 * The full-page sign-in / sign-up experience is different: the widget sits
 * inside our own split-screen <AuthShell>, directly on the navy form panel.
 * So here we DISSOLVE the card (transparent, no border, no shadow, no padding)
 * and let the form breathe like a native page — the clean, airy composition
 * of a premium auth screen (IBM Cloud / Linear / Vercel). This object is
 * merged OVER the provider defaults and applied only via the `appearance`
 * prop on <SignIn> / <SignUp>, so it never leaks to the rest of the app.
 */

const ACCENT = '#4B83F0';
const ACCENT_HOVER = '#5C90F5';
const TEXT = '#f5f5f7';
const TEXT_SECONDARY = 'rgba(255,255,255,0.55)';
const TEXT_TERTIARY = 'rgba(255,255,255,0.34)';
const FIELD_BG = 'rgba(255,255,255,0.04)';
const FIELD_BG_HOVER = 'rgba(255,255,255,0.06)';
const FIELD_BORDER = 'rgba(255,255,255,0.10)';

export const authAppearance = {
  variables: {
    colorPrimary: ACCENT,
    colorText: TEXT,
    colorTextSecondary: TEXT_SECONDARY,
    colorBackground: 'transparent',
    colorInputBackground: FIELD_BG,
    colorInputText: TEXT,
    borderRadius: '10px',
    fontFamily: 'inherit',
    spacingUnit: '1rem',
  },
  layout: {
    // We render our own brand lockup in the art panel; hide Clerk's.
    logoPlacement: 'none' as const,
    socialButtonsPlacement: 'top' as const,
    socialButtonsVariant: 'blockButton' as const,
    showOptionalFields: true,
    helpPageUrl: undefined,
  },
  elements: {
    // Widget shell — no width cap, our shell handles centering + max-width.
    rootBox: {
      width: '100%',
    },
    // ── Dissolve the card entirely: the form floats on the panel ──────────
    card: {
      backgroundColor: 'transparent',
      border: 'none',
      boxShadow: 'none',
      padding: '0',
      width: '100%',
      gap: '1.25rem',
    },
    cardBox: {
      backgroundColor: 'transparent',
      border: 'none',
      boxShadow: 'none',
      width: '100%',
    },
    main: {
      gap: '1.5rem',
    },

    // ── Header — large, tight, elegant (the page's own title) ─────────────
    header: {
      textAlign: 'left',
      gap: '0.4rem',
      marginBottom: '0.25rem',
    },
    headerTitle: {
      color: TEXT,
      fontSize: '1.6rem',
      fontWeight: '600',
      letterSpacing: '-0.02em',
      lineHeight: '1.15',
    },
    headerSubtitle: {
      color: TEXT_SECONDARY,
      fontSize: '0.925rem',
      lineHeight: '1.5',
    },

    // ── Social buttons — understated, precise ─────────────────────────────
    socialButtons: {
      gap: '0.6rem',
    },
    socialButtonsBlockButton: {
      backgroundColor: FIELD_BG,
      border: `1px solid ${FIELD_BORDER}`,
      color: TEXT,
      borderRadius: '10px',
      height: '2.85rem',
      transition: 'background-color .18s ease, border-color .18s ease',
      '&:hover': {
        backgroundColor: FIELD_BG_HOVER,
        borderColor: 'rgba(255,255,255,0.16)',
      },
    },
    socialButtonsBlockButtonText: {
      color: TEXT,
      fontWeight: '500',
    },
    socialButtonsProviderIcon: {
      width: '1.05rem',
      height: '1.05rem',
    },

    // ── Divider ───────────────────────────────────────────────────────────
    dividerLine: {
      backgroundColor: 'rgba(255,255,255,0.08)',
    },
    dividerText: {
      color: TEXT_TERTIARY,
      fontSize: '0.75rem',
      textTransform: 'uppercase',
      letterSpacing: '0.08em',
    },

    // ── Fields ────────────────────────────────────────────────────────────
    formFieldLabel: {
      color: TEXT_SECONDARY,
      fontSize: '0.82rem',
      fontWeight: '500',
      marginBottom: '0.3rem',
    },
    formFieldInput: {
      backgroundColor: FIELD_BG,
      border: `1px solid ${FIELD_BORDER}`,
      color: TEXT,
      borderRadius: '10px',
      height: '2.85rem',
      fontSize: '0.95rem',
      transition: 'border-color .18s ease, box-shadow .18s ease, background-color .18s ease',
      '&:hover': {
        backgroundColor: FIELD_BG_HOVER,
      },
      '&:focus': {
        backgroundColor: FIELD_BG_HOVER,
        borderColor: ACCENT,
        boxShadow: `0 0 0 3px rgba(75,131,240,0.20)`,
      },
    },
    formFieldInputShowPasswordButton: {
      color: TEXT_TERTIARY,
      '&:hover': { color: TEXT_SECONDARY },
    },
    otpCodeFieldInput: {
      backgroundColor: FIELD_BG,
      border: `1px solid ${FIELD_BORDER}`,
      color: TEXT,
      borderRadius: '10px',
      '&:focus': {
        borderColor: ACCENT,
        boxShadow: `0 0 0 3px rgba(75,131,240,0.20)`,
      },
    },

    // ── Primary button — confident, full width, subtle lift ───────────────
    formButtonPrimary: {
      backgroundColor: ACCENT,
      backgroundImage: 'none',
      color: '#ffffff',
      fontWeight: '600',
      fontSize: '0.95rem',
      letterSpacing: '0',
      textTransform: 'none',
      borderRadius: '10px',
      height: '2.9rem',
      boxShadow: '0 1px 0 rgba(255,255,255,0.10) inset, 0 6px 18px -8px rgba(75,131,240,0.7)',
      transition: 'background-color .18s ease, transform .12s ease, box-shadow .18s ease',
      '&:hover': {
        backgroundColor: ACCENT_HOVER,
        boxShadow: '0 1px 0 rgba(255,255,255,0.12) inset, 0 10px 24px -8px rgba(75,131,240,0.85)',
      },
      '&:active': {
        transform: 'translateY(0.5px)',
      },
      '&:focus': {
        boxShadow: `0 0 0 3px rgba(75,131,240,0.35)`,
      },
    },

    // ── Identity preview (e.g. after entering email) ──────────────────────
    identityPreview: {
      backgroundColor: FIELD_BG,
      border: `1px solid ${FIELD_BORDER}`,
      borderRadius: '10px',
    },
    identityPreviewText: { color: TEXT },
    identityPreviewEditButton: { color: ACCENT },

    // ── Footer action ("Don't have an account? Sign up") ──────────────────
    footer: {
      // keep footer, but the provider already hides Clerk branding row
      background: 'transparent',
      borderTop: 'none',
    },
    footerAction: {
      marginTop: '0.25rem',
    },
    footerActionText: {
      color: TEXT_TERTIARY,
      fontSize: '0.875rem',
    },
    footerActionLink: {
      color: ACCENT,
      fontWeight: '500',
      '&:hover': { color: ACCENT_HOVER },
    },
    formResendCodeLink: {
      color: ACCENT,
      '&:hover': { color: ACCENT_HOVER },
    },

    // ── Alerts / errors ───────────────────────────────────────────────────
    formFieldErrorText: {
      color: '#f87171',
      fontSize: '0.8rem',
    },
    alert: {
      backgroundColor: 'rgba(239,68,68,0.10)',
      border: '1px solid rgba(239,68,68,0.22)',
      borderRadius: '10px',
    },
    alertText: {
      color: '#fca5a5',
    },
  },
};

export type AuthAppearance = typeof authAppearance;
