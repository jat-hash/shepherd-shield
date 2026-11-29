# Shepherd Shield — Android home-screen radio widget

These are the native files a `npx cap add android` project does not generate.
The web app itself is unchanged: it still loads from
`https://shepherd-shield-guard.base44.app`, so the radio, auth, channels and
LiveKit tokens all stay in one place.

## What each file does

| File | Role |
| --- | --- |
| `capacitor.config.json` (repo root) | Capacitor shell pointing at the published app |
| `app/src/main/AndroidManifest.xml` | Permissions, widget receiver, foreground service, hold-catcher activity |
| `.../MainActivity.kt` | Adds `window.ShepherdWidget` to the WebView and routes widget taps to `/Radio?channel=<id>` |
| `.../RadioWidgetProvider.kt` | The widget itself: channel, status, talkers, talk button |
| `.../WidgetTalkActivity.kt` | Invisible screen that measures the press-and-hold (widgets only report taps) |
| `.../RadioTalkService.kt` | Mic foreground service: joins the LiveKit room, publishes while held |
| `res/layout/widget_radio.xml` | Widget layout |
| `res/xml/widget_radio_info.xml` | Widget sizing and update rules |
| `res/drawable/*` | Widget card and talk button shapes |
| `res/values/widget_strings.xml` | Translucent hold-catcher theme and widget description |

The web side of the bridge lives in the app: `src/lib/nativeWidgetBridge.js`
and `src/components/radio/NativeWidgetBridge.jsx`. It pushes channel, status,
talkers and a scoped LiveKit token into the native shell, and is a no-op in a
browser.

## Build it locally

1. `npm install`
2. `npm i @capacitor/core @capacitor/android && npm i -D @capacitor/cli`
3. `npx cap add android` (needs JDK 17 and the Android SDK; `capacitor.config.json`
   is already at the project root)
4. Copy this overlay over the generated project, keeping paths:
   `native/android/app/src/...` → `android/app/src/...`
   (the manifest replaces the generated one; it already contains Capacitor's
   `FileProvider` and `MainActivity` entries).
5. Add the two dependencies to `android/app/build.gradle` inside `dependencies`:
   ```gradle
   implementation "io.livekit:livekit-android:2.5.1"
   implementation "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1"
   ```
6. `npx cap sync android`
7. Open `android/` in Android Studio and run on a device (the emulator has no
   reliable mic for the LiveKit test).

## Using it

- Sign in to the app once and open Team Radio, so the shell has a channel and a
  token cached.
- Long-press the home screen → Widgets → Shepherd Shield → drag the radio
  widget out.
- Hold the gold button to transmit, release to stop. Tapping the channel name
  opens `/Radio?channel=<id>` on that channel.
- The ongoing "Shepherd Shield radio" notification is required by Android while
  the microphone is in use.

## Things to know

- **Tokens last 4 hours.** The web app refreshes them whenever the channel
  changes; if the widget reports "Offline — tap to open", open the app once.
- **The service stops when you release**, to save battery. While the app is
  open it republishes live status; with the app closed the widget keeps the last
  known state.
- **Check-in still applies.** `livekitToken` refuses a member who is not checked
  in, so the widget cannot talk for someone off duty.
- The Kotlin here was written without a local Android build, so expect to fix
  small API details against the LiveKit SDK version you install.
