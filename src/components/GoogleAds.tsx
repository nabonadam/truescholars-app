import Script from "next/script";
import { inApp } from "@/server/nativeApp";

/** Google Ads account tag (public ID). Override with GOOGLE_ADS_ID; set GOOGLE_ADS_ID="off" to disable. */
export const googleAdsId = () => {
  const id = (process.env.GOOGLE_ADS_ID ?? "AW-18602229223").trim();
  return /^AW-\d+$/.test(id) ? id : null;
};
/** The "Purchases" conversion label from Google Ads (Goals → Conversions → Purchases → tag setup). */
export const purchaseLabel = () => {
  const l = (process.env.GOOGLE_ADS_PURCHASE_LABEL ?? "3p9zCJW_0cEdEOf7naZF").trim();
  return /^[A-Za-z0-9_-]+$/.test(l) ? l : null;
};

/** The "Sign-up" conversion label: a new account (free trial start). */
export const signupLabel = () => {
  const l = (process.env.GOOGLE_ADS_SIGNUP_LABEL ?? "wcxcCOarjcMdEOf7naZF").trim();
  return /^[A-Za-z0-9_-]+$/.test(l) ? l : null;
};

// EEA, UK and Switzerland: no ad cookies until consent (Consent Mode v2 defaults).
const CONSENT_REGIONS = ["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE","IS","LI","NO","GB","CH"];

/** Loads the Google Ads tag once for the whole app. */
export async function GoogleAdsTag() {
  const id = googleAdsId();
  // never inside the phone apps: ad tracking there needs Apple's tracking prompt, and the apps don't advertise
  if (!id || (await inApp())) return null;
  const init = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',region:${JSON.stringify(CONSENT_REGIONS)}});
gtag('consent','default',{ad_storage:'granted',ad_user_data:'granted',ad_personalization:'denied',analytics_storage:'granted'});
gtag('js',new Date());gtag('config','${id}',{cookie_domain:'auto',linker:{domains:['thetruescholars.com','app.thetruescholars.com']}});`;
  return (
    <>
      <Script id="gads-init" strategy="afterInteractive">{init}</Script>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
    </>
  );
}
