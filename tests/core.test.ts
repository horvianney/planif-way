import { describe, expect, it } from "vitest";
import { buildFullBackupJson } from "@/lib/export";
import {
  calculateNearestNeighborRoute,
  formatDistance,
  haversineMeters,
  recomputeDistancesForOrder,
} from "@/lib/geo";
import { buildNavigationUrl, buildWhatsAppUrl } from "@/lib/navigation";
import { fetchOsrmDistancesFromStart, fetchOsrmRouteGeometry } from "@/lib/osrm";
import { parseBatchLocations, parseLocationLine } from "@/lib/parser";
import { applyDeliveryPricing, computeDeliveryFeeFromMeters, roundFcfa } from "@/lib/pricing";
import { DEFAULT_SETTINGS } from "@/lib/storage";
import type { Delivery, Tour } from "@/types/planif";
import {
  isAllowedInputShortUrl,
  isAllowedRedirectTarget,
  resolveGoogleMapsShortLink,
} from "../functions/api/resolve-link";

function makeDelivery(id: string, name: string, lat: number, lng: number, status: Delivery["status"] = "pending"): Delivery {
  return {
    id,
    tourId: "tour-1",
    lat,
    lng,
    rawInput: `${lat},${lng}`,
    resolutionStatus: "resolved",
    name,
    phone: "",
    amount: 5000,
    status,
    orderIndex: 0,
    distanceFromPrevMeters: null,
    createdAt: Date.now(),
  };
}

describe("Parseur de liens et coordonnées (F2)", () => {
  it("extrait ?q=lat,lng d'un lien Google Maps long", () => {
    const res = parseLocationLine("https://maps.google.com/?q=6.1375,1.2123");
    expect(res.kind).toBe("coordinates");
    expect(res.lat).toBeCloseTo(6.1375, 4);
    expect(res.lng).toBeCloseTo(1.2123, 4);
  });

  it("extrait @lat,lng et !3d...!4d...", () => {
    const atRes = parseLocationLine("https://www.google.com/maps/place/Tokoin/@6.1402,1.2201,17z");
    expect(atRes.kind).toBe("coordinates");
    expect(atRes.lat).toBeCloseTo(6.1402, 4);

    const pbRes = parseLocationLine("https://www.google.com/maps/place/Lome/data=!3m1!4b1!8m2!3d6.1812!4d1.1904");
    expect(pbRes.kind).toBe("coordinates");
    expect(pbRes.lat).toBeCloseTo(6.1812, 4);
    expect(pbRes.lng).toBeCloseTo(1.1904, 4);
  });

  it("reconnaît les coordonnées brutes, DMS, geo:, OpenStreetMap, Apple Maps et un message WhatsApp", () => {
    const raw = parseLocationLine("6.1318, 1.2255");
    expect(raw.kind).toBe("coordinates");
    expect(raw.lat).toBeCloseTo(6.1318, 4);

    const wa = parseLocationLine("Position client Koffi : https://maps.google.com/?q=6.15,1.23.");
    expect(wa.kind).toBe("coordinates");
    expect(wa.lat).toBeCloseTo(6.15, 2);

    const osm = parseLocationLine("https://www.openstreetmap.org/?mlat=6.1375&mlon=1.2123#map=16/6.1375/1.2123");
    expect(osm.kind).toBe("coordinates");
    expect(osm.lat).toBeCloseTo(6.1375, 4);

    const apple = parseLocationLine("https://maps.apple.com/?ll=6.1401,1.2202");
    expect(apple.kind).toBe("coordinates");
    expect(apple.lng).toBeCloseTo(1.2202, 4);

    const geo = parseLocationLine("geo:6.131,1.221");
    expect(geo.kind).toBe("coordinates");
    expect(geo.lat).toBeCloseTo(6.131, 3);

    const geoZero = parseLocationLine("geo:0,0?q=6.1375,1.2123(Client Koffi)");
    expect(geoZero.kind).toBe("coordinates");
    expect(geoZero.lat).toBeCloseTo(6.1375, 4);
    expect(geoZero.lng).toBeCloseTo(1.2123, 4);

    const dirDoubleSlash = parseLocationLine("https://www.google.com/maps/dir//6.1402,1.2201");
    expect(dirDoubleSlash.kind).toBe("coordinates");
    expect(dirDoubleSlash.lat).toBeCloseTo(6.1402, 4);

    const shareGoogle = parseLocationLine("https://share.google/AbCdEf123");
    expect(shareGoogle.kind).toBe("short_link");
    expect(shareGoogle.normalizedUrl).toBe("https://share.google/AbCdEf123");

    const dms = parseLocationLine(`6°08'15.0"N 1°12'44.3"E`);
    expect(dms.kind).toBe("coordinates");
    expect(dms.lat).toBeCloseTo(6.1375, 3);
  });

  it("met un lien Google Maps sans coordonnées explicites en file de résolution", () => {
    const placeOnly = parseLocationLine("https://www.google.com/maps/place/Lom%C3%A9");
    expect(placeOnly.kind).toBe("short_link");
    expect(placeOnly.normalizedUrl).toBe("https://www.google.com/maps/place/Lom%C3%A9");
  });

  it("met en attente un lien court maps.app.goo.gl et rejette un lien non reconnu", () => {
    const shortRes = parseLocationLine("https://maps.app.goo.gl/x7k9abc");
    expect(shortRes.kind).toBe("short_link");
    expect(shortRes.normalizedUrl).toBe("https://maps.app.goo.gl/x7k9abc");

    const bad = parseLocationLine("maps.local/client-inconnu");
    expect(bad.kind).toBe("invalid");
  });

  it("bloque au-delà de 10 livraisons et détecte les doublons", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `https://maps.google.com/?q=6.${10 + i},1.21`);
    lines[1] = lines[0]; // doublon exact
    const batch = parseBatchLocations(lines);
    expect(batch.items).toHaveLength(10);
    expect(batch.exceededLimit).toBe(true);
    expect(batch.ignoredCount).toBe(2);
    expect(batch.duplicateCount).toBe(1);
    expect(batch.items[1].isDuplicate).toBe(true);
  });
});

describe("Distance Haversine et tri plus proche voisin (F3)", () => {
  it("calcule une distance Haversine cohérente et la formate correctement", () => {
    const d = haversineMeters({ lat: 6.1375, lng: 1.2123 }, { lat: 6.1455, lng: 1.2123 });
    expect(d).toBeGreaterThan(800);
    expect(d).toBeLessThan(950);
    expect(formatDistance(850)).toBe("850 m");
    expect(formatDistance(2440)).toBe("2,4 km");
  });

  it("trie du plus proche au plus lointain sans retour au départ et exclut les annulées", () => {
    const start = { lat: 6.13, lng: 1.21 };
    const far = makeDelivery("far", "Yao", 6.22, 1.21);
    const mid = makeDelivery("mid", "Ama", 6.16, 1.21);
    const near = makeDelivery("near", "Koffi", 6.135, 1.21);
    const cancelled = makeDelivery("can", "Annule", 6.131, 1.21, "cancelled");

    const result = calculateNearestNeighborRoute(start, [far, mid, near, cancelled]);
    expect(result.deliveries.map((d) => d.id)).toEqual(["near", "mid", "far", "can"]);
    expect(result.deliveries[3].distanceFromPrevMeters).toBeNull();
  });

  it("recalcule les arrêts restants après une livraison validée", () => {
    const deliveries: Delivery[] = [
      { ...makeDelivery("a", "A", 6.135, 1.21, "delivered"), deliveredAt: 1000 },
      makeDelivery("b", "B", 6.20, 1.21, "pending"),
      makeDelivery("c", "C", 6.14, 1.21, "pending"),
    ];
    // Position actuelle proche de C
    const recalc = calculateNearestNeighborRoute({ lat: 6.139, lng: 1.21 }, deliveries);
    expect(recalc.deliveries.map((d) => d.id)).toEqual(["a", "c", "b"]);
  });

  it("améliore un trajet croisé grâce au 2-opt local et recalcule après réorganisation manuelle", () => {
    const start = { lat: 6.13, lng: 1.21 };
    const stops: Delivery[] = [
      makeDelivery("a", "A", 6.131, 1.215),
      makeDelivery("b", "B", 6.145, 1.215),
      makeDelivery("c", "C", 6.145, 1.21),
      makeDelivery("d", "D", 6.16, 1.215),
    ];
    const opt = calculateNearestNeighborRoute(start, stops);
    expect(opt.totalRemainingMeters).toBeGreaterThan(0);

    // Inversion manuelle des deux premiers arrêts
    const swapped = [opt.deliveries[1], opt.deliveries[0], opt.deliveries[2], opt.deliveries[3]];
    const manual = recomputeDistancesForOrder(start, swapped);
    expect(manual.totalRemainingMeters).toBeGreaterThanOrEqual(opt.totalRemainingMeters - 1);
    expect(manual.deliveries[0].distanceFromPrevMeters).toBeCloseTo(
      haversineMeters(start, { lat: swapped[0].lat!, lng: swapped[0].lng! }),
      1,
    );
  });
});

describe("Extraction WhatsApp, indicatif pays, Organic Maps et sauvegarde JSON", () => {
  it("extrait nom, téléphone et montant FCFA autour d'un lien WhatsApp", () => {
    const parsed = parseLocationLine("Koffi 90 12 34 56 5000 FCFA https://maps.app.goo.gl/abc123");
    expect(parsed.kind).toBe("short_link");
    expect(parsed.labelHint).toBe("Koffi");
    expect(parsed.phoneHint).toBe("90 12 34 56");
    expect(parsed.amountHint).toBe(5000);
  });

  it("préfixe les numéros locaux pour wa.me et génère un lien Organic Maps", () => {
    expect(buildWhatsAppUrl("90 12 34 56", "228")).toBe("https://wa.me/22890123456");
    expect(buildWhatsAppUrl("+33 6 12 34 56 78", "228")).toBe("https://wa.me/33612345678");
    expect(buildNavigationUrl("organic-maps", 6.1375, 1.2123, "Koffi")).toBe(
      "https://omaps.app/map?v=1&ll=6.1375,1.2123&n=Koffi",
    );
  });

  it("génère une sauvegarde JSON valide de l'historique et des réglages", () => {
    const tour: Tour = {
      id: "tour-json",
      startedAt: 1700000000000,
      startPoint: { lat: 6.13, lng: 1.21 },
      status: "completed",
      deliveries: [makeDelivery("1", "Koffi", 6.135, 1.21, "delivered")],
    };
    const raw = buildFullBackupJson([tour], DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as { app: string; tours: Tour[]; settings: typeof DEFAULT_SETTINGS };
    expect(parsed.app).toBe("Planif Way");
    expect(parsed.tours).toHaveLength(1);
    expect(parsed.settings.defaultCountryCode).toBe("228");
  });
});

describe("Tarification au mètre (Option A + Approche 2) et OSRM", () => {
  it("calcule les frais au mètre avec arrondi FCFA et sépare colis + frais", () => {
    expect(roundFcfa(673.5, 50)).toBe(650);
    expect(roundFcfa(676, 50)).toBe(700);
    expect(computeDeliveryFeeFromMeters(1500, 0.5, 50)).toBe(750);

    const base = {
      ...makeDelivery("p1", "Koffi", 6.14, 1.2123),
      packageAmount: 8000,
      amount: 8000,
      distanceFromStartMeters: 1500,
      distanceSource: "osrm" as const,
    };
    const priced = applyDeliveryPricing(
      base,
      { lat: 6.13, lng: 1.21 },
      { pricingEnabled: true, pricePerMeterFcfa: 0.5, roundingStepFcfa: 50 },
    );
    expect(priced.packageAmount).toBe(8000);
    expect(priced.deliveryFee).toBe(750);
    expect(priced.amount).toBe(8750);

    // Respecte la modification manuelle des frais
    const manual = applyDeliveryPricing(
      { ...priced, deliveryFee: 500, feeManualOverride: true },
      { lat: 6.13, lng: 1.21 },
      { pricingEnabled: true, pricePerMeterFcfa: 0.5, roundingStepFcfa: 50 },
    );
    expect(manual.deliveryFee).toBe(500);
    expect(manual.amount).toBe(8500);
  });

  it("récupère les distances routières OSRM et bascule proprement en null hors ligne", async () => {
    const okTableFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ code: "Ok", distances: [[0, 1840, 3210]] }),
        { status: 200 },
      );
    const dists = await fetchOsrmDistancesFromStart(
      { lat: 6.13, lng: 1.21 },
      [
        { lat: 6.14, lng: 1.22 },
        { lat: 6.15, lng: 1.23 },
      ],
      okTableFetch,
    );
    expect(dists).toEqual([1840, 3210]);

    const okRouteFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          code: "Ok",
          routes: [
            {
              legs: [{ distance: 1840 }],
              geometry: { coordinates: [[1.21, 6.13], [1.22, 6.14]] },
            },
          ],
        }),
        { status: 200 },
      );
    const route = await fetchOsrmRouteGeometry(
      { lat: 6.13, lng: 1.21 },
      [{ lat: 6.14, lng: 1.22 }],
      okRouteFetch,
    );
    expect(route?.legDistancesMeters).toEqual([1840]);
    expect(route?.geometry).toEqual([
      [6.13, 1.21],
      [6.14, 1.22],
    ]);

    const offlineFetch: typeof fetch = async () => {
      throw new Error("offline");
    };
    expect(
      await fetchOsrmDistancesFromStart({ lat: 6.13, lng: 1.21 }, [{ lat: 6.14, lng: 1.22 }], offlineFetch),
    ).toBeNull();
  });
});

describe("Sécurité de la fonction serverless /api/resolve-link", () => {
  it("refuse tout domaine hors liste blanche (anti-SSRF)", async () => {
    expect(isAllowedInputShortUrl("https://evil.example.com/maps")).toBeNull();
    expect(isAllowedInputShortUrl("http://127.0.0.1/admin")).toBeNull();
    expect(isAllowedInputShortUrl("https://maps.app.goo.gl/abc123")).not.toBeNull();
    expect(isAllowedRedirectTarget("https://169.254.169.254/latest/meta-data")).toBeNull();

    const blocked = await resolveGoogleMapsShortLink("https://evil.example.com/test");
    expect(blocked.status).toBe(403);
    expect(blocked.body.ok).toBe(false);

    const { onRequestPost } = await import("../functions/api/resolve-link");
    const req = new Request("https://planif-way.pages.dev/api/resolve-link", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.1" },
      body: JSON.stringify({ url: "https://evil.example.com/test" }),
    });
    const res = await onRequestPost({ request: req, env: {} });
    expect(res.status).toBe(403);
  });

  it("résout une redirection autorisée vers Google Maps et renvoie lat/lng", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: {
          location: "https://www.google.com/maps/place/Tokoin/@6.1402,1.2201,17z",
        },
      });

    const result = await resolveGoogleMapsShortLink("https://maps.app.goo.gl/test123", mockFetch);
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.lat).toBeCloseTo(6.1402, 4);
    expect(result.body.lng).toBeCloseTo(1.2201, 4);
  });

  it("gère consent.google.com?continue=... et extrait les vraies coordonnées via /maps/preview/place sans retourner l'IP serveur", async () => {
    let call = 0;
    const mockFetch: typeof fetch = async (input) => {
      const target = typeof input === "string" ? input : input.toString();
      call += 1;
      if (call === 1) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://consent.google.com/m?continue=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FLome%2Fdata%3D%214m2%213m1%211s0x1023e1%3A0xabc",
          },
        });
      }
      if (target.includes("/maps/preview/place")) {
        return new Response(
          `)]}'\n[null,null,null,null,[[63464,-9.1411,38.9954]],null,[null,null,null,null,null,null,null,null,null,[null,null,6.1375,1.2123],null,"Pharmacie de Bè"]]`,
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        `<html><head><meta property="og:image" content="https://maps.google.com/maps/api/staticmap?center=38.9954%2C-9.1411&amp;zoom=13"><script>window.t='/maps/preview/place?authuser=0&amp;q=Lome&amp;pb=1';</script></head><body>100% %invalid</body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    };

    const result = await resolveGoogleMapsShortLink("https://maps.app.goo.gl/eu-consent", mockFetch);
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.lat).toBeCloseTo(6.1375, 4);
    expect(result.body.lng).toBeCloseTo(1.2123, 4);
    expect(result.body.label).toBe("Pharmacie de Bè");
  });

  it("refuse de retourner la géolocalisation IP du serveur (ex: Portugal) si aucune coordonnée de lieu n'existe", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        `<html><head><meta property="og:image" content="https://maps.google.com/maps/api/staticmap?center=38.9954%2C-9.1411&amp;zoom=13"></head></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );

    const result = await resolveGoogleMapsShortLink("https://www.google.com/maps/place/Lome", mockFetch);
    expect(result.status).toBe(422);
    expect(result.body.ok).toBe(false);
  });

  it("résout un lien share.google via meta refresh HTML vers Google Maps", async () => {
    let call = 0;
    const mockFetch: typeof fetch = async () => {
      call += 1;
      if (call === 1) {
        return new Response(
          `<html><head><meta http-equiv="refresh" content="0;url=https://www.google.com/maps/place/Tokoin/@6.1402,1.2201,17z"></head></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response("", { status: 200 });
    };

    const result = await resolveGoogleMapsShortLink("https://share.google/AbCdEf123", mockFetch);
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.lat).toBeCloseTo(6.1402, 4);
  });

  it("bloque une redirection vers un domaine externe non autorisé", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: {
          location: "https://attacker.local/steal",
        },
      });

    const result = await resolveGoogleMapsShortLink("https://maps.app.goo.gl/test123", mockFetch);
    expect(result.status).toBe(403);
    expect(result.body.ok).toBe(false);
  });
});
