const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..", "..");
const moonSimDir = path.resolve(rootDir, "artifacts", "moon-sim");
const builtAppDir = path.resolve(moonSimDir, "dist", "public");
const desktopAppDir = path.resolve(__dirname, "app");

function runMoonSimBuild() {
  execSync("pnpm --filter @workspace/moon-sim run build", {
    cwd: rootDir,
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      PORT: process.env.PORT || "5173",
      BASE_PATH: process.env.BASE_PATH || "./",
    },
  });
}

function syncBuiltAssets() {
  if (!fs.existsSync(builtAppDir)) {
    throw new Error(`Moon-sim build output not found: ${builtAppDir}`);
  }

  fs.rmSync(desktopAppDir, { recursive: true, force: true });
  fs.mkdirSync(desktopAppDir, { recursive: true });
  fs.cpSync(builtAppDir, desktopAppDir, { recursive: true });
}

runMoonSimBuild();
syncBuiltAssets();
console.log("[moon-sim-desktop] Offline assets copied to artifacts/moon-sim-desktop/app");
