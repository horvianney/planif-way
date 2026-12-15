import type { NavApp } from "@/types/planif";

export function buildNavigationUrl(app: NavApp, lat: number, lng: number): string {
  if (app === "waze") {
    return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

export function buildOpenStreetMapUrl(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}

export function sanitizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, "");
}

export function buildTelUrl(phone: string): string | null {
  const clean = sanitizePhone(phone);
  return clean.length >= 6 ? `tel:${clean}` : null;
}

export function buildWhatsAppUrl(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 6) return null;
  return `https://wa.me/${digits}`;
}

export function formatCoordsLabel(lat: number, lng: number): string {
  const latDir = lat >= 0 ? "N" : "S";
  const lngDir = lng >= 0 ? "E" : "O";
  return `${Math.abs(lat).toFixed(4).replace(".", ",")}° ${latDir} · ${Math.abs(lng).toFixed(4).replace(".", ",")}° ${lngDir}`;
}
