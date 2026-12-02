import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const inputSource = await readFile(new URL("../js/input.js", import.meta.url), "utf8");
const inputModuleUrl = `data:text/javascript;base64,${Buffer.from(inputSource).toString("base64")}`;
const { mouseButtonMatches } = await import(inputModuleUrl);

test("recorded mouse buttons remain valid", () => {
  assert.equal(mouseButtonMatches("left", "left"), true);
  assert.equal(mouseButtonMatches("right", "right"), true);
  assert.equal(mouseButtonMatches("middle", "middle"), true);
});

test("primary click can advance recorded secondary and middle click steps", () => {
  assert.equal(mouseButtonMatches("right", "left"), true);
  assert.equal(mouseButtonMatches("middle", "left"), true);
});

test("secondary buttons do not replace a required primary click", () => {
  assert.equal(mouseButtonMatches("left", "right"), false);
  assert.equal(mouseButtonMatches("left", "middle"), false);
});
