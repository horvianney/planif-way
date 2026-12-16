export type Platform = "android" | "iphone";
export type NavApp = "google-maps" | "waze" | "organic-maps";
export type DeliveryStatus = "pending" | "delivered" | "deferred" | "cancelled";
export type TourStatus = "draft" | "active" | "completed";
export type RoundingStepFcfa = 1 | 25 | 50 | 100;

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy?: number;
  label?: string;
}

export interface FavoriteStart {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

export interface Delivery {
  id: string;
  tourId: string;
  lat: number | null;
  lng: number | null;
  rawInput: string;
  resolvedUrl?: string;
  resolutionStatus: "resolved" | "pending_network" | "invalid";
  resolutionError?: string;
  name: string;
  area?: string;
  phone: string;
  /** Montant total à encaisser = packageAmount + deliveryFee */
  amount: number;
  /** Montant du colis / commande (optionnel) */
  packageAmount?: number;
  /** Frais de livraison calculés au mètre (ou saisis manuellement) */
  deliveryFee?: number;
  /** Vrai si le livreur a modifié les frais de livraison manuellement */
  feeManualOverride?: boolean;
  /** Distance depuis le point de départ en mètres (utilisée pour le tarif) */
  distanceFromStartMeters?: number | null;
  /** Source de la distance calculée */
  distanceSource?: "osrm" | "haversine";
  status: DeliveryStatus;
  orderIndex: number;
  distanceFromPrevMeters: number | null;
  createdAt: number;
  deliveredAt?: number;
}

export interface Tour {
  id: string;
  startedAt: number;
  endedAt?: number;
  startPoint: GeoPoint | null;
  status: TourStatus;
  deliveries: Delivery[];
  /** Tracé routier OSRM [lat, lng][] si disponible */
  routeGeometry?: Array<[number, number]>;
}

export interface AppSettings {
  navApp: NavApp;
  alwaysUseNavApp: boolean;
  currency: "FCFA";
  defaultCountryCode: string;
  darkMode: boolean;
  onboardingCompleted: boolean;
  simulatedOffline: boolean;
  favoriteStarts: FavoriteStart[];
  pricingEnabled: boolean;
  pricePerMeterFcfa: number;
  roundingStepFcfa: RoundingStepFcfa;
}

export const MAX_DELIVERIES_PER_TOUR = 10;
