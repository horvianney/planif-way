/**
 * Cloudflare Pages Function — /api/resolve-link
 * Résout uniquement les liens Google Maps autorisés (anti-SSRF),
 * sans journaliser ni conserver aucune coordonnée ou URL client.
 */

interface Env {
  ASSETS?: unknown;
}

interface PagesContext {
  request: Request;
  env: Env;
}

const ALLOWED_SHORT_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "g.co"]);
const ALLOWED_GOOGLE_HOST_REGEX =
  /^(maps\.app\.goo\.gl|goo\.gl|g\.co|consent\.google\.[a-z.]{2,6}|(?:maps|www)?\.?google\.[a-z.]{2,6})$/i;

const MAX_REDIRECTS = 6;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 40;

const ipBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  if (ipBuckets.size > 500) {
    for (const [key, entry] of ipBuckets.entries()) {
      if (entry.resetAt <= now) ipBuckets.delete(key);
    }
  }
  const existing = ipBuckets.get(ip);
  if (!existing || existing.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  existing.count += 1;
  return true;
}

function isAllowedGoogleHostAndPath(parsed: URL): boolean {
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_GOOGLE_HOST_REGEX.test(host)) return false;

  if (ALLOWED_SHORT_HOSTS.has(host)) {
    if ((host === "goo.gl" || host === "g.co") && !parsed.pathname.startsWith("/maps")) {
      return false;
    }
    return parsed.pathname.length >= 2;
  }

  if (host.startsWith("consent.google.")) {
    return true;
  }

  return host.startsWith("maps.") || parsed.pathname.startsWith("/maps");
}

export function isAllowedInputShortUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (!isAllowedGoogleHostAndPath(parsed)) return null;
    if (parsed.hostname.toLowerCase().startsWith("consent.google.")) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isAllowedRedirectTarget(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    return isAllowedGoogleHostAndPath(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validCoords(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function safeDecodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/%2C/gi, ",").replace(/%20/gi, " ");
  }
}

export function extractCoordsFromTextOrUrl(input: string): { lat: number; lng: number } | null {
  // 1. Extraction directe URL (très fiable)
  const urlPatterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|destination|center|sll)=(?:loc(?:%3A|:))?(-?\d+(?:\.\d+)?)(?:%2C|,|\s|;|\+)+(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /\/(?:search|place|dir)\/(-?\d+(?:\.\d+)?)(?:%2C|,|\+)+(-?\d+(?:\.\d+)?)/,
  ];

  const decodedHint = safeDecodeSegment(input.slice(0, 4096));
  for (const source of [input, decodedHint]) {
    for (const pattern of urlPatterns) {
      const match = source.match(pattern);
      if (match) {
        const lat = Number.parseFloat(match[1]);
        const lng = Number.parseFloat(match[2]);
        if (validCoords(lat, lng)) {
          return { lat, lng };
        }
      }
    }
  }

  // 2. Balise Google Maps staticmap dans le HTML (og:image / itemprop="image")
  const staticMapMatch = input.match(
    /staticmap\?[^"'<>\s]*?center=(-?\d+(?:\.\d+)?)(?:%2C|,)(-?\d+(?:\.\d+)?)/i,
  );
  if (staticMapMatch) {
    const lat = Number.parseFloat(staticMapMatch[1]);
    const lng = Number.parseFloat(staticMapMatch[2]);
    if (validCoords(lat, lng)) {
      return { lat, lng };
    }
  }

  // 3. Fallback APP_INITIALIZATION_STATE=[[[zoom, lng, lat]
  const appStateMatch = input.match(
    /APP_INITIALIZATION_STATE=\[\[\[[^,\]]+,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\]/,
  );
  if (appStateMatch) {
    const lng = Number.parseFloat(appStateMatch[1]);
    const lat = Number.parseFloat(appStateMatch[2]);
    if (validCoords(lat, lng)) {
      return { lat, lng };
    }
  }

  return null;
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function resolveGoogleMapsShortLink(
  rawUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const initialUrl = isAllowedInputShortUrl(rawUrl);
  if (!initialUrl) {
    return {
      status: 403,
      body: { ok: false, error: "Domaine non autorisé. Seuls les liens Google Maps sont acceptés." },
    };
  }

  let currentUrl: URL = initialUrl;
  let lastReason = "NO_COORDS";

  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    const res = await fetcher(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": "curl/8.7.1",
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
        Cookie: "SOCS=CAESHAgBEhJnd3NfMjAyNDA1MTUtMF9SQzEaAmZyIAEaBgiA_-iyBg",
      },
    });

    const location = res.headers.get("location");
    if (location && res.status >= 300 && res.status < 400) {
      let nextResolved = new URL(location, currentUrl).toString();
      let validatedNext = isAllowedRedirectTarget(nextResolved);

      // Si Google redirige vers consent.google.com?continue=..., extraire continue directement
      if (validatedNext && validatedNext.hostname.toLowerCase().startsWith("consent.google.")) {
        const cont = validatedNext.searchParams.get("continue");
        if (cont) {
          const validatedCont = isAllowedRedirectTarget(cont);
          if (!validatedCont) {
            return {
              status: 403,
              body: { ok: false, error: "Redirection vers un domaine non autorisé." },
            };
          }
          validatedNext = validatedCont;
          nextResolved = validatedCont.toString();
        }
      }

      if (!validatedNext) {
        return {
          status: 403,
          body: { ok: false, error: "Redirection vers un domaine non autorisé." },
        };
      }

      const coordsFromLocation = extractCoordsFromTextOrUrl(nextResolved);
      if (coordsFromLocation) {
        return {
          status: 200,
          body: {
            ok: true,
            lat: coordsFromLocation.lat,
            lng: coordsFromLocation.lng,
            resolvedUrl: nextResolved,
          },
        };
      }

      currentUrl = validatedNext;
      continue;
    }

    const coordsFromFinalUrl = extractCoordsFromTextOrUrl(currentUrl.toString());
    if (coordsFromFinalUrl) {
      return {
        status: 200,
        body: {
          ok: true,
          lat: coordsFromFinalUrl.lat,
          lng: coordsFromFinalUrl.lng,
          resolvedUrl: currentUrl.toString(),
        },
      };
    }

    if (!res.ok) {
      lastReason = `UPSTREAM_${res.status}`;
      break;
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      const html = (await res.text()).slice(0, 260_000);
      const coordsFromBody = extractCoordsFromTextOrUrl(html);
      if (coordsFromBody) {
        return {
          status: 200,
          body: {
            ok: true,
            lat: coordsFromBody.lat,
            lng: coordsFromBody.lng,
            resolvedUrl: currentUrl.toString(),
          },
        };
      }
      if (/consent\.google\./i.test(html) || /Before you continue/i.test(html)) {
        lastReason = "CONSENT_WALL";
      } else {
        lastReason = `HTML_NO_COORDS_${html.length}`;
      }
    } else {
      lastReason = `NON_HTML_${res.status}`;
    }

    break;
  }

  return {
    status: 422,
    body: {
      ok: false,
      code: lastReason,
      error: "Impossible d’extraire des coordonnées depuis ce lien Google Maps.",
    },
  };
}

export const onRequestPost = async (context: PagesContext): Promise<Response> => {
  const clientIp =
    context.request.headers.get("cf-connecting-ip") ??
    context.request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local";

  if (!checkRateLimit(clientIp)) {
    return jsonResponse({ ok: false, error: "Trop de requêtes. Réessayez dans une minute." }, 429);
  }

  let payload: { url?: unknown };
  try {
    payload = (await context.request.json()) as { url?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: "Corps JSON invalide." }, 400);
  }

  if (typeof payload.url !== "string" || payload.url.length > 1024) {
    return jsonResponse({ ok: false, error: "Paramètre url invalide." }, 400);
  }

  try {
    const result = await resolveGoogleMapsShortLink(payload.url);
    return jsonResponse(result.body, result.status);
  } catch {
    return jsonResponse({ ok: false, error: "Erreur réseau lors de la résolution du lien." }, 502);
  }
};
