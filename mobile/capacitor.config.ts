import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The apps open the live web app, so every improvement to app.thetruescholars.com reaches the
 * apps at once, without a new store release. Native parts: notifications, background listening,
 * the camera, saving files.
 */
const config: CapacitorConfig = {
  appId: "com.thetruescholars.app",
  appName: "The True Scholars",
  webDir: "www", // shown only when the phone is offline
  server: {
    url: "https://app.thetruescholars.com/dashboard",
    allowNavigation: ["app.thetruescholars.com", "thetruescholars.com", "*.thetruescholars.com"],
    errorPath: "offline.html",
  },
  appendUserAgent: "TrueScholarsApp/1.0",
  backgroundColor: "#fbf4e8",
  ios: {
    contentInset: "always",
    scheme: "The True Scholars",
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: { launchShowDuration: 1200, backgroundColor: "#0f3d2a", showSpinner: false, launchAutoHide: true },
    StatusBar: { style: "DARK", backgroundColor: "#0f3d2a", overlaysWebView: false },
    FirebaseMessaging: { presentationOptions: ["badge", "sound", "alert"] },
  },
};

export default config;
