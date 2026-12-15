/** The phone apps add this to their browser identity, so the site knows it is inside the app. */
export const APP_UA = "TrueScholarsApp";
export const isAppUA = (ua: string | null | undefined) => !!ua && ua.includes(APP_UA);
