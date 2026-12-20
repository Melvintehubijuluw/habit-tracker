// Synchronises habits between devices through Firebase (Google sign-in + Firestore).
// The app keeps working from localStorage; this layer only adds the cloud copy.
// Firestore keeps its own offline cache, so changes made offline are sent once the device is online.
//
// Firestore: users/{uid}/habits/{habitId} = { updatedAt, deleted, data }  (data = the habit as JSON,
// because Firestore cannot store arrays inside arrays).

import { firebaseConfig } from './firebase-config.js';
import { planMerge } from './merge.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';

let hooks = null; // { getLocal(), applyRemote({ upserts, deletes }), onChange() }
let fb = null; // loaded Firebase modules and instances
let user = null;
let unsubscribe = null;
let status = 'off'; // off | loading | unavailable | signed-out | connecting | synced | pending | offline | error
let errorMessage = '';

export function syncState() {
  return {
    status,
    errorMessage,
    user: user ? { name: user.displayName || user.email || 'Google account', email: user.email } : null,
  };
}

function setStatus(next, message = '') {
  status = next;
  errorMessage = message;
  hooks?.onChange();
}

export async function initSync(appHooks) {
  hooks = appHooks;
  if (!firebaseConfig?.apiKey) {
    setStatus('off');
    return;
  }
  setStatus('loading');

  let appMod;
  let authMod;
  let fsMod;
  try {
    [appMod, authMod, fsMod] = await Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-auth.js`),
      import(`${SDK}/firebase-firestore.js`),
    ]);
  } catch {
    // Offline and the Firebase files are not cached yet.
    setStatus('unavailable');
    return;
  }

  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  const db = fsMod.initializeFirestore(app, {
    localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
  });
  fb = { auth, db, authMod, fsMod };

  authMod.getRedirectResult(auth).catch((err) => setStatus('error', friendlyError(err)));
  authMod.onAuthStateChanged(auth, (signedIn) => {
    user = signedIn;
    stopListening();
    if (user) startListening();
    else setStatus('signed-out');
  });

  window.addEventListener('online', refreshStatus);
  window.addEventListener('offline', refreshStatus);
}

let lastMeta = { fromCache: true, hasPendingWrites: false };

function refreshStatus() {
  if (!user) return;
  if (!navigator.onLine) setStatus('offline');
  else if (lastMeta.hasPendingWrites) setStatus('pending');
  else if (lastMeta.fromCache) setStatus('connecting');
  else setStatus('synced');
}

function habitsCollection() {
  return fb.fsMod.collection(fb.db, 'users', user.uid, 'habits');
}

function startListening() {
  setStatus(navigator.onLine ? 'connecting' : 'offline');
  unsubscribe = fb.fsMod.onSnapshot(
    habitsCollection(),
    { includeMetadataChanges: true },
    (snapshot) => {
      const remote = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      const plan = planMerge(hooks.getLocal(), remote);
      if (plan.upserts.length || plan.deletes.length) hooks.applyRemote(plan);
      for (const record of plan.pushes) write(record);
      lastMeta = snapshot.metadata;
      refreshStatus();
    },
    (err) => setStatus('error', friendlyError(err)),
  );
}

function stopListening() {
  unsubscribe?.();
  unsubscribe = null;
}

function write(record) {
  if (!fb || !user) return;
  const ref = fb.fsMod.doc(habitsCollection(), record.id);
  const data = record.deleted
    ? { updatedAt: record.updatedAt, deleted: true, data: null }
    : { updatedAt: record.updatedAt, deleted: false, data: JSON.stringify(record.habit) };
  // Not awaited: offline, Firestore queues the write and sends it later.
  fb.fsMod.setDoc(ref, data).catch((err) => setStatus('error', friendlyError(err)));
}

export function pushHabit(habit) {
  write({ id: habit.id, updatedAt: habit.updatedAt, habit });
}

export function pushDeletion(id, updatedAt) {
  write({ id, updatedAt, deleted: true });
}

export async function signIn() {
  if (!fb) return;
  const { auth, authMod } = fb;
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await authMod.signInWithPopup(auth, provider);
  } catch (err) {
    if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-environment') {
      await authMod.signInWithRedirect(auth, provider);
    } else if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') {
      setStatus('error', friendlyError(err));
    }
  }
}

export async function signOut() {
  if (!fb) return;
  await fb.authMod.signOut(fb.auth);
}

function friendlyError(err) {
  const code = err?.code ?? '';
  if (code === 'auth/unauthorized-domain') return 'This web address is not allowed in Firebase yet (Authentication → Settings → Authorized domains).';
  if (code === 'permission-denied') return 'Firestore refused access. Check the security rules.';
  if (code === 'auth/network-request-failed') return 'No connection to Google. Try again when you are online.';
  return err?.message || 'Something went wrong while syncing.';
}
