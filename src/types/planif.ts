export type Platform = "android" | "iphone";
export type NavApp = "google-maps" | "waze" | "organic-maps";
export type DeliveryStatus = "pending" | "delivered" | "deferred" | "cancelled";
export type TourStatus = "draft" | "active" | "completed";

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
  amount: number;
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
}

export const MAX_DELIVERIES_PER_TOUR = 10;
