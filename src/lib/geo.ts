import type { Delivery, GeoPoint } from "@/types/planif";

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Distance à vol d'oiseau entre deux coordonnées GPS (formule de Haversine).
 */
export function haversineMeters(
  a: Pick<GeoPoint, "lat" | "lng">,
  b: Pick<GeoPoint, "lat" | "lng">,
): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Formate une distance selon le cahier des charges :
 * - en mètres sous 1 km (ex: "850 m")
 * - en kilomètres avec 1 décimale au-delà (ex: "2,4 km")
 */
export function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return "—";
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  const km = meters / 1000;
  return `${km.toFixed(1).replace(".", ",")} km`;
}

export function areCoordinatesDuplicate(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  thresholdMeters = 15,
): boolean {
  return haversineMeters(a, b) <= thresholdMeters;
}

/**
 * Amélioration locale 2-opt sur trajet ouvert (sans retour au départ)
 * pour supprimer les croisements après le tri du plus proche voisin.
 */
function improveOpenPath2Opt(
  origin: Pick<GeoPoint, "lat" | "lng">,
  resolvedStops: Delivery[],
): Delivery[] {
  const n = resolvedStops.length;
  if (n < 3) return resolvedStops;

  const route = [...resolvedStops];
  const pointOf = (idx: number): Pick<GeoPoint, "lat" | "lng"> =>
    idx < 0 ? origin : { lat: route[idx].lat!, lng: route[idx].lng! };

  let improved = true;
  let passes = 0;
  while (improved && passes < 20) {
    improved = false;
    passes += 1;

    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const prev = pointOf(i - 1);
        const a = pointOf(i);
        const b = pointOf(j);
        const next = j + 1 < n ? pointOf(j + 1) : null;

        const currentCost =
          haversineMeters(prev, a) + (next ? haversineMeters(b, next) : 0);
        const swappedCost =
          haversineMeters(prev, b) + (next ? haversineMeters(a, next) : 0);

        if (swappedCost + 1e-3 < currentCost) {
          let lo = i;
          let hi = j;
          while (lo < hi) {
            const tmp = route[lo];
            route[lo] = route[hi];
            route[hi] = tmp;
            lo += 1;
            hi -= 1;
          }
          improved = true;
        }
      }
    }
  }

  return route;
}

function attachLegDistances(
  origin: Pick<GeoPoint, "lat" | "lng">,
  items: Delivery[],
): { ordered: Delivery[]; lastPoint: Pick<GeoPoint, "lat" | "lng">; totalMeters: number } {
  let cursor: Pick<GeoPoint, "lat" | "lng"> = origin;
  let totalMeters = 0;
  const ordered = items.map((item) => {
    if (item.lat === null || item.lng === null) {
      return { ...item, distanceFromPrevMeters: null };
    }
    const d = haversineMeters(cursor, { lat: item.lat, lng: item.lng });
    totalMeters += d;
    cursor = { lat: item.lat, lng: item.lng };
    return { ...item, distanceFromPrevMeters: d };
  });
  return { ordered, lastPoint: cursor, totalMeters };
}

function orderGroupNearestNeighbor(
  origin: Pick<GeoPoint, "lat" | "lng">,
  items: Delivery[],
): { ordered: Delivery[]; lastPoint: Pick<GeoPoint, "lat" | "lng">; totalMeters: number } {
  const remaining = items.filter((i) => i.lat !== null && i.lng !== null);
  const unresolved = items.filter((i) => i.lat === null || i.lng === null);
  const nnOrder: Delivery[] = [];
  let cursor: Pick<GeoPoint, "lat" | "lng"> = origin;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const d = haversineMeters(cursor, { lat: item.lat!, lng: item.lng! });
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    nnOrder.push(chosen);
    cursor = { lat: chosen.lat!, lng: chosen.lng! };
  }

  const optimized = improveOpenPath2Opt(origin, nnOrder);
  return attachLegDistances(origin, [...optimized, ...unresolved]);
}

export interface RouteCalculationResult {
  deliveries: Delivery[];
  totalRemainingMeters: number;
}

/**
 * Calcule ou recalcule l'ordre des arrêts restants depuis `origin`
 * (Plus Proche Voisin + optimisation locale 2-opt, sans retour au départ).
 */
export function calculateNearestNeighborRoute(
  origin: Pick<GeoPoint, "lat" | "lng">,
  deliveries: Delivery[],
): RouteCalculationResult {
  const delivered = deliveries
    .filter((d) => d.status === "delivered")
    .sort((a, b) => (a.deliveredAt ?? a.orderIndex) - (b.deliveredAt ?? b.orderIndex));

  const pending = deliveries.filter((d) => d.status === "pending");
  const deferred = deliveries.filter((d) => d.status === "deferred");
  const cancelled = deliveries.filter((d) => d.status === "cancelled");

  const pendingResult = orderGroupNearestNeighbor(origin, pending);
  const deferredResult = orderGroupNearestNeighbor(pendingResult.lastPoint, deferred);

  const combinedActive = [...pendingResult.ordered, ...deferredResult.ordered];
  const reindexed: Delivery[] = [
    ...delivered.map((d, idx) => ({ ...d, orderIndex: idx })),
    ...combinedActive.map((d, idx) => ({ ...d, orderIndex: delivered.length + idx })),
    ...cancelled.map((d, idx) => ({
      ...d,
      distanceFromPrevMeters: null,
      orderIndex: delivered.length + combinedActive.length + idx,
    })),
  ];

  return {
    deliveries: reindexed,
    totalRemainingMeters: pendingResult.totalMeters + deferredResult.totalMeters,
  };
}

/**
 * Recalcule uniquement les distances étape par étape après une réorganisation manuelle.
 */
export function recomputeDistancesForOrder(
  origin: Pick<GeoPoint, "lat" | "lng">,
  deliveries: Delivery[],
): RouteCalculationResult {
  const delivered = deliveries.filter((d) => d.status === "delivered");
  const active = deliveries.filter(
    (d) => d.status === "pending" || d.status === "deferred",
  );
  const cancelled = deliveries.filter((d) => d.status === "cancelled");

  const lastDelivered = [...delivered]
    .reverse()
    .find((d) => d.lat !== null && d.lng !== null);
  const activeOrigin = lastDelivered
    ? { lat: lastDelivered.lat!, lng: lastDelivered.lng! }
    : origin;

  const attached = attachLegDistances(activeOrigin, active);
  const reindexed: Delivery[] = [
    ...delivered.map((d, idx) => ({ ...d, orderIndex: idx })),
    ...attached.ordered.map((d, idx) => ({ ...d, orderIndex: delivered.length + idx })),
    ...cancelled.map((d, idx) => ({
      ...d,
      distanceFromPrevMeters: null,
      orderIndex: delivered.length + attached.ordered.length + idx,
    })),
  ];

  return {
    deliveries: reindexed,
    totalRemainingMeters: attached.totalMeters,
  };
}
