# Habit tracker

PWA naar een habit-boek (Level 1–3 en Level 4 "Freeway"). Statisch: de app staat in `public/`, zonder build-stap. Lokaal draaien: `npm start` (http://localhost:5173). Alle tekst naar de gebruiker is in het Nederlands; de app zelf is Engels, zoals het boek.

## Synchronisatie

- localStorage blijft de bron waar de app uit leest; `public/sync.js` voegt Firebase (Google-login + Firestore) toe als `public/firebase-config.js` is ingevuld.
- Elke wijziging aan een habit loopt via `saveHabit()` / `deleteHabit()` in `app.js`, zodat hij ook naar Firestore gaat. Zet `updatedAt` niet op een andere manier.
- Samenvoegen staat in `public/merge.js`. Draai `npm test` na wijzigingen daaraan.

## Reminders

- Reminders staan alleen in Firestore (`reminders/{id}`, met `uid`), niet in localStorage; ze werken dus alleen na inloggen. Opslaan via `saveReminder()` in `sync.js`, dat ook `nextAt` berekent.
- `public/schedule.js` wordt gedeeld door de app en de Cloudflare Worker (`worker/`). Draai `npm test` na wijzigingen aan `schedule.js` of `worker/src/`.
- De Worker zet de gebruiker zelf online (`worker/setup.mjs`). Geheimen (service-account-sleutel, privé VAPID-sleutel) staan alleen als Cloudflare-secrets, nooit in de repository.
- Houd de regels in `firestore.rules` en in stap 4 van de README gelijk.

## Branches en deploy

- Werk altijd op de branch **`development`** en push daarheen.
- **`main`** is productie: elke push naar `main` zet de site op Netlify live en kost 15 van de 300 gratis credits per maand.
- Merge naar `main` en push `main` alleen als de gebruiker daar zelf om vraagt.
