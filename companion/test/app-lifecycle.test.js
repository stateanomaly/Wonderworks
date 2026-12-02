const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  activateExistingBlender,
  blenderAppBundlePath,
  claimSingleInstance,
  handleRelaunch,
} = require("../main/app-lifecycle");
const { blenderLaunchArgs } = require("../main/blender-launch");

test("a second normal app instance quits before starting", () => {
  let quitCount = 0;
  const acquired = claimSingleInstance({
    app: {
      requestSingleInstanceLock() {
        return false;
      },
      quit() {
        quitCount += 1;
      },
    },
  });

  assert.equal(acquired, false);
  assert.equal(quitCount, 1);
});

test("the primary app instance keeps running", () => {
  let quitCount = 0;
  const acquired = claimSingleInstance({
    app: {
      requestSingleInstanceLock() {
        return true;
      },
      quit() {
        quitCount += 1;
      },
    },
  });

  assert.equal(acquired, true);
  assert.equal(quitCount, 0);
});

test("smoke and utility modes can explicitly bypass the instance lock", () => {
  let lockRequestCount = 0;
  const acquired = claimSingleInstance({
    app: {
      requestSingleInstanceLock() {
        lockRequestCount += 1;
        return false;
      },
      quit() {
        assert.fail("bypassed instances must not quit");
      },
    },
    allowMultipleInstances: true,
  });

  assert.equal(acquired, true);
  assert.equal(lockRequestCount, 0);
});

test("Blender executable paths resolve to their macOS app bundle", () => {
  assert.equal(
    blenderAppBundlePath("/Applications/Blender.app/Contents/MacOS/Blender"),
    "/Applications/Blender.app"
  );
  assert.equal(blenderAppBundlePath("/opt/blender/blender"), "");
});

test("an existing Blender session is activated through Launch Services", async () => {
  const openedPaths = [];
  const activated = await activateExistingBlender({
    blenderPath: "/Applications/Blender.app/Contents/MacOS/Blender",
    openPath: async (appPath) => {
      openedPaths.push(appPath);
      return "";
    },
  });

  assert.equal(activated, true);
  assert.deepEqual(openedPaths, ["/Applications/Blender.app"]);
});

test("relaunch activates Blender when the add-on is still connected", async () => {
  const calls = [];
  await handleRelaunch({
    isAddonConnected: true,
    activateBlender: async () => calls.push("activate"),
    recoverBlender: async () => calls.push("recover"),
  });

  assert.deepEqual(calls, ["activate"]);
});

test("relaunch recovers Blender when the previous add-on disconnected", async () => {
  const calls = [];
  await handleRelaunch({
    isAddonConnected: false,
    activateBlender: async () => calls.push("activate"),
    recoverBlender: async () => calls.push("recover"),
  });

  assert.deepEqual(calls, ["recover"]);
});

test("guided Blender launches suppress the startup splash for the current session", () => {
  assert.deepEqual(blenderLaunchArgs("/tmp/dev_bootstrap.py"), [
    "--python-expr",
    "import bpy; bpy.context.preferences.view.show_splash = False",
    "--python",
    "/tmp/dev_bootstrap.py",
  ]);
});
