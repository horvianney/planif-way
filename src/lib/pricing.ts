import { haversineMeters } from "@/lib/geo";
import type { AppSettings, Delivery, GeoPoint, RoundingStepFcfa } from "@/types/planif";

export function roundFcfa(rawAmount: number, step: RoundingStepFcfa): number {
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0;
  if (step <= 1) return Math.round(rawAmount);
  return Math.round(rawAmount / step) * step;
}

export function computeDeliveryFeeFromMeters(
  distanceMeters: number | null | undefined,
  pricePerMeterFcfa: number,
  roundingStepFcfa: RoundingStepFcfa,
): number {
  if (
    distanceMeters === null ||
    distanceMeters === undefined ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters <= 0 ||
    !Number.isFinite(pricePerMeterFcfa) ||
    pricePerMeterFcfa <= 0
  ) {
    return 0;
  }
  return roundFcfa(distanceMeters * pricePerMeterFcfa, roundingStepFcfa);
}

/**
 * Calcule les frais de livraison depuis le point de départ (en mètres)
 * et met à jour le total à encaisser (Montant colis + Frais de livraison).
 */
export function applyDeliveryPricing(
  delivery: Delivery,
  startPoint: Pick<GeoPoint, "lat" | "lng"> | null,
  settings: Pick<AppSettings, "pricingEnabled" | "pricePerMeterFcfa" | "roundingStepFcfa">,
): Delivery {
  let distanceFromStartMeters = delivery.distanceFromStartMeters ?? null;
  let distanceSource = delivery.distanceSource;

  if (
    distanceFromStartMeters === null &&
    startPoint &&
    delivery.lat !== null &&
    delivery.lng !== null
  ) {
    distanceFromStartMeters = haversineMeters(startPoint, {
      lat: delivery.lat,
      lng: delivery.lng,
    });
    distanceSource = "haversine";
  }

  const hasSeparateFields =
    delivery.packageAmount !== undefined || delivery.deliveryFee !== undefined;
  const packageAmount =
    delivery.packageAmount ?? (hasSeparateFields ? 0 : delivery.amount || 0);

  let deliveryFee = delivery.deliveryFee ?? 0;
  if (settings.pricingEnabled && !delivery.feeManualOverride) {
    deliveryFee = computeDeliveryFeeFromMeters(
      distanceFromStartMeters,
      settings.pricePerMeterFcfa,
      settings.roundingStepFcfa,
    );
  }

  return {
    ...delivery,
    distanceFromStartMeters,
    distanceSource,
    packageAmount,
    deliveryFee,
    amount: Math.max(0, packageAmount + deliveryFee),
  };
}
