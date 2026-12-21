/**
 * Graft's mark, the seamed period: the wordmark's square full stop, cut once
 * at 30 degrees and joined again. This is the small version, with the wider
 * cut that stays open at 24px and under, on a 64-unit grid. The same path as
 * Studio's `brand-mark.tsx` and `public/brand/graft-mark-small-*.svg`.
 */
export const MARK_PATH =
  "M6.70 52.75 L6.74 53.27 L6.84 53.79 L7.01 54.28 L7.24 54.75 L7.53 55.19 L7.87 55.58 L8.27 55.92 L8.70 56.21 L9.17 56.45 L9.67 56.61 L10.18 56.72 L10.70 56.75 L50.70 56.75 L51.22 56.72 L51.74 56.61 L52.23 56.45 L52.70 56.21 L53.14 55.92 L53.53 55.58 L53.87 55.19 L54.17 54.75 L54.40 54.28 L54.56 53.79 L54.67 53.27 L54.70 52.75 L54.70 22.36 L6.70 50.07Z M13.30 7.25 L12.78 7.28 L12.26 7.39 L11.77 7.55 L11.30 7.79 L10.86 8.08 L10.47 8.42 L10.13 8.81 L9.83 9.25 L9.60 9.72 L9.44 10.21 L9.33 10.73 L9.30 11.25 L9.30 41.64 L57.30 13.93 L57.30 11.25 L57.26 10.73 L57.16 10.21 L56.99 9.72 L56.76 9.25 L56.47 8.81 L56.13 8.42 L55.73 8.08 L55.30 7.79 L54.83 7.55 L54.33 7.39 L53.82 7.28 L53.30 7.25Z";

/**
 * The full-size mark, with the narrower cut, for anything drawn larger than
 * 24px. The same path as `public/brand/graft-mark-*.svg`.
 */
export const MARK_PATH_LARGE =
  "M6.70 52.75 L6.74 53.27 L6.84 53.79 L7.01 54.28 L7.24 54.75 L7.53 55.19 L7.87 55.58 L8.27 55.92 L8.70 56.21 L9.17 56.45 L9.67 56.61 L10.18 56.72 L10.70 56.75 L50.70 56.75 L51.22 56.72 L51.74 56.61 L52.23 56.45 L52.70 56.21 L53.14 55.92 L53.53 55.58 L53.87 55.19 L54.17 54.75 L54.40 54.28 L54.56 53.79 L54.67 53.27 L54.70 52.75 L54.70 21.49 L6.70 49.20Z M13.30 7.25 L12.78 7.28 L12.26 7.39 L11.77 7.55 L11.30 7.79 L10.86 8.08 L10.47 8.42 L10.13 8.81 L9.83 9.25 L9.60 9.72 L9.44 10.21 L9.33 10.73 L9.30 11.25 L9.30 42.51 L57.30 14.80 L57.30 11.25 L57.26 10.73 L57.16 10.21 L56.99 9.72 L56.76 9.25 L56.47 8.81 L56.13 8.42 L55.73 8.08 L55.30 7.79 L54.83 7.55 L54.33 7.39 L53.82 7.28 L53.30 7.25Z";

/** The mark as an SVG string in one colour, for places that take markup or a data URI. */
export function markSvg(fill: string, size?: number, path: string = MARK_PATH): string {
  const dims = size ? ` width="${size}" height="${size}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${dims}><path fill="${fill}" d="${path}"/></svg>`;
}
