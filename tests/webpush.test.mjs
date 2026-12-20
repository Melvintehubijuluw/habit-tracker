import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64urlDecode, b64urlEncode, encryptPayload, generateVapidKeys, vapidAuthorization } from '../worker/src/webpush.js';

// RFC 8291, Appendix A
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

test('payload encryption matches the RFC 8291 test vector', async () => {
  const out = await encryptPayload(RFC.plaintext, { p256dh: RFC.uaPublic, auth: RFC.auth }, {
    salt: b64urlDecode(RFC.salt),
    asPrivate: b64urlDecode(RFC.asPrivate),
    asPublic: b64urlDecode(RFC.asPublic),
  });
  const expected = new Uint8Array([...b64urlDecode(RFC.header), ...b64urlDecode(RFC.ciphertext)]);
  assert.equal(b64urlEncode(out), b64urlEncode(expected));
});

test('base64url round trip', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(37));
  assert.deepEqual(b64urlDecode(b64urlEncode(bytes)), bytes);
});

test('VAPID header: a JWT for the push service, signed with our key', async () => {
  const vapid = { ...(await generateVapidKeys()), subject: 'https://example.app' };
  const now = Date.UTC(2026, 11, 20, 12);
  const value = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', vapid, now);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(value);
  assert.ok(m, value);
  assert.equal(m[4], vapid.publicKey);
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(m[2])));
  assert.deepEqual(claims, { aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'https://example.app' });

  const key = await crypto.subtle.importKey('raw', b64urlDecode(vapid.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64urlDecode(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
  assert.ok(valid);
});
