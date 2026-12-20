import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { runReminders } from '../worker/src/index.js';
import { resetTokenCache } from '../worker/src/firestore.js';
import { b64urlEncode, generateVapidKeys } from '../worker/src/webpush.js';

const PROJECT = 'demo-project';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;

async function serviceAccount() {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  return {
    project_id: PROJECT,
    client_email: 'worker@demo-project.iam.gserviceaccount.com',
    private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`,
  };
}

async function subscriptionKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return {
    p256dh: b64urlEncode(await crypto.subtle.exportKey('raw', pair.publicKey)),
    auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
  };
}

const str = (v) => ({ stringValue: v });

function reminderDoc(id, nextAt, extra = {}) {
  return {
    name: `${ROOT}/reminders/${id}`,
    updateTime: '2026-12-20T10:00:00.000000Z',
    fields: {
      uid: str('user-1'),
      habitId: str('h1'),
      habitName: str('Drink water'),
      message: str('Time for a glass of water!'),
      time: str('08:00'),
      tz: str('Europe/Amsterdam'),
      repeat: { mapValue: { fields: { freq: str('weekly'), days: { arrayValue: { values: [{ integerValue: '1' }, { integerValue: '2' }] } } } } },
      nextAt: { timestampValue: nextAt },
      ...extra,
    },
  };
}

async function setup(reminders) {
  const account = await serviceAccount();
  const vapid = await generateVapidKeys();
  const phone = await subscriptionKeys();
  const tablet = await subscriptionKeys();
  const calls = [];

  async function fetchImpl(url, init = {}) {
    const u = String(url);
    calls.push({ url: u, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    if (u === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'token-1', expires_in: 3600 });
    if (u.endsWith(':runQuery')) return Response.json([...reminders.map((document) => ({ document })), { readTime: 'x' }]);
    if (u.includes('/users/user-1/devices?')) {
      return Response.json({
        documents: [
          { name: `${ROOT}/users/user-1/devices/phone`, fields: { endpoint: str('https://push.example/phone'), p256dh: str(phone.p256dh), auth: str(phone.auth) } },
          { name: `${ROOT}/users/user-1/devices/old`, fields: { endpoint: str('https://push.example/gone'), p256dh: str(tablet.p256dh), auth: str(tablet.auth) } },
        ],
      });
    }
    if (u === 'https://push.example/phone') return new Response(null, { status: 201 });
    if (u === 'https://push.example/gone') return new Response(null, { status: 410 });
    if (init.method === 'PATCH' || init.method === 'DELETE') return Response.json({});
    return new Response('unexpected', { status: 500 });
  }

  const env = {
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify(account),
    VAPID_PRIVATE_JWK: JSON.stringify(vapid.privateJwk),
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_SUBJECT: 'https://habits.example',
  };
  return { env, calls, fetchImpl };
}

const quiet = { warn() {}, log() {}, error() {} };

beforeEach(() => resetTokenCache());

test('a due reminder goes to every device and moves on to its next time', async () => {
  // Mon 21 Dec 2026, 08:00 Amsterdam = 07:00 UTC
  const now = Date.parse('2026-12-21T07:00:00Z');
  const { env, calls, fetchImpl } = await setup([reminderDoc('r1', '2026-12-21T07:00:00Z')]);

  const result = await runReminders(env, { now, fetchImpl, log: quiet });
  assert.deepEqual(result, { sent: 1, skipped: 0 });

  const push = calls.find((c) => c.url === 'https://push.example/phone');
  assert.equal(push.method, 'POST');
  assert.equal(push.headers['Content-Encoding'], 'aes128gcm');
  assert.match(push.headers.Authorization, /^vapid t=.+, k=/);
  assert.ok(push.body.length > 86 + 16);

  // The subscription that no longer exists is removed.
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/users/user-1/devices/old')));

  // Next: Tue 22 Dec 08:00, only if nobody changed the reminder meanwhile.
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.match(patch.url, /reminders\/r1\?/);
  assert.match(patch.url, /currentDocument.updateTime=2026-12-20T10%3A00%3A00.000000Z/);
  const fields = JSON.parse(patch.body).fields;
  assert.equal(fields.nextAt.timestampValue, '2026-12-22T07:00:00.000Z');
  assert.equal(fields.lastSentAt.timestampValue, '2026-12-21T07:00:00.000Z');

  // Asked Google for a token once, as the service account.
  assert.equal(calls.filter((c) => c.url.includes('oauth2')).length, 1);
  assert.equal(calls.find((c) => c.url.endsWith(':runQuery')).headers.Authorization, 'Bearer token-1');
});

test('a reminder that is hours late is not sent, only planned again', async () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const { env, calls, fetchImpl } = await setup([reminderDoc('r1', '2026-12-21T07:00:00Z')]);
  const result = await runReminders(env, { now, fetchImpl, log: quiet });
  assert.deepEqual(result, { sent: 0, skipped: 1 });
  assert.ok(!calls.some((c) => c.url.startsWith('https://push.example')));
  const fields = JSON.parse(calls.find((c) => c.method === 'PATCH').body).fields;
  assert.equal(fields.nextAt.timestampValue, '2026-12-22T07:00:00.000Z');
  assert.deepEqual(fields.lastSentAt, { nullValue: null });
});

test('nothing due: one query and nothing else', async () => {
  const { env, calls, fetchImpl } = await setup([]);
  const result = await runReminders(env, { now: Date.parse('2026-12-21T07:00:00Z'), fetchImpl, log: quiet });
  assert.deepEqual(result, { sent: 0, skipped: 0 });
  assert.deepEqual(calls.map((c) => c.url.split('/').pop()), ['token', 'documents:runQuery']);
});

test('not set up yet: does nothing', async () => {
  const result = await runReminders({}, { fetchImpl: () => assert.fail('no requests'), log: quiet });
  assert.deepEqual(result, { sent: 0, skipped: 0 });
});
