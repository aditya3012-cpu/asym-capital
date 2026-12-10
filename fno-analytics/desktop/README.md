# F&O Research Terminal — Mac app

This folder wraps the web app as a normal macOS application: double-click the icon and it opens in its own window. No Terminal, browser or Node.js is needed on the Macs it is installed on.

## Build the .dmg (on a Mac, once per release)

Easiest: double-click **`Build Mac App.command`** in this folder. It does a clean install of the packages, builds the app and opens `dist/` in Finder when done (a few minutes).

If macOS refuses to open the `.command` file, run it from Terminal instead:

```bash
cd fno-analytics/desktop
./"Build Mac App.command"
```

Or step by step:

```bash
cd fno-analytics && npm ci
cd desktop && npm ci
npm run dist:mac
```

Output in `desktop/dist/`:

| File | Use |
| --- | --- |
| `FnO-Research-Terminal-<version>.dmg` | Share this. Recipients drag the app to Applications. |
| `FnO-Research-Terminal-<version>-mac.zip` | The same app zipped, for email or file shares that dislike .dmg. |

Both are **universal**: one file runs natively on Apple-chip and Intel Macs (macOS 12+). Send recipients [INSTALL-MAC.md](INSTALL-MAC.md).

Bump `"version"` in `desktop/package.json` before each release so people can tell builds apart.

## Signing: why recipients see a warning, and how to remove it

`npm run dist:mac` picks the signing mode itself:

- **No Apple Developer ID on your Mac (default):** the app is *ad-hoc* signed. It runs, but macOS can't tie it to a known developer, so each Mac must approve it once (System Settings ▸ Privacy & Security ▸ **Open Anyway**; INSTALL-MAC.md walks through it).
- **With an Apple Developer ID:** recipients only get the normal "downloaded from the Internet" confirmation. Steps:
  1. Join the [Apple Developer Program](https://developer.apple.com/programs/) (organisation membership; annual fee).
  2. In Xcode ▸ Settings ▸ Accounts, create a **Developer ID Application** certificate. It goes into your keychain, and the build finds it automatically.
  3. For notarization (Apple's malware scan, needed for a warning-free first launch), create an App Store Connect API key and set these before building:
     ```bash
     export APPLE_API_KEY=/path/to/AuthKey_XXXXXXXXXX.p8
     export APPLE_API_KEY_ID=XXXXXXXXXX
     export APPLE_API_ISSUER=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
     ```
     (or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`). Keep these out of git.
  4. Run `npm run dist:mac` again. It prints which mode it used.

Organisations that manage their Macs with an MDM (Jamf, Kandji, Intune…) can also push the ad-hoc build and allow it centrally.

## How it works

- `scripts/prepare-server.mjs` builds the Next.js app in `standalone` mode and copies it to `desktop/server/` (about 27 MB). It strips `.env` files, local history and platform-specific native modules, and fails if any native module remains, because one would break the universal app on the other chip.
- `scripts/after-pack.cjs` copies that server into `F&O Research Terminal.app/Contents/Resources/server` before signing.
- `main.js` (Electron) starts that server in a background utility process bound to **127.0.0.1 only** (preferred port 47321, so saved data keeps the same origin), shows `loading.html` until `/api/health` answers, then loads the app. External links open in the default browser. Closing the window quits the app and stops the server. Only one copy runs at a time.
- Market data is fetched by the bundled server straight from NSE over the Mac's own connection. Machines in India usually reach NSE where cloud servers are blocked.

Per-user locations on the Mac:

| What | Where |
| --- | --- |
| IV history, cache | `~/Library/Application Support/F&O Research Terminal/data` |
| Saved strategies, alerts, settings | Electron's storage in the same folder |
| Logs | `~/Library/Logs/F&O Research Terminal/` (Help ▸ Show Log Files) |

## Developing

```bash
npm ci
npm start          # builds the server bundle, then opens the app unpackaged
```

`npm run icon` rebuilds `build/icon.icns` from `build/icon.png` (1024×1024). The icon's source is `build/icon-source.html` (an SVG); render it to PNG with any browser at 1024×1024.

The packaging tools (electron-builder) report advisories in their own dependencies. Those run only on the build machine and are not shipped inside the app.
