import type { NavApp } from "@/types/planif";

export function buildNavigationUrl(
  app: NavApp,
  lat: number,
  lng: number,
  label?: string,
): string {
  if (app === "waze") {
    return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
  }
  if (app === "organic-maps") {
    const nameParam = label ? `&n=${encodeURIComponent(label)}` : "";
    return `https://omaps.app/map?v=1&ll=${lat},${lng}${nameParam}`;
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

/**
 * Construit un lien wa.me en préfixant les numéros locaux par l'indicatif pays par défaut (ex: 228).
 */
export function buildWhatsAppUrl(phone: string, defaultCountryCode = "228"): string | null {
  const trimmed = phone.trim();
  if (!trimmed) return null;

  let digits = trimmed.replace(/\D/g, "");
  if (digits.length < 6) return null;

  if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
    digits = digits.replace(/^00/, "");
    return `https://wa.me/${digits}`;
  }

  const cleanCode = defaultCountryCode.replace(/\D/g, "");
  if (cleanCode && !digits.startsWith(cleanCode) && digits.length <= 9) {
    const localDigits = digits.replace(/^0+/, "");
    return `https://wa.me/${cleanCode}${localDigits}`;
  }

  return `https://wa.me/${digits}`;
}

export function formatCoordsLabel(lat: number, lng: number): string {
  const latDir = lat >= 0 ? "N" : "S";
  const lngDir = lng >= 0 ? "E" : "O";
  return `${Math.abs(lat).toFixed(4).replace(".", ",")}° ${latDir} · ${Math.abs(lng).toFixed(4).replace(".", ",")}° ${lngDir}`;
}
