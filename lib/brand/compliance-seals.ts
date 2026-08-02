/**
 * The compliance seals shown on the auth panel and in the landing footer.
 *
 * One list, two surfaces — the paths and the alt text are the kind of thing
 * that silently drifts apart when each surface keeps its own copy. Sizes are
 * the files' intrinsic dimensions; each surface pins the rendered height in
 * CSS and lets `object-fit` keep the ratio.
 *
 * All three PNGs carry a real alpha channel (transparent corners, verified),
 * so they sit directly on both the dark auth panel and the white footer with
 * no plate behind them.
 */
export type ComplianceSeal = {
  src: string;
  alt: string;
  width: number;
  height: number;
};

export const COMPLIANCE_SEALS: ComplianceSeal[] = [
  { src: '/images/hipaa.png', alt: 'HIPAA Seal of Compliance', width: 370, height: 199 },
  { src: '/images/soc2.png', alt: 'AICPA SOC 2 for Service Organizations', width: 300, height: 300 },
  { src: '/images/eu.png', alt: 'EU General Data Protection Regulation (GDPR)', width: 1024, height: 1024 },
];
