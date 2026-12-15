# Planif Way

Application web mobile PWA (Next.js App Router en export statique + Cloudflare Pages Functions).

## Structure du projet

- `src/app/layout.tsx` & `src/app/page.tsx` — Shell Next.js et métadonnées PWA
- `src/app/globals.css` — Styles globaux Tailwind CSS v4 et thème sombre
- `src/components/PlanifWayApp.tsx` — Interface mobile complète et machine d’états terrain
- `src/components/Sheets.tsx` & `src/components/ui.tsx` — Composants réutilisables et bottom sheets
- `src/lib/parser.ts` — Parseur multi-formats (liens Google Maps longs, courts, WhatsApp, coordonnées)
- `src/lib/geo.ts` — Formule de Haversine et tri « plus proche voisin »
- `src/lib/storage.ts` — Persistance locale IndexedDB (`tours`, `settings`)
- `src/lib/navigation.ts` & `src/lib/export.ts` — Liens Google Maps/Waze/`tel:`/`wa.me` et export CSV/texte
- `functions/api/resolve-link.ts` — Cloudflare Pages Function anti-SSRF pour résoudre les liens courts
- `public/manifest.webmanifest`, `public/sw.js`, `public/_headers` — Configuration PWA, offline et CSP
- `tests/core.test.ts` — Tests unitaires Vitest

## Commandes

- `npm run dev` — Serveur Next.js local (`http://localhost:3000`)
- `npm test` — Tests unitaires Vitest
- `npm run typecheck` — Vérification TypeScript (`tsc --noEmit`)
- `npm run build` — Export statique dans `out/`
- `npm run pages:dev` — Test local complet Cloudflare Pages (front statique + `/api/resolve-link`)
