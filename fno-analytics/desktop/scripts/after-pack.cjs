// electron-builder afterPack hook: copy the standalone Next.js server into the app's Resources folder.
// (extraResources would drop the server's node_modules, which electron-builder always filters out.)
// Runs before code signing, so the copied files are covered by the app's signature.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  const src = path.join(__dirname, "..", "server");
  if (!fs.existsSync(path.join(src, "server.js")) || !fs.existsSync(path.join(src, "node_modules", "next"))) {
    throw new Error("desktop/server is missing or incomplete: run `npm run prepare-server` first.");
  }
  const resources =
    context.electronPlatformName === "darwin" || context.electronPlatformName === "mas"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const dst = path.join(resources, "server");
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true, verbatimSymlinks: true });
  console.log(`  • copied server bundle  to=${path.relative(process.cwd(), dst)}`);
};
