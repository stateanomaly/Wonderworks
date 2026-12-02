const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { app } = require("electron");

const MAC_BLENDER_PATH = "/Applications/Blender.app/Contents/MacOS/Blender";
const WINDOWS_BLENDER = "blender.exe";
const DEFAULT_BLENDER_PATH = process.platform === "win32" ? WINDOWS_BLENDER : MAC_BLENDER_PATH;
const HIDE_SPLASH_EXPRESSION = "import bpy; bpy.context.preferences.view.show_splash = False";

function compareVersions(a, b) {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (b[index] ?? 0) - (a[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function resolveBlenderPath(configuredPath, {
  platform = process.platform, env = process.env,
  readDirectory = fs.readdirSync, exists = fs.existsSync,
} = {}) {
  if (typeof configuredPath === "string" && configuredPath.trim()) return configuredPath;
  if (platform !== "win32") return MAC_BLENDER_PATH;

  const systemDrive = env.SystemDrive || "C:";
  const roots = new Set([
    env.ProgramW6432, env.ProgramFiles, env["ProgramFiles(x86)"],
    `${systemDrive}\\Program Files`, `${systemDrive}\\Program Files (x86)`,
  ].filter((root) => root && path.win32.isAbsolute(root)));
  const installations = [];
  for (const root of roots) {
    const foundation = path.win32.join(root, "Blender Foundation");
    let entries;
    try {
      entries = readDirectory(foundation, { withFileTypes: true });
    } catch {
      // Blender may be installed under another Program Files root or on PATH.
      continue;
    }
    for (const entry of entries) {
      const match = /^Blender (\d+(?:\.\d+)*)(?: LTS)?$/i.exec(entry.name);
      if (!match || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
      const executable = path.win32.join(foundation, entry.name, WINDOWS_BLENDER);
      if (exists(executable)) installations.push({ executable, version: match[1].split(".").map(Number) });
    }
  }
  installations.sort((a, b) => compareVersions(a.version, b.version));
  return installations[0]?.executable || WINDOWS_BLENDER;
}

function repoRootFromHere() {
  return path.resolve(__dirname, "..", "..");
}

function resolveBootstrapPath(options = {}) {
  const isPackaged = options.isPackaged ?? app?.isPackaged;
  if (isPackaged) {
    const resourcesPath = options.resourcesPath || process.resourcesPath;
    return path.join(resourcesPath, "addon", "dev_bootstrap.py");
  }
  return path.join(options.repoRoot || repoRootFromHere(), "addon", "dev_bootstrap.py");
}

function blenderLaunchArgs(bootstrapPath) {
  return ["--python-expr", HIDE_SPLASH_EXPRESSION, "--python", bootstrapPath];
}

function launchBlender({ config = {}, logger = console } = {}) {
  const blenderPath = resolveBlenderPath(config.blenderPath);
  const bootstrapPath = resolveBootstrapPath();
  const child = spawn(blenderPath, blenderLaunchArgs(bootstrapPath), {
    detached: false,
    stdio: "ignore",
  });
  child.on("error", (error) => {
    logger.warn?.(`[guided] Blender launch failed: ${error.message}`);
  });
  return child;
}

module.exports = {
  DEFAULT_BLENDER_PATH,
  blenderLaunchArgs,
  launchBlender,
  resolveBlenderPath,
  resolveBootstrapPath,
};
