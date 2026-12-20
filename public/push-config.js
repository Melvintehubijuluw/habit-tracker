// Public VAPID key for push notifications. Filled in by worker/setup.mjs; the private half is a secret of the
// Cloudflare Worker. Not secret: every browser that subscribes needs it.
// While this is null, reminders can be set but no notifications are sent.
export const vapidPublicKey = 'BBenBdLgLvK8FI_cIlBIiArBhE2uE-1XHjMWpTiubQyVvGXdiAOyi5tKL-p1InYPlS0EaO6II2DLvnegfmthzeU';
