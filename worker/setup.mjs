// One-time setup of the reminder Worker. Run from the worker folder, after `npm install` and `npx wrangler login`:
//
//   node setup.mjs <path to the Firebase service account key (.json)>
//
// What it does:
//   1. Makes a VAPID key pair (the first time, or with --new-keys).
//   2. Deploys the Worker to your Cloudflare account.
//   3. Stores the service account key and the private VAPID key as Worker secrets (never in this repository).
//   4. Writes the public VAPID key into public/push-config.js and wrangler.toml.

import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { generateVapidKeys } from './src/webpush.js';

const here = (p) => new URL(p, import.meta.url);
const args = process.argv.slice(2);
const newKeys = args.includes('--new-keys');
const keyPath = args.find((a) => !a.startsWith('--'));

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function wrangler(wranglerArgs, input) {
  const result = spawnSync('npx', ['wrangler', ...wranglerArgs], {
    cwd: here('.'),
    shell: true,
    input,
    stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'],
  });
  if (result.status !== 0) fail(`wrangler ${wranglerArgs[0]} failed (see above).`);
}

// 1. Service account key
if (!keyPath) fail('Give the path to the service account key, e.g.: node setup.mjs C:\\Users\\you\\Downloads\\habit-tracker-firebase-adminsdk.json');
let account;
try {
  account = JSON.parse(readFileSync(keyPath, 'utf8'));
} catch (err) {
  fail(`Could not read ${keyPath}: ${err.message}`);
}
if (account.type !== 'service_account' || !account.private_key || !account.client_email || !account.project_id) {
  fail('This file is not a Firebase service account key (Project settings → Service accounts → Generate new private key).');
}
const firebaseConfig = readFileSync(here('../public/firebase-config.js'), 'utf8');
const configProject = /projectId:\s*['"]([^'"]+)/.exec(firebaseConfig)?.[1];
if (configProject && configProject !== account.project_id) {
  fail(`The key is for project "${account.project_id}", but the app uses "${configProject}".`);
}

// 2. VAPID keys
const pushConfigPath = here('../public/push-config.js');
const wranglerPath = here('./wrangler.toml');
const pushConfig = readFileSync(pushConfigPath, 'utf8');
const existing = /vapidPublicKey\s*=\s*'([^']+)'/.exec(pushConfig)?.[1];
let vapid = null;
if (existing && !newKeys) {
  console.log('• Using the VAPID key that is already set up (add --new-keys for a new pair).');
} else {
  vapid = await generateVapidKeys();
  console.log('• Made a new VAPID key pair.');
  const toml = readFileSync(wranglerPath, 'utf8').replace(/VAPID_PUBLIC_KEY = ".*"/, `VAPID_PUBLIC_KEY = "${vapid.publicKey}"`);
  writeFileSync(wranglerPath, toml);
}

// 3. Deploy, then the secrets (a secret needs the Worker to exist)
console.log('• Deploying the Worker…');
wrangler(['deploy']);
console.log('• Storing the service account key as a secret…');
wrangler(['secret', 'put', 'FIREBASE_SERVICE_ACCOUNT'], JSON.stringify(account));
if (vapid) {
  console.log('• Storing the private VAPID key as a secret…');
  wrangler(['secret', 'put', 'VAPID_PRIVATE_JWK'], JSON.stringify(vapid.privateJwk));
  // 4. Only now the app gets the public key, so it never uses a key the Worker doesn't have.
  writeFileSync(pushConfigPath, pushConfig.replace(/export const vapidPublicKey = .*;/, `export const vapidPublicKey = '${vapid.publicKey}';`));
  console.log('• Wrote the public key to public/push-config.js and worker/wrangler.toml.');
}

console.log('\n✔ Done. The Worker checks for reminders every minute.');
console.log('  Logs: npx wrangler tail   (in this folder)');
if (vapid) console.log('  Commit public/push-config.js and worker/wrangler.toml, so the app knows the new key.');
