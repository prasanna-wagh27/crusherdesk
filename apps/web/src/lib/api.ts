import { type ApiClient, createApiClient } from "@crusherdesk/api-client";

/** The API origin: same origin as the page (Vite proxies /v1 in dev) unless VITE_API_URL says otherwise. */
const baseUrl = () => (import.meta.env.VITE_API_URL as string | undefined) || window.location.origin;

/**
 * The login is a cookie the API sets (httpOnly, never readable by this code), so no token is kept in
 * storage. The cache scope separates one login's cached answers from the next on a shared PC.
 */
export function createWebApi(scope: string, deviceId?: string, companyCode?: string | null): ApiClient {
  return createApiClient({
    baseUrl: baseUrl(),
    cacheScope: scope,
    session: () => ({ deviceId, companyCode }),
    fetch: (input, init) => window.fetch(input, init),
  });
}

export type { ApiClient };
