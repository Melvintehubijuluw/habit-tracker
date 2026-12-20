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
       }
     }
     ```

     Klik daarna op **Publish**. Deze regels betekenen: alleen wie is ingelogd mag habits lezen en schrijven, en alleen die van zichzelf.
5. **Netlify-adres toestaan**
   - **Security → Authentication** → tab **Settings** → **Authorized domains** → **Add domain**: vul je Netlify-adres in (bijvoorbeeld `melvin-habits.netlify.app`). `localhost` staat er al.

De app logt in met een pop-upvenster (`signInWithPopup`). Dat is de aanbevolen manier voor apps die niet op Firebase Hosting staan, zoals deze op Netlify.

Daarna verschijnt in het overzicht de knop "Sign in with Google to sync". Log op elk apparaat in met hetzelfde Google-account. De habits die al op een apparaat stonden, gaan bij de eerste keer inloggen mee naar de cloud.

Opbouw: `public/sync.js` (inloggen en Firestore), `public/merge.js` (samenvoegen, getest met `npm test`). In Firestore: `users/{uid}/habits/{habitId}` met `updatedAt`, `deleted` en `data` (de habit als JSON).

## Werkwijze (branches)

- **`development`**: hier wordt gewerkt. Pushen naar deze branch zet niets online.
- **`main`**: de productiebranch. Alleen wat naar `main` gaat, wordt op Netlify live gezet (elke productie-deploy kost 15 van de 300 gratis credits per maand).
- Live zetten: `development` samenvoegen in `main` en `main` pushen. Verzamel wijzigingen liever in één keer.
- Netlify: laat bij **Branch deploys** de instelling op "Deploy only the production branch" staan, zodat `development` niet wordt gebouwd.

## Op de tablet installeren

Een PWA kun je alleen echt installeren als hij via **https** draait. De app staat op Netlify, gekoppeld aan deze GitHub-repository: elke push naar `main` zet automatisch een nieuwe versie online. De instellingen staan in `netlify.toml` (publiceert `public/`, geen build-stap). Open de link in Chrome op de tablet en kies in het menu **App installeren** of **Toevoegen aan startscherm**.
