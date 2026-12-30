# Push Notifications Setup (Shepherd Shield)

Copy this whole document into another Base44 app's chat as an instruction, or use it as a checklist.

## Goal
Web push notifications for a PWA that work on Android/Chrome/desktop (Firebase Cloud Messaging) and iPhone Safari installed to the Home Screen (native Web Push with VAPID), plus in-app browser notifications while the app is open. No duplicate alerts.

## 1. Secrets (Settings > Secrets)
- `FIREBASE_SERVICE_ACCOUNT` — Firebase service account JSON key (project with Cloud Messaging API enabled). Used to sign the OAuth JWT for FCM HTTP v1.
- `FIREBASE_VAPID_KEY` — Firebase Web Push certificate public key (Firebase console > Cloud Messaging > Web configuration). Used by FCM `getToken()`.
- `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` — a matching P-256 VAPID key pair (base64url), e.g. from `npx web-push generate-vapid-keys`. Used to sign native Web Push requests. Server verifies the pair matches on every send.
- The two VAPID keys are separate and must never fall back to each other.

## 2. Entities (with RLS: read/create/update own or admin)
- `UserDevice`: `user_email`, `fcm_token`, `device_id` (one row per device; device_id = slice of user agent).
- `PushSubscription`: `user_email`, `endpoint`, `p256dh`, `auth`, `device_id`.
- `Notification`: `user_email`, `title`, `message`, `type` (enum: assignment_new, assignment_change, assignment_reminder, general, incident), `assignment_id`, `dm_channel`, `read`.

## 3. Backend functions
1. `getVapidPublicKey` (auth required): body `{ usage: "native" | "fcm" }` returns `VAPID_PUBLIC_KEY` for native, `FIREBASE_VAPID_KEY` for fcm. No fallback between them.
2. `saveFCMToken` (auth required): body `{ fcm_token, device_id }` upserts `UserDevice` by (user_email, device_id).
3. `sendFCMNotification` (service role): body `recipient_email, title, body, alert_id, incident_id, dm_channel, notification_type, click_url, allow_quick_reply, speaker_email, channel_name, allow_radio_ack`.
   - Loads all `UserDevice` rows for the email.
   - Signs an RS256 JWT with the service account private key, exchanges it at `https://oauth2.googleapis.com/token` (scope `https://www.googleapis.com/auth/firebase.messaging`), caches the access token for ~1 hour.
   - POSTs to `https://fcm.googleapis.com/v1/projects/<project_id>/messages:send` per token with a DATA-ONLY payload (`message.data`), plus `android.priority: high` and a `webpush.notification` block (title, body, icon, badge, requireInteraction, vibrate, optional actions: reply / radio ack / radio talk) and `apns` content-available.
   - Prunes a token ONLY on FCM error code `UNREGISTERED`. Never prune on `INVALID_ARGUMENT` (that means the payload was wrong, not the token).
   - Returns `{ successCount, failureCount, pruned }`.
4. `sendWebPushService` (service role): body `recipient_email, title, body, notification_type, click_url, dm_channel`.
   - Loads `PushSubscription` rows for the email. Verifies VAPID key pair.
   - Encrypts payload per RFC 8291 / aes128gcm (ECDH P-256 + HKDF-SHA256 + AES-GCM, single record).
   - Builds VAPID auth header: ES256 JWT with `aud` = endpoint origin, `exp` = now + 12h, `sub` = `mailto:...`, header `Authorization: vapid t=<jwt>, k=<publicKey>`.
   - POSTs to each endpoint with headers `Content-Encoding: aes128gcm`, `TTL: 86400`, `Urgency: high` for incident/emergency/assignment else normal.
   - Prunes subscriptions on HTTP 404 or 410. Returns `{ sent, failure, pruned }`.
5. `sendDualPush` (NO auth check — called from service-role/scheduled contexts): body same as sendFCMNotification.
   - Calls `sendFCMNotification` first.
   - ONLY if FCM delivered nothing (`successCount === 0`, e.g. the user has no FCM token) calls `sendWebPushService`.
   - This single-channel fallback is what prevents duplicate pushes for users registered on both channels.
6. `sendNotification` (normal entry point): body `user_email, title, message, type, assignment_id`.
   - Creates a `Notification` record (in-app) then invokes `sendDualPush`.
   - Your other notify functions / workflows should call `sendDualPush` (or `sendNotification`) — never both channels directly.

## 4. Frontend
- Firebase config module + `getFCMToken(swRegistration)`: fetches `FIREBASE_VAPID_KEY` from `getVapidPublicKey` (default usage), calls Firebase `getToken(messaging, { vapidKey, serviceWorkerRegistration })`. Do not delete/unsubscribe the token on every load (causes races); only an explicit reset does.
- `ServiceWorkerRegister` (mounted once inside the authenticated app):
  - Skips when in builder preview iframe, in-app browsers (Facebook/Instagram/etc.), or iOS (iOS uses native Web Push instead).
  - Never auto-requests permission. Requires `Notification.permission === 'granted'`.
  - Registers `/firebase-messaging-sw.js`, gets token, calls `saveFCMToken`, posts user identity to the SW (IndexedDB) for closed-app actions, registers periodic background sync if available, sets up foreground `onMessage` (toast + vibration/audio effect).
  - Listens to window events: `push:register` (re-run registration, from the Enable button) and dispatches `push:registered` when done.
  - Listens for SW messages: `shepherd-push` (play alarm, open DM), `shepherd-deeplink`, `shepherd-notification-action`, `shepherd-quick-reply`, `shepherd-force-refresh`.
- `WebPushRegistrar` + `useWebPushSubscription(user)`:
  - Runs only when FCM is NOT supported (iOS) and `Notification.permission === 'granted'`.
  - Registers `/web-push-sw.js`, fetches `VAPID_PUBLIC_KEY` with `{ usage: 'native' }`, subscribes `reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`, dedupes by endpoint, creates `PushSubscription` record, dispatches `push:registered`.
  - Stores a `webpush_vapid_version` in localStorage; if the key version changes it unsubscribes the stale browser subscription first.
- `BrowserNotificationDispatcher` + `useBrowserNotifications`:
  - Subscribes to `Notification` entity creates for the current user.
  - Shows a browser notification via `navigator.serviceWorker.ready` → `reg.showNotification(...)` (fallback `new Notification`), with vibration patterns by type and click navigation to the right page.
  - This is the single foreground notification source — other components should not also show native notifications.
- Dashboard enable UI:
  - Banner with "Enable Now" → `Notification.requestPermission()` then `window.dispatchEvent(new CustomEvent('push:register'))`.
  - States: not granted, denied (instructions to unblock), granted but not registered ("Retry" + "Force reset" that unregisters SWs, clears caches and Firebase IndexedDB).
  - In preview iframe show a note to open the published app instead.
- Service workers in `public/`:
  - `firebase-messaging-sw.js`: imports Firebase compat 10.8.0, uses a RAW `push` event listener (NOT `onBackgroundMessage` — unreliable when the app is closed). Shows the system notification ONLY when no app tab is focused (foreground is handled by the dispatcher). SOS vibration pattern, action buttons (Reply, Acknowledge/Request Help, I'm Safe/Need Help, Received/Talk, Refresh Now), click deep-linking, action handling via open tab or direct fetch with stored identity (FCM token as device credential validated server-side — no shared secret in the SW).
  - `web-push-sw.js`: same behavior for iOS, no Firebase import.
  - `sw.js`: offline caching + basic push/click handler.
  - `sw-offline.js`: shared offline shell cache imported by the SWs.
  - Icons `/icon-192.png`, `/icon-192x192.png` and a web app manifest.

## 5. Alert flow
1. Something creates a `Notification` (sendNotification / a notify function / a workflow calling a function).
2. `sendNotification` saves the in-app record and invokes `sendDualPush`.
3. `sendDualPush` → `sendFCMNotification`; if FCM delivered nothing → `sendWebPushService`.
4. App open: `BrowserNotificationDispatcher` shows the browser notification from the `Notification` record; the SW skips its own when a tab is focused.
5. App closed/background: the SW `push` event shows the notification with vibration; tapping opens the deep link; action buttons work even with the app closed.

## 6. Rules that make it reliable
- Data-only FCM payload; the SW owns display, vibration and deep links.
- Only fall back to Web Push when FCM had zero successes.
- Never prune on INVALID_ARGUMENT; prune only UNREGISTERED (FCM) or 404/410 (Web Push).
- Never call `sendDualPush` and `sendWebPushService` for the same alert.
- Never request notification permission automatically on page load; only from a tap.
- `sendDualPush` must not require auth.
- SW must skip display when a tab is focused.
- Push only works on the published HTTPS site (service workers can't register in the builder preview iframe).
- iPhone: user must add the app to the Home Screen and tap Enable; FCM is skipped on iOS.

## 7. Checklist for the new app
1. Create the 3 entities with RLS.
2. Set the 4 secrets (Firebase service account, Firebase VAPID key, VAPID public/private pair).
3. Create the 6 functions; replace the Firebase config values with the new app's Firebase project.
4. Add the SW files, icons and manifest to `public/`.
5. Add the frontend files; mount `ServiceWorkerRegister`, `WebPushRegistrar` and `BrowserNotificationDispatcher` inside the authenticated app.
6. Add the Enable Notifications banner to the dashboard.
7. Point your notify functions and workflows at `sendDualPush` / `sendNotification`; adjust `click_url` routes to your app's pages.
8. Publish, open the published URL on a phone, tap Enable, and send a test.
