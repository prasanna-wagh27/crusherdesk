/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin when it is not the page's own origin (production without a shared reverse proxy). */
  readonly VITE_API_URL?: string;
}
