'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../renderer/studio-realtime.js'), 'utf8');
const modulePromise = import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture(extra = {}) {
  const sent = [], proposals = [], tracks = [{ stopped: false, stop() { this.stopped = true; } }];
  const channel = { readyState: 'open', send(raw) { sent.push(JSON.parse(raw)); }, close() { this.closed = true; } };
  class Peer {
    constructor() { this.connectionState = 'new'; }
    addTrack() {} createDataChannel() { return channel; }
    async createOffer() { return { sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' }; }
    async setLocalDescription() {} async setRemoteDescription() { channel.onopen(); }
    close() { this.closed = true; }
  }
  const options = { PeerConnection: Peer, mediaDevices: { async getUserMedia() { return { getTracks: () => tracks }; } },
    audioFactory: () => ({ autoplay: false, pause() {} }),
    async negotiate(value) { assert.deepEqual(Object.keys(value), ['sdp']); return { sdp: 'v=0\r\nanswer' }; },
    async onProposal(brief) { proposals.push(brief); return { concept: { title: 'Rocket', parts: [{}] } }; }, ...extra };
  return { options, sent, proposals, tracks, channel };
}
test('voice uses SDP-only bridge and sketch tools never execute a Blender action', async () => {
  const { StudioRealtime } = await modulePromise, f = fixture(), voice = new StudioRealtime(f.options);
  await voice.start(); assert.equal(voice.active, true);
  const event = { type: 'response.function_call_arguments.done', name: 'propose_sketch', call_id: 'call_1', arguments: '{"brief":"A moon rocket"}' };
  await voice.receive(JSON.stringify(event)); await voice.receive(JSON.stringify(event));
  assert.deepEqual(f.proposals, ['A moon rocket']);
  const output = f.sent.find((entry) => entry.item?.type === 'function_call_output');
  assert.equal(JSON.parse(output.item.output).ok, true);
  assert.match(JSON.parse(output.item.output).message, /not been sent to Blender/);
  await voice.receive(JSON.stringify({ ...event, name: 'send_to_blender', call_id: 'call_2' }));
  assert.equal(f.proposals.length, 1); voice.stop(); assert.ok(f.tracks.every((track) => track.stopped));
});
test('cancelling pending microphone permission stops late tracks without a network call', async () => {
  const { StudioRealtime } = await modulePromise;
  let resolvePermission, negotiated = false;
  const f = fixture({ mediaDevices: { getUserMedia: () => new Promise((resolve) => { resolvePermission = resolve; }) }, negotiate: async () => { negotiated = true; } });
  const voice = new StudioRealtime(f.options), pending = voice.start();
  voice.stop(); resolvePermission({ getTracks: () => f.tracks }); await pending;
  assert.equal(negotiated, false); assert.ok(f.tracks.every((track) => track.stopped));
});
test('invalid or oversized tool calls cannot generate a sketch', async () => {
  const { StudioRealtime } = await modulePromise, f = fixture(), voice = new StudioRealtime(f.options); await voice.start();
  for (const [index, argumentsValue] of ['{}', '{"brief":"valid","action":"remove"}', JSON.stringify({ brief: 'x'.repeat(2001) })].entries()) {
    await voice.receive(JSON.stringify({ type: 'response.function_call_arguments.done', name: 'propose_sketch', call_id: `call_${index}`, arguments: argumentsValue }));
  }
  assert.deepEqual(f.proposals, []);
  assert.equal(f.sent.filter((entry) => entry.item?.type === 'function_call_output').every((entry) => !JSON.parse(entry.item.output).ok), true);
  voice.stop();
});
test('hangup during a proposal suppresses late output and negotiation failures release the microphone', async () => {
  const { StudioRealtime } = await modulePromise;
  let finishProposal;
  const f = fixture({ onProposal: () => new Promise((resolve) => { finishProposal = resolve; }) }), voice = new StudioRealtime(f.options); await voice.start();
  const pending = voice.receive(JSON.stringify({ type: 'response.function_call_arguments.done', name: 'propose_sketch', call_id: 'late', arguments: '{"brief":"rocket"}' }));
  await tick(); voice.stop(); finishProposal({ concept: { title: 'Rocket', parts: [] } }); await pending;
  assert.equal(f.sent.filter((entry) => entry.item?.type === 'function_call_output').length, 0);
  const broken = fixture({ negotiate: async () => { throw new Error('Connection refused'); } }), failed = new StudioRealtime(broken.options);
  await assert.rejects(failed.start(), /Connection refused/); assert.ok(broken.tracks.every((track) => track.stopped)); assert.equal(failed.active, false);
});

test('an open voice session reports silent microphone input and recovers when speech arrives', async () => {
  const { StudioRealtime } = await modulePromise;
  const statuses = [], f = fixture({ onStatus: status => statuses.push(status) });
  const voice = new StudioRealtime(f.options); await voice.start();
  voice.pc.getStats = async () => new Map([[1, { type: 'media-source', kind: 'audio', totalAudioEnergy: 0, totalSamplesDuration: 12 }]]);
  await voice.checkInput(voice.generation);
  assert.match(statuses.at(-1).message, /No microphone signal/);
  assert.equal(voice.active, true);
  await voice.receive('{"type":"input_audio_buffer.speech_started"}');
  assert.equal(statuses.at(-1).message, 'Listening…');
  await voice.checkInput(voice.generation);
  assert.equal(statuses.at(-1).message, 'Listening…');
  await voice.receive('{"type":"input_audio_buffer.speech_stopped"}');
  assert.match(statuses.at(-1).message, /Heard you/);
  voice.stop();
});
