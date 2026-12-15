/**
 * Cloudflare Pages Function — /api/resolve-link
 * Résout uniquement les liens courts Google Maps autorisés (anti-SSRF),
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
const ALLOWED_REDIRECT_HOST_REGEX =
  /^(maps\.app\.goo\.gl|goo\.gl|g\.co|(?:maps|www)?\.?google\.[a-z.]{2,6})$/i;

const MAX_REDIRECTS = 5;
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

export function isAllowedInputShortUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_SHORT_HOSTS.has(host)) return null;
    if ((host === "goo.gl" || host === "g.co") && !parsed.pathname.startsWith("/maps")) {
      return null;
    }
    if (parsed.pathname.length < 2) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isAllowedRedirectTarget(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_REDIRECT_HOST_REGEX.test(host)) return null;
    if ((host === "goo.gl" || host === "g.co") && !parsed.pathname.startsWith("/maps")) {
      return null;
    }
    return parsed;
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

export function extractCoordsFromTextOrUrl(input: string): { lat: number; lng: number } | null {
  let decoded = input;
  try {
    decoded = decodeURIComponent(input);
  } catch {
    decoded = input;
  }

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|destination|center|sll)=(-?\d+(?:\.\d+)?)\s*[,;\s+]\s*(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /\/(?:search|place|dir)\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /center=(-?\d+(?:\.\d+)?)(?:%2C|,)(-?\d+(?:\.\d+)?)/i,
  ];

  for (const pattern of patterns) {
    const match = decoded.match(pattern);
    if (match) {
      const lat = Number.parseFloat(match[1]);
      const lng = Number.parseFloat(match[2]);
      if (validCoords(lat, lng)) {
        return { lat, lng };
      }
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
      body: { ok: false, error: "Domaine non autorisé. Seuls les liens courts Google Maps sont acceptés." },
    };
  }

  let currentUrl: URL = initialUrl;

  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    const res = await fetcher(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": "PlanifWay-Resolver/1.0",
        Accept: "text/html,application/xhtml+xml",
      },
    });

    const location = res.headers.get("location");
    if (location && res.status >= 300 && res.status < 400) {
      const nextResolved = new URL(location, currentUrl).toString();
      const validatedNext = isAllowedRedirectTarget(nextResolved);
      if (!validatedNext) {
        return {
          status: 403,
          body: { ok: false, error: "Redirection vers un domaine non autorisé." },
        };
      }

      const coordsFromLocation = extractCoordsFromTextOrUrl(validatedNext.toString());
      if (coordsFromLocation) {
        return {
          status: 200,
          body: {
            ok: true,
            lat: coordsFromLocation.lat,
            lng: coordsFromLocation.lng,
            resolvedUrl: validatedNext.toString(),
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

    // Dernier recours : lire un extrait du HTML retourné par Google Maps (balises meta/canonical)
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("text/html")) {
      const html = (await res.text()).slice(0, 64_000);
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
    }

    break;
  }

  return {
    status: 422,
    body: { ok: false, error: "Impossible d’extraire des coordonnées depuis ce lien court." },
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

  if (typeof payload.url !== "string" || payload.url.length > 512) {
    return jsonResponse({ ok: false, error: "Paramètre url invalide." }, 400);
  }

  try {
    const result = await resolveGoogleMapsShortLink(payload.url);
    return jsonResponse(result.body, result.status);
  } catch {
    return jsonResponse({ ok: false, error: "Erreur réseau lors de la résolution du lien." }, 502);
  }
};
