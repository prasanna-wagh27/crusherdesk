/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API origin when it is not the page's own origin. */
  readonly VITE_API_URL?: string;
  /** Tenant web app URL printed in the WhatsApp handover (default: admin. → app. on this host). */
  readonly VITE_WEB_URL?: string;
}
