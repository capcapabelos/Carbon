// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// Origen: openmetadata-ui/src/main/resources/ui/src/constants/
//   Color.constants.ts · profiler.constant.ts · Chart.constants.ts
// Copiado verbatim (sólo los valores que usan los widgets portados).
// ═══════════════════════════════════════════════════════════════════
export const GREEN_3 = '#48CA9E';
export const RED_3 = '#F24822';
export const GREY_200 = '#DDE3EA';
export const YELLOW_2 = '#FFBE0E';   // Aborted
export const TEXT_GREY_MUTED = '#757575';

export const BLUE_2 = '#2E9CFF';
export const PRIMARY_COLOR = '#0968DA';
export const WHITE_COLOR = '#FFFFFF';

export const CHART_SMALL_SIZE = { width: 120, height: 120 };

/** Chart.constants.ts — los tres esquemas de las series de estado.
 *  `gradientEndColor` es blanco en OM porque su fondo es blanco; aquí el lienzo
 *  es oscuro, así que el degradado muere en transparente. Es la ÚNICA
 *  desviación de color del port, y es obligada: sobre `--ws-canvas` un
 *  degradado a blanco deja un halo claro donde el original no tiene nada. */
export interface AreaChartColorScheme {
  gradientStartColor: string;
  gradientEndColor: string;
  strokeColor: string;
}
export const SUCCESS_CHART_COLOR_SCHEME: AreaChartColorScheme = {
  gradientStartColor: GREEN_3, gradientEndColor: 'transparent', strokeColor: GREEN_3,
};
export const ABORTED_CHART_COLOR_SCHEME: AreaChartColorScheme = {
  gradientStartColor: YELLOW_2, gradientEndColor: 'transparent', strokeColor: YELLOW_2,
};
export const FAILED_CHART_COLOR_SCHEME: AreaChartColorScheme = {
  gradientStartColor: RED_3, gradientEndColor: 'transparent', strokeColor: RED_3,
};

/** profiler.constant.ts → TEST_CASE_STATUS_LABELS, con el locale es-ES de OM. */
export const TEST_CASE_STATUS_LABELS: Record<string, string> = {
  Success: 'Éxito',
  Failed: 'Fallido',
  Aborted: 'Abortado',
  Queued: 'En cola',
};

export const TEST_CASE_STATUS_COLORS: Record<string, string> = {
  Success: GREEN_3,
  Failed: RED_3,
  Aborted: YELLOW_2,
  Queued: TEXT_GREY_MUTED,
};

/** utils/date-time/DateTimeUtils.ts → formatDate, en el formato de su locale. */
export const formatDate = (ts: number | null | undefined, short = false): string => {
  if (!ts) return '--';
  return new Date(ts).toLocaleDateString('es-ES', short
    ? { day: '2-digit', month: 'short' }
    : { day: '2-digit', month: 'short', year: 'numeric' });
};

export const formatDateTime = (ts: number | null | undefined): string => {
  if (!ts) return '--';
  return new Date(ts).toLocaleString('es-ES',
    { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** utils/date-time/DateTimeUtils.ts → convertMillisecondsToHumanReadableFormat.
 *  Portado sin luxon: sus `duration.as(unit)` son divisiones fijas, y las
 *  unidades del original son 1M = 30d y 1Y = 12M — no meses de calendario.
 *  Copiar la aritmética exacta importa: es la cifra que la tarjeta enseña. */
export function convertMillisecondsToHumanReadableFormat(ms: number, length?: number): string {
  if (ms === 0 || (ms > 0 && ms < 1000)) return '0s';
  const neg = ms < 0;
  const abs = Math.abs(ms);

  const s = abs / 1000, m = s / 60, h = m / 60, d = h / 24;
  const parts: string[] = [];
  const years = Math.floor(d / 365);
  const months = Math.floor(d / 30) % 12;
  const days = Math.floor(d) % 30;
  const hours = Math.floor(h) % 24;
  const minutes = Math.floor(m) % 60;
  const seconds = Math.floor(s) % 60;

  if (years > 0) parts.push(`${years}Y`);
  if (months > 0) parts.push(`${months}M`);
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0) parts.push(`${seconds}s`);

  if (parts.length === 0) return '0s';
  const out = length && parts.length > length ? parts.slice(0, length).join(' ') : parts.join(' ');
  return neg ? `-${out}` : out;
}

export const INITIAL_DATA_ASSETS_COVERAGE_STATES = {
  covered: 0,
  notCovered: 0,
  total: 0,
};

/** utils/NumberUtils.ts — formatNumberWithComma */
export const formatNumberWithComma = (n: number) => n.toLocaleString('en-US');
