const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveBlenderPath } = require("../main/blender-launch");

function directory(name) {
  return { name, isDirectory: () => true, isSymbolicLink: () => false };
}

test("Windows picks the newest usable Blender across Program Files roots", () => {
  const native = "D:\\Native Programs\\Blender Foundation";
  const legacy = "C:\\Program Files (x86)\\Blender Foundation";
  const files = new Set([`${native}\\Blender 4.10 LTS\\blender.exe`, `${legacy}\\Blender 4.9\\blender.exe`]);
  const blender = resolveBlenderPath(undefined, {
    platform: "win32",
    env: { ProgramW6432: "D:\\Native Programs", "ProgramFiles(x86)": "C:\\Program Files (x86)" },
    readDirectory(folder) {
      if (folder === native) return ["Blender 4.10 LTS", "Blender 5.0"].map(directory);
      if (folder === legacy) return [directory("Blender 4.9")];
      throw new Error("directory does not exist");
    },
    exists: (filename) => files.has(filename),
  });
  assert.equal(blender, `${native}\\Blender 4.10 LTS\\blender.exe`);
});

test("Windows honors an explicitly configured Blender without searching", () => {
  const configured = "D:\\Portable Apps\\Blender\\blender.exe";
  assert.equal(resolveBlenderPath(configured, { platform: "win32", readDirectory: () => assert.fail("searched Program Files") }), configured);
});

test("Windows falls back to PATH and macOS retains its usual app bundle", () => {
  const blender = resolveBlenderPath(undefined, { platform: "win32", env: {}, readDirectory: () => [] });
  assert.equal(blender, "blender.exe");
  assert.equal(resolveBlenderPath(undefined, { platform: "darwin" }), "/Applications/Blender.app/Contents/MacOS/Blender");
});
