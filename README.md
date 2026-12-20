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
- `worker/`: Cloudflare Worker die de reminders verstuurt (zie "Reminders").
- `tests/`: tests (`npm test`).
- `dev-server.mjs`: klein lokaal servertje voor `public/`.
- `scripts/make-icons.mjs`: tekent de app-iconen (`npm run icons`).

De habits worden op het apparaat zelf bewaard (localStorage) en, na inloggen met Google, gesynchroniseerd via Firebase (zie hieronder).

## Synchroniseren tussen apparaten (Firebase)

De habits staan altijd op het apparaat zelf (localStorage), zodat de app offline werkt. Met een Firebase-project en inloggen met Google worden ze daarnaast in Firestore bewaard en gesynchroniseerd tussen telefoon, tablet en desktop. Per habit wint de nieuwste versie; een verwijderde habit komt niet terug van een ander apparaat. Zonder config (`firebaseConfig = null`) werkt de app alleen lokaal.

Eenmalig instellen (gratis Spark-abonnement). Menu-namen volgens de Firebase-documentatie van december 2026; de console verandert regelmatig, dus een knop kan net anders heten.

1. **Project aanmaken**
   - Ga naar console.firebase.google.com. Op het welkomstscherm ("Welcome to Firebase!") klik je onder **Get started** op de kaart **Get started by setting up a Firebase project**. De voorbeeld-apps rechts (trip planner, barista) en het demoproject heb je niet nodig.
   - Vul een projectnaam in, bijvoorbeeld `habit-tracker`. Het project-ID wordt automatisch gemaakt en kan later niet meer veranderen.
   - Accepteer zo nodig de voorwaarden en ga verder.
   - **Gemini in Firebase** en **Google Analytics** zijn optioneel: die mogen allebei uit.
   - Rond af met **Create project** en wacht tot het project klaar is.
2. **Web-app registreren en config kopiëren**
   - Klik op de projectoverzichtpagina op het **Web**-icoon (`</>`). Staat er al een app, klik dan eerst op **Add app**.
   - Vul een bijnaam in (bijvoorbeeld "Habit tracker") en klik op **Register app**. Firebase Hosting is niet nodig.
   - Kopieer uit het codevoorbeeld alleen het object `firebaseConfig = { ... }` naar `public/firebase-config.js`. Later vind je het terug onder **Project settings** (tandwiel) bij je web-app.
3. **Inloggen met Google aanzetten**
   - Linkermenu: **Security → Authentication** (vroeger: Build → Authentication). Klik op **Get started** als je Authentication voor het eerst opent.
   - Tab **Sign-in method** → **Google** → inschakelen, kies je e-mailadres als supportadres en klik op **Save**.
4. **Database maken**
   - Linkermenu: **Databases & Storage → Firestore** (vroeger: Build → Firestore Database) → **Create database**.
   - Vraagt de console om een editie, kies dan **Standard edition**.
   - Kies een Europese locatie, bijvoorbeeld `europe-west4` (Nederland) of `eur3`. Dit kan later niet meer veranderen.
   - Kies **Production mode** (niet Test mode: dan kan iedereen je data lezen) en klik op **Create**.
   - Open in Firestore de tab **Rules**. Daar staat een tekstvak met de huidige regels. Selecteer alles in dat tekstvak, verwijder het en plak deze regels ervoor in de plaats (dezelfde tekst staat in het bestand `firestore.rules` in deze repository):

     ```
     rules_version = '2';
     service cloud.firestore {
       match /databases/{database}/documents {
         match /users/{uid}/habits/{habitId} {
           allow read, write: if request.auth != null && request.auth.uid == uid;
         }
         match /users/{uid}/devices/{deviceId} {
           allow read, write: if request.auth != null && request.auth.uid == uid;
         }
         match /reminders/{reminderId} {
           allow read, delete: if request.auth != null && resource.data.uid == request.auth.uid;
           allow create: if request.auth != null && request.resource.data.uid == request.auth.uid;
           allow update: if request.auth != null && resource.data.uid == request.auth.uid
             && request.resource.data.uid == request.auth.uid;
         }
       }
     }
     ```

     Klik daarna op **Publish**. Deze regels betekenen: alleen wie is ingelogd mag gegevens lezen en schrijven (habits, reminders en de apparaten die meldingen krijgen), en alleen die van zichzelf.
5. **Netlify-adres toestaan**
   - **Security → Authentication** → tab **Settings** → **Authorized domains** → **Add domain**: vul het adres van de site in: `melvin-habit-tracker.netlify.app` (precies zo, zonder `https://`). `localhost` staat er al. Staat hier een verkeerd adres, dan opent het inlogvenster heel even en sluit het meteen weer.

De app logt in met een pop-upvenster (`signInWithPopup`). Dat is de aanbevolen manier voor apps die niet op Firebase Hosting staan, zoals deze op Netlify.

Daarna verschijnt in het overzicht de knop "Sign in with Google to sync". Log op elk apparaat in met hetzelfde Google-account. De habits die al op een apparaat stonden, gaan bij de eerste keer inloggen mee naar de cloud.

Opbouw: `public/sync.js` (inloggen en Firestore), `public/merge.js` (samenvoegen, getest met `npm test`). In Firestore: `users/{uid}/habits/{habitId}` met `updatedAt`, `deleted` en `data` (de habit als JSON).

## Reminders (push-notificaties)

Per habit stel je reminders in (onderaan de habitpagina, **+ Add reminder**): een eigen bericht, een tijd en een herhaling:

- **Daily**: elke dag;
- **Weekly**: op gekozen weekdagen (bijvoorbeeld ma en di);
- **Monthly**: op gekozen dagen van de maand (bijvoorbeeld de 10e, 20e en 30e; in kortere maanden valt de 29e/30e/31e op de laatste dag);
- **Every few weeks**: elke N weken op gekozen weekdagen, vanaf een startweek (bijvoorbeeld elke 4 weken op maandag).

Reminders zijn er alleen na inloggen met Google; ze staan in Firestore. Een **Cloudflare Worker** (`worker/`, gratis abonnement) kijkt elke minuut welke reminders aan de beurt zijn en stuurt ze als push-melding naar elk apparaat waarop je **Turn on notifications on this device** hebt gekozen. Tik je op de melding, dan opent de habit.

- Android (Chrome) en desktop (Chrome, Edge): werkt ook als de app dicht is.
- iPhone/iPad: alleen als de app op het beginscherm staat (iOS 16.4 of nieuwer); zet meldingen aan vanuit die app.

### Eenmalig instellen

1. **Firestore-regels bijwerken**: plak de regels uit stap 4 hierboven (of uit `firestore.rules`) opnieuw in Firestore → **Rules** en klik op **Publish**. Er zijn regels voor reminders en apparaten bijgekomen.
2. **Service-account-sleutel downloaden**: Firebase-console → **Project settings** (tandwiel) → tab **Service accounts** → **Generate new private key** → **Generate key**. Je krijgt een `.json`-bestand. **Dit is een geheime sleutel**: zet hem niet in deze map of in GitHub en deel hem met niemand. Hij gaat alleen als geheim naar Cloudflare.
3. **Cloudflare-account**: maak een account aan op dash.cloudflare.com en kies het gratis abonnement (Free).
4. **Worker installeren en inloggen** (in PowerShell, in de map van dit project):

   ```powershell
   cd worker
   npm install
   npx wrangler login
   ```

   `wrangler login` opent de browser: log in bij Cloudflare en klik op **Allow**.
5. **Setup draaien**, met het pad naar de sleutel uit stap 2:

   ```powershell
   node setup.mjs "C:\Users\<jij>\Downloads\<project>-firebase-adminsdk-xxxxx.json"
   ```

   Het script maakt een sleutelpaar voor pushberichten (VAPID), zet de Worker online, bewaart de service-account-sleutel en de geheime VAPID-sleutel als geheimen bij Cloudflare, en schrijft de publieke VAPID-sleutel in `public/push-config.js` en `worker/wrangler.toml`.
6. **De publieke sleutel live zetten**: commit `public/push-config.js` en `worker/wrangler.toml` en zet ze via `main` op Netlify. Daarna kun je het service-account-bestand uit je Downloads verwijderen.

Logboek van de Worker bekijken: `npx wrangler tail` in de map `worker`. Testen: maak een reminder voor over 2 minuten.

Opbouw: `public/schedule.js` (wanneer een reminder afgaat; gebruikt door app en Worker), `worker/src/index.js` (elke minuut), `worker/src/firestore.js` (Firestore via REST), `worker/src/webpush.js` (versleuteling en VAPID, getest met de testwaarden uit RFC 8291). In Firestore: `reminders/{id}` (met `uid`, `time`, `tz`, `repeat` en `nextAt`) en `users/{uid}/devices/{id}` (de push-abonnementen).

## Werkwijze (branches)

- **`development`**: hier wordt gewerkt. Pushen naar deze branch zet niets online.
- **`main`**: de productiebranch. Alleen wat naar `main` gaat, wordt op Netlify live gezet (elke productie-deploy kost 15 van de 300 gratis credits per maand).
- Live zetten: `development` samenvoegen in `main` en `main` pushen. Verzamel wijzigingen liever in één keer.
- Netlify: laat bij **Branch deploys** de instelling op "Deploy only the production branch" staan, zodat `development` niet wordt gebouwd.

## Op de tablet installeren

Een PWA kun je alleen echt installeren als hij via **https** draait. De app staat op Netlify, gekoppeld aan deze GitHub-repository: elke push naar `main` zet automatisch een nieuwe versie online. De instellingen staan in `netlify.toml` (publiceert `public/`, geen build-stap). Open de link in Chrome op de tablet en kies in het menu **App installeren** of **Toevoegen aan startscherm**.
