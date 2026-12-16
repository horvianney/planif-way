"use client";

import type { ReactNode } from "react";
import { formatDistance } from "@/lib/geo";
import { formatFcfa } from "@/lib/export";
import { formatCoordsLabel } from "@/lib/navigation";
import type { Delivery } from "@/types/planif";

export type Screen =
  | "splash"
  | "welcome"
  | "install"
  | "location"
  | "home"
  | "start"
  | "add"
  | "analysis"
  | "draft"
  | "route"
  | "focus"
  | "recalculating"
  | "complete"
  | "history"
  | "history-detail"
  | "settings"
  | "help"
  | "about";

export type IconName =
  | "arrow"
  | "back"
  | "bike"
  | "calendar"
  | "call"
  | "check"
  | "chevron"
  | "clock"
  | "close"
  | "copy"
  | "download"
  | "edit"
  | "gear"
  | "history"
  | "home"
  | "info"
  | "location"
  | "map"
  | "menu"
  | "moon"
  | "navigate"
  | "phone"
  | "plus"
  | "route"
  | "share"
  | "trash"
  | "warning"
  | "whatsapp";

const paths: Record<IconName, ReactNode> = {
  arrow: <path d="M5 12h14M14 7l5 5-5 5" />,
  back: <path d="m15 18-6-6 6-6" />,
  bike: (
    <>
      <circle cx="5.5" cy="16.5" r="3.5" />
      <circle cx="18.5" cy="16.5" r="3.5" />
      <path d="m5.5 16.5 4-7h4l5 7M8 13h7M9.5 9.5 8 7h3M16 7h3" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </>
  ),
  call: (
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z" />
  ),
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  download: <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
  edit: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>
  ),
  home: <path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7h.01" />
    </>
  ),
  location: (
    <>
      <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  map: (
    <>
      <path d="m3 6 5-3 8 3 5-3v15l-5 3-8-3-5 3Z" />
      <path d="M8 3v15M16 6v15" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  moon: <path d="M21 12.8A8.5 8.5 0 1 1 11.2 3 6.6 6.6 0 0 0 21 12.8Z" />,
  navigate: <path d="m21 3-7.5 18-3.2-7.3L3 10.5Z" />,
  phone: (
    <>
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <path d="M10 18h4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  route: (
    <>
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M8 18h2a2 2 0 0 0 2-2V8a2 2 0 0 1 2-2h2" />
    </>
  ),
  share: (
    <>
      <circle cx="18" cy="5" r="2" />
      <circle cx="6" cy="12" r="2" />
      <circle cx="18" cy="19" r="2" />
      <path d="m8 11 8-5M8 13l8 5" />
    </>
  ),
  trash: <path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" />,
  warning: (
    <>
      <path d="M10.3 3.7 2.5 18a2 2 0 0 0 1.8 3h15.4a2 2 0 0 0 1.8-3L13.7 3.7a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  whatsapp: (
    <>
      <path d="M20.5 11.7a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.3-4.7a8.5 8.5 0 1 1 16.2-4.1Z" />
      <path d="M8.5 8.1c.4 3.3 2.4 5.3 5.7 5.8" />
    </>
  ),
};

export function Icon({
  name,
  size = 22,
  className = "",
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

export function Button({
  children,
  onClick,
  variant = "primary",
  icon,
  disabled = false,
  className = "",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  icon?: IconName;
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
}) {
  const styles = {
    primary: "bg-[#123C74] text-white shadow-[0_8px_20px_rgba(18,60,116,.2)]",
    secondary: "bg-[#E7EEF7] text-[#123C74]",
    danger: "bg-[#C92F3C] text-white",
    ghost: "bg-white text-[#123C74] border border-[#D8E0EA]",
  };
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-14 rounded-2xl px-5 font-bold flex items-center justify-center gap-2 transition active:scale-[.98] disabled:opacity-40 disabled:shadow-none ${styles[variant]} ${className}`}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function Header({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <header className="flex min-h-16 shrink-0 items-center gap-3 px-5 pt-2">
      {onBack && (
        <button
          type="button"
          aria-label="Retour"
          onClick={onBack}
          className="grid size-11 place-items-center rounded-full bg-white border border-[#E1E6ED]"
        >
          <Icon name="back" />
        </button>
      )}
      <h1 className="text-[22px] font-extrabold leading-tight flex-1 truncate">{title}</h1>
      {right}
    </header>
  );
}

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div
        className={`${
          small ? "size-10 rounded-xl" : "size-20 rounded-[24px]"
        } grid place-items-center bg-[#123C74] text-white shadow-xl shadow-blue-950/20`}
      >
        <Icon name="route" size={small ? 24 : 44} />
      </div>
      {small && <span className="text-xl font-black tracking-[-.03em]">Planif Way</span>}
    </div>
  );
}

export function StepDots({ active }: { active: number }) {
  return (
    <div className="flex justify-center gap-2">
      {[0, 1, 2, 3].map((n) => (
        <div
          key={n}
          className={`h-2 rounded-full transition-all ${
            n === active ? "w-7 bg-[#123C74]" : "w-2 bg-[#C8D1DD]"
          }`}
        />
      ))}
    </div>
  );
}

export function OfflineBanner() {
  return (
    <div className="mx-5 mt-2 flex items-start gap-2 rounded-xl bg-[#FFF0D8] px-3 py-2.5 text-sm font-semibold text-[#7A4600]">
      <Icon name="warning" size={18} className="shrink-0 mt-px" />
      <span>Hors ligne : les liens courts seront résolus au retour du réseau.</span>
    </div>
  );
}

export function Status({
  children,
  tone = "pending",
}: {
  children: ReactNode;
  tone?: "pending" | "success" | "danger" | "wait";
}) {
  const colors = {
    pending: "bg-[#E7EEF7] text-[#123C74]",
    success: "bg-[#DEF4E7] text-[#157543]",
    danger: "bg-[#FBE4E6] text-[#B42431]",
    wait: "bg-[#FFF0D8] text-[#8A5100]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide ${colors[tone]}`}
    >
      {children}
    </span>
  );
}

export function DeliveryCard({
  index,
  delivery,
  featured = false,
  ordered = true,
  onClick,
  onDelete,
  onMoveUp,
  onMoveDown,
  canMoveUp = false,
  canMoveDown = false,
}: {
  index: number;
  delivery: Delivery;
  featured?: boolean;
  ordered?: boolean;
  onClick?: () => void;
  onDelete?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}) {
  const delivered = delivery.status === "delivered";
  const deferred = delivery.status === "deferred";
  const cancelled = delivery.status === "cancelled";
  const dimmed = delivered || deferred || cancelled;

  const title = delivery.name.trim() || `Client ${index}`;
  const subtitle =
    delivery.lat !== null && delivery.lng !== null
      ? delivery.area || formatCoordsLabel(delivery.lat, delivery.lng)
      : "Lien court en attente";

  return (
    <div
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`rounded-[20px] border p-4 transition ${
        featured
          ? "border-[#2D68AC] bg-[#F1F6FC] shadow-[0_8px_24px_rgba(18,60,116,.12)]"
          : "border-[#DEE4EB] bg-white"
      } ${dimmed ? "opacity-70" : ""} ${onClick ? "cursor-pointer active:scale-[.99]" : ""}`}
    >
      {featured && (
        <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-[#123C74]">
          <span className="size-2 rounded-full bg-[#2868AA]" />
          PROCHAIN ARRÊT
        </div>
      )}
      <div className="flex gap-3">
        <div
          className={`grid size-11 shrink-0 place-items-center rounded-full text-lg font-black ${
            delivered
              ? "bg-[#DEF4E7] text-[#157543]"
              : cancelled
                ? "bg-[#FBE4E6] text-[#B42431]"
                : deferred
                  ? "bg-[#FFF0D8] text-[#9A5700]"
                  : ordered
                    ? "bg-[#123C74] text-white"
                    : "bg-[#E3E8EE] text-[#5A6878]"
          }`}
        >
          {delivered ? (
            <Icon name="check" />
          ) : cancelled ? (
            <Icon name="close" />
          ) : deferred ? (
            <Icon name="clock" />
          ) : ordered ? (
            index
          ) : (
            <Icon name="location" size={20} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-lg font-extrabold">{title}</h3>
              <p className="truncate text-[14px] text-[#526173]">{subtitle}</p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <div className="text-right">
                <span className="block whitespace-nowrap text-base font-extrabold">
                  {delivery.amount > 0 ? `${formatFcfa(delivery.amount)} FCFA` : "0 FCFA"}
                </span>
                {(delivery.deliveryFee ?? 0) > 0 && (
                  <span className="block whitespace-nowrap text-[11px] font-semibold text-[#526173]">
                    {(delivery.packageAmount ?? 0) > 0
                      ? `Colis ${formatFcfa(delivery.packageAmount ?? 0)} + Livr. ${formatFcfa(delivery.deliveryFee ?? 0)}`
                      : `Frais livr. ${formatFcfa(delivery.deliveryFee ?? 0)}`}
                  </span>
                )}
              </div>
              {onDelete && (
                <button
                  type="button"
                  aria-label={`Supprimer ${title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                  }}
                  className="grid size-9 place-items-center rounded-xl text-[#687689]"
                >
                  <Icon name="trash" size={18} />
                </button>
              )}
            </div>
          </div>
          {ordered ? (
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#344255]">
                {formatDistance(delivery.distanceFromPrevMeters)}{" "}
                <span className="font-normal text-[#526173]">depuis l’arrêt précédent</span>
              </span>
              {(onMoveUp || onMoveDown) && (
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    aria-label={`Monter ${title}`}
                    disabled={!canMoveUp}
                    onClick={onMoveUp}
                    className="grid size-9 place-items-center rounded-xl border border-[#D8E0EA] bg-white text-sm font-black text-[#123C74] disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Descendre ${title}`}
                    disabled={!canMoveDown}
                    onClick={onMoveDown}
                    className="grid size-9 place-items-center rounded-xl border border-[#D8E0EA] bg-white text-sm font-black text-[#123C74] disabled:opacity-30"
                  >
                    ↓
                  </button>
                </div>
              )}
              {(delivered || deferred || cancelled) && (
                <Status tone={delivered ? "success" : cancelled ? "danger" : "wait"}>
                  {delivered ? "Livrée" : cancelled ? "Annulée" : "Reportée"}
                </Status>
              )}
            </div>
          ) : (
            <div className="mt-2 flex items-center justify-between text-xs font-semibold text-[#526173]">
              <span>{delivery.phone ? delivery.phone : "Appuyer pour renseigner client / montant"}</span>
              <Icon name="edit" size={15} className="text-[#123C74]" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function BottomNav({
  active,
  go,
}: {
  active: "tour" | "history" | "settings";
  go: (s: Screen) => void;
}) {
  const items: { id: typeof active; label: string; icon: IconName; screen: Screen }[] = [
    { id: "tour", label: "Tournée", icon: "route", screen: "home" },
    { id: "history", label: "Historique", icon: "history", screen: "history" },
    { id: "settings", label: "Réglages", icon: "gear", screen: "settings" },
  ];
  return (
    <nav className="absolute inset-x-0 bottom-0 z-20 grid h-[82px] grid-cols-3 border-t border-[#E1E6ED] bg-white px-3 pb-3">
      {items.map((item) => (
        <button
          type="button"
          key={item.id}
          onClick={() => go(item.screen)}
          className={`relative flex flex-col items-center justify-center gap-1 text-xs font-bold ${
            active === item.id ? "text-[#123C74]" : "text-[#7B8794]"
          }`}
        >
          <Icon name={item.icon} size={23} />
          {item.label}
          {active === item.id && (
            <span className="absolute bottom-1 h-1 w-5 rounded-full bg-[#123C74]" />
          )}
        </button>
      ))}
    </nav>
  );
}

export function Progress({ count }: { count: number }) {
  return (
    <div>
      <div className="mb-2 flex justify-between text-sm font-bold">
        <span>Livraisons ajoutées</span>
        <span className="text-[#123C74]">{count}/10</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[#E3E8EE]">
        <div
          className="h-full rounded-full bg-[#2868AA] transition-all"
          style={{ width: `${Math.min(100, count * 10)}%` }}
        />
      </div>
    </div>
  );
}
