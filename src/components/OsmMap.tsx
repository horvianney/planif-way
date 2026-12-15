"use client";

import { useEffect, useRef } from "react";
import type LType from "leaflet";
import "leaflet/dist/leaflet.css";
import { formatFcfa } from "@/lib/export";
import { formatDistance } from "@/lib/geo";
import type { Delivery, GeoPoint } from "@/types/planif";

const DEFAULT_CENTER: [number, number] = [6.1375, 1.2123]; // Lomé par défaut

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface OsmMapProps {
  mode: "start" | "route";
  startPoint: GeoPoint | null;
  deliveries?: Delivery[];
  featuredDeliveryId?: string | null;
  offline?: boolean;
  className?: string;
  onPickStartPoint?: (point: GeoPoint) => void;
  onSelectDelivery?: (deliveryId: string) => void;
}

export default function OsmMap({
  mode,
  startPoint,
  deliveries = [],
  featuredDeliveryId = null,
  offline = false,
  className = "h-56",
  onPickStartPoint,
  onSelectDelivery,
}: OsmMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);
  const tileLayerRef = useRef<LType.TileLayer | null>(null);
  const onPickRef = useRef(onPickStartPoint);
  const onSelectRef = useRef(onSelectDelivery);

  onPickRef.current = onPickStartPoint;
  onSelectRef.current = onSelectDelivery;

  // Initialisation Leaflet côté client uniquement
  useEffect(() => {
    let disposed = false;

    async function initMap() {
      if (!containerRef.current || mapRef.current) return;
      const L = (await import("leaflet")).default;
      if (disposed || !containerRef.current) return;

      const initialCenter: [number, number] = startPoint
        ? [startPoint.lat, startPoint.lng]
        : DEFAULT_CENTER;

      const map = L.map(containerRef.current, {
        center: initialCenter,
        zoom: startPoint ? 15 : 13,
        zoomControl: false,
        attributionControl: true,
      });

      L.control.zoom({ position: "bottomright" }).addTo(map);
      map.attributionControl.setPrefix(false);

      const tileLayer = L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          attribution: "© OpenStreetMap",
          maxZoom: 19,
        },
      );
      if (!offline) {
        tileLayer.addTo(map);
      }

      const group = L.layerGroup().addTo(map);

      map.on("click", (ev: LType.LeafletMouseEvent) => {
        if (mode === "start" && onPickRef.current) {
          onPickRef.current({
            lat: Number(ev.latlng.lat.toFixed(6)),
            lng: Number(ev.latlng.lng.toFixed(6)),
            label: "Point choisi sur la carte",
          });
        }
      });

      mapRef.current = map;
      layerGroupRef.current = group;
      tileLayerRef.current = tileLayer;

      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        const observer = new ResizeObserver(() => {
          map.invalidateSize({ animate: false });
        });
        observer.observe(containerRef.current);
        (map as unknown as { _resizeObserver?: ResizeObserver })._resizeObserver = observer;
      }
    }

    void initMap();

    return () => {
      disposed = true;
      if (mapRef.current) {
        const obs = (mapRef.current as unknown as { _resizeObserver?: ResizeObserver })
          ._resizeObserver;
        obs?.disconnect();
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
        tileLayerRef.current = null;
      }
    };
  }, [mode]);

  // Gestion tuiles en ligne / hors ligne
  useEffect(() => {
    const map = mapRef.current;
    const tiles = tileLayerRef.current;
    if (!map || !tiles) return;

    if (offline) {
      if (map.hasLayer(tiles)) map.removeLayer(tiles);
    } else {
      if (!map.hasLayer(tiles)) tiles.addTo(map);
    }
  }, [offline]);

  // Mise à jour des marqueurs, cercle de précision et tracé de tournée
  useEffect(() => {
    let cancelled = false;

    async function syncMarkers() {
      const map = mapRef.current;
      const group = layerGroupRef.current;
      if (!map || !group) return;

      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current || !layerGroupRef.current) return;

      group.clearLayers();

      if (mode === "start") {
        if (startPoint) {
          if (startPoint.accuracy && startPoint.accuracy > 0) {
            L.circle([startPoint.lat, startPoint.lng], {
              radius: Math.min(startPoint.accuracy, 500),
              color: "#123C74",
              weight: 1.5,
              fillColor: "#2868AA",
              fillOpacity: 0.14,
            }).addTo(group);
          }

          const startIcon = L.divIcon({
            className: "",
            iconSize: [34, 34],
            iconAnchor: [17, 17],
            html: `<div style="width:34px;height:34px;border-radius:9999px;background:#123C74;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(18,60,116,.4);display:grid;place-items:center;color:#fff;font-weight:900;font-size:13px;">D</div>`,
          });

          const marker = L.marker([startPoint.lat, startPoint.lng], {
            icon: startIcon,
            draggable: Boolean(onPickRef.current),
          }).addTo(group);

          marker.on("dragend", () => {
            const pos = marker.getLatLng();
            if (onPickRef.current) {
              onPickRef.current({
                lat: Number(pos.lat.toFixed(6)),
                lng: Number(pos.lng.toFixed(6)),
                label: "Point ajusté sur la carte",
              });
            }
          });

          map.setView([startPoint.lat, startPoint.lng], Math.max(map.getZoom(), 15), {
            animate: true,
          });
        }
        return;
      }

      // Mode "route" : départ + arrêts numérotés + tracé Haversine
      const boundsPoints: [number, number][] = [];
      const routePath: [number, number][] = [];

      if (startPoint) {
        boundsPoints.push([startPoint.lat, startPoint.lng]);
        routePath.push([startPoint.lat, startPoint.lng]);

        const originIcon = L.divIcon({
          className: "",
          iconSize: [28, 28],
          iconAnchor: [14, 14],
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#0F172A;border:2.5px solid #ffffff;box-shadow:0 3px 10px rgba(0,0,0,.28);display:grid;place-items:center;color:#fff;font-weight:800;font-size:11px;">D</div>`,
        });

        L.marker([startPoint.lat, startPoint.lng], { icon: originIcon })
          .bindPopup("<b>Départ</b>")
          .addTo(group);
      }

      const activeStops = deliveries.filter((d) => d.status !== "cancelled");

      activeStops.forEach((stop, index) => {
        if (stop.lat === null || stop.lng === null) return;
        const point: [number, number] = [stop.lat, stop.lng];
        boundsPoints.push(point);

        if (stop.status !== "delivered") {
          routePath.push(point);
        }

        const isFeatured = stop.id === featuredDeliveryId;
        const isDelivered = stop.status === "delivered";
        const isDeferred = stop.status === "deferred";

        const bg = isDelivered
          ? "#178653"
          : isDeferred
            ? "#D97706"
            : isFeatured
              ? "#2563EB"
              : "#123C74";

        const size = isFeatured ? 34 : 28;
        const label = isDelivered ? "✓" : String(index + 1);

        const stopIcon = L.divIcon({
          className: "",
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
          html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:${isFeatured ? "3px" : "2.5px"} solid #ffffff;box-shadow:0 4px 12px rgba(18,60,116,.35);display:grid;place-items:center;color:#fff;font-weight:900;font-size:${isFeatured ? "14px" : "12px"};">${label}</div>`,
        });

        const marker = L.marker(point, { icon: stopIcon }).addTo(group);
        const title = escapeHtml(stop.name.trim() || `Client ${index + 1}`);
        const dist = escapeHtml(formatDistance(stop.distanceFromPrevMeters));
        const amount = escapeHtml(`${formatFcfa(stop.amount)} FCFA`);

        marker.bindPopup(
          `<div style="min-width:130px;font-family:inherit;">
            <strong style="font-size:14px;">${index + 1}. ${title}</strong><br/>
            <span style="color:#475569;font-size:12px;">${dist} · ${amount}</span>
          </div>`,
        );

        marker.on("click", () => {
          if (onSelectRef.current && (stop.status === "pending" || stop.status === "deferred")) {
            onSelectRef.current(stop.id);
          }
        });
      });

      if (routePath.length >= 2) {
        L.polyline(routePath, {
          color: "#123C74",
          weight: 3.5,
          opacity: 0.85,
          dashArray: "8 6",
        }).addTo(group);
      }

      if (boundsPoints.length >= 2) {
        map.fitBounds(boundsPoints, { padding: [28, 28], maxZoom: 16 });
      } else if (boundsPoints.length === 1) {
        map.setView(boundsPoints[0], 15);
      }
    }

    void syncMarkers();

    return () => {
      cancelled = true;
    };
  }, [mode, startPoint, deliveries, featuredDeliveryId]);

  return (
    <div
      className={`relative isolate overflow-hidden rounded-[24px] border border-[#D4DCE6] bg-[#DDE8DF] map-grid ${className}`}
    >
      <div ref={containerRef} className="h-full w-full" />
      {offline && (
        <div className="pointer-events-none absolute left-3 top-3 z-[500] rounded-lg bg-[#FFF0D8]/95 px-2.5 py-1 text-xs font-bold text-[#7A4600] shadow-sm">
          Fond de carte hors ligne
        </div>
      )}
    </div>
  );
}
