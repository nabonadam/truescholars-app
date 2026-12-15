import { headers } from "next/headers";
import { isAppUA } from "@/lib/nativeApp";

/** Whether this request comes from the iPhone or Android app. */
export async function inApp() {
  return isAppUA((await headers()).get("user-agent"));
}
