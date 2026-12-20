// Cloudflare Worker: every minute, sends the reminders whose time has come as push notifications.
//
// Firestore (written by the app):
//   reminders/{id}               = { uid, habitId, habitName, message, time, tz, repeat, nextAt, ... }
//   users/{uid}/devices/{id}     = { endpoint, p256dh, auth, ... }   one per phone/tablet/browser
//
// Secrets (wrangler secret put): FIREBASE_SERVICE_ACCOUNT (the JSON key), VAPID_PRIVATE_JWK (JSON)
// Vars (wrangler.toml): VAPID_PUBLIC_KEY, VAPID_SUBJECT

import { nextOccurrence } from '../../public/schedule.js';
import { firestore } from './firestore.js';
import { sendPush } from './webpush.js';

// The free plan allows 50 outgoing requests per run; what does not fit goes out a minute later.
const PER_RUN = 8;
// A reminder that is more than this late (the Worker was down) is skipped and planned again.
const STALE_MS = 30 * 60 * 1000;

export async function runReminders(env, { now = Date.now(), fetchImpl = fetch, log = console } = {}) {
  if (!env.FIREBASE_SERVICE_ACCOUNT || !env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY) {
    log.warn('Not set up yet: FIREBASE_SERVICE_ACCOUNT, VAPID_PRIVATE_JWK or VAPID_PUBLIC_KEY is missing.');
    return { sent: 0, skipped: 0 };
  }
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const vapid = {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateJwk: JSON.parse(env.VAPID_PRIVATE_JWK),
    subject: env.VAPID_SUBJECT || 'https://example.com',
  };
  const db = firestore(account, { fetchImpl, now: () => now });

  const due = await db.dueReminders(now, PER_RUN);
  const devicesByUser = new Map();
  let sent = 0;
  let skipped = 0;

  for (const reminder of due) {
    const late = now - (reminder.nextAt?.getTime() ?? now);
    if (late <= STALE_MS && reminder.uid) {
      if (!devicesByUser.has(reminder.uid)) devicesByUser.set(reminder.uid, await db.devices(reminder.uid));
      const payload = {
        title: reminder.habitName || 'Habit tracker',
        body: reminder.message || `Time for your habit${reminder.habitName ? `: ${reminder.habitName}` : ''}`,
        url: reminder.habitId ? `./#/habit/${reminder.habitId}` : './',
        tag: `reminder-${reminder.id}`,
      };
      for (const device of devicesByUser.get(reminder.uid)) {
        if (!device.endpoint || !device.p256dh || !device.auth) continue;
        try {
          const result = await sendPush({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, vapid, { fetchImpl });
          if (result.ok) sent += 1;
          else if (result.gone) await db.deleteDoc(device.path); // uninstalled or notifications turned off
          else log.warn(`Push to ${new URL(device.endpoint).host} failed: ${result.status}`);
        } catch (err) {
          log.warn(`Push failed: ${err.message}`);
        }
      }
    } else {
      skipped += 1;
    }
    const next = nextOccurrence(reminder, now);
    await db.advance(reminder, next, late <= STALE_MS ? now : null);
  }
  return { sent, skipped };
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runReminders(env, { now: controller.scheduledTime }).then(
      (r) => { if (r.sent || r.skipped) console.log(`Reminders: ${r.sent} sent, ${r.skipped} skipped`); },
      (err) => console.error(err.stack || err.message),
    ));
  },
};
