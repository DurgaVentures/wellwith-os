/**
 * Explicit browser origins accepted by Firebase callable endpoints.
 * Add future custom domains here; CORS is not an authorization mechanism.
 */
export const callableCors = [
  'https://durgaventures.github.io',
  /^http:\/\/localhost(?::\d+)?$/
];
