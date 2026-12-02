import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../js/mascot.js", import.meta.url), "utf8");
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const { MascotAnimator } = await import(moduleUrl);

test("Rivet preloads idle and requests gesture frames when played", async () => {
  const requested = [];
  const previousImage = globalThis.Image;
  const previousRaf = globalThis.requestAnimationFrame;
  const previousCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.Image = class {
    set src(url) {
      requested.push(url);
      queueMicrotask(() => this.onload?.());
    }
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  const element = { src: "", hidden: true };

  try {
    const animator = new MascotAnimator(element);
    await animator.preload();
    assert.equal(requested.length, 48);
    assert.equal(requested[0], "./assets/rivet/idle/frame_0000.png");
    assert.equal(requested.at(-1), "./assets/rivet/idle/frame_0047.png");

    animator.playOnce("wave");
    assert.equal(element.src, "./assets/rivet/wave/frame_0000.png");
    assert.equal(requested.length, 88);
    assert.equal(requested.at(-1), "./assets/rivet/wave/frame_0039.png");

    animator.playOnce("thumbsup");
    assert.equal(requested.length, 120);
    animator.loop("dance");
    assert.equal(requested.length, 168);
  } finally {
    globalThis.Image = previousImage;
    globalThis.requestAnimationFrame = previousRaf;
    globalThis.cancelAnimationFrame = previousCancelRaf;
  }
});
