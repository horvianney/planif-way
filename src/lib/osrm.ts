import type { GeoPoint } from "@/types/planif";

const OSRM_BASE = "https://router.project-osrm.org";
const OSRM_TIMEOUT_MS = 6500;

export interface OsrmRouteResult {
  legDistancesMeters: number[];
  geometry: Array<[number, number]>;
}

/**
 * Récupère les distances routières exactes (en mètres) depuis `startPoint`
 * vers chaque destination via l'API OSRM Table (1 seule requête HTTP).
 */
export async function fetchOsrmDistancesFromStart(
  startPoint: Pick<GeoPoint, "lat" | "lng">,
  destinations: Array<Pick<GeoPoint, "lat" | "lng">>,
  fetcher: typeof fetch = fetch,
): Promise<number[] | null> {
  if (destinations.length === 0) return [];

  const coords = [startPoint, ...destinations]
    .map((p) => `${p.lng},${p.lat}`)
    .join(";");
  const url = `${OSRM_BASE}/table/v1/driving/${coords}?sources=0&annotations=distance`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);

  try {
    const res = await fetcher(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      code?: string;
      distances?: Array<Array<number | null>>;
    };
    if (data.code !== "Ok" || !Array.isArray(data.distances?.[0])) return null;

    const row = data.distances[0];
    const result = destinations.map((_, i) => {
      const val = row[i + 1];
      return typeof val === "number" && Number.isFinite(val) ? val : -1;
    });
    return result.every((v) => v >= 0) ? result : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Récupère le tracé routier réel (GeoJSON) et les distances par étape
 * pour l'ordre de tournée donné via l'API OSRM Route.
 */
export async function fetchOsrmRouteGeometry(
  origin: Pick<GeoPoint, "lat" | "lng">,
  orderedStops: Array<Pick<GeoPoint, "lat" | "lng">>,
  fetcher: typeof fetch = fetch,
): Promise<OsrmRouteResult | null> {
  if (orderedStops.length === 0) return null;

  const coords = [origin, ...orderedStops]
    .map((p) => `${p.lng},${p.lat}`)
    .join(";");
  const url = `${OSRM_BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OSRM_TIMEOUT_MS);

  try {
    const res = await fetcher(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      code?: string;
      routes?: Array<{
        legs?: Array<{ distance?: number }>;
        geometry?: { coordinates?: Array<[number, number]> };
      }>;
    };

    const route = data.routes?.[0];
    if (data.code !== "Ok" || !route) return null;

    const legDistancesMeters = (route.legs ?? []).map((leg) =>
      typeof leg.distance === "number" && Number.isFinite(leg.distance)
        ? leg.distance
        : 0,
    );
    const geometry: Array<[number, number]> = (route.geometry?.coordinates ?? []).map(
      ([lng, lat]) => [lat, lng],
    );

    if (geometry.length < 2) return null;
    return { legDistancesMeters, geometry };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
