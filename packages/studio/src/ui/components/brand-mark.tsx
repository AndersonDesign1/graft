/**
 * Graft's mark, the seamed period: the full stop of the wordmark, cut once at
 * 30 degrees and joined again. This is the small version, drawn for 24px and
 * under, with a wider cut that survives the pixel grid. One colour, always:
 * it takes the text colour, so it is ink in light and bright in dark.
 */
const SMALL =
  "M6.70 52.75 L6.74 53.27 L6.84 53.79 L7.01 54.28 L7.24 54.75 L7.53 55.19 L7.87 55.58 L8.27 55.92 L8.70 56.21 L9.17 56.45 L9.67 56.61 L10.18 56.72 L10.70 56.75 L50.70 56.75 L51.22 56.72 L51.74 56.61 L52.23 56.45 L52.70 56.21 L53.14 55.92 L53.53 55.58 L53.87 55.19 L54.17 54.75 L54.40 54.28 L54.56 53.79 L54.67 53.27 L54.70 52.75 L54.70 22.36 L6.70 50.07Z M13.30 7.25 L12.78 7.28 L12.26 7.39 L11.77 7.55 L11.30 7.79 L10.86 8.08 L10.47 8.42 L10.13 8.81 L9.83 9.25 L9.60 9.72 L9.44 10.21 L9.33 10.73 L9.30 11.25 L9.30 41.64 L57.30 13.93 L57.30 11.25 L57.26 10.73 L57.16 10.21 L56.99 9.72 L56.76 9.25 L56.47 8.81 L56.13 8.42 L55.73 8.08 L55.30 7.79 L54.83 7.55 L54.33 7.39 L53.82 7.28 L53.30 7.25Z";

export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      className="wordmark-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <path fill="currentColor" d={SMALL} />
    </svg>
  );
}
