// F&O Research Terminal — desktop shell.
//
// Starts the bundled Next.js server (resources/server/server.js) in an Electron utility process on
// 127.0.0.1, waits until it answers, then shows it in an app window. Nothing listens on the network:
// the server binds to loopback only. Market data is fetched by that server straight from NSE, so the
// Mac only needs an internet connection.
const { app, BrowserWindow, Menu, dialog, shell, utilityProcess } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const APP_NAME = "F&O Research Terminal";
// A fixed port keeps the page origin stable, so saved strategies, alerts and settings (browser
// storage is per origin) survive restarts. The next free port is used if it is taken.
const PREFERRED_PORT = 47321;
const START_TIMEOUT_MS = 90_000;

app.setName(APP_NAME);

let mainWindow = null;
let server = null;
let serverUrl = null;
let quitting = false;
let logStream = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(start);
}

function serverDir() {
  return app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(__dirname, "server");
}

function logsDir() {
  return app.getPath("logs");
}

function log(line) {
  const text = `[${new Date().toISOString()}] ${line}\n`;
  if (logStream) logStream.write(text);
  if (!app.isPackaged) process.stdout.write(text);
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

async function pickPort() {
  for (let p = PREFERRED_PORT; p < PREFERRED_PORT + 20; p++) if (await portIsFree(p)) return p;
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function ping(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/health`, { timeout: 3000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

async function waitForServer(url) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!server) return false; // the process exited while starting
    if (await ping(url)) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function startServer(port) {
  const dir = serverDir();
  const entry = path.join(dir, "server.js");
  if (!fs.existsSync(entry)) throw new Error(`Server bundle missing at ${entry}`);
  const dataDir = path.join(app.getPath("userData"), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  log(`starting server on 127.0.0.1:${port} (data in ${dataDir})`);
  const child = utilityProcess.fork(entry, [], {
    cwd: dir,
    serviceName: `${APP_NAME} server`,
    stdio: "pipe",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      FNO_DATA_DIR: dataDir,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  child.stdout?.on("data", (d) => log(`server: ${String(d).trimEnd()}`));
  child.stderr?.on("data", (d) => log(`server! ${String(d).trimEnd()}`));
  child.on("exit", (code) => {
    log(`server exited with code ${code}`);
    if (server === child) server = null;
    if (!quitting && serverUrl) {
      // Crashed after start-up: tell the user and offer a restart instead of leaving a dead window.
      serverUrl = null;
      const choice = dialog.showMessageBoxSync(mainWindow ?? undefined, {
        type: "error",
        message: `${APP_NAME} stopped unexpectedly.`,
        detail: "Restart it to continue. If this keeps happening, send the log file (Help ▸ Show Log Files) to whoever set this app up.",
        buttons: ["Restart", "Quit"],
        defaultId: 0,
      });
      if (choice === 0) boot().catch(fail);
      else app.quit();
    }
  });
  return child;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: APP_NAME,
    backgroundColor: "#0a0e15",
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.once("ready-to-show", () => win.show());
  // Links to other sites open in the user's browser; the app window only ever shows the local server.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isLocal(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isLocal(url) && !url.startsWith("file:")) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  return win;
}

function isLocal(url) {
  return Boolean(serverUrl) && url.startsWith(serverUrl);
}

async function boot() {
  if (!mainWindow) mainWindow = createWindow();
  await mainWindow.loadFile(path.join(__dirname, "loading.html"));
  const port = await pickPort();
  const url = `http://127.0.0.1:${port}`;
  server = startServer(port);
  const ok = await waitForServer(url);
  if (!ok) throw new Error("The analytics server did not start in time.");
  serverUrl = url;
  log(`server ready at ${url}`);
  await mainWindow.loadURL(`${url}/builder`);
}

function fail(err) {
  log(`fatal: ${err && err.stack ? err.stack : err}`);
  dialog.showMessageBoxSync({
    type: "error",
    message: `${APP_NAME} could not start.`,
    detail: `${err && err.message ? err.message : err}\n\nLog files: ${logsDir()}`,
    buttons: ["Quit"],
  });
  quitting = true;
  app.quit();
}

function buildMenu() {
  const template = [
    { role: "appMenu" },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" }]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "Show Log Files", click: () => shell.openPath(logsDir()) },
        { label: "Show Data Folder", click: () => shell.openPath(path.join(app.getPath("userData"), "data")) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function start() {
  fs.mkdirSync(logsDir(), { recursive: true });
  logStream = fs.createWriteStream(path.join(logsDir(), "main.log"), { flags: "a" });
  log(`${APP_NAME} ${app.getVersion()} on ${process.platform}/${process.arch}, Electron ${process.versions.electron}`);
  buildMenu();
  try {
    await boot();
  } catch (err) {
    fail(err);
  }
}

// One window, one server: closing the window quits the app, so no server is left running unseen.
app.on("window-all-closed", () => app.quit());

app.on("before-quit", () => {
  quitting = true;
  if (server) server.kill();
});
