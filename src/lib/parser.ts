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
    if (/^(?:maps|www)?\.?google\.[a-z.]{2,6}$/.test(host)) {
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
 * Extrait lat/lng depuis une URL Google Maps, OpenStreetMap, Apple Maps ou Waze.
 */
export function extractCoordsFromGoogleUrl(rawUrl: string): { lat: number; lng: number } | null {
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    decoded = rawUrl.replace(/%2C/gi, ",");
  }

  // 1. Format !3dLAT!4dLNG (le plus précis dans les URLs /place/)
  const pbMatch = decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pbMatch) {
    const coords = parsePair(pbMatch[1], pbMatch[2]);
    if (coords) return coords;
  }

  // 2. OpenStreetMap (?mlat=...&mlon=... ou #map=zoom/lat/lng)
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes("openstreetmap.org")) {
      const mlat = u.searchParams.get("mlat");
      const mlon = u.searchParams.get("mlon");
      if (mlat && mlon) {
        const coords = parsePair(mlat, mlon);
        if (coords) return coords;
      }
      const hashMatch = u.hash.match(/#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
      if (hashMatch) {
        const coords = parsePair(hashMatch[1], hashMatch[2]);
        if (coords) return coords;
      }
    }

    // 3. Paramètres query (?q=lat,lng, &query=lat,lng, &ll=lat,lng, &destination=lat,lng, &center=lat,lng)
    for (const param of ["q", "query", "ll", "destination", "center", "sll", "daddr"]) {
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

  const queryRegex = decoded.match(
    /[?&](?:q|query|ll|destination|center|sll|daddr)=(?:loc:)?(-?\d+(?:\.\d+)?)\s*[,;\s+]\s*(-?\d+(?:\.\d+)?)/i,
  );
  if (queryRegex) {
    const coords = parsePair(queryRegex[1], queryRegex[2]);
    if (coords) return coords;
  }

  // 4. Format /@lat,lng ou /search/lat,lng ou /place/lat,lng
  const atMatch = decoded.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const coords = parsePair(atMatch[1], atMatch[2]);
    if (coords) return coords;
  }

  const pathCoordMatch = decoded.match(
    /\/(?:search|place|dir)\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
  );
  if (pathCoordMatch) {
    const coords = parsePair(pathCoordMatch[1], pathCoordMatch[2]);
    if (coords) return coords;
  }

  return null;
}

function parseDmsCoordinates(input: string): { lat: number; lng: number } | null {
  const dmsRegex =
    /(\d{1,2})[°\s]+(\d{1,2})['′\s]+(\d{1,2}(?:[.,]\d+)?)["″]?\s*([NS])\s*[,;\s]+\s*(\d{1,3})[°\s]+(\d{1,2})['′\s]+(\d{1,2}(?:[.,]\d+)?)["″]?\s*([EWEO])/i;
  const m = input.match(dmsRegex);
  if (!m) return null;

  const lat =
    Number(m[1]) +
    Number(m[2]) / 60 +
    Number(m[3].replace(",", ".")) / 3600;
  const lng =
    Number(m[5]) +
    Number(m[6]) / 60 +
    Number(m[7].replace(",", ".")) / 3600;

  const signedLat = m[4].toUpperCase() === "S" ? -lat : lat;
  const dirLng = m[8].toUpperCase();
  const signedLng = dirLng === "W" || dirLng === "O" ? -lng : lng;

  if (!isValidCoordinatePair(signedLat, signedLng)) return null;
  return { lat: Number(signedLat.toFixed(6)), lng: Number(signedLng.toFixed(6)) };
}

/**
 * Analyse une ligne de texte (lien Google Maps, OpenStreetMap, Apple Maps, WhatsApp, geo: ou coordonnées).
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

  // URI geo:lat,lng
  const geoMatch = trimmed.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i);
  if (geoMatch) {
    const coords = parsePair(geoMatch[1], geoMatch[2]);
    if (coords) {
      return {
        raw: trimmed,
        kind: "coordinates",
        lat: coords.lat,
        lng: coords.lng,
      };
    }
  }

  // Cherche une URL dans le texte (utile si le livreur colle un message WhatsApp complet)
  const urlMatch = trimmed.match(/https?:\/\/[^\s<>()]+/i);
  const bareShortMatch = trimmed.match(
    /(?:^|\s)((?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps)\/[^\s<>()]+)/i,
  );
  const rawUrlCandidate =
    urlMatch?.[0] ?? (bareShortMatch ? `https://${bareShortMatch[1]}` : null);
  const urlCandidate = rawUrlCandidate?.replace(/[.,;:'"!?]+$/, "") ?? null;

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
      // Lien Google Maps valide sans coordonnées explicites dans l'URL (ex: /maps/place/Nom ou ?cid=...)
      // -> résolu via /api/resolve-link (en ligne)
      const httpsUrl = urlCandidate.replace(/^http:\/\//i, "https://");
      return {
        raw: trimmed,
        kind: "short_link",
        lat: null,
        lng: null,
        normalizedUrl: httpsUrl,
      };
    }

    // Support direct OpenStreetMap, Apple Maps et Waze
    try {
      const parsedOther = new URL(urlCandidate);
      const host = parsedOther.hostname.toLowerCase();
      if (
        host.includes("openstreetmap.org") ||
        host === "maps.apple.com" ||
        host === "waze.com" ||
        host === "www.waze.com"
      ) {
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
      }
    } catch {
      // Ignorer URL malformée
    }

    return {
      raw: trimmed,
      kind: "invalid",
      lat: null,
      lng: null,
      error: "Lien non reconnu (utilisez un lien Google Maps, OpenStreetMap ou des coordonnées)",
    };
  }

  // Coordonnées DMS (ex: 6°08'15.0"N 1°12'44.3"E)
  const dms = parseDmsCoordinates(trimmed);
  if (dms) {
    return {
      raw: trimmed,
      kind: "coordinates",
      lat: dms.lat,
      lng: dms.lng,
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
