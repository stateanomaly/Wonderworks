const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  applyOverlayWindowBounds,
  parseProbeBounds,
} = require("../main/blender-window");

test("window probe accepts JXA console output from stderr", () => {
  assert.deepEqual(parseProbeBounds("", '{"x":12,"y":34,"w":800,"h":600}\n'), {
    x: 12,
    y: 34,
    width: 800,
    height: 600,
  });
});

test("unchanged Blender bounds still restore a hidden overlay", () => {
  const bounds = { x: 12, y: 34, width: 800, height: 600 };
  const calls = [];
  const overlay = {
    isDestroyed: () => false,
    isVisible: () => false,
    setBounds: () => calls.push("setBounds"),
    showInactive: () => calls.push("showInactive"),
    webContents: {
      send: () => calls.push("sendBounds"),
    },
  };

  const appliedBounds = applyOverlayWindowBounds({
    overlay,
    bounds,
    previousBounds: { ...bounds },
  });

  assert.deepEqual(appliedBounds, bounds);
  assert.deepEqual(calls, ["showInactive"]);
});
