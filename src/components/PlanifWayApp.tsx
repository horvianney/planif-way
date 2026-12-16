"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sheets, type SheetKind } from "@/components/Sheets";

const OsmMap = dynamic(() => import("@/components/OsmMap"), {
  ssr: false,
  loading: () => (
    <div className="h-56 w-full rounded-[24px] border border-[#D4DCE6] bg-[#DDE8DF] map-grid" />
  ),
});
import {
  BottomNav,
  Brand,
  Button,
  DeliveryCard,
  Header,
  Icon,
  OfflineBanner,
  Progress,
  Status,
  StepDots,
  type IconName,
  type Screen,
} from "@/components/ui";
import {
  buildFullBackupJson,
  buildTourCsv,
  buildTourTextSummary,
  formatDurationFrench,
  formatFcfa,
  formatTourDate,
  getTourStats,
} from "@/lib/export";
import {
  calculateNearestNeighborRoute,
  formatDistance,
  recomputeDistancesForOrder,
} from "@/lib/geo";
import {
  buildNavigationUrl,
  buildTelUrl,
  buildWhatsAppUrl,
  formatCoordsLabel,
} from "@/lib/navigation";
import { parseBatchLocations, parseLocationLine, type ParsedLocationLine } from "@/lib/parser";
import { fetchOsrmDistancesFromStart, fetchOsrmRouteGeometry } from "@/lib/osrm";
import { applyDeliveryPricing } from "@/lib/pricing";
import { resolveShortMapsLink } from "@/lib/shortLinks";
import {
  DEFAULT_SETTINGS,
  deleteTour,
  loadAllTours,
  loadSettings,
  requestPersistentStorage,
  saveSettings,
  saveTour,
} from "@/lib/storage";
import {
  MAX_DELIVERIES_PER_TOUR,
  type AppSettings,
  type Delivery,
  type GeoPoint,
  type NavApp,
  type Platform,
  type Tour,
} from "@/types/planif";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface AnalysisEntry {
  id: string;
  raw: string;
  parsed: ParsedLocationLine;
  resolving?: boolean;
  resolvedLat?: number | null;
  resolvedLng?: number | null;
  resolvedLabel?: string;
  resolvedPhone?: string;
  resolvedAmount?: number;
  resolvedUrl?: string;
  resolveError?: string;
}

interface PendingSharedItem {
  rawInput: string;
  lat: number | null;
  lng: number | null;
  resolvedUrl?: string;
  resolutionStatus: Delivery["resolutionStatus"];
  name: string;
  phone: string;
  amount: number;
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function requestGpsPosition(timeoutMs = 7000): Promise<GeoPoint | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        });
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

export default function PlanifWayApp() {
  const [hydrated, setHydrated] = useState(false);
  const [screen, setScreen] = useState<Screen>("splash");
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [platform, setPlatform] = useState<Platform>("android");
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [browserOnline, setBrowserOnline] = useState(true);
  const [gpsStatus, setGpsStatus] = useState<"idle" | "loading" | "granted" | "denied">("idle");

  const [tours, setTours] = useState<Tour[]>([]);
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);

  const [startPoint, setStartPoint] = useState<GeoPoint | null>(null);
  const [liveGps, setLiveGps] = useState<GeoPoint | null>(null);
  const [addMode, setAddMode] = useState<"fields" | "batch">("fields");
  const [locationFields, setLocationFields] = useState<string[]>([""]);
  const [batchText, setBatchText] = useState("");
  const [limitWarning, setLimitWarning] = useState<string | null>(null);
  const [analysisEntries, setAnalysisEntries] = useState<AnalysisEntry[]>([]);
  const [editingDeliveryId, setEditingDeliveryId] = useState<string | null>(null);
  const [focusedDeliveryId, setFocusedDeliveryId] = useState<string | null>(null);
  const [routeMapExpanded, setRouteMapExpanded] = useState(false);
  const [routeReorderMode, setRouteReorderMode] = useState(false);
  const [pendingShare, setPendingShare] = useState<PendingSharedItem | null>(null);

  const [deliveryToast, setDeliveryToast] = useState<{
    deliveryId: string;
    seconds: number;
  } | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updatingPwa, setUpdatingPwa] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const isOffline = !browserOnline || settings.simulatedOffline;
  const incomingHandledRef = useRef(false);
  const pullStartRef = useRef<{ y: number; x: number; armed: boolean } | null>(null);

  const activeTour = useMemo(
    () => tours.find((t) => t.id === activeTourId) ?? null,
    [tours, activeTourId],
  );

  const completedTours = useMemo(
    () => tours.filter((t) => t.status === "completed"),
    [tours],
  );

  const selectedHistoryTour = useMemo(
    () => completedTours.find((t) => t.id === selectedHistoryId) ?? null,
    [completedTours, selectedHistoryId],
  );

  const nextActiveDelivery = useMemo(() => {
    if (!activeTour) return null;
    if (focusedDeliveryId) {
      const explicit = activeTour.deliveries.find(
        (d) =>
          d.id === focusedDeliveryId &&
          (d.status === "pending" || d.status === "deferred"),
      );
      if (explicit) return explicit;
    }
    return (
      activeTour.deliveries.find((d) => d.status === "pending") ??
      activeTour.deliveries.find((d) => d.status === "deferred") ??
      null
    );
  }, [activeTour, focusedDeliveryId]);

  const editingDelivery = useMemo(() => {
    if (!activeTour || !editingDeliveryId) return null;
    return activeTour.deliveries.find((d) => d.id === editingDeliveryId) ?? null;
  }, [activeTour, editingDeliveryId]);

  const showNotice = useCallback((msg: string) => {
    setBannerNotice(msg);
  }, []);

  useEffect(() => {
    if (!bannerNotice) return;
    const id = window.setTimeout(() => setBannerNotice(null), 4000);
    return () => window.clearTimeout(id);
  }, [bannerNotice]);

  // Enregistrement Service Worker + détection plateforme + réseau + beforeinstallprompt
  useEffect(() => {
    setBrowserOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    if (/iPad|iPhone|iPod/.test(ua)) {
      setPlatform("iphone");
    }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          if (reg.waiting) {
            setUpdateAvailable(true);
          }
          reg.addEventListener("updatefound", () => {
            const incoming = reg.installing;
            if (!incoming) return;
            incoming.addEventListener("statechange", () => {
              if (incoming.state === "installed" && navigator.serviceWorker.controller) {
                setUpdateAvailable(true);
              }
            });
          });
        })
        .catch(() => {
          // Ignorer si l'enregistrement SW échoue en dev non-HTTPS
        });
    }

    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  // Chargement initial IndexedDB (réglages + tournées)
  useEffect(() => {
    let cancelled = false;
    async function init() {
      const [loadedSettings, loadedTours] = await Promise.all([
        loadSettings(),
        loadAllTours(),
      ]);
      if (cancelled) return;

      setSettings(loadedSettings);
      setTours(loadedTours);

      const ongoing = loadedTours.find((t) => t.status !== "completed") ?? null;
      if (ongoing) {
        setActiveTourId(ongoing.id);
        setStartPoint(ongoing.startPoint);
      }

      if (loadedSettings.onboardingCompleted) {
        setScreen("home");
      }

      setHydrated(true);
    }
    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistSettings = useCallback((updater: (prev: AppSettings) => AppSettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      void saveSettings(next);
      return next;
    });
  }, []);

  const upsertTour = useCallback((tour: Tour) => {
    setTours((prev) => [tour, ...prev.filter((t) => t.id !== tour.id)]);
    void saveTour(tour);
  }, []);

  // Résolution automatique des liens courts en attente au retour du réseau (F9)
  useEffect(() => {
    if (!hydrated || isOffline || !activeTour) return;
    const pendingShorts = activeTour.deliveries.filter(
      (d) => d.resolutionStatus === "pending_network",
    );
    if (pendingShorts.length === 0) return;

    let cancelled = false;
    async function resolveQueued() {
      let changed = false;
      const updated = await Promise.all(
        activeTour!.deliveries.map(async (d) => {
          if (d.resolutionStatus !== "pending_network") return d;
          const res = await resolveShortMapsLink(d.resolvedUrl || d.rawInput);
          if (res.ok && typeof res.lat === "number" && typeof res.lng === "number") {
            changed = true;
            return {
              ...d,
              lat: res.lat,
              lng: res.lng,
              resolvedUrl: res.resolvedUrl || d.resolvedUrl,
              resolutionStatus: "resolved" as const,
              resolutionError: undefined,
            };
          }
          return d;
        }),
      );

      if (cancelled || !changed) return;
      const origin = activeTour!.startPoint;
      const finalDeliveries =
        origin && activeTour!.status === "active"
          ? calculateNearestNeighborRoute(origin, updated).deliveries
          : updated;
      upsertTour({ ...activeTour!, deliveries: finalDeliveries });
      showNotice("Liens courts résolus automatiquement.");
    }

    void resolveQueued();
    return () => {
      cancelled = true;
    };
  }, [hydrated, isOffline, activeTour, upsertTour, showNotice]);

  // Lecture des paramètres ?add= (Raccourci iOS) ou ?text=/?url= (Web Share Target Android)
  useEffect(() => {
    if (!hydrated || incomingHandledRef.current) return;
    incomingHandledRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const sharedParts = [params.get("add"), params.get("url"), params.get("text")]
      .map((v) => (v ?? "").trim())
      .filter(Boolean);
    const sharedPayload = sharedParts.join(" ");
    const sharedTitle = params.get("title") || "";

    if (!sharedPayload.trim()) return;

    // Nettoyer l'URL immédiatement (F11)
    window.history.replaceState({}, "", window.location.pathname);

    async function importShared() {
      const parsed = parseLocationLine(sharedPayload);
      let lat = parsed.lat;
      let lng = parsed.lng;
      let resolutionStatus: Delivery["resolutionStatus"] =
        parsed.kind === "coordinates"
          ? "resolved"
          : parsed.kind === "short_link"
            ? "pending_network"
            : "invalid";
      let resolvedUrl = parsed.normalizedUrl;
      let label = sharedTitle.trim() || parsed.labelHint || "";

      if (parsed.kind === "short_link" && parsed.normalizedUrl && !isOffline) {
        const res = await resolveShortMapsLink(parsed.normalizedUrl);
        if (res.ok && typeof res.lat === "number" && typeof res.lng === "number") {
          lat = res.lat;
          lng = res.lng;
          resolvedUrl = res.resolvedUrl || parsed.normalizedUrl;
          resolutionStatus = "resolved";
          if (!label && res.label) label = res.label;
        }
      }

      if (resolutionStatus === "invalid") {
        showNotice("Position partagée non reconnue.");
        setScreen("add");
        setLocationFields([sharedPayload]);
        return;
      }

      const sharedItem: PendingSharedItem = {
        rawInput: sharedPayload,
        lat,
        lng,
        resolvedUrl,
        resolutionStatus,
        name: label,
        phone: parsed.phoneHint || "",
        amount: parsed.amountHint || 0,
      };

      const existingTour = activeTour && activeTour.status !== "completed" ? activeTour : null;
      if (existingTour && existingTour.deliveries.length > 0) {
        setPendingShare(sharedItem);
        setSheet("share-confirm");
        return;
      }

      const tourId = existingTour ? existingTour.id : makeId("tour");
      const newDelivery: Delivery = {
        id: makeId("del"),
        tourId,
        ...sharedItem,
        status: "pending",
        orderIndex: 0,
        distanceFromPrevMeters: null,
        createdAt: Date.now(),
      };

      const nextTour: Tour = {
        id: tourId,
        startedAt: existingTour?.startedAt ?? Date.now(),
        startPoint,
        status: "draft",
        deliveries: [newDelivery],
      };

      setActiveTourId(nextTour.id);
      upsertTour(nextTour);
      persistSettings((s) => ({ ...s, onboardingCompleted: true }));
      showNotice(
        resolutionStatus === "pending_network"
          ? "Lien court ajouté (en attente de réseau)."
          : "Position ajoutée à la tournée.",
      );
      setScreen("draft");
    }

    void importShared();
  }, [hydrated, isOffline, activeTour, startPoint, upsertTour, persistSettings, showNotice]);

  // Suivi GPS en direct sur Départ, Tournée et Focus
  useEffect(() => {
    if (
      (screen !== "start" && screen !== "route" && screen !== "focus") ||
      typeof navigator === "undefined" ||
      !("geolocation" in navigator)
    ) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setLiveGps({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        });
        setGpsStatus("granted");
      },
      () => {
        // Ignorer erreurs intermittentes watchPosition
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [screen]);

  // Détection GPS automatique quand on arrive sur l'écran "start"
  const detectStartGps = useCallback(async () => {
    setGpsStatus("loading");
    const pos = await requestGpsPosition(8000);
    if (pos) {
      setStartPoint(pos);
      setGpsStatus("granted");
    } else {
      setGpsStatus("denied");
    }
  }, []);

  useEffect(() => {
    if (screen === "start" && !startPoint && gpsStatus === "idle") {
      void detectStartGps();
    }
  }, [screen, startPoint, gpsStatus, detectStartGps]);

  // Compte à rebours du toast après "Marquer livrée"
  const commitDeliveryStatus = useCallback(
    async (deliveryId: string, status: Delivery["status"], collectedAmount?: number) => {
      if (!activeTour) return;
      const target = activeTour.deliveries.find((d) => d.id === deliveryId);
      if (!target) return;

      setScreen("recalculating");
      setFocusedDeliveryId(null);

      const updatedDeliveries = activeTour.deliveries.map((d) =>
        d.id === deliveryId
          ? {
              ...d,
              status,
              amount: collectedAmount !== undefined ? collectedAmount : d.amount,
              deliveredAt: status === "delivered" ? Date.now() : d.deliveredAt,
            }
          : d,
      );

      // Position pour le recalcul (F3) : GPS actuel, sinon position de la livraison validée, sinon départ
      const gpsNow = await requestGpsPosition(3000);
      const origin: GeoPoint | null =
        gpsNow ??
        (target.lat !== null && target.lng !== null
          ? { lat: target.lat, lng: target.lng }
          : activeTour.startPoint);

      const recalculated = origin
        ? calculateNearestNeighborRoute(origin, updatedDeliveries).deliveries
        : updatedDeliveries;

      const remaining = recalculated.filter(
        (d) => d.status === "pending" || d.status === "deferred",
      );

      if (remaining.length === 0) {
        const finished: Tour = {
          ...activeTour,
          status: "completed",
          endedAt: Date.now(),
          deliveries: recalculated,
        };
        upsertTour(finished);
        window.setTimeout(() => setScreen("complete"), 900);
      } else {
        upsertTour({ ...activeTour, deliveries: recalculated, routeGeometry: undefined });
        if (!isOffline && origin) {
          const coordsList = remaining
            .filter((d) => d.lat !== null && d.lng !== null)
            .map((d) => ({ lat: d.lat!, lng: d.lng! }));
          if (coordsList.length > 0) {
            void fetchOsrmRouteGeometry(origin, coordsList).then((osrmRes) => {
              if (!osrmRes) return;
              upsertTour({
                ...activeTour,
                deliveries: recalculated,
                routeGeometry: osrmRes.geometry,
              });
            });
          }
        }
        window.setTimeout(() => setScreen("focus"), 900);
      }
    },
    [activeTour, isOffline, upsertTour],
  );

  useEffect(() => {
    if (!deliveryToast) return;
    if (deliveryToast.seconds === 0) {
      const idToCommit = deliveryToast.deliveryId;
      setDeliveryToast(null);
      void commitDeliveryStatus(idToCommit, "delivered");
      return;
    }
    const timer = window.setTimeout(
      () =>
        setDeliveryToast((prev) =>
          prev ? { ...prev, seconds: prev.seconds - 1 } : null,
        ),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [deliveryToast, commitDeliveryStatus]);

  const go = (next: Screen) => {
    setSheet(null);
    setScreen(next);
  };

  const handleUpdatePwa = useCallback(async () => {
    if (isOffline) {
      showNotice("Connexion requise pour mettre à jour.");
      return;
    }
    setUpdatingPwa(true);
    try {
      const probe = await fetch("/manifest.webmanifest", { cache: "no-store" });
      if (!probe.ok) throw new Error("offline");

      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        }
      }
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      window.location.reload();
    } catch {
      setUpdatingPwa(false);
      showNotice("Impossible de vérifier la mise à jour hors ligne.");
    }
  }, [isOffline, showNotice]);

  const triggerPullRefresh = useCallback(async () => {
    setIsRefreshing(true);
    setPullDistance(64);
    try {
      const started = Date.now();
      const [freshSettings, freshTours] = await Promise.all([
        loadSettings(),
        loadAllTours(),
      ]);
      setSettings(freshSettings);
      setTours(freshTours);
      setBrowserOnline(typeof navigator !== "undefined" ? navigator.onLine : true);

      if (screen === "start") {
        await detectStartGps();
      }

      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg?.update();
        } catch {
          // Ignorer hors ligne
        }
      }

      const elapsed = Date.now() - started;
      if (elapsed < 450) {
        await new Promise((resolve) => window.setTimeout(resolve, 450 - elapsed));
      }
      showNotice("Page actualisée");
    } finally {
      setIsRefreshing(false);
      setPullDistance(0);
    }
  }, [screen, detectStartGps, showNotice]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isRefreshing || sheet !== null || screen === "splash" || screen === "recalculating") {
      return;
    }
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".leaflet-container, input, textarea, select")) {
      return;
    }
    const scrollable = target?.closest(".overflow-y-auto") as HTMLElement | null;
    if (scrollable && scrollable.scrollTop > 2) return;
    const mainEl = target?.closest("main") as HTMLElement | null;
    if (mainEl && mainEl.scrollTop > 2) return;

    pullStartRef.current = {
      y: e.touches[0].clientY,
      x: e.touches[0].clientX,
      armed: true,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!pullStartRef.current?.armed || isRefreshing) return;
    const dy = e.touches[0].clientY - pullStartRef.current.y;
    const dx = Math.abs(e.touches[0].clientX - pullStartRef.current.x);
    if (dy <= 0 || dx > dy) {
      pullStartRef.current = null;
      if (pullDistance !== 0) setPullDistance(0);
      return;
    }
    setPullDistance(Math.min(105, Math.round(dy * 0.45)));
  };

  const handleTouchEnd = () => {
    if (!pullStartRef.current?.armed) return;
    pullStartRef.current = null;
    if (pullDistance >= 64) {
      void triggerPullRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const handleGrantLocationOnboarding = async () => {
    await requestPersistentStorage();
    await detectStartGps();
    persistSettings((s) => ({ ...s, onboardingCompleted: true }));
    go("home");
  };

  const handleSkipOnboarding = async () => {
    await requestPersistentStorage();
    persistSettings((s) => ({ ...s, onboardingCompleted: true }));
    go("home");
  };

  const handleStartNewTour = () => {
    setStartPoint(null);
    setGpsStatus("idle");
    setLocationFields([""]);
    setBatchText("");
    setLimitWarning(null);
    setAnalysisEntries([]);
    setFocusedDeliveryId(null);
    go("start");
  };

  const handleSubmitCustomStart = async (rawInput: string): Promise<string | null> => {
    const parsed = parseLocationLine(rawInput);
    if (parsed.kind === "coordinates" && parsed.lat !== null && parsed.lng !== null) {
      setStartPoint({ lat: parsed.lat, lng: parsed.lng, label: "Position saisie" });
      setGpsStatus("granted");
      return null;
    }
    if (parsed.kind === "short_link" && parsed.normalizedUrl) {
      if (isOffline) {
        return "Connexion requise pour résoudre un lien court de départ.";
      }
      const res = await resolveShortMapsLink(parsed.normalizedUrl);
      if (res.ok && typeof res.lat === "number" && typeof res.lng === "number") {
        setStartPoint({ lat: res.lat, lng: res.lng, label: "Position saisie" });
        setGpsStatus("granted");
        return null;
      }
      return res.error || "Impossible de résoudre ce lien court.";
    }
    return parsed.error || "Format de position non reconnu.";
  };

  const runAnalysis = async () => {
    const existingDeliveries = activeTour && activeTour.status !== "completed" ? activeTour.deliveries : [];
    const existingCoords = existingDeliveries
      .filter((d): d is Delivery & { lat: number; lng: number } => d.lat !== null && d.lng !== null)
      .map((d) => ({ lat: d.lat, lng: d.lng }));

    const lines =
      addMode === "batch"
        ? batchText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
        : locationFields.map((l) => l.trim()).filter(Boolean);

    const batch = parseBatchLocations(lines, existingCoords, MAX_DELIVERIES_PER_TOUR);
    if (batch.exceededLimit) {
      setLimitWarning(
        `Limite de 10 livraisons par tournée atteinte : ${batch.ignoredCount} ligne(s) supplémentaire(s) ignorée(s).`,
      );
    } else {
      setLimitWarning(null);
    }

    const initialEntries: AnalysisEntry[] = batch.items.map((item) => ({
      id: makeId("ana"),
      raw: item.raw,
      parsed: item,
      resolving: item.kind === "short_link" && !isOffline,
      resolvedLat: item.lat,
      resolvedLng: item.lng,
      resolvedLabel: item.labelHint,
      resolvedPhone: item.phoneHint,
      resolvedAmount: item.amountHint,
      resolvedUrl: item.normalizedUrl,
    }));

    setAnalysisEntries(initialEntries);
    go("analysis");

    if (!isOffline) {
      const updated = await Promise.all(
        initialEntries.map(async (entry) => {
          if (entry.parsed.kind !== "short_link" || !entry.parsed.normalizedUrl) {
            return entry;
          }
          const res = await resolveShortMapsLink(entry.parsed.normalizedUrl);
          if (res.ok && typeof res.lat === "number" && typeof res.lng === "number") {
            return {
              ...entry,
              resolving: false,
              resolvedLat: res.lat,
              resolvedLng: res.lng,
              resolvedLabel: entry.resolvedLabel || res.label,
              resolvedUrl: res.resolvedUrl || entry.parsed.normalizedUrl,
            };
          }
          return {
            ...entry,
            resolving: false,
            resolveError: res.error || "En attente de connexion",
          };
        }),
      );
      setAnalysisEntries(updated);
    }
  };

  const retryShortLinkEntry = async (entryId: string) => {
    const target = analysisEntries.find((e) => e.id === entryId);
    if (!target || !target.parsed.normalizedUrl || isOffline) return;

    setAnalysisEntries((prev) =>
      prev.map((e) => (e.id === entryId ? { ...e, resolving: true, resolveError: undefined } : e)),
    );
    const res = await resolveShortMapsLink(target.parsed.normalizedUrl);
    setAnalysisEntries((prev) =>
      prev.map((e) =>
        e.id === entryId
          ? res.ok && typeof res.lat === "number" && typeof res.lng === "number"
            ? {
                ...e,
                resolving: false,
                resolvedLat: res.lat,
                resolvedLng: res.lng,
                resolvedLabel: e.resolvedLabel || res.label,
                resolvedUrl: res.resolvedUrl || e.parsed.normalizedUrl,
              }
            : {
                ...e,
                resolving: false,
                resolveError: res.error || "Impossible de résoudre le lien",
              }
          : e,
      ),
    );
  };

  const updateAnalysisEntry = (entryId: string, newRaw: string) => {
    const parsed = parseLocationLine(newRaw);
    setAnalysisEntries((prev) =>
      prev.map((e) =>
        e.id === entryId
          ? {
              ...e,
              raw: newRaw,
              parsed,
              resolvedLat: parsed.lat,
              resolvedLng: parsed.lng,
              resolvedLabel: parsed.labelHint,
              resolvedPhone: parsed.phoneHint,
              resolvedAmount: parsed.amountHint,
              resolvedUrl: parsed.normalizedUrl,
              resolveError: undefined,
            }
          : e,
      ),
    );
  };

  const commitAnalysisToDraft = () => {
    const validEntries = analysisEntries.filter(
      (e) =>
        (e.resolvedLat !== null && e.resolvedLat !== undefined && e.resolvedLng !== null && e.resolvedLng !== undefined) ||
        e.parsed.kind === "short_link",
    );
    if (validEntries.length === 0) return;

    const existingTour = activeTour && activeTour.status !== "completed" ? activeTour : null;
    const tourId = existingTour ? existingTour.id : makeId("tour");

    const availableSlots = MAX_DELIVERIES_PER_TOUR - (existingTour?.deliveries.length ?? 0);
    const effectiveStart = startPoint ?? existingTour?.startPoint ?? null;
    const toAdd: Delivery[] = validEntries.slice(0, Math.max(0, availableSlots)).map((e, idx) => {
      const hasCoords =
        typeof e.resolvedLat === "number" && typeof e.resolvedLng === "number";
      const base: Delivery = {
        id: makeId("del"),
        tourId,
        lat: hasCoords ? e.resolvedLat! : null,
        lng: hasCoords ? e.resolvedLng! : null,
        rawInput: e.raw,
        resolvedUrl: e.resolvedUrl,
        resolutionStatus: hasCoords ? "resolved" : "pending_network",
        name: e.resolvedLabel ?? "",
        phone: e.resolvedPhone ?? "",
        packageAmount: e.resolvedAmount ?? 0,
        amount: e.resolvedAmount ?? 0,
        status: "pending",
        orderIndex: (existingTour?.deliveries.length ?? 0) + idx,
        distanceFromPrevMeters: null,
        createdAt: Date.now(),
      };
      return applyDeliveryPricing(base, effectiveStart, settings);
    });

    const merged = existingTour ? [...existingTour.deliveries, ...toAdd] : toAdd;
    const nextTour: Tour = {
      id: tourId,
      startedAt: existingTour?.startedAt ?? Date.now(),
      startPoint: startPoint ?? existingTour?.startPoint ?? null,
      status: existingTour?.status ?? "draft",
      deliveries: merged,
    };

    setActiveTourId(nextTour.id);
    upsertTour(nextTour);
    setLocationFields([""]);
    setBatchText("");
    go("draft");
  };

  const calculateAndOpenRoute = () => {
    if (!activeTour) return;
    const origin =
      startPoint ??
      activeTour.startPoint ??
      (() => {
        const firstValid = activeTour.deliveries.find(
          (d) => d.lat !== null && d.lng !== null,
        );
        return firstValid ? { lat: firstValid.lat!, lng: firstValid.lng! } : null;
      })();

    if (!origin) {
      setSheet("custom-start");
      return;
    }

    const result = calculateNearestNeighborRoute(origin, activeTour.deliveries);
    const pricedDeliveries = result.deliveries.map((d) =>
      applyDeliveryPricing(d, origin, settings),
    );
    const nextTour: Tour = {
      ...activeTour,
      startPoint: origin,
      status: "active",
      deliveries: pricedDeliveries,
      routeGeometry: undefined,
    };
    upsertTour(nextTour);
    setFocusedDeliveryId(null);
    go("route");

    if (!isOffline) {
      const resolvedActive = pricedDeliveries.filter(
        (d) =>
          d.status !== "cancelled" &&
          d.lat !== null &&
          d.lng !== null,
      );
      if (resolvedActive.length > 0) {
        const coordsList = resolvedActive.map((d) => ({ lat: d.lat!, lng: d.lng! }));
        void Promise.all([
          fetchOsrmDistancesFromStart(origin, coordsList),
          fetchOsrmRouteGeometry(origin, coordsList),
        ]).then(([startRoadDistances, routeOsrm]) => {
          if (!startRoadDistances && !routeOsrm) return;

          const byId = new Map<
            string,
            { startDist?: number; legDist?: number }
          >();
          resolvedActive.forEach((d, idx) => {
            byId.set(d.id, {
              startDist: startRoadDistances ? startRoadDistances[idx] : undefined,
              legDist: routeOsrm ? routeOsrm.legDistancesMeters[idx] : undefined,
            });
          });

          const updatedDeliveries = pricedDeliveries.map((d) => {
            const info = byId.get(d.id);
            if (!info) return d;
            const withRoad: Delivery = {
              ...d,
              distanceFromStartMeters:
                info.startDist !== undefined ? info.startDist : d.distanceFromStartMeters,
              distanceFromPrevMeters:
                info.legDist !== undefined ? info.legDist : d.distanceFromPrevMeters,
              distanceSource: "osrm",
            };
            return applyDeliveryPricing(withRoad, origin, settings);
          });

          upsertTour({
            ...nextTour,
            deliveries: updatedDeliveries,
            routeGeometry: routeOsrm?.geometry,
          });
          showNotice("Distances routières OSRM calculées.");
        });
      }
    }
  };

  const launchExternalNav = (app: NavApp, delivery: Delivery) => {
    if (delivery.lat === null || delivery.lng === null) {
      showNotice("Coordonnées en attente de réseau.");
      return;
    }
    const url = buildNavigationUrl(app, delivery.lat, delivery.lng, delivery.name);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleNavClick = (delivery: Delivery) => {
    if (settings.alwaysUseNavApp) {
      launchExternalNav(settings.navApp, delivery);
    } else {
      setSheet("navigation");
    }
  };

  const handleSelectNavApp = (app: NavApp, alwaysUse: boolean, launchNow: boolean) => {
    persistSettings((s) => ({ ...s, navApp: app, alwaysUseNavApp: alwaysUse }));
    if (launchNow && nextActiveDelivery) {
      launchExternalNav(app, nextActiveDelivery);
      setSheet(null);
    } else if (sheet === "nav-setting") {
      setSheet(null);
    }
  };

  const handleSaveDeliveryEdit = (
    id: string,
    patch: {
      name: string;
      phone: string;
      packageAmount: number;
      deliveryFee: number;
      feeManualOverride: boolean;
    },
  ) => {
    if (!activeTour) return;
    const nextDeliveries = activeTour.deliveries.map((d) =>
      d.id === id
        ? {
            ...d,
            name: patch.name,
            phone: patch.phone,
            packageAmount: patch.packageAmount,
            deliveryFee: patch.deliveryFee,
            feeManualOverride: patch.feeManualOverride,
            amount: patch.packageAmount + patch.deliveryFee,
          }
        : d,
    );
    upsertTour({ ...activeTour, deliveries: nextDeliveries });
    setSheet(null);
  };

  const handleDeleteDraftDelivery = (id: string) => {
    if (!activeTour) return;
    const nextDeliveries = activeTour.deliveries.filter((d) => d.id !== id);
    upsertTour({ ...activeTour, deliveries: nextDeliveries });
  };

  const handleMoveRouteDelivery = (deliveryId: string, direction: "up" | "down") => {
    if (!activeTour) return;
    const deliveries = [...activeTour.deliveries];
    const currentIndex = deliveries.findIndex((d) => d.id === deliveryId);
    if (currentIndex === -1) return;

    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= deliveries.length) return;

    const target = deliveries[targetIndex];
    if (target.status !== "pending" && target.status !== "deferred") return;

    const tmp = deliveries[currentIndex];
    deliveries[currentIndex] = deliveries[targetIndex];
    deliveries[targetIndex] = tmp;

    const origin = activeTour.startPoint ?? startPoint;
    const recomputed = origin
      ? recomputeDistancesForOrder(origin, deliveries).deliveries
      : deliveries;
    upsertTour({ ...activeTour, deliveries: recomputed });
  };

  const handleSaveFavoriteStart = (label: string) => {
    if (!startPoint) return;
    const fav = {
      id: makeId("fav"),
      label,
      lat: startPoint.lat,
      lng: startPoint.lng,
    };
    persistSettings((s) => ({
      ...s,
      favoriteStarts: [fav, ...s.favoriteStarts.slice(0, 4)],
    }));
    showNotice(`Favori « ${label} » enregistré.`);
  };

  const handleRemoveFavoriteStart = (id: string) => {
    persistSettings((s) => ({
      ...s,
      favoriteStarts: s.favoriteStarts.filter((f) => f.id !== id),
    }));
  };

  const handleConfirmShareChoice = (mode: "append" | "new") => {
    if (!pendingShare) return;
    const item = pendingShare;
    setPendingShare(null);
    setSheet(null);

    if (mode === "append" && activeTour && activeTour.status !== "completed") {
      if (activeTour.deliveries.length >= MAX_DELIVERIES_PER_TOUR) {
        showNotice("Tournée pleine (10 livraisons max).");
        setScreen(activeTour.status === "active" ? "route" : "draft");
        return;
      }
      const newDelivery: Delivery = {
        id: makeId("del"),
        tourId: activeTour.id,
        ...item,
        status: "pending",
        orderIndex: activeTour.deliveries.length,
        distanceFromPrevMeters: null,
        createdAt: Date.now(),
      };
      const merged = [...activeTour.deliveries, newDelivery];
      const finalDeliveries =
        activeTour.status === "active" && activeTour.startPoint
          ? calculateNearestNeighborRoute(activeTour.startPoint, merged).deliveries
          : merged;
      upsertTour({ ...activeTour, deliveries: finalDeliveries });
      showNotice("Position ajoutée à la tournée en cours.");
      setScreen(activeTour.status === "active" ? "route" : "draft");
      return;
    }

    const tourId = makeId("tour");
    const newDelivery: Delivery = {
      id: makeId("del"),
      tourId,
      ...item,
      status: "pending",
      orderIndex: 0,
      distanceFromPrevMeters: null,
      createdAt: Date.now(),
    };
    const nextTour: Tour = {
      id: tourId,
      startedAt: Date.now(),
      startPoint,
      status: "draft",
      deliveries: [newDelivery],
    };
    setActiveTourId(nextTour.id);
    upsertTour(nextTour);
    persistSettings((s) => ({ ...s, onboardingCompleted: true }));
    showNotice("Nouvelle tournée créée.");
    setScreen("draft");
  };

  const handleExportFullBackup = () => {
    const json = buildFullBackupJson(tours, settings);
    const blob = new Blob([json], { type: "application/json;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `planif-way-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice("Sauvegarde JSON téléchargée.");
  };

  const exportCsvForTour = (tour: Tour | null) => {
    if (!tour) return;
    const csv = buildTourCsv(tour);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `planif-way-tournee-${new Date(tour.startedAt).toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice("Fichier CSV téléchargé.");
  };

  const exportTextForTour = async (tour: Tour | null) => {
    if (!tour) return;
    const text = buildTourTextSummary(tour);
    try {
      if (navigator.share) {
        await navigator.share({ title: "Planif Way — Tournée", text });
        return;
      }
    } catch {
      // Fallback copie presse-papiers
    }
    try {
      await navigator.clipboard.writeText(text);
      showNotice("Résumé copié dans le presse-papiers.");
    } catch {
      showNotice("Résumé prêt à partager.");
    }
  };

  const activeStats = activeTour ? getTourStats(activeTour.deliveries) : null;
  const totalRouteMeters = useMemo(() => {
    if (!activeTour) return 0;
    return activeTour.deliveries.reduce(
      (sum, d) => sum + (d.status !== "cancelled" && d.distanceFromPrevMeters ? d.distanceFromPrevMeters : 0),
      0,
    );
  }, [activeTour]);

  const monthlyTotalFcfa = useMemo(() => {
    const now = new Date();
    return completedTours
      .filter((t) => {
        const d = new Date(t.startedAt);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((sum, t) => sum + getTourStats(t.deliveries).totalCollected, 0);
  }, [completedTours]);

  const lastCompletedTour = completedTours[0] ?? null;

  const content = (() => {
    if (!hydrated) {
      return (
        <main className="flex h-full flex-col items-center justify-center bg-[#F6F8FB]">
          <Brand />
        </main>
      );
    }

    if (screen === "splash") {
      return (
        <main className="relative flex h-full flex-col items-center justify-center overflow-hidden bg-[#F6F8FB] px-8 text-center">
          <div className="absolute -right-20 -top-24 size-72 rounded-full bg-[#DCE8F7]" />
          <div className="absolute -bottom-32 -left-24 size-80 rounded-full bg-[#E3F3E9]" />
          <div className="relative">
            <Brand />
            <h1 className="mt-6 text-[32px] font-black tracking-[-.04em] text-[#102D52]">
              Planif Way
            </h1>
            <p className="mt-2 text-[#637285]">Vos livraisons, dans le bon ordre.</p>
          </div>
          <button
            type="button"
            aria-label="Continuer"
            onClick={() => go("welcome")}
            className="absolute bottom-12 grid size-14 place-items-center rounded-full bg-[#123C74] text-white shadow-lg"
          >
            <Icon name="arrow" />
          </button>
        </main>
      );
    }

    if (screen === "welcome") {
      return (
        <main className="flex h-full flex-col p-6 pt-16">
          <StepDots active={0} />
          <div className="mt-16 flex-1">
            <div className="grid size-16 place-items-center rounded-[20px] bg-[#E7EEF7] text-[#123C74]">
              <Icon name="bike" size={36} />
            </div>
            <h1 className="mt-7 text-[30px] font-black leading-[1.1] tracking-[-.04em]">
              Livrez plus vite,
              <br />
              sans vous perdre.
            </h1>
            <p className="mt-5 text-lg leading-relaxed text-[#5F6D7E]">
              Collez vos positions WhatsApp, on vous donne l’ordre de passage.
            </p>
          </div>
          <Button onClick={() => go("install")} icon="arrow">
            Commencer
          </Button>
        </main>
      );
    }

    if (screen === "install") {
      const steps =
        platform === "android"
          ? [
              ["menu", "Ouvrez le menu", "Touchez les trois points dans Chrome."],
              ["download", "Choisissez Installer", "Sélectionnez « Installer l’application »."],
              ["check", "Confirmez", "Planif Way apparaît sur votre écran."],
            ]
          : [
              ["share", "Touchez Partager", "Dans la barre d’outils de Safari."],
              ["plus", "Sur l’écran d’accueil", "Faites défiler puis sélectionnez l’option."],
              ["check", "Touchez Ajouter", "Planif Way est prête à fonctionner hors ligne."],
            ];
      return (
        <main className="flex h-full flex-col">
          <Header title="Installez l’app" onBack={() => go("welcome")} />
          <div className="px-5 pt-4">
            <div className="grid grid-cols-2 rounded-xl bg-[#E8EDF3] p-1">
              <button
                type="button"
                onClick={() => setPlatform("android")}
                className={`h-11 rounded-[10px] font-bold ${
                  platform === "android" ? "bg-white text-[#123C74] shadow-sm" : "text-[#667486]"
                }`}
              >
                Android
              </button>
              <button
                type="button"
                onClick={() => setPlatform("iphone")}
                className={`h-11 rounded-[10px] font-bold ${
                  platform === "iphone" ? "bg-white text-[#123C74] shadow-sm" : "text-[#667486]"
                }`}
              >
                iPhone
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-5 pt-6">
            <StepDots active={platform === "android" ? 1 : 2} />
            <h2 className="mt-6 text-2xl font-black">3 étapes, c’est tout</h2>
            <p className="mt-2 text-[#677587]">
              Accès rapide et données conservées sur ce téléphone.
            </p>
            <div className="mt-5 space-y-3">
              {steps.map(([icon, title, desc], i) => (
                <div
                  key={title}
                  className="flex gap-4 rounded-2xl border border-[#E0E6ED] bg-white p-4"
                >
                  <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#E7EEF7] text-[#123C74]">
                    <Icon name={icon as IconName} />
                  </div>
                  <div>
                    <p className="font-extrabold">
                      <span className="mr-1 text-[#1F65A9]">{i + 1}.</span> {title}
                    </p>
                    <p className="mt-1 text-sm leading-snug text-[#677587]">{desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="p-5">
            {installPrompt && platform === "android" ? (
              <Button
                onClick={async () => {
                  await installPrompt.prompt();
                  setInstallPrompt(null);
                  go("location");
                }}
                icon="download"
                className="w-full"
              >
                Installer maintenant
              </Button>
            ) : (
              <Button onClick={() => go("location")} className="w-full">
                Continuer
              </Button>
            )}
            <button
              type="button"
              onClick={() => go("location")}
              className="mt-3 h-11 w-full font-bold text-[#637285]"
            >
              Plus tard
            </button>
          </div>
        </main>
      );
    }

    if (screen === "location") {
      return (
        <main className="flex h-full flex-col p-6 pt-12">
          <StepDots active={3} />
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <div className="relative grid size-24 place-items-center rounded-full bg-[#E7EEF7] text-[#123C74]">
              <div className="absolute size-32 rounded-full border border-[#C8D9EC]" />
              <Icon name="location" size={45} />
            </div>
            <h1 className="mt-12 text-[28px] font-black tracking-[-.03em]">
              Où commencez-vous ?
            </h1>
            <p className="mt-4 max-w-[310px] leading-relaxed text-[#627184]">
              Votre position sert uniquement à trouver le prochain client. Elle reste sur votre
              téléphone.
            </p>
          </div>
          <Button onClick={handleGrantLocationOnboarding} icon="location">
            Autoriser la localisation
          </Button>
          <Button onClick={handleSkipOnboarding} variant="ghost" className="mt-3">
            Pas maintenant
          </Button>
        </main>
      );
    }

    if (screen === "home") {
      const hasOngoing = activeTour && activeTour.status !== "completed" && activeTour.deliveries.length > 0;
      return (
        <main className="h-full pb-[98px]">
          <div className="flex items-center justify-between px-5 pb-4 pt-6">
            <Brand small />
            <button
              type="button"
              aria-label={settings.darkMode ? "Activer le mode clair" : "Activer le mode sombre"}
              onClick={() => persistSettings((s) => ({ ...s, darkMode: !s.darkMode }))}
              className="flex h-11 items-center gap-2 rounded-full border border-[#DCE2E9] bg-white px-3 text-sm font-extrabold text-[#123C74]"
            >
              <Icon name="moon" size={20} />
              <span>{settings.darkMode ? "Clair" : "Sombre"}</span>
            </button>
          </div>
          {isOffline && <OfflineBanner />}
          <section className="px-5 pt-6">
            <p className="text-sm font-bold uppercase tracking-[.12em] text-[#6B7888]">Bonjour</p>
            <h1 className="mt-1 text-[28px] font-black tracking-[-.03em]">
              Prêt pour la tournée ?
            </h1>
            <div className="mt-6 overflow-hidden rounded-[24px] bg-[#123C74] p-5 text-white shadow-[0_12px_32px_rgba(18,60,116,.2)]">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-blue-100">Aujourd’hui</p>
                  <h2 className="mt-1 text-xl font-extrabold">
                    {hasOngoing
                      ? activeTour!.status === "active"
                        ? "Tournée en cours"
                        : "Brouillon de tournée"
                      : "Aucune tournée"}
                  </h2>
                </div>
                <div className="grid size-12 place-items-center rounded-2xl bg-white/12">
                  <Icon name="bike" />
                </div>
              </div>
              {hasOngoing && activeStats ? (
                <>
                  <div className="mt-6 grid grid-cols-3 gap-2 border-y border-white/15 py-4 text-center">
                    <div>
                      <b className="text-xl">{activeStats.deliveredCount}</b>
                      <span className="block text-xs text-blue-100">Livrées</span>
                    </div>
                    <div>
                      <b className="text-xl">{activeStats.remainingCount}</b>
                      <span className="block text-xs text-blue-100">Restantes</span>
                    </div>
                    <div>
                      <b className="text-xl">{formatFcfa(activeStats.totalCollected)}</b>
                      <span className="block text-xs text-blue-100">FCFA encaissés</span>
                    </div>
                  </div>
                  <div className="mt-5 flex gap-2">
                    <Button
                      onClick={() =>
                        go(activeTour!.status === "active" ? "focus" : "draft")
                      }
                      className="flex-1 !bg-white !text-[#123C74] !shadow-none"
                    >
                      Reprendre
                    </Button>
                    <Button
                      onClick={handleStartNewTour}
                      variant="ghost"
                      icon="plus"
                      className="!border-white/25 !bg-white/10 !text-white"
                    >
                      Nouvelle
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-4 text-sm leading-relaxed text-blue-100">
                    Ajoutez jusqu’à 10 positions clients et laissez-nous calculer le meilleur ordre.
                  </p>
                  <Button
                    onClick={handleStartNewTour}
                    icon="plus"
                    className="mt-6 w-full !bg-white !text-[#123C74] !shadow-none"
                  >
                    Nouvelle tournée
                  </Button>
                </>
              )}
            </div>
            <div className="mt-5 flex gap-3 rounded-2xl border border-[#E0E5EC] bg-white p-4">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#FFF0D8] text-[#B76000]">
                <Icon name="info" size={20} />
              </div>
              <div>
                <p className="font-bold">Fonctionne hors ligne</p>
                <p className="mt-1 text-sm text-[#6B7888]">
                  Vos tournées et votre historique restent enregistrés sur ce téléphone.
                </p>
              </div>
            </div>
          </section>
          <BottomNav active="tour" go={go} />
        </main>
      );
    }

    if (screen === "start") {
      return (
        <main className="flex h-full flex-col">
          <Header title="Point de départ" onBack={() => go("home")} />
          <div className="flex-1 overflow-y-auto px-5 pt-5">
            <OsmMap
              mode="start"
              startPoint={startPoint}
              offline={isOffline}
              className="h-60"
              onPickStartPoint={(pt) => {
                setStartPoint(pt);
                setGpsStatus("granted");
              }}
            />
            <p className="mt-2 text-center text-xs font-medium text-[#657386]">
              Touchez la carte ou déplacez le marqueur D pour ajuster le départ.
            </p>

            {startPoint ? (
              <div className="mt-5 flex gap-3 rounded-2xl border border-[#CCE0D3] bg-[#F1FAF4] p-4">
                <div className="grid size-10 shrink-0 place-items-center rounded-full bg-[#1FAD66] text-white">
                  <Icon name="check" />
                </div>
                <div>
                  <p className="font-extrabold text-[#172333]">Position prête</p>
                  <p className="mt-1 text-[15px] text-[#526B59]">
                    {formatCoordsLabel(startPoint.lat, startPoint.lng)}
                    {startPoint.accuracy ? ` · précision ± ${startPoint.accuracy} m` : ""}
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex gap-3 rounded-2xl border border-[#E5D3B3] bg-[#FFF8EB] p-4">
                <div className="grid size-10 shrink-0 place-items-center rounded-full bg-[#D97706] text-white">
                  <Icon name="warning" size={20} />
                </div>
                <div className="flex-1">
                  <p className="font-extrabold text-[#172333]">
                    {gpsStatus === "loading"
                      ? "Recherche GPS en cours…"
                      : "GPS indisponible ou refusé"}
                  </p>
                  <p className="mt-1 text-sm text-[#7A4600]">
                    Réessayez le GPS ou collez un lien de position comme départ.
                  </p>
                </div>
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => void detectStartGps()}
                className="flex min-h-13 items-center justify-center gap-2 rounded-2xl border border-[#D8E0EA] bg-white px-3 text-sm font-bold text-[#123C74]"
              >
                <Icon name="location" size={18} />
                Actualiser GPS
              </button>
              <button
                type="button"
                onClick={() => setSheet("custom-start")}
                className="flex min-h-13 items-center justify-center gap-2 rounded-2xl border border-[#D8E0EA] bg-white px-3 text-sm font-bold text-[#123C74]"
              >
                <Icon name="copy" size={18} />
                Coller position
              </button>
            </div>

            {startPoint && (
              <button
                type="button"
                onClick={() => setSheet("save-favorite")}
                className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#B9C7D6] text-xs font-extrabold text-[#123C74]"
              >
                <Icon name="plus" size={15} />
                Enregistrer ce départ en favori
              </button>
            )}

            {settings.favoriteStarts.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#6B7888]">
                  Départs favoris
                </p>
                <div className="flex flex-wrap gap-2">
                  {settings.favoriteStarts.map((fav) => (
                    <div
                      key={fav.id}
                      className="flex items-center rounded-full border border-[#D8E0EA] bg-white pl-3 pr-1.5 py-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setStartPoint({
                            lat: fav.lat,
                            lng: fav.lng,
                            label: fav.label,
                          });
                          setGpsStatus("granted");
                        }}
                        className="text-xs font-bold text-[#123C74]"
                      >
                        {fav.label}
                      </button>
                      <button
                        type="button"
                        aria-label={`Supprimer ${fav.label}`}
                        onClick={() => handleRemoveFavoriteStart(fav.id)}
                        className="ml-1 grid size-6 place-items-center rounded-full text-[#687689]"
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="p-5">
            <Button
              disabled={!startPoint}
              onClick={() => go("add")}
              className="w-full"
            >
              Utiliser cette position
            </Button>
          </div>
        </main>
      );
    }

    if (screen === "add") {
      const existingCount =
        activeTour && activeTour.status !== "completed" ? activeTour.deliveries.length : 0;
      const maxAddable = Math.max(0, MAX_DELIVERIES_PER_TOUR - existingCount);
      const batchLinesCount = batchText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean).length;
      const fieldLinesCount = locationFields.filter((f) => f.trim()).length;
      const pendingCount = addMode === "batch" ? batchLinesCount : fieldLinesCount;
      const totalDisplayed = Math.min(MAX_DELIVERIES_PER_TOUR, existingCount + pendingCount);

      return (
        <main className="flex h-full flex-col">
          <Header
            title="Ajouter les livraisons"
            onBack={() => go(existingCount > 0 ? "draft" : "start")}
          />
          {isOffline && <OfflineBanner />}
          <div className="flex-1 overflow-y-auto px-5 pb-4 pt-3">
            <Progress count={totalDisplayed} />

            <div className="mt-5 grid grid-cols-2 rounded-xl bg-[#E8EDF3] p-1">
              <button
                type="button"
                onClick={() => setAddMode("fields")}
                className={`h-10 rounded-[10px] text-sm font-bold ${
                  addMode === "fields" ? "bg-white text-[#123C74] shadow-sm" : "text-[#667486]"
                }`}
              >
                Un par un
              </button>
              <button
                type="button"
                onClick={() => setAddMode("batch")}
                className={`h-10 rounded-[10px] text-sm font-bold ${
                  addMode === "batch" ? "bg-white text-[#123C74] shadow-sm" : "text-[#667486]"
                }`}
              >
                Collage multiple
              </button>
            </div>

            {pendingCount > maxAddable && (
              <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#FBE4E6] px-3 py-2.5 text-sm font-semibold text-[#B42431]">
                <Icon name="warning" size={18} className="shrink-0 mt-px" />
                <span>
                  Maximum 10 livraisons par tournée. Seules les {maxAddable} premières seront
                  ajoutées.
                </span>
              </div>
            )}

            {addMode === "batch" ? (
              <div className="mt-5">
                <div className="flex items-center justify-between">
                  <p className="font-extrabold">Collez vos liens (1 par ligne)</p>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const txt = await navigator.clipboard.readText();
                        if (txt) {
                          setBatchText((prev) => (prev ? `${prev}\n${txt}` : txt));
                        }
                      } catch {
                        showNotice("Appuyez longuement dans la zone puis Coller.");
                      }
                    }}
                    className="flex h-10 items-center gap-1.5 rounded-xl bg-[#123C74] px-3 text-sm font-bold text-white"
                  >
                    <Icon name="copy" size={16} />
                    Coller
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value)}
                  placeholder={
                    "https://maps.google.com/?q=6.13,1.21\nhttps://maps.app.goo.gl/...\n6.1402, 1.2201"
                  }
                  className="mt-3 w-full rounded-[18px] border-2 border-[#CBD5E1] bg-white p-3.5 text-[15px] leading-relaxed outline-none focus:border-[#2D68AC]"
                />
                <p className="mt-2 text-sm font-bold text-[#123C74]">
                  {batchLinesCount} ligne(s) détectée(s)
                </p>
              </div>
            ) : (
              <div className="mt-5">
                <p className="font-extrabold">Positions WhatsApp</p>
                <p className="mt-1 text-sm text-[#697789]">
                  Une position par champ, {MAX_DELIVERIES_PER_TOUR} maximum.
                </p>
                <div className="mt-3 text-sm font-bold text-[#123C74]">
                  {fieldLinesCount} lien(s) saisi(s)
                </div>
                <div className="mt-3 space-y-3">
                  {locationFields.map((field, index) => (
                    <div
                      key={index}
                      className="rounded-[18px] border-2 border-[#CBD5E1] bg-white p-3 transition focus-within:border-[#2D68AC]"
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <label
                          htmlFor={`location-${index}`}
                          className="text-xs font-extrabold uppercase tracking-wide text-[#5B6878]"
                        >
                          Livraison {existingCount + index + 1}
                        </label>
                        {locationFields.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Supprimer le champ ${index + 1}`}
                            onClick={() =>
                              setLocationFields((fields) =>
                                fields.filter((_, fieldIndex) => fieldIndex !== index),
                              )
                            }
                            className="grid size-10 place-items-center rounded-xl text-[#687689]"
                          >
                            <Icon name="trash" size={18} />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          id={`location-${index}`}
                          value={field}
                          onChange={(e) => {
                            const val = e.target.value;
                            // Si l'utilisateur colle plusieurs lignes dans un champ, basculer ou éclater
                            if (val.includes("\n")) {
                              const split = val
                                .split(/\r?\n/)
                                .map((l) => l.trim())
                                .filter(Boolean);
                              const locationLikeLines = split.filter((l) =>
                                /https?:\/\/|maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps|share\.google|geo:|^-?\d+(?:\.\d+)?\s*[,;\s]\s*-?\d+(?:\.\d+)?$/i.test(
                                  l,
                                ),
                              );
                              if (locationLikeLines.length > 1) {
                                setBatchText(locationLikeLines.join("\n"));
                                setAddMode("batch");
                                return;
                              }
                            }
                            setLocationFields((fields) =>
                              fields.map((f, idx) => (idx === index ? val : f)),
                            );
                          }}
                          placeholder="Lien Google Maps ou lat, lng"
                          className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const val = await navigator.clipboard.readText();
                              if (!val) return;
                              if (val.includes("\n")) {
                                const split = val
                                  .split(/\r?\n/)
                                  .map((l) => l.trim())
                                  .filter(Boolean);
                                const locationLikeLines = split.filter((l) =>
                                  /https?:\/\/|maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps|share\.google|geo:|^-?\d+(?:\.\d+)?\s*[,;\s]\s*-?\d+(?:\.\d+)?$/i.test(
                                    l,
                                  ),
                                );
                                if (locationLikeLines.length > 1) {
                                  setBatchText(locationLikeLines.join("\n"));
                                  setAddMode("batch");
                                  return;
                                }
                              }
                              setLocationFields((fields) =>
                                fields.map((f, idx) => (idx === index ? val : f)),
                              );
                            } catch {
                              showNotice("Appuyez longuement dans le champ puis Coller.");
                            }
                          }}
                          className={`flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-bold ${
                            field
                              ? "bg-[#E7EEF7] text-[#123C74]"
                              : "bg-[#123C74] text-white shadow-md"
                          }`}
                        >
                          <Icon name="copy" size={18} />
                          Coller
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={existingCount + locationFields.length >= MAX_DELIVERIES_PER_TOUR}
                  onClick={() => setLocationFields((fields) => [...fields, ""])}
                  className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#AEBCCC] font-bold text-[#123C74] disabled:opacity-40"
                >
                  <Icon name="plus" />
                  Ajouter une position
                </button>
              </div>
            )}

            <div className="mt-4 flex items-start gap-2 text-sm text-[#657386]">
              <Icon name="info" size={18} className="mt-px shrink-0" />
              <span>
                Collez directement vos liens Google Maps (longs ou courts), OpenStreetMap ou
                coordonnées : la conversion vers la carte est automatique.
              </span>
            </div>
          </div>

          <div className="border-t border-[#E4E8EE] bg-white p-5">
            <Button
              disabled={pendingCount === 0 || maxAddable === 0}
              onClick={() => void runAnalysis()}
              icon="arrow"
              className="w-full"
            >
              Analyser {pendingCount} {pendingCount > 1 ? "positions" : "position"}
            </Button>
          </div>
        </main>
      );
    }

    if (screen === "analysis") {
      const usableEntries = analysisEntries.filter(
        (e) =>
          (typeof e.resolvedLat === "number" && typeof e.resolvedLng === "number") ||
          e.parsed.kind === "short_link",
      );

      return (
        <main className="flex h-full flex-col">
          <Header title="Résultat de l’analyse" onBack={() => go("add")} />
          <div className="flex-1 overflow-y-auto px-5 pt-3">
            <Progress count={usableEntries.length} />

            {limitWarning && (
              <div className="mt-4 rounded-xl bg-[#FFF0D8] p-3 text-sm font-semibold text-[#8A5100]">
                {limitWarning}
              </div>
            )}

            <div className="mt-5 space-y-3">
              {analysisEntries.map((entry) => {
                const isResolved =
                  typeof entry.resolvedLat === "number" &&
                  typeof entry.resolvedLng === "number";
                const isShortWait = entry.parsed.kind === "short_link" && !isResolved;
                const isDuplicate = entry.parsed.isDuplicate;

                const tone = isResolved
                  ? isDuplicate
                    ? "wait"
                    : "success"
                  : isShortWait
                    ? "wait"
                    : "danger";

                const title = isResolved
                  ? isDuplicate
                    ? "Doublon détecté"
                    : "Lien reconnu"
                  : entry.resolving
                    ? "Résolution en cours…"
                    : isShortWait
                      ? "En attente de connexion"
                      : "Lien non reconnu";

                const subtitle = isResolved
                  ? `${entry.resolvedLabel ? `${entry.resolvedLabel} · ` : ""}${formatCoordsLabel(entry.resolvedLat!, entry.resolvedLng!)}`
                  : isShortWait
                    ? entry.resolveError || entry.raw
                    : entry.parsed.error || entry.raw;

                return (
                  <div
                    key={entry.id}
                    className="rounded-2xl border border-[#E0E5EC] bg-white p-4"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`grid size-10 shrink-0 place-items-center rounded-full ${
                          tone === "success"
                            ? "bg-[#DEF4E7] text-[#157543]"
                            : tone === "wait"
                              ? "bg-[#FFF0D8] text-[#9A5700]"
                              : "bg-[#FBE4E6] text-[#B42431]"
                        }`}
                      >
                        <Icon
                          name={
                            tone === "success"
                              ? "check"
                              : tone === "wait"
                                ? "clock"
                                : "close"
                          }
                          size={20}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-extrabold">{title}</p>
                        <p className="truncate text-[14px] text-[#526173]">{subtitle}</p>
                      </div>
                      {isShortWait && !entry.resolving && (
                        <button
                          type="button"
                          onClick={() => void retryShortLinkEntry(entry.id)}
                          className="grid min-h-11 place-items-center px-2 text-sm font-bold text-[#123C74] underline"
                        >
                          Relancer
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Supprimer la ligne"
                        onClick={() =>
                          setAnalysisEntries((prev) => prev.filter((x) => x.id !== entry.id))
                        }
                        className="grid size-10 place-items-center text-[#687689]"
                      >
                        <Icon name="trash" size={18} />
                      </button>
                    </div>
                    {tone === "danger" && (
                      <div className="mt-3 flex gap-2">
                        <input
                          value={entry.raw}
                          onChange={(e) => updateAnalysisEntry(entry.id, e.target.value)}
                          placeholder="Corriger le lien ou lat, lng"
                          className="h-10 min-w-0 flex-1 rounded-xl border border-[#CBD5E1] px-3 text-sm outline-none focus:border-[#2D68AC]"
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {analysisEntries.some((e) => e.parsed.kind === "invalid") && (
                <div className="rounded-2xl bg-[#FFF5F6] p-4 text-sm text-[#92232E]">
                  <b>Formats valides :</b>
                  <br />
                  https://maps.google.com/?q=6.13,1.21
                  <br />
                  6.1375, 1.2123
                </div>
              )}
            </div>
          </div>

          <div className="p-5">
            <Button
              disabled={
                usableEntries.length === 0 || analysisEntries.some((e) => e.resolving)
              }
              onClick={commitAnalysisToDraft}
              className="w-full"
            >
              {analysisEntries.some((e) => e.resolving)
                ? "Résolution des liens…"
                : `Continuer avec ${usableEntries.length} ${
                    usableEntries.length > 1 ? "positions" : "position"
                  }`}
            </Button>
          </div>
        </main>
      );
    }

    if (screen === "draft") {
      const deliveries = activeTour?.deliveries ?? [];
      const totalToCollect = activeStats?.totalToCollect ?? 0;

      return (
        <main className="flex h-full flex-col">
          <Header
            title="Votre tournée"
            onBack={() => go("home")}
            right={
              deliveries.length < MAX_DELIVERIES_PER_TOUR ? (
                <button
                  type="button"
                  aria-label="Ajouter une livraison"
                  onClick={() => go("add")}
                  className="grid size-11 place-items-center rounded-full border border-[#DCE2E9] bg-white"
                >
                  <Icon name="plus" />
                </button>
              ) : undefined
            }
          />
          <div className="flex-1 overflow-y-auto px-5 pb-4 pt-2">
            <Progress count={deliveries.length} />
            <div className="mt-5 flex items-center justify-between rounded-2xl bg-[#E7EEF7] p-4">
              <span className="font-bold text-[#41536A]">Total à encaisser</span>
              <strong className="text-xl text-[#123C74]">
                {formatFcfa(totalToCollect)} FCFA
              </strong>
            </div>

            <div className="mt-4 space-y-3">
              {deliveries.map((d, i) => (
                <DeliveryCard
                  key={d.id}
                  index={i + 1}
                  delivery={d}
                  ordered={false}
                  onClick={() => {
                    setEditingDeliveryId(d.id);
                    setSheet("edit-delivery");
                  }}
                  onDelete={() => handleDeleteDraftDelivery(d.id)}
                />
              ))}
            </div>

            {deliveries.length < MAX_DELIVERIES_PER_TOUR && (
              <button
                type="button"
                onClick={() => go("add")}
                className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#B9C7D6] font-bold text-[#123C74]"
              >
                <Icon name="plus" />
                Ajouter une livraison
              </button>
            )}
          </div>

          <div className="border-t border-[#E4E8EE] bg-white p-5">
            <Button
              disabled={deliveries.length === 0}
              onClick={calculateAndOpenRoute}
              icon="route"
              className="w-full"
            >
              Calculer l’ordre
            </Button>
          </div>
        </main>
      );
    }

    if (screen === "route") {
      const deliveries = activeTour?.deliveries ?? [];
      const stats = activeStats ?? getTourStats([]);

      return (
        <main className="flex h-full flex-col">
          <Header
            title="Tournée du jour"
            onBack={() => go("draft")}
            right={
              <button
                type="button"
                aria-label="Exporter la tournée"
                onClick={() => setSheet("export")}
                className="grid size-11 place-items-center rounded-full border border-[#DCE2E9] bg-white text-[#526173]"
              >
                <Icon name="share" size={20} />
              </button>
            }
          />
          {isOffline && <OfflineBanner />}
          <div className="mx-5 mt-2 grid grid-cols-2 rounded-2xl bg-[#123C74] p-4 text-white">
            <div className="border-r border-white/25 pr-2">
              <p className="text-sm font-semibold text-[#D9E8FA]">TOTAL TOURNÉE</p>
              <b className="mt-1 block text-xl">{formatFcfa(stats.totalToCollect)} FCFA</b>
              {stats.totalDeliveryFees > 0 && (
                <span className="mt-0.5 block text-[11px] text-[#D9E8FA]">
                  dont {formatFcfa(stats.totalDeliveryFees)} F livraison
                </span>
              )}
            </div>
            <div className="pl-4">
              <p className="text-sm font-semibold text-[#D9E8FA]">ENCAISSÉ</p>
              <b className="mt-1 block text-xl">{formatFcfa(stats.totalCollected)} FCFA</b>
              {stats.totalCollectedFees > 0 && (
                <span className="mt-0.5 block text-[11px] text-[#D9E8FA]">
                  dont {formatFcfa(stats.totalCollectedFees)} F livraison
                </span>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 pb-4 pt-4">
            <div className="mb-3">
              <div className="relative">
                <OsmMap
                  mode="route"
                  startPoint={activeTour?.startPoint ?? startPoint}
                  liveGps={liveGps}
                  deliveries={deliveries}
                  routeGeometry={activeTour?.routeGeometry}
                  featuredDeliveryId={nextActiveDelivery?.id ?? null}
                  offline={isOffline}
                  className={routeMapExpanded ? "h-80 transition-all" : "h-48 transition-all"}
                  onSelectDelivery={(id) => setFocusedDeliveryId(id)}
                />
                <button
                  type="button"
                  onClick={() => setRouteMapExpanded((v) => !v)}
                  className="absolute right-3 top-3 z-[500] rounded-xl bg-white/95 px-3 py-1.5 text-xs font-extrabold text-[#123C74] shadow-md"
                >
                  {routeMapExpanded ? "Réduire" : "Agrandir"}
                </button>
              </div>
            </div>

            <div className="mb-1 flex items-center justify-between gap-2">
              <p className="font-extrabold">
                {stats.deliveredCount}/{stats.activeCount} livrées
              </p>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#526173]">
                  {stats.deferredCount > 0
                    ? `${stats.deferredCount} reportée(s)`
                    : `≈ ${formatDistance(totalRouteMeters)}`}
                </span>
                <button
                  type="button"
                  onClick={() => setRouteReorderMode((v) => !v)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-extrabold ${
                    routeReorderMode
                      ? "bg-[#123C74] text-white"
                      : "bg-[#E7EEF7] text-[#123C74]"
                  }`}
                >
                  {routeReorderMode ? "Terminer" : "Réorganiser"}
                </button>
              </div>
            </div>
            <p className="mb-3 text-xs font-medium text-[#526173]">
              {deliveries.some((d) => d.distanceSource === "osrm")
                ? "Distances routières OSRM (sans retour au départ)"
                : "Distance à vol d’oiseau, indicative (sans retour au départ)"}
            </p>

            <div className="space-y-3">
              {deliveries.map((d, i) => {
                const isMovable =
                  routeReorderMode && (d.status === "pending" || d.status === "deferred");
                const prevMovable =
                  i > 0 &&
                  (deliveries[i - 1].status === "pending" ||
                    deliveries[i - 1].status === "deferred");
                const nextMovable =
                  i < deliveries.length - 1 &&
                  (deliveries[i + 1].status === "pending" ||
                    deliveries[i + 1].status === "deferred");
                return (
                  <DeliveryCard
                    key={d.id}
                    index={i + 1}
                    delivery={d}
                    featured={nextActiveDelivery?.id === d.id}
                    onMoveUp={
                      isMovable ? () => handleMoveRouteDelivery(d.id, "up") : undefined
                    }
                    onMoveDown={
                      isMovable ? () => handleMoveRouteDelivery(d.id, "down") : undefined
                    }
                    canMoveUp={isMovable && prevMovable}
                    canMoveDown={isMovable && nextMovable}
                    onClick={() => {
                      if (routeReorderMode) return;
                      if (d.status === "pending" || d.status === "deferred") {
                        setFocusedDeliveryId(d.id);
                        go("focus");
                      } else {
                        setEditingDeliveryId(d.id);
                        setSheet("edit-delivery");
                      }
                    }}
                  />
                );
              })}
            </div>
          </div>

          <div className="border-t border-[#E4E8EE] bg-white p-5">
            <Button
              disabled={!nextActiveDelivery}
              onClick={() => go("focus")}
              icon="navigate"
              className="w-full"
            >
              Voir le prochain arrêt
            </Button>
          </div>
        </main>
      );
    }

    if (screen === "focus") {
      if (!activeTour || !nextActiveDelivery) {
        return (
          <main className="flex h-full flex-col">
            <Header title="Tournée du jour" onBack={() => go("home")} />
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <p className="font-bold text-[#526173]">Aucun arrêt restant sur cette tournée.</p>
              <Button onClick={() => go("home")} className="mt-4">
                Retour à l’accueil
              </Button>
            </div>
          </main>
        );
      }
      const activeDeliveries = activeTour.deliveries.filter(
        (d) => d.status !== "cancelled",
      );
      const currentPosIndex =
        activeDeliveries.findIndex((d) => d.id === nextActiveDelivery.id) + 1;
      const upcomingStop = activeDeliveries.find(
        (d) =>
          d.id !== nextActiveDelivery.id &&
          (d.status === "pending" || d.status === "deferred"),
      );
      const stopTitle = nextActiveDelivery.name.trim() || `Client ${currentPosIndex}`;
      const stopCoordsLabel =
        nextActiveDelivery.lat !== null && nextActiveDelivery.lng !== null
          ? formatCoordsLabel(nextActiveDelivery.lat, nextActiveDelivery.lng)
          : "Lien court en attente";

      const telHref = buildTelUrl(nextActiveDelivery.phone);
      const waHref = buildWhatsAppUrl(
        nextActiveDelivery.phone,
        settings.defaultCountryCode,
      );

      return (
        <main className="flex h-full flex-col">
          <Header
            title={`Arrêt ${currentPosIndex} sur ${activeDeliveries.length}`}
            onBack={() => go("route")}
            right={
              <button
                type="button"
                aria-label="Plus d’actions"
                onClick={() => {
                  setEditingDeliveryId(nextActiveDelivery.id);
                  setSheet("actions");
                }}
                className="grid size-11 place-items-center rounded-full text-[#526173]"
              >
                <Icon name="menu" />
              </button>
            }
          />
          <div className="flex-1 overflow-y-auto px-5 pb-4 pt-3">
            <div className="relative overflow-hidden rounded-[26px] bg-[#123C74] p-6 text-white shadow-[0_16px_34px_rgba(18,60,116,.24)]">
              <div className="absolute -right-12 -top-12 size-36 rounded-full bg-white/6" />
              <Status tone="pending">
                {nextActiveDelivery.status === "deferred" ? "Reportée" : "Prochain arrêt"}
              </Status>
              <h1 className="mt-5 text-[30px] font-black tracking-[-.03em] truncate">
                {stopTitle}
              </h1>
              <p className="mt-1 text-[#D9E8FA]">{stopCoordsLabel}</p>
              <div className="mt-7 grid grid-cols-2 gap-4 border-t border-white/25 pt-5">
                <div>
                  <p className="text-xs font-semibold uppercase text-[#D9E8FA]">Distance</p>
                  <b className="mt-1 block text-xl">
                    {formatDistance(nextActiveDelivery.distanceFromPrevMeters)}
                  </b>
                  <span className="text-xs text-[#D9E8FA]">vol d’oiseau (indicative)</span>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase text-[#D9E8FA]">À encaisser</p>
                  <b className="mt-1 block whitespace-nowrap text-xl">
                    {formatFcfa(nextActiveDelivery.amount)} FCFA
                  </b>
                </div>
              </div>
              {upcomingStop && (
                <div className="mt-5 rounded-xl bg-white/10 px-3 py-2.5 text-[14px] font-semibold text-white">
                  Ensuite : {upcomingStop.name.trim() || "Arrêt suivant"} ·{" "}
                  {formatDistance(upcomingStop.distanceFromPrevMeters)}
                </div>
              )}
            </div>

            <Button
              disabled={nextActiveDelivery.lat === null}
              onClick={() => handleNavClick(nextActiveDelivery)}
              icon="navigate"
              className="mt-5 w-full"
            >
              Naviguer vers {stopTitle}
            </Button>

            <div className="mt-3 grid grid-cols-2 gap-3">
              {telHref ? (
                <a
                  href={telHref}
                  className="min-h-14 rounded-2xl bg-[#E7EEF7] px-5 font-bold text-[#123C74] flex items-center justify-center gap-2 transition active:scale-[.98]"
                >
                  <Icon name="call" />
                  Appeler
                </a>
              ) : (
                <Button
                  variant="secondary"
                  icon="call"
                  onClick={() => {
                    setEditingDeliveryId(nextActiveDelivery.id);
                    setSheet("edit-delivery");
                  }}
                >
                  + Téléphone
                </Button>
              )}

              {waHref ? (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-14 rounded-2xl bg-[#E7EEF7] px-5 font-bold text-[#123C74] flex items-center justify-center gap-2 transition active:scale-[.98]"
                >
                  <Icon name="whatsapp" />
                  WhatsApp
                </a>
              ) : (
                <Button
                  variant="secondary"
                  icon="whatsapp"
                  onClick={() => {
                    setEditingDeliveryId(nextActiveDelivery.id);
                    setSheet("edit-delivery");
                  }}
                >
                  WhatsApp
                </Button>
              )}
            </div>

            <div className="mt-5 flex items-center gap-3 rounded-2xl bg-[#F2F4F7] p-4 text-[14px] text-[#526173]">
              <Icon name="info" className="shrink-0" />
              <span>L’ordre sera recalculé depuis votre position après validation.</span>
            </div>
          </div>

          <div className="border-t border-[#E4E8EE] bg-white p-5">
            <Button
              onClick={() =>
                setDeliveryToast({ deliveryId: nextActiveDelivery.id, seconds: 5 })
              }
              icon="check"
              className="w-full !bg-[#178653]"
            >
              Marquer livrée
            </Button>
          </div>
        </main>
      );
    }

    if (screen === "recalculating") {
      return (
        <main className="flex h-full flex-col items-center justify-center bg-[#123C74] px-8 text-center text-white">
          <div className="relative grid size-28 place-items-center">
            <div className="absolute inset-0 rounded-full border-2 border-white/20" />
            <div className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-[#66D699]" />
            <div className="grid size-16 place-items-center rounded-full bg-white/10">
              <Icon name="route" size={34} />
            </div>
          </div>
          <h1 className="mt-9 text-2xl font-black">On recalcule la suite…</h1>
          <p className="mt-3 leading-relaxed text-blue-100">
            Nouvel ordre calculé depuis votre position.
          </p>
        </main>
      );
    }

    if (screen === "complete") {
      const tourToDisplay =
        activeTour?.status === "completed" ? activeTour : lastCompletedTour;
      const stats = tourToDisplay
        ? getTourStats(tourToDisplay.deliveries)
        : getTourStats([]);

      return (
        <main className="flex h-full flex-col px-5 pt-10">
          <div className="flex flex-1 flex-col items-center overflow-y-auto text-center">
            <div className="grid size-24 place-items-center rounded-full bg-[#DEF4E7] text-[#178653]">
              <Icon name="check" size={48} />
            </div>
            <h1 className="mt-6 text-[29px] font-black tracking-[-.03em]">
              Tournée terminée
            </h1>
            <p className="mt-2 text-[#687689]">Bon travail, tout est enregistré.</p>
            <div className="mt-7 grid w-full grid-cols-2 gap-3 text-left">
              <div className="rounded-2xl border border-[#DFE5EC] bg-white p-4">
                <Icon name="check" className="text-[#178653]" />
                <b className="mt-3 block text-2xl">{stats.deliveredCount}</b>
                <span className="text-sm text-[#687689]">Livrées</span>
              </div>
              <div className="rounded-2xl border border-[#DFE5EC] bg-white p-4">
                <Icon name="close" className="text-[#C92F3C]" />
                <b className="mt-3 block text-2xl">{stats.cancelledCount}</b>
                <span className="text-sm text-[#687689]">Annulées</span>
              </div>
              <div className="rounded-2xl border border-[#DFE5EC] bg-white p-4">
                <Icon name="clock" className="text-[#123C74]" />
                <b className="mt-3 block text-xl">
                  {tourToDisplay
                    ? formatDurationFrench(tourToDisplay.startedAt, tourToDisplay.endedAt)
                    : "—"}
                </b>
                <span className="text-sm text-[#687689]">Durée</span>
              </div>
              <div className="rounded-2xl border border-[#DFE5EC] bg-white p-4">
                <Icon name="download" className="text-[#123C74]" />
                <b className="mt-3 block text-xl">{formatFcfa(stats.totalCollected)}</b>
                <span className="text-sm text-[#687689]">FCFA encaissés</span>
              </div>
            </div>
          </div>
          <div className="pb-6 pt-3">
            <Button
              onClick={() => setSheet("export")}
              variant="secondary"
              icon="share"
              className="w-full"
            >
              Exporter
            </Button>
            <Button onClick={handleStartNewTour} className="mt-3 w-full">
              Nouvelle tournée
            </Button>
            <button
              type="button"
              onClick={() => go("history")}
              className="mt-3 h-12 w-full font-bold text-[#123C74]"
            >
              Voir l’historique
            </button>
          </div>
        </main>
      );
    }

    if (screen === "history") {
      return (
        <main className="h-full pb-[95px]">
          <Header title="Historique" />
          <div className="px-5 pt-4">
            <div className="flex gap-3 rounded-2xl bg-[#EEF3F8] p-4">
              <div className="grid size-11 place-items-center rounded-xl bg-white text-[#123C74]">
                <Icon name="history" />
              </div>
              <div>
                <p className="text-sm text-[#687689]">Total ce mois</p>
                <b className="text-xl">{formatFcfa(monthlyTotalFcfa)} FCFA</b>
              </div>
            </div>
            <h2 className="mb-3 mt-7 font-extrabold">Tournées passées</h2>
            {completedTours.length === 0 ? (
              <div className="rounded-2xl border border-[#E0E6ED] bg-white p-6 text-center text-[#6C7989]">
                Aucune tournée terminée pour le moment.
              </div>
            ) : (
              <div className="space-y-3">
                {completedTours.map((tour) => {
                  const stats = getTourStats(tour.deliveries);
                  return (
                    <button
                      type="button"
                      key={tour.id}
                      onClick={() => {
                        setSelectedHistoryId(tour.id);
                        go("history-detail");
                      }}
                      className="flex w-full items-center gap-3 rounded-2xl border border-[#E0E6ED] bg-white p-4 text-left"
                    >
                      <div className="grid size-11 place-items-center rounded-xl bg-[#E7EEF7] text-[#123C74]">
                        <Icon name="calendar" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="truncate font-extrabold">
                          {formatTourDate(tour.startedAt)}
                        </p>
                        <p className="mt-1 text-sm text-[#6C7989]">
                          {stats.deliveredCount}/{tour.deliveries.length} livraisons
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <b className="text-sm">{formatFcfa(stats.totalCollected)} FCFA</b>
                        <Icon
                          name="chevron"
                          size={18}
                          className="ml-auto mt-1 text-[#8591A0]"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <BottomNav active="history" go={go} />
        </main>
      );
    }

    if (screen === "history-detail") {
      if (!selectedHistoryTour) {
        return (
          <main className="flex h-full flex-col">
            <Header title="Historique" onBack={() => go("history")} />
            <div className="flex flex-1 items-center justify-center px-6 text-center text-[#687689]">
              Tournée introuvable.
            </div>
          </main>
        );
      }
      const stats = getTourStats(selectedHistoryTour.deliveries);
      return (
        <main className="flex h-full flex-col">
          <Header
            title={formatTourDate(selectedHistoryTour.startedAt)}
            onBack={() => go("history")}
            right={
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label="Supprimer de l'historique"
                  onClick={() => {
                    void deleteTour(selectedHistoryTour.id);
                    setTours((prev) =>
                      prev.filter((t) => t.id !== selectedHistoryTour.id),
                    );
                    go("history");
                  }}
                  className="grid size-11 place-items-center rounded-full border border-[#DCE2E9] text-[#B42431]"
                >
                  <Icon name="trash" size={18} />
                </button>
                <button
                  type="button"
                  aria-label="Exporter"
                  onClick={() => setSheet("export")}
                  className="grid size-11 place-items-center rounded-full border border-[#DCE2E9]"
                >
                  <Icon name="share" size={18} />
                </button>
              </div>
            }
          />
          <div className="px-5 pt-3">
            <div className="grid grid-cols-2 rounded-2xl bg-[#123C74] p-4 text-white">
              <div>
                <span className="text-xs text-blue-200">ENCAISSÉ</span>
                <b className="mt-1 block text-lg">{formatFcfa(stats.totalCollected)} FCFA</b>
              </div>
              <div>
                <span className="text-xs text-blue-200">DURÉE</span>
                <b className="mt-1 block text-lg">
                  {formatDurationFrench(
                    selectedHistoryTour.startedAt,
                    selectedHistoryTour.endedAt,
                  )}
                </b>
              </div>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-5 pb-6 pt-5">
            <div className="space-y-3">
              {selectedHistoryTour.deliveries.map((d, i) => (
                <DeliveryCard key={d.id} index={i + 1} delivery={d} />
              ))}
            </div>
          </div>
        </main>
      );
    }

    if (screen === "settings") {
      return (
        <main className="h-full pb-[95px]">
          <Header title="Réglages" />
          <div className="px-5 pt-4">
            <div className="mb-6 flex items-center gap-3 rounded-2xl bg-[#E7EEF7] p-4">
              <Brand />
              <div>
                <b className="block">Planif Way</b>
                <span className="text-sm text-[#687689]">Version 1.2 · Prête hors ligne</span>
              </div>
            </div>

            <p className="mb-2 text-sm font-bold uppercase tracking-wider text-[#6B7888]">
              Préférences
            </p>
            <div className="overflow-hidden rounded-2xl border border-[#E0E6ED] bg-white">
              <button
                type="button"
                onClick={() => persistSettings((s) => ({ ...s, darkMode: !s.darkMode }))}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4 text-left"
              >
                <Icon name="moon" className="text-[#123C74]" />
                <span className="flex-1 font-bold">Mode sombre</span>
                <span
                  className={`relative h-7 w-12 rounded-full transition ${
                    settings.darkMode ? "bg-[#1F65A9]" : "bg-[#C8D1DC]"
                  }`}
                >
                  <span
                    className={`absolute top-1 size-5 rounded-full bg-white shadow-sm transition-all ${
                      settings.darkMode ? "left-6" : "left-1"
                    }`}
                  />
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSheet("nav-setting")}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4 text-left"
              >
                <Icon name="navigate" className="text-[#123C74]" />
                <span className="flex-1 font-bold">Application de navigation</span>
                <span className="text-sm text-[#6B7888]">
                  {settings.navApp === "waze"
                    ? "Waze"
                    : settings.navApp === "organic-maps"
                      ? "Organic Maps"
                      : "Google Maps"}
                </span>
                <Icon name="chevron" size={18} />
              </button>

              <button
                type="button"
                onClick={() => setSheet("country-code")}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4 text-left"
              >
                <Icon name="whatsapp" className="text-[#123C74]" />
                <span className="flex-1 font-bold">Indicatif WhatsApp</span>
                <span className="text-sm text-[#6B7888]">
                  +{settings.defaultCountryCode}
                </span>
                <Icon name="chevron" size={18} />
              </button>

              <button
                type="button"
                onClick={() => setSheet("pricing-setting")}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4 text-left"
              >
                <Icon name="route" className="text-[#123C74]" />
                <span className="flex-1 font-bold">Tarif au mètre</span>
                <span className="text-sm text-[#6B7888]">
                  {settings.pricingEnabled
                    ? `${settings.pricePerMeterFcfa} F/m · ${
                        settings.roundingStepFcfa === 1
                          ? "Exact"
                          : `Arr. ${settings.roundingStepFcfa}`
                      }`
                    : "Désactivé"}
                </span>
                <Icon name="chevron" size={18} />
              </button>

              <div className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4 text-left">
                <Icon name="download" className="text-[#123C74]" />
                <span className="flex-1 font-bold">Devise</span>
                <span className="text-sm text-[#6B7888]">FCFA (MVP)</span>
              </div>

              <button
                type="button"
                onClick={() => void detectStartGps()}
                className="flex min-h-16 w-full items-center gap-3 px-4 text-left"
              >
                <Icon name="location" className="text-[#123C74]" />
                <span className="flex-1 font-bold">Localisation</span>
                <span className="text-sm text-[#6B7888]">
                  {gpsStatus === "granted"
                    ? "Autorisée"
                    : gpsStatus === "denied"
                      ? "Refusée"
                      : "Tester GPS"}
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </div>

            <p className="mb-2 mt-7 text-sm font-bold uppercase tracking-wider text-[#6B7888]">
              Assistance
            </p>
            <div className="overflow-hidden rounded-2xl border border-[#E0E6ED] bg-white">
              <button
                type="button"
                disabled={updatingPwa}
                onClick={() => void handleUpdatePwa()}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4 text-left disabled:opacity-60"
              >
                <Icon name="download" className="text-[#123C74]" />
                <div className="flex-1">
                  <span className="block font-bold">
                    {updatingPwa ? "Mise à jour en cours…" : "Mettre à jour la PWA"}
                  </span>
                  <span className="text-xs text-[#687689]">
                    {updateAvailable
                      ? "Nouvelle version disponible"
                      : "Forcer la dernière version (Android / iOS)"}
                  </span>
                </div>
                {updateAvailable && (
                  <span className="rounded-full bg-[#DEF4E7] px-2.5 py-1 text-[11px] font-extrabold text-[#157543]">
                    NOUVEAU
                  </span>
                )}
                <Icon name="chevron" size={18} />
              </button>
              <button
                type="button"
                onClick={() => go("help")}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4"
              >
                <Icon name="info" className="text-[#123C74]" />
                <span className="flex-1 text-left font-bold">
                  Aide partage WhatsApp & iOS
                </span>
                <Icon name="chevron" size={18} />
              </button>
              <button
                type="button"
                onClick={handleExportFullBackup}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E6EAF0] px-4"
              >
                <Icon name="download" className="text-[#123C74]" />
                <span className="flex-1 text-left font-bold">
                  Sauvegarder l’historique (JSON)
                </span>
                <Icon name="chevron" size={18} />
              </button>
              <button
                type="button"
                onClick={() => go("about")}
                className="flex min-h-16 w-full items-center gap-3 px-4"
              >
                <Icon name="phone" className="text-[#123C74]" />
                <span className="flex-1 text-left font-bold">
                  À propos & confidentialité
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                persistSettings((s) => ({
                  ...s,
                  simulatedOffline: !s.simulatedOffline,
                }))
              }
              className="mt-6 text-sm font-bold text-[#123C74] underline"
            >
              {settings.simulatedOffline
                ? "Désactiver la simulation hors ligne"
                : "Simuler le mode hors ligne"}
            </button>
          </div>
          <BottomNav active="settings" go={go} />
        </main>
      );
    }

    if (screen === "about") {
      return (
        <main className="flex h-full flex-col">
          <Header title="À propos" onBack={() => go("settings")} />
          <div className="flex-1 overflow-y-auto px-5 pt-4 space-y-4">
            <div className="flex items-center gap-3 rounded-2xl bg-[#E7EEF7] p-4">
              <Brand />
              <div>
                <b className="block text-lg">Planif Way</b>
                <span className="text-sm text-[#687689]">
                  Version 1.2 · Tournées pour livreurs
                </span>
              </div>
            </div>
            <div className="rounded-2xl border border-[#E0E6ED] bg-white p-4 space-y-2">
              <h2 className="font-extrabold">Confidentialité & données</h2>
              <p className="text-sm leading-relaxed text-[#526173]">
                Les noms, numéros de téléphone, montants FCFA et positions de vos clients restent
                stockés uniquement sur votre téléphone (IndexedDB).
              </p>
              <p className="text-sm leading-relaxed text-[#526173]">
                Aucune donnée client n’est envoyée à un serveur tiers, hormis la résolution
                technique anonyme des liens courts Google Maps (sans journalisation).
              </p>
            </div>
            <div className="rounded-2xl border border-[#E0E6ED] bg-white p-4 space-y-2">
              <h2 className="font-extrabold">Calcul & cartes</h2>
              <p className="text-sm leading-relaxed text-[#526173]">
                Tri par plus proche voisin + optimisation locale 2-opt à vol d’oiseau
                (Haversine). Cartes OpenStreetMap avec mise en cache locale pour le mode hors
                ligne.
              </p>
            </div>
            <Button onClick={handleExportFullBackup} variant="secondary" icon="download" className="w-full">
              Exporter une sauvegarde JSON
            </Button>
          </div>
        </main>
      );
    }

    // Screen === "help"
    const originUrl =
      typeof window !== "undefined" ? window.location.origin : "https://planif-way.pages.dev";
    const iosTemplate = `${originUrl}/?add=`;

    return (
      <main className="flex h-full flex-col">
        <Header title="Aide au partage" onBack={() => go("settings")} />
        <div className="flex-1 overflow-y-auto px-5 pt-4">
          <div className="grid grid-cols-2 rounded-xl bg-[#E8EDF3] p-1">
            <button
              type="button"
              onClick={() => setPlatform("iphone")}
              className={`h-11 rounded-[10px] font-bold ${
                platform === "iphone" ? "bg-white text-[#123C74] shadow-sm" : "text-[#667486]"
              }`}
            >
              iPhone
            </button>
            <button
              type="button"
              onClick={() => setPlatform("android")}
              className={`h-11 rounded-[10px] font-bold ${
                platform === "android" ? "bg-white text-[#123C74] shadow-sm" : "text-[#667486]"
              }`}
            >
              Android
            </button>
          </div>

          <h2 className="mt-6 text-2xl font-black">
            {platform === "iphone"
              ? "Configurer le raccourci iOS"
              : "Partager depuis WhatsApp"}
          </h2>
          <p className="mt-2 leading-relaxed text-[#677587]">
            {platform === "iphone"
              ? "Ajoutez une position à votre tournée en deux taps depuis la feuille de partage iOS."
              : "Envoyez directement une position WhatsApp vers Planif Way (Web Share Target)."}
          </p>

          <div className="mt-5 space-y-4">
            {(platform === "iphone"
              ? [
                  [
                    "download",
                    "Créez le raccourci dans Raccourcis",
                    "Action « Recevoir des URL/Texte depuis la feuille de partage » → « Encoder l’URL ».",
                  ],
                  [
                    "share",
                    "Ouvrez Planif Way avec ?add=",
                    `Action « Ouvrir les URL » vers ${iosTemplate}<Texte encodé>.`,
                  ],
                  [
                    "check",
                    "Partagez depuis WhatsApp",
                    "Dans WhatsApp, touchez Partager puis sélectionnez le raccourci Planif Way.",
                  ],
                ]
              : [
                  [
                    "download",
                    "Installez Planif Way sur l’écran d’accueil",
                    "Depuis Chrome Android (menu ⋮ → Installer l’application).",
                  ],
                  [
                    "share",
                    "Touchez Partager dans WhatsApp",
                    "Ouvrez la position reçue puis touchez Partager.",
                  ],
                  [
                    "check",
                    "Choisissez Planif Way",
                    "La livraison est ajoutée automatiquement à votre tournée.",
                  ],
                ]
            ).map(([, title, desc], i) => (
              <div key={title} className="flex gap-4">
                <div className="grid size-11 shrink-0 place-items-center rounded-full bg-[#123C74] font-black text-white">
                  {i + 1}
                </div>
                <div className="pt-1">
                  <p className="font-extrabold">{title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-[#687689]">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5">
          {platform === "iphone" ? (
            <Button
              icon="copy"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(iosTemplate);
                  showNotice("Modèle d’URL ?add= copié.");
                } catch {
                  showNotice(iosTemplate);
                }
              }}
              className="w-full"
            >
              Copier le lien ?add=
            </Button>
          ) : (
            <Button
              icon="plus"
              onClick={() => go("add")}
              className="w-full"
            >
              Ajouter des positions
            </Button>
          )}
        </div>
      </main>
    );
  })();

  const exportTargetTour =
    screen === "history-detail" ? selectedHistoryTour : activeTour ?? lastCompletedTour;

  return (
    <div className="min-h-screen bg-[#DCE3EA] text-[#172333] sm:flex sm:items-center sm:justify-center sm:p-6">
      <div
        data-theme={settings.darkMode ? "dark" : "light"}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className="app-shell relative h-[100dvh] w-full overflow-hidden bg-[#F8FAFC] sm:h-[844px] sm:max-w-[390px] sm:rounded-[38px] sm:border-[7px] sm:border-[#18202A] sm:shadow-2xl"
      >
        {(pullDistance > 8 || isRefreshing) && (
          <div
            className="pointer-events-none absolute inset-x-0 top-2 z-40 flex justify-center"
            style={{
              transform: `translateY(${Math.max(0, Math.round(pullDistance * 0.45) - 12)}px)`,
            }}
          >
            <div className="flex items-center gap-2 rounded-full border border-[#DCE2E9] bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#123C74] shadow-md">
              <span
                className={`inline-block size-3.5 rounded-full border-2 border-[#123C74] border-t-transparent ${
                  isRefreshing ? "animate-spin" : ""
                }`}
                style={
                  !isRefreshing
                    ? { transform: `rotate(${Math.min(360, pullDistance * 4)}deg)` }
                    : undefined
                }
              />
              <span>
                {isRefreshing
                  ? "Actualisation…"
                  : pullDistance >= 64
                    ? "Relâcher pour actualiser"
                    : "Tirer pour actualiser"}
              </span>
            </div>
          </div>
        )}

        <div
          className="h-full"
          style={{
            transform: pullDistance > 0 ? `translateY(${Math.round(pullDistance * 0.35)}px)` : undefined,
            transition: pullDistance === 0 || isRefreshing ? "transform 200ms ease-out" : "none",
          }}
        >
          {content}
        </div>

        {updateAvailable && screen === "home" && (
          <div className="absolute inset-x-4 bottom-[94px] z-40 flex items-center justify-between gap-3 rounded-2xl border border-[#B8D7C5] bg-[#EAF8F0] px-4 py-3 text-sm font-bold text-[#157543] shadow-lg">
            <span>Nouvelle version disponible</span>
            <button
              type="button"
              disabled={updatingPwa}
              onClick={() => void handleUpdatePwa()}
              className="rounded-xl bg-[#178653] px-3 py-1.5 text-xs font-extrabold text-white"
            >
              {updatingPwa ? "Mise à jour…" : "Mettre à jour"}
            </button>
          </div>
        )}

        {bannerNotice && (
          <div className="pointer-events-none absolute inset-x-4 top-4 z-50 flex justify-center">
            <div className="rounded-xl bg-[#172333] px-4 py-2.5 text-sm font-bold text-white shadow-lg">
              {bannerNotice}
            </div>
          </div>
        )}

        <Sheets
          sheet={sheet}
          close={() => setSheet(null)}
          openSheet={(next) => setSheet(next)}
          activeDelivery={nextActiveDelivery}
          editingDelivery={editingDelivery}
          preferredNavApp={settings.navApp}
          alwaysUseNavApp={settings.alwaysUseNavApp}
          defaultCountryCode={settings.defaultCountryCode}
          pricingEnabled={settings.pricingEnabled}
          pricePerMeterFcfa={settings.pricePerMeterFcfa}
          roundingStepFcfa={settings.roundingStepFcfa}
          pendingShareLabel={pendingShare?.name || null}
          onSelectNavApp={handleSelectNavApp}
          onSaveCountryCode={(code) => {
            persistSettings((s) => ({ ...s, defaultCountryCode: code }));
            showNotice(`Indicatif +${code} enregistré.`);
          }}
          onSavePricingSettings={(patch) => {
            const updatedSettings = { ...settings, ...patch };
            persistSettings(() => updatedSettings);
            if (activeTour && activeTour.status !== "completed") {
              const origin = activeTour.startPoint ?? startPoint;
              const repriced = activeTour.deliveries.map((d) =>
                applyDeliveryPricing(d, origin, updatedSettings),
              );
              upsertTour({ ...activeTour, deliveries: repriced });
            }
            showNotice(
              patch.pricingEnabled
                ? `Tarif mis à jour : ${patch.pricePerMeterFcfa} FCFA/m.`
                : "Calcul automatique désactivé.",
            );
          }}
          onSaveFavoriteStart={handleSaveFavoriteStart}
          onConfirmShareChoice={handleConfirmShareChoice}
          onConfirmDelivery={(amount) => {
            if (nextActiveDelivery) {
              setSheet(null);
              void commitDeliveryStatus(nextActiveDelivery.id, "delivered", amount);
            }
          }}
          onDeferDelivery={() => {
            if (nextActiveDelivery) {
              setSheet(null);
              void commitDeliveryStatus(nextActiveDelivery.id, "deferred");
            }
          }}
          onCancelDelivery={() => {
            if (nextActiveDelivery) {
              setSheet(null);
              void commitDeliveryStatus(nextActiveDelivery.id, "cancelled");
            }
          }}
          onSaveDeliveryEdit={handleSaveDeliveryEdit}
          onExportCsv={() => exportCsvForTour(exportTargetTour)}
          onExportText={() => void exportTextForTour(exportTargetTour)}
          onSubmitCustomStart={handleSubmitCustomStart}
        />

        {deliveryToast && (
          <div className="absolute inset-x-4 bottom-5 z-50 overflow-hidden rounded-2xl bg-[#172333] p-3 text-white shadow-2xl">
            <div className="flex min-h-12 items-center gap-2">
              <div className="grid size-9 shrink-0 place-items-center rounded-full bg-[#178653]">
                <Icon name="check" size={20} />
              </div>
              <b>Livrée</b>
              <span
                aria-live="polite"
                className="mr-auto grid min-w-10 place-items-center rounded-full bg-white/10 px-2 py-1 text-sm font-extrabold text-[#D9E8FA]"
              >
                {deliveryToast.seconds} s
              </span>
              <button
                type="button"
                onClick={() => setDeliveryToast(null)}
                className="min-h-11 px-2 text-sm font-bold text-[#D9E8FA] underline"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeliveryToast(null);
                  setSheet("confirm");
                }}
                className="min-h-11 px-2 text-sm font-bold text-white underline"
              >
                Modifier le montant
              </button>
            </div>
            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">
              <div
                className="h-full bg-[#4FC78A] transition-[width] duration-1000 ease-linear"
                style={{ width: `${deliveryToast.seconds * 20}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
