import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiClient, RequestOptions } from "./index.ts";

/** Keep data from different logins/devices in separate cache namespaces. */
export const apiQueryKey = (client: ApiClient, key: readonly unknown[]) =>
  ["crusherdesk", client.cacheScope, ...key] as const;

export function apiQuery<T>(
  client: ApiClient,
  key: readonly unknown[],
  request: (api: ApiClient, options: RequestOptions) => Promise<T>,
) {
  return queryOptions({
    queryKey: apiQueryKey(client, key),
    queryFn: ({ signal }) => request(client, { signal }),
  });
}

export function useApiQuery<T>(
  client: ApiClient,
  key: readonly unknown[],
  request: (api: ApiClient, options: RequestOptions) => Promise<T>,
) {
  return useQuery(apiQuery(client, key, request));
}

export function useApiMutation<T, Input>(
  client: ApiClient,
  request: (api: ApiClient, input: Input) => Promise<T>,
  invalidate: readonly (readonly unknown[])[],
) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => request(client, input),
    onSuccess: () =>
      Promise.all(invalidate.map((key) => cache.invalidateQueries({ queryKey: apiQueryKey(client, key) }))),
  });
}
