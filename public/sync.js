// Synchronises habits between devices through Firebase (Google sign-in + Firestore).
// The app keeps working from localStorage; this layer only adds the cloud copy.
// Firestore keeps its own offline cache, so changes made offline are sent once the device is online.
//
// Firestore: users/{uid}/habits/{habitId} = { updatedAt, deleted, data }  (data = the habit as JSON,
// because Firestore cannot store arrays inside arrays).

//
// Reminders (only when signed in; the Cloudflare Worker in worker/ sends them):
//   reminders/{id}            = { uid, habitId, habitName, message, time, tz, repeat, nextAt, updatedAt }
//   users/{uid}/devices/{id}  = { endpoint, p256dh, auth, label, updatedAt }   one per browser that allows notifications

import { firebaseConfig } from './firebase-config.js';
import { planMerge } from './merge.js';
import { vapidPublicKey } from './push-config.js';
import { nextOccurrence } from './schedule.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const DEVICE_KEY = 'habit-tracker:device';

// { getLocal(), applyRemote({ upserts, deletes }), onChange(), onReminders() }
let hooks = null;
let fb = null; // loaded Firebase modules and instances
let user = null;
let unsubscribe = null;
let unsubscribeReminders = null;
let reminders = [];
let remindersLoaded = false;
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
    if (user) {
      startListening();
      refreshDevice();
    } else {
      setStatus('signed-out');
    }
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

  const { collection, onSnapshot, query, where } = fb.fsMod;
  unsubscribeReminders = onSnapshot(
    query(collection(fb.db, 'reminders'), where('uid', '==', user.uid)),
    (snapshot) => {
      reminders = snapshot.docs.map((d) => {
        const data = d.data();
        return { ...data, id: d.id, nextAt: data.nextAt?.toDate?.() ?? null };
      });
      remindersLoaded = true;
      hooks.onReminders?.();
    },
    (err) => setStatus('error', friendlyError(err)),
  );
}

function stopListening() {
  unsubscribe?.();
  unsubscribe = null;
  unsubscribeReminders?.();
  unsubscribeReminders = null;
  reminders = [];
  remindersLoaded = false;
  hooks?.onReminders?.();
}

/* ---------- Reminders ---------- */

export function remindersFor(habitId) {
  return reminders
    .filter((r) => r.habitId === habitId)
    .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

export function reminderById(id) {
  return reminders.find((r) => r.id === id) ?? null;
}

export function remindersReady() {
  return Boolean(user) && remindersLoaded;
}

/** Saves a reminder (new or changed) and plans its next time. Returns the saved reminder. */
export function saveReminder(reminder) {
  if (!fb || !user) throw new Error('Sign in first.');
  const { doc, setDoc, serverTimestamp } = fb.fsMod;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const data = {
    uid: user.uid,
    habitId: reminder.habitId,
    habitName: reminder.habitName ?? '',
    message: reminder.message ?? '',
    time: reminder.time,
    tz,
    repeat: reminder.repeat,
    createdAt: reminder.createdAt ?? new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };
  data.nextAt = nextOccurrence(data) ?? null;
  // Not awaited: offline, Firestore queues the write. The listener shows it right away.
  setDoc(doc(fb.db, 'reminders', reminder.id), data).catch((err) => setStatus('error', friendlyError(err)));
  return { ...data, id: reminder.id };
}

export function deleteReminder(id) {
  if (!fb || !user) return;
  fb.fsMod.deleteDoc(fb.fsMod.doc(fb.db, 'reminders', id)).catch((err) => setStatus('error', friendlyError(err)));
}

export function deleteRemindersFor(habitId) {
  for (const r of remindersFor(habitId)) deleteReminder(r.id);
}

/** Keeps the habit's name in its reminders up to date (it is the notification title). */
export function renameReminders(habitId, habitName) {
  if (!fb || !user) return;
  for (const r of remindersFor(habitId)) {
    if (r.habitName === habitName) continue;
    fb.fsMod.updateDoc(fb.fsMod.doc(fb.db, 'reminders', r.id), { habitName }).catch(() => {});
  }
}

/* ---------- Push notifications on this device ---------- */

function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '');
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'iPhone/iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac/.test(ua)) return 'Mac';
  return 'Browser';
}

function isIos() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
}

/**
 * Whether this device gets notifications:
 * off (not set up) | unsupported | install (iPhone: add to Home Screen first) | denied | ask | on
 */
export function pushState() {
  if (!vapidPublicKey) return 'off';
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  if (!supported) return isIos() && !isStandalone() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted' && localStorage.getItem(`${DEVICE_KEY}:on`) === '1') return 'on';
  return 'ask';
}

function keyBytes(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function storeSubscription(subscription) {
  const json = subscription.toJSON();
  const { doc, setDoc, serverTimestamp } = fb.fsMod;
  await setDoc(doc(fb.db, 'users', user.uid, 'devices', deviceId()), {
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    label: deviceLabel(),
    updatedAt: serverTimestamp(),
  });
}

/** Asks permission and registers this device for notifications. Must be called from a tap. */
export async function enablePush() {
  if (!fb || !user || !vapidPublicKey) return pushState();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    hooks?.onReminders?.();
    return pushState();
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    const wanted = keyBytes(vapidPublicKey);
    const current = subscription ? new Uint8Array(subscription.options.applicationServerKey ?? []) : null;
    const sameKey = current?.length === wanted.length && current.every((b, i) => b === wanted[i]);
    if (subscription && !sameKey) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
    await storeSubscription(subscription);
    localStorage.setItem(`${DEVICE_KEY}:on`, '1');
  } catch (err) {
    setStatus('error', `Could not turn on notifications: ${err.message}`);
  }
  hooks?.onReminders?.();
  return pushState();
}

/** After signing in: keep this device's subscription up to date (browsers renew it now and then). */
async function refreshDevice() {
  if (pushState() !== 'on') return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) await storeSubscription(subscription);
    else localStorage.removeItem(`${DEVICE_KEY}:on`);
  } catch {
    // Try again next time.
  }
  hooks?.onReminders?.();
}

/** Before signing out: this device should no longer get this account's notifications. */
async function forgetDevice() {
  if (!fb || !user) return;
  localStorage.removeItem(`${DEVICE_KEY}:on`);
  try {
    await fb.fsMod.deleteDoc(fb.fsMod.doc(fb.db, 'users', user.uid, 'devices', deviceId()));
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  } catch {
    // Offline: the Worker removes the subscription once the push service reports it gone.
  }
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
  await forgetDevice();
  await fb.authMod.signOut(fb.auth);
}

function friendlyError(err) {
  const code = err?.code ?? '';
  if (code === 'auth/unauthorized-domain') return 'This web address is not allowed in Firebase yet (Authentication → Settings → Authorized domains).';
  if (code === 'permission-denied') return 'Firestore refused access. Check the security rules.';
  if (code === 'auth/network-request-failed') return 'No connection to Google. Try again when you are online.';
  return err?.message || 'Something went wrong while syncing.';
}
