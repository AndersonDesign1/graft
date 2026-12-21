/**
 * The sign-in providers' marks. Google's keeps its four brand colors, which
 * its sign-in guidelines require, so it is the one place in Studio that draws
 * with literal colors instead of tokens. GitHub's follows the text color.
 */

export function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.88.87 2.34.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.66 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"
      />
    </svg>
  );
}

export function GoogleMark() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M15.68 8.18c0-.57-.05-1.11-.15-1.64H8v3.1h4.3a3.68 3.68 0 0 1-1.6 2.41v2h2.58c1.51-1.39 2.4-3.44 2.4-5.87Z"
      />
      <path
        fill="#34A853"
        d="M8 16c2.16 0 3.97-.72 5.29-1.94l-2.58-2a4.8 4.8 0 0 1-7.16-2.52H.89v2.07A8 8 0 0 0 8 16Z"
      />
      <path
        fill="#FBBC05"
        d="M3.55 9.54a4.8 4.8 0 0 1 0-3.08V4.39H.89a8 8 0 0 0 0 7.22l2.66-2.07Z"
      />
      <path
        fill="#EA4335"
        d="M8 3.18c1.17 0 2.23.4 3.06 1.2l2.29-2.3A7.68 7.68 0 0 0 8 0 8 8 0 0 0 .89 4.39l2.66 2.07A4.77 4.77 0 0 1 8 3.18Z"
      />
    </svg>
  );
}
