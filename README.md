# Habit tracker

Eigen habit tracker als web-app (PWA), naar de pagina's "Level 1" t/m "Level 3" uit het habit-boek. Werkt op telefoon en tablet, ook zonder internet.

## Levels

- Elk level duurt 3 dagen. Een dag telt als gevolgd als alle vakjes van die dag zijn afgevinkt (Level 1: 1 vakje, Level 2: 2, Level 3: 3).
- Zijn de 3 dagen van een level gevolgd, dan schuift de habit automatisch door: het volgende level gaat open en de habit opent voortaan op dat level. Na Level 3 staat de habit op "Finished".
- Habit, trigger en stappen worden overgenomen van het vorige level, tot je ze daar aanpast.
- Eerdere levels blijven via de tabs bovenaan te bekijken en in te vullen.

### Level 4: Freeway

- Na Level 3 gaat de habit automatisch naar Level 4. De eerste set up/refine-sectie wordt ingevuld met de habit, trigger en stappen uit Level 1–3.
- **Set up/refine:** habit, trigger(s) en 1 tot 4 stappen (het boek raadt maximaal 4 aan). "Refine habit" maakt een nieuwe versie, als kopie van de huidige. Eerdere versies staan in een tabel ("Previous set ups").
- **Track:** elke dag één vak, verdeeld in evenveel delen als er stappen zijn. Met de 7 dagknoppen eronder kun je ook een eerdere dag afvinken.
- **Reflect:** één pagina heeft 4 blokken, zoals in het boek. "New reflection page" begint een nieuwe pagina. Eerdere pagina's staan in een tabel ("Previous pages").
- De datum van een sectie of pagina vult zich vanzelf in zodra er iets in staat.

## Starten

```powershell
npm start
```

Open daarna http://localhost:5173/. Geen dependencies nodig, alleen Node.

## Opbouw

- `public/`: de app zelf (`index.html`, `styles.css`, `app.js`, manifest, service worker, iconen).
- `dev-server.mjs`: klein lokaal servertje voor `public/`.
- `scripts/make-icons.mjs`: tekent de app-iconen (`npm run icons`).

De habits worden op het apparaat zelf bewaard (localStorage). Telefoon en tablet hebben dus elk hun eigen lijst.

## Werkwijze (branches)

- **`development`**: hier wordt gewerkt. Pushen naar deze branch zet niets online.
- **`main`**: de productiebranch. Alleen wat naar `main` gaat, wordt op Netlify live gezet (elke productie-deploy kost 15 van de 300 gratis credits per maand).
- Live zetten: `development` samenvoegen in `main` en `main` pushen. Verzamel wijzigingen liever in één keer.
- Netlify: laat bij **Branch deploys** de instelling op "Deploy only the production branch" staan, zodat `development` niet wordt gebouwd.

## Op de tablet installeren

Een PWA kun je alleen echt installeren als hij via **https** draait. De app staat op Netlify, gekoppeld aan deze GitHub-repository: elke push naar `main` zet automatisch een nieuwe versie online. De instellingen staan in `netlify.toml` (publiceert `public/`, geen build-stap). Open de link in Chrome op de tablet en kies in het menu **App installeren** of **Toevoegen aan startscherm**.
