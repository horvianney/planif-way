import type { AppSettings, Tour } from "@/types/planif";

const DB_NAME = "planif-way-db";
const DB_VERSION = 1;
const STORE_TOURS = "tours";
const STORE_SETTINGS = "settings";
const SETTINGS_KEY = "app-settings";

export const DEFAULT_SETTINGS: AppSettings = {
  navApp: "google-maps",
  alwaysUseNavApp: false,
  currency: "FCFA",
  defaultCountryCode: "228",
  darkMode: false,
  onboardingCompleted: false,
  simulatedOffline: false,
  favoriteStarts: [],
  pricingEnabled: true,
  pricePerMeterFcfa: 0.5,
  roundingStepFcfa: 50,
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TOURS)) {
        db.createObjectStore(STORE_TOURS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore storage persistence errors on unsupported browsers
  }
  return false;
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const db = await openDatabase();
    return await new Promise<AppSettings>((resolve) => {
      const tx = db.transaction(STORE_SETTINGS, "readonly");
      const req = tx.objectStore(STORE_SETTINGS).get(SETTINGS_KEY);
      req.onsuccess = () => {
        resolve({ ...DEFAULT_SETTINGS, ...(req.result ?? {}) });
      };
      req.onerror = () => resolve(DEFAULT_SETTINGS);
    });
  } catch {
    try {
      const raw = window.localStorage.getItem("planif-way-settings");
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      // Ignore fallback errors
    }
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    window.localStorage.setItem("planif-way-theme", settings.darkMode ? "dark" : "light");
    window.localStorage.setItem("planif-way-settings", JSON.stringify(settings));
  } catch {
    // Ignore localStorage quota errors
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, "readwrite");
      tx.objectStore(STORE_SETTINGS).put(settings, SETTINGS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage fallback already updated
  }
}

export async function loadAllTours(): Promise<Tour[]> {
  try {
    const db = await openDatabase();
    return await new Promise<Tour[]>((resolve) => {
      const tx = db.transaction(STORE_TOURS, "readonly");
      const req = tx.objectStore(STORE_TOURS).getAll();
      req.onsuccess = () => {
        const tours = Array.isArray(req.result) ? (req.result as Tour[]) : [];
        tours.sort((a, b) => b.startedAt - a.startedAt);
        resolve(tours);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    try {
      const raw = window.localStorage.getItem("planif-way-tours");
      if (raw) {
        const tours = JSON.parse(raw) as Tour[];
        return tours.sort((a, b) => b.startedAt - a.startedAt);
      }
    } catch {
      // Ignore fallback errors
    }
    return [];
  }
}

export async function saveTour(tour: Tour): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TOURS, "readwrite");
      tx.objectStore(STORE_TOURS).put(tour);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      const raw = window.localStorage.getItem("planif-way-tours");
      const existing: Tour[] = raw ? JSON.parse(raw) : [];
      const next = [tour, ...existing.filter((t) => t.id !== tour.id)];
      window.localStorage.setItem("planif-way-tours", JSON.stringify(next));
    } catch {
      // Ignore fallback errors
    }
  }
}

export async function deleteTour(tourId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TOURS, "readwrite");
      tx.objectStore(STORE_TOURS).delete(tourId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      const raw = window.localStorage.getItem("planif-way-tours");
      const existing: Tour[] = raw ? JSON.parse(raw) : [];
      const next = existing.filter((t) => t.id !== tourId);
      window.localStorage.setItem("planif-way-tours", JSON.stringify(next));
    } catch {
      // Ignore fallback errors
    }
  }
}
