"use client";

import { useEffect, useState } from "react";
import { Button, Icon } from "@/components/ui";
import { formatFcfa } from "@/lib/export";
import { formatDistance } from "@/lib/geo";
import { computeDeliveryFeeFromMeters } from "@/lib/pricing";
import type { Delivery, NavApp, RoundingStepFcfa } from "@/types/planif";

export type SheetKind =
  | "navigation"
  | "confirm"
  | "actions"
  | "unavailable"
  | "cancel"
  | "export"
  | "custom-start"
  | "edit-delivery"
  | "nav-setting"
  | "country-code"
  | "save-favorite"
  | "share-confirm"
  | "pricing-setting"
  | null;

interface SheetsProps {
  sheet: SheetKind;
  close: () => void;
  openSheet: (next: SheetKind) => void;
  activeDelivery: Delivery | null;
  editingDelivery: Delivery | null;
  preferredNavApp: NavApp;
  alwaysUseNavApp: boolean;
  defaultCountryCode: string;
  pricingEnabled: boolean;
  pricePerMeterFcfa: number;
  roundingStepFcfa: RoundingStepFcfa;
  pendingShareLabel?: string | null;
  onSelectNavApp: (app: NavApp, alwaysUse: boolean, launchNow: boolean) => void;
  onConfirmDelivery: (amount: number) => void;
  onDeferDelivery: () => void;
  onCancelDelivery: () => void;
  onSaveDeliveryEdit: (
    id: string,
    patch: {
      name: string;
      phone: string;
      packageAmount: number;
      deliveryFee: number;
      feeManualOverride: boolean;
    },
  ) => void;
  onExportCsv: () => void;
  onExportText: () => void;
  onSubmitCustomStart: (rawInput: string) => Promise<string | null>;
  onSaveCountryCode: (code: string) => void;
  onSaveFavoriteStart: (label: string) => void;
  onConfirmShareChoice: (mode: "append" | "new") => void;
  onSavePricingSettings: (patch: {
    pricingEnabled: boolean;
    pricePerMeterFcfa: number;
    roundingStepFcfa: RoundingStepFcfa;
  }) => void;
}

const COUNTRY_PRESETS = [
  { code: "228", label: "Togo (+228)" },
  { code: "229", label: "Bénin (+229)" },
  { code: "225", label: "Côte d’Ivoire (+225)" },
  { code: "221", label: "Sénégal (+221)" },
  { code: "226", label: "Burkina Faso (+226)" },
  { code: "33", label: "France (+33)" },
];

export function Sheets({
  sheet,
  close,
  openSheet,
  activeDelivery,
  editingDelivery,
  preferredNavApp,
  alwaysUseNavApp,
  defaultCountryCode,
  pricingEnabled,
  pricePerMeterFcfa,
  roundingStepFcfa,
  pendingShareLabel,
  onSelectNavApp,
  onConfirmDelivery,
  onDeferDelivery,
  onCancelDelivery,
  onSaveDeliveryEdit,
  onExportCsv,
  onExportText,
  onSubmitCustomStart,
  onSaveCountryCode,
  onSaveFavoriteStart,
  onConfirmShareChoice,
  onSavePricingSettings,
}: SheetsProps) {
  const [navChoice, setNavChoice] = useState<NavApp>(preferredNavApp);
  const [alwaysCheck, setAlwaysCheck] = useState(alwaysUseNavApp);
  const [confirmAmount, setConfirmAmount] = useState("0");

  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editPackageAmount, setEditPackageAmount] = useState("0");
  const [editDeliveryFee, setEditDeliveryFee] = useState("0");
  const [editFeeManual, setEditFeeManual] = useState(false);

  const [priceEnabledInput, setPriceEnabledInput] = useState(pricingEnabled);
  const [pricePerMeterInput, setPricePerMeterInput] = useState(String(pricePerMeterFcfa));
  const [roundingInput, setRoundingInput] = useState<RoundingStepFcfa>(roundingStepFcfa);

  const [customStartInput, setCustomStartInput] = useState("");
  const [customStartError, setCustomStartError] = useState<string | null>(null);
  const [customStartBusy, setCustomStartBusy] = useState(false);

  const [countryInput, setCountryInput] = useState(defaultCountryCode);
  const [favLabel, setFavLabel] = useState("Dépôt / Boutique");

  useEffect(() => {
    setNavChoice(preferredNavApp);
    setAlwaysCheck(alwaysUseNavApp);
    setCountryInput(defaultCountryCode);
    setPriceEnabledInput(pricingEnabled);
    setPricePerMeterInput(String(pricePerMeterFcfa));
    setRoundingInput(roundingStepFcfa);
  }, [
    preferredNavApp,
    alwaysUseNavApp,
    defaultCountryCode,
    pricingEnabled,
    pricePerMeterFcfa,
    roundingStepFcfa,
    sheet,
  ]);

  useEffect(() => {
    if (sheet === "confirm" && activeDelivery) {
      setConfirmAmount(String(activeDelivery.amount || 0));
    }
    if (sheet === "edit-delivery" && editingDelivery) {
      setEditName(editingDelivery.name || "");
      setEditPhone(editingDelivery.phone || "");
      const pkg = editingDelivery.packageAmount ?? (editingDelivery.deliveryFee !== undefined ? 0 : editingDelivery.amount || 0);
      const fee = editingDelivery.deliveryFee ?? 0;
      setEditPackageAmount(String(pkg));
      setEditDeliveryFee(String(fee));
      setEditFeeManual(Boolean(editingDelivery.feeManualOverride));
    }
    if (sheet === "custom-start") {
      setCustomStartError(null);
    }
    if (sheet === "save-favorite") {
      setFavLabel("Dépôt / Boutique");
    }
  }, [sheet, activeDelivery, editingDelivery]);

  if (!sheet) return null;

  const parseAmount = (val: string): number => {
    const cleaned = val.replace(/\s+/g, "").replace(/[^\d]/g, "");
    const num = Number.parseInt(cleaned || "0", 10);
    return Number.isFinite(num) ? Math.max(0, num) : 0;
  };

  return (
    <div
      className="absolute inset-0 z-50 flex items-end bg-[#0D1B2A]/45"
      onClick={close}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[88dvh] overflow-y-auto animate-sheet rounded-t-[28px] bg-white px-5 pb-7 pt-3 shadow-2xl"
      >
        <div className="mx-auto mb-5 h-1.5 w-12 rounded-full bg-[#D4DAE2]" />

        {(sheet === "navigation" || sheet === "nav-setting") && (
          <>
            <h2 className="text-2xl font-black">
              {sheet === "nav-setting" ? "Application par défaut" : "Ouvrir avec"}
            </h2>
            <p className="mt-1 text-[#687689]">
              Choisissez votre application de navigation.
            </p>
            <div className="mt-5 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setNavChoice("google-maps");
                  onSelectNavApp("google-maps", alwaysCheck, sheet === "navigation");
                }}
                className={`flex h-16 w-full items-center gap-4 rounded-2xl px-4 text-left ${
                  navChoice === "google-maps"
                    ? "border-2 border-[#2D68AC] bg-[#F2F7FC]"
                    : "border border-[#DDE3EA]"
                }`}
              >
                <div className="grid size-10 place-items-center rounded-xl bg-[#4285F4] text-white">
                  <Icon name="map" />
                </div>
                <b className="flex-1">Google Maps</b>
                <span
                  className={
                    navChoice === "google-maps"
                      ? "grid size-5 place-items-center rounded-full border-[5px] border-[#123C74]"
                      : "size-5 rounded-full border-2 border-[#9AA5B1]"
                  }
                />
              </button>

              <button
                type="button"
                onClick={() => {
                  setNavChoice("waze");
                  onSelectNavApp("waze", alwaysCheck, sheet === "navigation");
                }}
                className={`flex h-16 w-full items-center gap-4 rounded-2xl px-4 text-left ${
                  navChoice === "waze"
                    ? "border-2 border-[#2D68AC] bg-[#F2F7FC]"
                    : "border border-[#DDE3EA]"
                }`}
              >
                <div className="grid size-10 place-items-center rounded-xl bg-[#45C7F4] text-white">
                  <Icon name="navigate" />
                </div>
                <b className="flex-1">Waze</b>
                <span
                  className={
                    navChoice === "waze"
                      ? "grid size-5 place-items-center rounded-full border-[5px] border-[#123C74]"
                      : "size-5 rounded-full border-2 border-[#9AA5B1]"
                  }
                />
              </button>

              <button
                type="button"
                onClick={() => {
                  setNavChoice("organic-maps");
                  onSelectNavApp("organic-maps", alwaysCheck, sheet === "navigation");
                }}
                className={`flex h-16 w-full items-center gap-4 rounded-2xl px-4 text-left ${
                  navChoice === "organic-maps"
                    ? "border-2 border-[#2D68AC] bg-[#F2F7FC]"
                    : "border border-[#DDE3EA]"
                }`}
              >
                <div className="grid size-10 place-items-center rounded-xl bg-[#178653] text-white">
                  <Icon name="route" />
                </div>
                <div className="flex-1">
                  <b className="block">Organic Maps</b>
                  <span className="text-xs text-[#687689]">OpenStreetMap hors ligne</span>
                </div>
                <span
                  className={
                    navChoice === "organic-maps"
                      ? "grid size-5 place-items-center rounded-full border-[5px] border-[#123C74]"
                      : "size-5 rounded-full border-2 border-[#9AA5B1]"
                  }
                />
              </button>
            </div>
            <label className="mt-5 flex items-center gap-3 font-semibold">
              <input
                type="checkbox"
                checked={alwaysCheck}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setAlwaysCheck(checked);
                  onSelectNavApp(navChoice, checked, false);
                }}
                className="size-5 accent-[#123C74]"
              />
              Toujours utiliser ce choix
            </label>
          </>
        )}

        {sheet === "country-code" && (
          <>
            <h2 className="text-2xl font-black">Indicatif WhatsApp</h2>
            <p className="mt-1 text-sm text-[#687689]">
              Ajouté automatiquement aux numéros locaux (sans +).
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {COUNTRY_PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.code}
                  onClick={() => {
                    onSaveCountryCode(p.code);
                    close();
                  }}
                  className={`min-h-12 rounded-xl border px-3 text-sm font-bold text-left ${
                    defaultCountryCode === p.code
                      ? "border-2 border-[#123C74] bg-[#E7EEF7] text-[#123C74]"
                      : "border-[#DDE3EA] bg-white"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-4 flex items-center gap-2">
              <span className="font-extrabold text-[#123C74]">+</span>
              <input
                inputMode="numeric"
                value={countryInput}
                onChange={(e) => setCountryInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="228"
                className="h-12 flex-1 rounded-xl border-2 border-[#CBD5E1] px-3 font-bold outline-none focus:border-[#2D68AC]"
              />
              <Button
                onClick={() => {
                  if (countryInput.length >= 1) {
                    onSaveCountryCode(countryInput);
                    close();
                  }
                }}
                className="min-h-12 px-4"
              >
                OK
              </Button>
            </div>
          </>
        )}

        {sheet === "save-favorite" && (
          <>
            <h2 className="text-2xl font-black">Enregistrer ce départ</h2>
            <p className="mt-1 text-sm text-[#687689]">
              Donnez un nom court pour le réutiliser en un tap.
            </p>
            <input
              value={favLabel}
              onChange={(e) => setFavLabel(e.target.value)}
              placeholder="Ex : Dépôt Tokoin"
              className="mt-4 h-13 w-full rounded-2xl border-2 border-[#CBD5E1] px-4 font-semibold outline-none focus:border-[#2D68AC]"
            />
            <Button
              disabled={!favLabel.trim()}
              onClick={() => {
                onSaveFavoriteStart(favLabel.trim());
                close();
              }}
              icon="check"
              className="mt-5 w-full"
            >
              Enregistrer en favori
            </Button>
          </>
        )}

        {sheet === "share-confirm" && (
          <>
            <div className="grid size-12 place-items-center rounded-full bg-[#E7EEF7] text-[#123C74]">
              <Icon name="share" />
            </div>
            <h2 className="mt-4 text-2xl font-black">Position reçue</h2>
            <p className="mt-2 leading-relaxed text-[#526173]">
              Une tournée est déjà en cours
              {pendingShareLabel ? ` (${pendingShareLabel})` : ""}. Que souhaitez-vous faire ?
            </p>
            <Button
              onClick={() => onConfirmShareChoice("append")}
              icon="plus"
              className="mt-6 w-full"
            >
              Ajouter à la tournée en cours
            </Button>
            <Button
              onClick={() => onConfirmShareChoice("new")}
              variant="secondary"
              icon="route"
              className="mt-3 w-full"
            >
              Créer une nouvelle tournée
            </Button>
            <button
              type="button"
              onClick={close}
              className="mt-3 h-12 w-full font-bold text-[#637285]"
            >
              Annuler
            </button>
          </>
        )}

        {sheet === "confirm" && activeDelivery && (
          <>
            <div className="flex items-center gap-3">
              <div className="grid size-12 place-items-center rounded-full bg-[#DEF4E7] text-[#178653]">
                <Icon name="check" />
              </div>
              <div>
                <h2 className="text-2xl font-black">Confirmer la livraison</h2>
                <p className="text-sm text-[#687689]">Montant réellement encaissé</p>
              </div>
            </div>
            <label htmlFor="confirm-amount" className="mt-6 block font-bold">
              Montant encaissé
            </label>
            <div className="mt-2 flex h-16 items-center rounded-2xl border-2 border-[#B9C7D6] px-4">
              <input
                id="confirm-amount"
                inputMode="numeric"
                className="min-w-0 flex-1 bg-transparent text-xl font-extrabold outline-none"
                value={confirmAmount}
                onChange={(e) => setConfirmAmount(e.target.value)}
              />
              <span className="font-bold text-[#637285]">FCFA</span>
            </div>
            <Button
              onClick={() => onConfirmDelivery(parseAmount(confirmAmount))}
              className="mt-5 w-full !bg-[#178653]"
              icon="check"
            >
              Confirmer
            </Button>
            <button
              type="button"
              onClick={close}
              className="mt-2 h-12 w-full font-bold text-[#637285]"
            >
              Retour
            </button>
          </>
        )}

        {sheet === "actions" && activeDelivery && (
          <>
            <h2 className="text-2xl font-black">Actions sur la livraison</h2>
            <p className="mt-1 text-[#526173]">Choisissez une action pour ce client.</p>
            <div className="mt-5 overflow-hidden rounded-2xl border border-[#DDE3EA] bg-white">
              <button
                type="button"
                onClick={() => openSheet("edit-delivery")}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E5E9EF] px-4 text-left"
              >
                <Icon name="edit" className="text-[#123C74]" />
                <b className="flex-1">Modifier les infos / montant</b>
                <Icon name="chevron" />
              </button>
              <button
                type="button"
                onClick={() => openSheet("unavailable")}
                className="flex min-h-16 w-full items-center gap-3 border-b border-[#E5E9EF] px-4 text-left"
              >
                <Icon name="clock" className="text-[#9A5700]" />
                <div className="flex-1">
                  <b>Reporter</b>
                  <p className="text-sm text-[#526173]">Client absent ou injoignable</p>
                </div>
                <Icon name="chevron" />
              </button>
              <button
                type="button"
                onClick={() => openSheet("cancel")}
                className="flex min-h-16 w-full items-center gap-3 px-4 text-left"
              >
                <Icon name="close" className="text-[#A42330]" />
                <b className="flex-1 text-[#A42330]">Annuler la livraison</b>
                <Icon name="chevron" />
              </button>
            </div>
            <Button onClick={close} variant="ghost" className="mt-4 w-full">
              Retour
            </Button>
          </>
        )}

        {sheet === "pricing-setting" && (
          <>
            <h2 className="text-2xl font-black">Tarif au mètre</h2>
            <p className="mt-1 text-sm text-[#687689]">
              Calcule automatiquement les frais de livraison depuis le point de départ.
            </p>
            <button
              type="button"
              onClick={() => setPriceEnabledInput((v) => !v)}
              className="mt-5 flex min-h-14 w-full items-center justify-between rounded-2xl border border-[#DDE3EA] px-4"
            >
              <span className="font-bold">Activer le calcul automatique</span>
              <span
                className={`relative h-7 w-12 rounded-full transition ${
                  priceEnabledInput ? "bg-[#178653]" : "bg-[#C8D1DC]"
                }`}
              >
                <span
                  className={`absolute top-1 size-5 rounded-full bg-white shadow-sm transition-all ${
                    priceEnabledInput ? "left-6" : "left-1"
                  }`}
                />
              </span>
            </button>

            <div className="mt-4">
              <label htmlFor="rate-meter" className="block text-sm font-bold">
                Tarif par mètre (FCFA / m)
              </label>
              <div className="mt-1.5 flex h-13 items-center rounded-2xl border-2 border-[#CBD5E1] px-4 focus-within:border-[#2D68AC]">
                <input
                  id="rate-meter"
                  inputMode="decimal"
                  value={pricePerMeterInput}
                  onChange={(e) => setPricePerMeterInput(e.target.value.replace(",", "."))}
                  placeholder="0.5"
                  className="min-w-0 flex-1 bg-transparent text-lg font-extrabold outline-none"
                />
                <span className="font-bold text-[#637285]">FCFA / m</span>
              </div>
              <p className="mt-1.5 text-xs font-semibold text-[#123C74]">
                Aperçu pour 1 500 m :{" "}
                {formatFcfa(
                  computeDeliveryFeeFromMeters(
                    1500,
                    Number.parseFloat(pricePerMeterInput) || 0,
                    roundingInput,
                  ),
                )}{" "}
                FCFA
              </p>
            </div>

            <div className="mt-4">
              <p className="text-sm font-bold">Arrondi des frais</p>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {([1, 25, 50, 100] as RoundingStepFcfa[]).map((step) => (
                  <button
                    type="button"
                    key={step}
                    onClick={() => setRoundingInput(step)}
                    className={`h-11 rounded-xl border text-xs font-extrabold ${
                      roundingInput === step
                        ? "border-2 border-[#123C74] bg-[#E7EEF7] text-[#123C74]"
                        : "border-[#DDE3EA] bg-white"
                    }`}
                  >
                    {step === 1 ? "Exact" : `${step} F`}
                  </button>
                ))}
              </div>
            </div>

            <Button
              onClick={() => {
                const parsedRate = Number.parseFloat(pricePerMeterInput.replace(",", "."));
                onSavePricingSettings({
                  pricingEnabled: priceEnabledInput,
                  pricePerMeterFcfa: Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : 0,
                  roundingStepFcfa: roundingInput,
                });
                close();
              }}
              icon="check"
              className="mt-6 w-full"
            >
              Enregistrer le tarif
            </Button>
          </>
        )}

        {sheet === "edit-delivery" && editingDelivery && (
          <>
            <h2 className="text-2xl font-black">Détails de la livraison</h2>
            <p className="mt-1 text-sm text-[#687689]">
              Montant colis et frais de livraison séparés.
            </p>
            <div className="mt-5 space-y-4">
              <div>
                <label htmlFor="edit-name" className="block text-sm font-bold">
                  Nom du client ou référence
                </label>
                <input
                  id="edit-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Ex : Koffi · Commande #14"
                  className="mt-1.5 h-13 w-full rounded-2xl border-2 border-[#CBD5E1] px-4 font-semibold outline-none focus:border-[#2D68AC]"
                />
              </div>
              <div>
                <label htmlFor="edit-phone" className="block text-sm font-bold">
                  Téléphone (pour Appel / WhatsApp)
                </label>
                <input
                  id="edit-phone"
                  type="tel"
                  inputMode="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="Ex : 90 12 34 56"
                  className="mt-1.5 h-13 w-full rounded-2xl border-2 border-[#CBD5E1] px-4 font-semibold outline-none focus:border-[#2D68AC]"
                />
              </div>
              <div>
                <label htmlFor="edit-pkg" className="block text-sm font-bold">
                  Montant colis / commande (FCFA)
                </label>
                <div className="mt-1.5 flex h-13 items-center rounded-2xl border-2 border-[#CBD5E1] px-4 focus-within:border-[#2D68AC]">
                  <input
                    id="edit-pkg"
                    inputMode="numeric"
                    value={editPackageAmount}
                    onChange={(e) => setEditPackageAmount(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent text-lg font-extrabold outline-none"
                  />
                  <span className="font-bold text-[#637285]">FCFA</span>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="edit-fee" className="block text-sm font-bold">
                    Frais de livraison (FCFA)
                  </label>
                  {pricingEnabled &&
                    editingDelivery.distanceFromStartMeters !== null &&
                    editingDelivery.distanceFromStartMeters !== undefined && (
                      <button
                        type="button"
                        onClick={() => {
                          const auto = computeDeliveryFeeFromMeters(
                            editingDelivery.distanceFromStartMeters,
                            pricePerMeterFcfa,
                            roundingStepFcfa,
                          );
                          setEditDeliveryFee(String(auto));
                          setEditFeeManual(false);
                        }}
                        className="text-xs font-extrabold text-[#123C74] underline"
                      >
                        Auto ({formatDistance(editingDelivery.distanceFromStartMeters)})
                      </button>
                    )}
                </div>
                <div className="mt-1.5 flex h-13 items-center rounded-2xl border-2 border-[#CBD5E1] px-4 focus-within:border-[#2D68AC]">
                  <input
                    id="edit-fee"
                    inputMode="numeric"
                    value={editDeliveryFee}
                    onChange={(e) => {
                      setEditDeliveryFee(e.target.value);
                      setEditFeeManual(true);
                    }}
                    className="min-w-0 flex-1 bg-transparent text-lg font-extrabold outline-none"
                  />
                  <span className="font-bold text-[#637285]">FCFA</span>
                </div>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-[#E7EEF7] px-4 py-3">
                <span className="text-sm font-bold text-[#41536A]">Total à encaisser</span>
                <b className="text-lg text-[#123C74]">
                  {formatFcfa(parseAmount(editPackageAmount) + parseAmount(editDeliveryFee))} FCFA
                </b>
              </div>
            </div>
            <Button
              onClick={() =>
                onSaveDeliveryEdit(editingDelivery.id, {
                  name: editName.trim(),
                  phone: editPhone.trim(),
                  packageAmount: parseAmount(editPackageAmount),
                  deliveryFee: parseAmount(editDeliveryFee),
                  feeManualOverride: editFeeManual,
                })
              }
              icon="check"
              className="mt-6 w-full"
            >
              Enregistrer
            </Button>
            <button
              type="button"
              onClick={close}
              className="mt-2 h-12 w-full font-bold text-[#637285]"
            >
              Annuler
            </button>
          </>
        )}

        {sheet === "unavailable" && (
          <>
            <div className="grid size-12 place-items-center rounded-full bg-[#FFF0D8] text-[#9A5700]">
              <Icon name="call" />
            </div>
            <h2 className="mt-4 text-2xl font-black">Client absent</h2>
            <p className="mt-2 leading-relaxed text-[#526173]">
              Que souhaitez-vous faire de cette livraison ?
            </p>
            <Button
              onClick={onDeferDelivery}
              className="mt-6 w-full !bg-[#D97706]"
              icon="clock"
            >
              Reporter en fin de tournée
            </Button>
            <Button
              onClick={() => openSheet("cancel")}
              variant="danger"
              className="mt-3 w-full"
            >
              Annuler la livraison
            </Button>
            <Button onClick={close} variant="ghost" className="mt-3 w-full">
              Retour au client
            </Button>
          </>
        )}

        {sheet === "cancel" && (
          <>
            <div className="grid size-12 place-items-center rounded-full bg-[#FBE4E6] text-[#C92F3C]">
              <Icon name="warning" />
            </div>
            <h2 className="mt-4 text-2xl font-black">Annuler cette livraison ?</h2>
            <p className="mt-2 leading-relaxed text-[#687689]">
              Elle sortira du calcul mais restera dans l’historique avec le statut
              « Annulée ».
            </p>
            <Button onClick={onCancelDelivery} variant="danger" className="mt-6 w-full">
              Oui, annuler la livraison
            </Button>
            <Button onClick={close} variant="ghost" className="mt-3 w-full">
              Garder la livraison
            </Button>
          </>
        )}

        {sheet === "export" && (
          <>
            <h2 className="text-2xl font-black">Exporter la tournée</h2>
            <p className="mt-1 text-[#687689]">Choisissez le format à partager.</p>
            <div className="mt-5 space-y-3">
              <button
                type="button"
                onClick={() => {
                  onExportCsv();
                  close();
                }}
                className="flex h-[72px] w-full items-center gap-4 rounded-2xl border border-[#DDE3EA] px-4 text-left"
              >
                <div className="grid size-11 place-items-center rounded-xl bg-[#E7EEF7] text-[#123C74]">
                  <Icon name="download" />
                </div>
                <div>
                  <b>Fichier CSV</b>
                  <p className="text-sm text-[#687689]">Pour Excel ou Google Sheets</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  onExportText();
                  close();
                }}
                className="flex h-[72px] w-full items-center gap-4 rounded-2xl border border-[#DDE3EA] px-4 text-left"
              >
                <div className="grid size-11 place-items-center rounded-xl bg-[#DEF4E7] text-[#178653]">
                  <Icon name="share" />
                </div>
                <div>
                  <b>Résumé texte</b>
                  <p className="text-sm text-[#687689]">Pour WhatsApp ou SMS</p>
                </div>
              </button>
            </div>
          </>
        )}

        {sheet === "custom-start" && (
          <>
            <h2 className="text-2xl font-black">Position de départ</h2>
            <p className="mt-1 text-sm text-[#687689]">
              Collez un lien Google Maps ou des coordonnées (ex : 6.1375, 1.2123).
            </p>
            <div className="mt-4 flex items-center gap-2 rounded-2xl border-2 border-[#CBD5E1] px-3 py-2 focus-within:border-[#2D68AC]">
              <input
                value={customStartInput}
                onChange={(e) => setCustomStartInput(e.target.value)}
                placeholder="https://maps.google.com/?q=6.13,1.21"
                className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    const txt = await navigator.clipboard.readText();
                    if (txt) setCustomStartInput(txt);
                  } catch {
                    // Presse-papiers non autorisé
                  }
                }}
                className="flex h-10 shrink-0 items-center gap-1 rounded-xl bg-[#E7EEF7] px-3 text-sm font-bold text-[#123C74]"
              >
                <Icon name="copy" size={16} />
                Coller
              </button>
            </div>
            {customStartError && (
              <p className="mt-2 text-sm font-semibold text-[#B42431]">{customStartError}</p>
            )}
            <Button
              disabled={customStartBusy || !customStartInput.trim()}
              onClick={async () => {
                setCustomStartBusy(true);
                setCustomStartError(null);
                const err = await onSubmitCustomStart(customStartInput);
                setCustomStartBusy(false);
                if (err) setCustomStartError(err);
                else {
                  setCustomStartInput("");
                  close();
                }
              }}
              className="mt-5 w-full"
              icon="check"
            >
              {customStartBusy ? "Vérification…" : "Valider ce départ"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
