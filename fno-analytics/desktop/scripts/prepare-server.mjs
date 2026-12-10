// Builds the Next.js app as a self-contained server and copies it to desktop/server/, ready for
// electron-builder to ship as an app resource.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, "../..");
const out = path.resolve(here, "../server");

const run = (cmd, env = {}) => execSync(cmd, { cwd: web, stdio: "inherit", env: { ...process.env, ...env } });

if (!fs.existsSync(path.join(web, "node_modules"))) run("npm ci");
run("npx next build", { NEXT_OUTPUT: "standalone", NEXT_TELEMETRY_DISABLED: "1" });

const standalone = path.join(web, ".next", "standalone");
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(standalone, out, { recursive: true, verbatimSymlinks: true });
// The standalone output leaves static assets and public/ for the host to serve; the Next server
// serves them itself when they sit next to it.
fs.cpSync(path.join(web, ".next", "static"), path.join(out, ".next", "static"), { recursive: true });
if (fs.existsSync(path.join(web, "public"))) fs.cpSync(path.join(web, "public"), path.join(out, "public"), { recursive: true });

// Drop what the desktop build must not or need not carry:
// - the desktop wrapper itself (traced in because it sits inside the project);
// - .env files and the local history store (never ship a developer's data or secrets);
// - sharp / @img: platform-native image libraries traced in from the build machine. The app does not
//   use next/image, and a Linux or Intel-only binary would be dead weight in a Mac universal app.
for (const p of ["desktop", ".env", ".env.local", ".env.production", ".data", "node_modules/sharp", "node_modules/@img"]) {
  fs.rmSync(path.join(out, p), { recursive: true, force: true });
}

// Fail loudly if anything platform-native is still in the bundle: it would break on the other Mac architecture.
const native = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".node")) native.push(path.relative(out, p));
  }
};
walk(out);
if (native.length) {
  console.error(`Native modules in the server bundle (not portable across Macs):\n  ${native.join("\n  ")}`);
  process.exit(1);
}
const size = execSync(`du -sh "${out}"`).toString().split("\t")[0];
console.log(`Server bundle ready at ${path.relative(web, out)} (${size}).`);
