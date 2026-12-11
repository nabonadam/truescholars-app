/** Runs once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // The Country Diagnostic's World Bank data takes a minute or two to download, so fetch it now.
    const { warmDataset } = await import("@/server/worldBank");
    warmDataset();
  }
}
