const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { StudioController } = require("../main/studio-controller");

function setup(provider = {}) {
  const tcp = new EventEmitter(); tcp.sent = []; tcp.requestSnapshot = () => {};
  tcp.send = (type, payload) => { tcp.sent.push({ type, ...payload }); return true; };
  const control = new StudioController({ tcp, provider, exportDir: "/tmp/creature-test", requestTimeout: 100 });
  tcp.emit("message", { type: "hello", role: "addon" });
  tcp.emit("message", { type: "state_snapshot", studio: { revision: 1, selected_ids: ["a"], objects: [{ id: "a", name: "Body", role: "body" }] } });
  return { tcp, control };
}
test("a button click waits for Blender's correlated result before reporting success", async () => {
  const { tcp, control } = setup();
  const operation = control.action({ kind: "resize", target_ids: ["a"], factor: 1.2, revision: 1 });
  assert.equal(control.busy, true);
  assert.equal(tcp.sent.length, 1);
  assert.equal((await control.action({ kind: "undo", revision: 1 })).ok, false);
  tcp.emit("message", { type: "studio_result", request_id: "wrong", ok: true });
  assert.equal(control.busy, true);
  tcp.emit("message", { type: "studio_result", request_id: tcp.sent[0].request_id, ok: true, message: "Made it bigger.", snapshot: { ...control.snapshot, revision: 2 } });
  assert.equal((await operation).message, "A little bigger!");
  assert.equal(control.snapshot.revision, 2);
  assert.equal(control.busy, false); control.stop();
});
test("mouse selection changing during model inference prevents the stale edit", async () => {
  let finish;
  const { tcp, control } = setup({ understand: () => new Promise((resolve) => { finish = resolve; }) });
  control.capabilities.model.ready = true;
  const pending = control.command({ text: "increase its width by exactly ten percent", revision: 1 });
  tcp.emit("message", { type: "state_snapshot", studio: { ...control.snapshot, revision: 2, selected_ids: [] } });
  finish({ action: { kind: "resize", target_ids: ["a"], factor: 1.1 } });
  const result = await pending;
  assert.equal(result.ok, false); assert.match(result.message, /changed/);
  assert.equal(tcp.sent.length, 0); control.stop();
});
test("voice uses recording-start revision and does not change a new selection", async () => {
  let finish;
  const { tcp, control } = setup({ transcribe: () => new Promise((resolve) => { finish = resolve; }) });
  control.capabilities.voice.ready = true;
  const pending = control.voice({ audio: "test", revision: 1 });
  tcp.emit("message", { type: "state_snapshot", studio: { ...control.snapshot, revision: 2 } });
  finish("make this bigger");
  assert.equal((await pending).ok, false); assert.equal(tcp.sent.length, 0); control.stop();
});
test("disconnect resolves pending work without replaying an uncertain mutation", async () => {
  const { tcp, control } = setup();
  const pending = control.action({ kind: "remove", target_ids: ["a"], revision: 1 });
  tcp.emit("disconnect");
  const result = await pending;
  assert.equal(result.ok, false); assert.match(result.message, /not retried/);
  assert.equal(tcp.sent.length, 1); control.stop();
});
test("cancel while interpreting prevents later model output from executing", async () => {
  let finish;
  const { tcp, control } = setup({ understand: () => new Promise((resolve) => { finish = resolve; }) });
  control.capabilities.model.ready = true;
  const pending = control.command({ text: "increase width exactly ten percent", revision: 1 });
  control.cancel(); finish({ action: { kind: "resize", target_ids: ["a"], factor: 1.1 } });
  assert.equal((await pending).ok, false); assert.equal(tcp.sent.length, 0); control.stop();
});

test("engineering form transport revision is checked separately from action fields", async () => {
  const { tcp, control } = setup();
  control.snapshot.engineering = { project: "rolling-rover", configurable: true };
  const response = control.action({ kind: "configure_rover", wheel_diameter_mm: 32, wheelbase_mm: 80, track_width_mm: 54, revision: 1 });
  assert.deepEqual(tcp.sent[0].action, { kind: "configure_rover", wheel_diameter_mm: 32, wheelbase_mm: 80, track_width_mm: 54 });
  assert.equal(tcp.sent[0].expected_revision, 1);
  tcp.emit("message", { type: "studio_result", request_id: tcp.sent[0].request_id, ok: true, snapshot: { ...control.snapshot, revision: 2 } });
  assert.equal((await response).ok, true);
  control.stop();
});
