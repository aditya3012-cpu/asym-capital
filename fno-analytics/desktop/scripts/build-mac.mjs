// Builds the macOS app (universal: Apple Silicon + Intel) as a .dmg and a .zip in desktop/dist/.
// Run on a Mac:  npm run dist:mac
//
// Signing is chosen automatically:
// - A "Developer ID Application" certificate in the keychain (or CSC_LINK / CSC_NAME set): signed with
//   it under the hardened runtime, and notarized by Apple when APPLE_API_KEY + APPLE_API_KEY_ID +
//   APPLE_API_ISSUER (or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID) are set. Recipients
//   then open it like any downloaded app.
// - Otherwise: ad-hoc signed. It runs, but each Mac must approve it once (see INSTALL-MAC.md).
import { execFileSync } from "node:child_process";
import { build, Platform } from "electron-builder";

if (process.platform !== "darwin") {
  console.error("Build the Mac app on a Mac: the .dmg, universal merge and code signing use macOS tools.");
  process.exit(1);
}

function hasDeveloperId() {
  if (process.env.CSC_LINK || process.env.CSC_NAME) return true;
  try {
    return execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" }).includes("Developer ID Application");
  } catch {
    return false;
  }
}

const canNotarize = Boolean(
  (process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER) ||
    (process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID),
);
const devId = hasDeveloperId();
const mac = devId
  ? { hardenedRuntime: true, notarize: canNotarize }
  : { identity: "-", hardenedRuntime: false, notarize: false };

console.log(
  devId
    ? `Signing with your Developer ID${canNotarize ? " and notarizing with Apple" : " (not notarized: Apple credentials not set)"}.`
    : "No Developer ID certificate found: ad-hoc signing. Each Mac will approve the app once on first launch.",
);

const files = await build({ targets: Platform.MAC.createTarget(), config: { mac }, publish: "never" });
console.log("\nBuilt:\n  " + files.filter((f) => /\.(dmg|zip)$/.test(f)).join("\n  "));
