import { areCoordinatesDuplicate } from "@/lib/geo";
import { MAX_DELIVERIES_PER_TOUR } from "@/types/planif";

export type ParsedLineKind = "coordinates" | "short_link" | "invalid";

export interface ParsedLocationLine {
  raw: string;
  kind: ParsedLineKind;
  lat: number | null;
  lng: number | null;
  normalizedUrl?: string;
  labelHint?: string;
  error?: string;
  isDuplicate?: boolean;
}

const SHORT_LINK_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co"]);

const GOOGLE_MAPS_HOSTS = new Set([
  "maps.google.com",
  "www.google.com",
  "google.com",
  "maps.google.fr",
  "www.google.fr",
]);

export function isValidCoordinatePair(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Vérifie si une URL correspond à un lien court Google Maps autorisé.
 */
export function isAllowedShortMapsUrl(rawUrl: string): string | null {
  let candidate = rawUrl.trim();
  if (/^(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.toLowerCase();
    if (!SHORT_LINK_HOSTS.has(host)) return null;
    if ((host === "goo.gl" || host === "g.co") && !parsed.pathname.startsWith("/maps")) {
      return null;
    }
    if (parsed.pathname.length < 2) return null;
    parsed.protocol = "https:";
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isAllowedGoogleMapsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (SHORT_LINK_HOSTS.has(host)) {
      return isAllowedShortMapsUrl(rawUrl) !== null;
    }
    if (GOOGLE_MAPS_HOSTS.has(host) || /^www\.google\.[a-z.]{2,}$/.test(host) || /^maps\.google\.[a-z.]{2,}$/.test(host)) {
      return host.startsWith("maps.") || parsed.pathname.startsWith("/maps");
    }
    return false;
  } catch {
    return false;
  }
}

function parsePair(latStr: string, lngStr: string): { lat: number; lng: number } | null {
  const lat = Number.parseFloat(latStr.trim());
  const lng = Number.parseFloat(lngStr.trim());
  if (!isValidCoordinatePair(lat, lng)) return null;
  return { lat, lng };
}

/**
 * Extrait lat/lng depuis une URL Google Maps longue (ou redirigée).
 */
export function extractCoordsFromGoogleUrl(rawUrl: string): { lat: number; lng: number } | null {
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    decoded = rawUrl;
  }

  // 1. Format !3dLAT!4dLNG (le plus précis dans les URLs /place/)
  const pbMatch = decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pbMatch) {
    const coords = parsePair(pbMatch[1], pbMatch[2]);
    if (coords) return coords;
  }

  // 2. Paramètres query (?q=lat,lng, &query=lat,lng, &ll=lat,lng, &destination=lat,lng, &center=lat,lng)
  try {
    const u = new URL(rawUrl);
    for (const param of ["q", "query", "ll", "destination", "center", "sll"]) {
      const val = u.searchParams.get(param);
      if (val) {
        const match = val.match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
        if (match) {
          const coords = parsePair(match[1], match[2]);
          if (coords) return coords;
        }
      }
    }
  } catch {
    // Fallback regex si URL partielle
  }

  const queryRegex = decoded.match(/[?&](?:q|query|ll|destination|center)=(-?\d+(?:\.\d+)?)\s*[,;\s+]\s*(-?\d+(?:\.\d+)?)/i);
  if (queryRegex) {
    const coords = parsePair(queryRegex[1], queryRegex[2]);
    if (coords) return coords;
  }

  // 3. Format /@lat,lng ou /search/lat,lng ou /place/lat,lng
  const atMatch = decoded.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const coords = parsePair(atMatch[1], atMatch[2]);
    if (coords) return coords;
  }

  const pathCoordMatch = decoded.match(/\/(?:search|place|dir)\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (pathCoordMatch) {
    const coords = parsePair(pathCoordMatch[1], pathCoordMatch[2]);
    if (coords) return coords;
  }

  return null;
}

/**
 * Analyse une ligne de texte (lien Google Maps, texte WhatsApp contenant un lien, lien court ou coordonnées brutes).
 */
export function parseLocationLine(rawInput: string): ParsedLocationLine {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      raw: rawInput,
      kind: "invalid",
      lat: null,
      lng: null,
      error: "Ligne vide",
    };
  }

  // Cherche une URL dans le texte (utile si le livreur colle un message WhatsApp complet)
  const urlMatch = trimmed.match(/https?:\/\/[^\s<>()]+/i);
  const bareShortMatch = trimmed.match(/(?:^|\s)((?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps)\/[^\s<>()]+)/i);
  const urlCandidate = urlMatch?.[0] ?? (bareShortMatch ? `https://${bareShortMatch[1]}` : null);

  if (urlCandidate) {
    const shortUrl = isAllowedShortMapsUrl(urlCandidate);
    if (shortUrl) {
      return {
        raw: trimmed,
        kind: "short_link",
        lat: null,
        lng: null,
        normalizedUrl: shortUrl,
      };
    }

    if (isAllowedGoogleMapsUrl(urlCandidate)) {
      const coords = extractCoordsFromGoogleUrl(urlCandidate);
      if (coords) {
        return {
          raw: trimmed,
          kind: "coordinates",
          lat: coords.lat,
          lng: coords.lng,
          normalizedUrl: urlCandidate,
        };
      }
      return {
        raw: trimmed,
        kind: "invalid",
        lat: null,
        lng: null,
        error: "Lien Google Maps sans coordonnées détectables",
      };
    }

    return {
      raw: trimmed,
      kind: "invalid",
      lat: null,
      lng: null,
      error: "Lien non reconnu (utilisez un lien Google Maps ou des coordonnées)",
    };
  }

  // Coordonnées brutes : "6.1375, 1.2123" ou "6.1375 1.2123"
  const rawCoordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (rawCoordMatch) {
    const coords = parsePair(rawCoordMatch[1], rawCoordMatch[2]);
    if (coords) {
      return {
        raw: trimmed,
        kind: "coordinates",
        lat: coords.lat,
        lng: coords.lng,
      };
    }
  }

  return {
    raw: trimmed,
    kind: "invalid",
    lat: null,
    lng: null,
    error: "Format non reconnu (ex: https://maps.google.com/?q=6.13,1.21 ou 6.13, 1.21)",
  };
}

export interface BatchParseResult {
  items: ParsedLocationLine[];
  exceededLimit: boolean;
  ignoredCount: number;
  duplicateCount: number;
}

/**
 * Analyse un bloc multi-lignes (ou un tableau de lignes) en appliquant :
 * - la limite de 10 livraisons par tournée (F2)
 * - la détection des doublons par coordonnées (F2)
 */
export function parseBatchLocations(
  linesInput: string | string[],
  existingCoords: Array<{ lat: number; lng: number }> = [],
  maxLimit = MAX_DELIVERIES_PER_TOUR,
): BatchParseResult {
  const rawLines = Array.isArray(linesInput)
    ? linesInput
    : linesInput.split(/\r?\n/);

  const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  const availableSlots = Math.max(0, maxLimit - existingCoords.length);
  const exceededLimit = nonEmpty.length > availableSlots;
  const acceptedLines = nonEmpty.slice(0, availableSlots);
  const ignoredCount = Math.max(0, nonEmpty.length - availableSlots);

  const seenCoords: Array<{ lat: number; lng: number }> = [...existingCoords];
  let duplicateCount = 0;

  const items = acceptedLines.map((line) => {
    const parsed = parseLocationLine(line);
    if (parsed.kind === "coordinates" && parsed.lat !== null && parsed.lng !== null) {
      const current = { lat: parsed.lat, lng: parsed.lng };
      const isDup = seenCoords.some((prev) => areCoordinatesDuplicate(prev, current));
      if (isDup) {
        duplicateCount++;
        return { ...parsed, isDuplicate: true };
      }
      seenCoords.push(current);
    }
    return parsed;
  });

  return {
    items,
    exceededLimit,
    ignoredCount,
    duplicateCount,
  };
}
