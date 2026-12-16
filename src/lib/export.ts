import { formatDistance } from "@/lib/geo";
import type { AppSettings, Delivery, Tour } from "@/types/planif";

export function formatFcfa(amount: number): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function getTourStats(deliveries: Delivery[]) {
  const active = deliveries.filter((d) => d.status !== "cancelled");
  const delivered = deliveries.filter((d) => d.status === "delivered");
  const cancelled = deliveries.filter((d) => d.status === "cancelled");
  const deferred = deliveries.filter((d) => d.status === "deferred");
  const pending = deliveries.filter((d) => d.status === "pending");

  const totalToCollect = active.reduce((sum, d) => sum + (d.amount || 0), 0);
  const totalCollected = delivered.reduce((sum, d) => sum + (d.amount || 0), 0);
  const totalDeliveryFees = active.reduce((sum, d) => sum + (d.deliveryFee || 0), 0);
  const totalCollectedFees = delivered.reduce((sum, d) => sum + (d.deliveryFee || 0), 0);

  return {
    activeCount: active.length,
    deliveredCount: delivered.length,
    cancelledCount: cancelled.length,
    deferredCount: deferred.length,
    pendingCount: pending.length,
    remainingCount: pending.length + deferred.length,
    totalToCollect,
    totalCollected,
    totalDeliveryFees,
    totalCollectedFees,
  };
}

export function formatDurationFrench(startedAt: number, endedAt?: number): string {
  const end = endedAt ?? Date.now();
  const totalMinutes = Math.max(1, Math.round((end - startedAt) / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} min`;
  return `${hours} h ${mins.toString().padStart(2, "0")}`;
}

export function formatTourDate(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const time = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) {
    return `Aujourd’hui, ${time}`;
  }
  const day = date.toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  return `${day}, ${time}`;
}

const STATUS_LABEL: Record<Delivery["status"], string> = {
  pending: "À faire",
  delivered: "Livrée",
  deferred: "Reportée",
  cancelled: "Annulée",
};

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildTourCsv(tour: Tour): string {
  const header = [
    "Ordre",
    "Client / Réf",
    "Téléphone",
    "Statut",
    "Distance étape",
    "Distance départ (m)",
    "Colis (FCFA)",
    "Frais livraison (FCFA)",
    "Total (FCFA)",
    "Latitude",
    "Longitude",
  ];
  const rows = tour.deliveries.map((d, idx) => [
    String(idx + 1),
    d.name || `Livraison ${idx + 1}`,
    d.phone || "",
    STATUS_LABEL[d.status],
    formatDistance(d.distanceFromPrevMeters),
    d.distanceFromStartMeters !== null && d.distanceFromStartMeters !== undefined
      ? String(Math.round(d.distanceFromStartMeters))
      : "",
    String(d.packageAmount ?? 0),
    String(d.deliveryFee ?? 0),
    String(d.amount || 0),
    d.lat !== null ? String(d.lat) : "",
    d.lng !== null ? String(d.lng) : "",
  ]);

  const lines = [header, ...rows].map((row) => row.map(escapeCsvCell).join(";"));
  return `\uFEFF${lines.join("\r\n")}`;
}

export function buildTourTextSummary(tour: Tour): string {
  const stats = getTourStats(tour.deliveries);
  const header = `Planif Way — Tournée (${formatTourDate(tour.startedAt)})`;
  const summary = `Livrées : ${stats.deliveredCount}/${stats.activeCount} · Encaissé : ${formatFcfa(stats.totalCollected)} FCFA (dont ${formatFcfa(stats.totalCollectedFees)} FCFA de livraison)`;
  const lines = tour.deliveries.map((d, idx) => {
    const label = d.name || `Client ${idx + 1}`;
    const feePart =
      (d.deliveryFee ?? 0) > 0
        ? ` [Colis ${formatFcfa(d.packageAmount ?? 0)} + Livr. ${formatFcfa(d.deliveryFee ?? 0)}]`
        : "";
    const amount = `${formatFcfa(d.amount)} FCFA${feePart}`;
    return `${idx + 1}. ${label} — ${STATUS_LABEL[d.status]} — ${amount}`;
  });
  return [header, summary, "", ...lines].join("\n");
}

export function buildFullBackupJson(tours: Tour[], settings: AppSettings): string {
  return JSON.stringify(
    {
      app: "Planif Way",
      exportedAt: new Date().toISOString(),
      settings,
      tours,
    },
    null,
    2,
  );
}
