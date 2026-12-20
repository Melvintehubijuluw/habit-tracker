// Firestore over REST with a service account (Web Crypto only, no Google libraries).

import { b64urlEncode } from './webpush.js';

const enc = new TextEncoder();
const SCOPE = 'https://www.googleapis.com/auth/datastore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

let cachedToken = null; // { token, expires } — kept while Cloudflare reuses this isolate

function pemToBytes(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function accessToken(account, fetchImpl, now) {
  if (cachedToken && cachedToken.account === account.client_email && cachedToken.expires > now + 60_000) {
    return cachedToken.token;
  }
  const iat = Math.floor(now / 1000);
  const header = b64urlEncode(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({
    iss: account.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600,
  })));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToBytes(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${header}.${claims}`));
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${b64urlEncode(signature)}`,
    }),
  });
  if (!response.ok) throw new Error(`Google token: ${response.status} ${await response.text()}`);
  const json = await response.json();
  cachedToken = { account: account.client_email, token: json.access_token, expires: now + json.expires_in * 1000 };
  return cachedToken.token;
}

/* ---------- Values ---------- */

export function decodeValue(v) {
  if (!v || 'nullValue' in v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields);
  return null;
}

export function decodeFields(fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decodeValue(v)]));
}

/** A document as { id, path, updateTime, ...fields }. */
function decodeDoc(doc) {
  return { id: doc.name.split('/').pop(), path: doc.name, updateTime: doc.updateTime, ...decodeFields(doc.fields) };
}

/* ---------- Client ---------- */

export function firestore(account, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  const root = `https://firestore.googleapis.com/v1/projects/${account.project_id}/databases/(default)/documents`;

  async function call(url, init = {}) {
    const token = await accessToken(account, fetchImpl, now());
    const response = await fetchImpl(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
    });
    return response;
  }

  return {
    /** Reminders whose nextAt has come, oldest first. */
    async dueReminders(at, limit) {
      const response = await call(`${root}:runQuery`, {
        method: 'POST',
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'reminders' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'nextAt' },
                op: 'LESS_THAN_OR_EQUAL',
                value: { timestampValue: new Date(at).toISOString() },
              },
            },
            orderBy: [{ field: { fieldPath: 'nextAt' }, direction: 'ASCENDING' }],
            limit,
          },
        }),
      });
      if (!response.ok) throw new Error(`Firestore query: ${response.status} ${await response.text()}`);
      const rows = await response.json();
      return rows.filter((row) => row.document).map((row) => decodeDoc(row.document));
    },

    /** The devices (push subscriptions) of one user. */
    async devices(uid) {
      const response = await call(`${root}/users/${encodeURIComponent(uid)}/devices?pageSize=50`);
      if (!response.ok) throw new Error(`Firestore devices: ${response.status} ${await response.text()}`);
      const json = await response.json();
      return (json.documents ?? []).map(decodeDoc);
    },

    async deleteDoc(path) {
      await call(`https://firestore.googleapis.com/v1/${path}`, { method: 'DELETE' });
    },

    /**
     * Moves a reminder on to its next time. Only if nobody changed it in the meantime (updateTime), so an edit made
     * in the app while we were sending is not overwritten. Returns false if it was changed.
     */
    async advance(reminder, nextAt, sentAt) {
      const params = new URLSearchParams();
      params.append('updateMask.fieldPaths', 'nextAt');
      params.append('updateMask.fieldPaths', 'lastSentAt');
      params.append('currentDocument.updateTime', reminder.updateTime);
      const fields = {
        nextAt: nextAt ? { timestampValue: nextAt.toISOString() } : { nullValue: null },
        lastSentAt: sentAt ? { timestampValue: new Date(sentAt).toISOString() } : { nullValue: null },
      };
      const response = await call(`https://firestore.googleapis.com/v1/${reminder.path}?${params}`, {
        method: 'PATCH',
        body: JSON.stringify({ fields }),
      });
      if (response.status === 400 || response.status === 409 || response.status === 412) return false;
      if (!response.ok) throw new Error(`Firestore update: ${response.status} ${await response.text()}`);
      return true;
    },
  };
}

/** For tests. */
export function resetTokenCache() {
  cachedToken = null;
}
