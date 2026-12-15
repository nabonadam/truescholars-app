# The True Scholars phone apps

Capacitor shells for iPhone and Android around https://app.thetruescholars.com. The web app does
the work; the shells add what a browser can't: notifications, listening with the screen locked,
the camera, and saving files. A change to the web app reaches both apps at once (no store release).

## How the site knows it's in the app
The apps add `TrueScholarsApp` to their user agent (`appendUserAgent`). The site then:
hides Google sign-in (Google blocks it in apps), hides plan checkout (store rules), and loads
`NativeBridge` (notifications, Android back button, downloads through the share sheet).

## Builds
GitHub Actions → **Mobile apps** builds on every change under `mobile/` (or Run workflow).
- Android: debug APK always (artifact "android", install it on a phone to test); a signed AAB for
  Google Play once the signing secrets are set.
- iOS: a simulator build that proves the app compiles. Store builds need the Apple secrets below.

Without Firebase config the notifications plugin is left out so the app can still start.

## Secrets (GitHub → Settings → Secrets and variables → Actions)
| Secret | What |
|---|---|
| `GOOGLE_SERVICES_JSON` | Firebase → Project settings → Android app → google-services.json (paste the text) |
| `GOOGLE_SERVICE_INFO_PLIST` | Firebase → iOS app → GoogleService-Info.plist (paste the text) |
| `ANDROID_KEYSTORE_BASE64` | the upload keystore, base64 |
| `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | its passwords and alias |
| `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_KEY_P8` | App Store Connect API key (App Manager role), for signing and uploading iOS builds |

Render (the web app) also needs `FIREBASE_SERVICE_ACCOUNT`: Firebase → Project settings →
Service accounts → Generate new private key (paste the JSON). Without it, no pushes are sent.

## Local work (optional, needs Node 24)
```
cd mobile && npm ci
npx cap sync          # after changing capacitor.config.ts or plugins
npm run assets        # after changing the icons in assets/
npx cap open android  # Android Studio
npx cap open ios      # Xcode (Mac only)
```
