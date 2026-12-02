const test = require("node:test");
const assert = require("node:assert/strict");
const { LocalStudioProvider, loopbackUrl } = require("../main/studio-local");
test("local provider cannot send a child's data to a remote or redirected endpoint", async () => {
  for (const url of ["https://example.com", "http://127.0.0.1.example.com", "http://user:secret@localhost", "file:///tmp/test"]) assert.throws(() => loopbackUrl(url));
  const provider = new LocalStudioProvider({ token: "local-token", fetchImpl: async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.authorization, "Bearer local-token");
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"message":"Click the part you mean."}' } }] }));
  } });
  assert.deepEqual(await provider.understand("make this bigger", { objects: [], selected_ids: [] }), { message: "Click the part you mean." });
});
test("unavailable services are reported honestly and do not disable mouse controls", async () => {
  const provider = new LocalStudioProvider({ fetchImpl: async () => { throw new Error("not running"); } });
  const health = await provider.health(); assert.equal(health.voice.ready, false); assert.equal(health.model.ready, false);
});
test("local model is constrained to one validated action or clarification", async () => {
  const scene = { selected_ids: ["head"], active_id: "head", objects: [{ id: "head", name: "Head", role: "head" }] };
  const provider = new LocalStudioProvider({ fetchImpl: async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, "liquid-local");
    assert.equal(body.response_format.type, "json_schema");
    assert.equal(body.response_format.json_schema.schema.oneOf.length, 2);
    assert.match(body.messages[0].content, /"kind"/);
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"action":{"kind":"resize","target_ids":["head"],"factor":1.1}}' } }] }));
  } });
  assert.deepEqual(await provider.understand("Please increase the selected head by exactly ten percent", scene), {
    action: { kind: "resize", target_ids: ["head"], factor: 1.1 },
  });
});
