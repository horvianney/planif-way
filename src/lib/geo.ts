import type { Delivery, GeoPoint } from "@/types/planif";

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Distance à vol d'oiseau entre deux coordonnées GPS (formule de Haversine).
 */
export function haversineMeters(a: Pick<GeoPoint, "lat" | "lng">, b: Pick<GeoPoint, "lat" | "lng">): number {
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
 * Trie une liste de livraisons éligibles par l'algorithme du plus proche voisin
 * à partir d'un point d'origine, sans retour au point de départ.
 */
function orderGroupNearestNeighbor(
  origin: Pick<GeoPoint, "lat" | "lng">,
  items: Delivery[],
): { ordered: Delivery[]; lastPoint: Pick<GeoPoint, "lat" | "lng">; totalMeters: number } {
  const remaining = [...items];
  const ordered: Delivery[] = [];
  let cursor: Pick<GeoPoint, "lat" | "lng"> = origin;
  let totalMeters = 0;

  while (remaining.length > 0) {
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      if (item.lat === null || item.lng === null) continue;
      const d = haversineMeters(cursor, { lat: item.lat, lng: item.lng });
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) {
      // Livraisons non résolues (sans coordonnées) conservées à la fin du groupe
      for (const unresolved of remaining) {
        ordered.push({ ...unresolved, distanceFromPrevMeters: null });
      }
      break;
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    totalMeters += bestDist;
    ordered.push({
      ...chosen,
      distanceFromPrevMeters: bestDist,
    });
    if (chosen.lat !== null && chosen.lng !== null) {
      cursor = { lat: chosen.lat, lng: chosen.lng };
    }
  }

  return { ordered, lastPoint: cursor, totalMeters };
}

export interface RouteCalculationResult {
  deliveries: Delivery[];
  totalRemainingMeters: number;
}

/**
 * Calcule ou recalcule l'ordre des arrêts restants depuis `origin` :
 * 1. Conserve les livraisons déjà livrées en tête (dans leur ordre d'exécution).
 * 2. Trie les livraisons "à faire" (`pending`) au plus proche voisin depuis `origin`.
 * 3. Trie les livraisons reportées (`deferred`) en fin de tournée depuis le dernier arrêt "à faire".
 * 4. Conserve les livraisons annulées (`cancelled`) hors calcul pour l'historique.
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
