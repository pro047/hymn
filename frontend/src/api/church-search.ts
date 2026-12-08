import { apiFetch } from "./client";
import { API_PATHS } from "./paths";

export type ChurchCandidate = {
  placeId: string;
  placeUrl: string;
  name: string;
  address: string;
};

export type ChurchSearchOutcome =
  { available: true; results: ChurchCandidate[] } | { available: false };

type ServerCandidate = { place_id: string; place_url: string; name: string; address: string };

const isCandidate = (value: unknown): value is ServerCandidate => {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.place_id === "string" &&
    typeof item.place_url === "string" &&
    typeof item.name === "string" &&
    typeof item.address === "string"
  );
};

/**
 * Searches churches through the server's Kakao relay.
 *
 * Every answer that is not a usable list — a throw, a non-2xx, `available:
 * false`, an unexpected shape — is one "unavailable" outcome. The screen has a
 * single fallback (type the church in by hand), so telling the causes apart
 * would only be information nobody acts on.
 */
export async function searchChurches(
  query: string,
  signal?: AbortSignal
): Promise<ChurchSearchOutcome> {
  try {
    const response = await apiFetch(API_PATHS.churchSearch(query), { signal });
    if (!response.ok) return { available: false };
    const payload = (await response.json()) as {
      available?: unknown;
      results?: unknown;
    } | null;
    if (payload?.available !== true || !Array.isArray(payload.results)) {
      return { available: false };
    }
    if (!payload.results.every(isCandidate)) return { available: false };
    return {
      available: true,
      results: payload.results.map((item) => ({
        placeId: item.place_id,
        placeUrl: item.place_url,
        name: item.name,
        address: item.address,
      })),
    };
  } catch {
    return { available: false };
  }
}
