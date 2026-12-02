// WebRTC carries audio; only bounded sketch proposals cross the app bridge.
// This client never receives an API key and has no Blender mutation method.
export class StudioRealtime {
  constructor({ negotiate, cancelNegotiation, onStatus = () => {}, onTranscript = () => {}, onAssistant = () => {}, onSpeechStart = () => {}, onProposal,
    mediaDevices = globalThis.navigator?.mediaDevices, PeerConnection = globalThis.RTCPeerConnection,
    audioFactory = () => new Audio(), inputCheckMs = 12000 }) {
    Object.assign(this, { negotiate, cancelNegotiation, onStatus, onTranscript, onAssistant, onSpeechStart, onProposal, mediaDevices, PeerConnection, audioFactory, inputCheckMs });
    this.generation = 0; this.active = false; this.connecting = false; this.calls = new Set();
  }
  status(phase, message) { this.onStatus({ phase, message }); }
  async checkInput(generation) {
    if (generation !== this.generation || this.heardSpeech) return;
    let audioStats;
    try { audioStats = [...(await this.pc?.getStats() || []).values()].find((s) => s.type === 'media-source' && s.kind === 'audio'); } catch {}
    if (generation !== this.generation || this.heardSpeech) return;
    this.waitingForInput = true;
    const silent = audioStats?.totalSamplesDuration > 0
      && audioStats.totalAudioEnergy / audioStats.totalSamplesDuration < 0.000004;
    this.status('input', silent
      ? 'No microphone signal. Check Sound → Input in System Settings, or type your idea.'
      : 'No speech detected yet. Speak again, choose Local dictation, or type your idea.');
  }
  async start() {
    if (this.active || this.connecting) return;
    const generation = ++this.generation;
    this.connecting = true; this.status('connecting', 'Connecting Realtime voice…');
    try {
      if (!this.mediaDevices?.getUserMedia || !this.PeerConnection) throw new Error('Realtime voice is unavailable in this window.');
      const stream = await this.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (generation !== this.generation) { stream.getTracks().forEach((track) => track.stop()); return; }
      this.stream = stream;
      const pc = this.pc = new this.PeerConnection();
      const audio = this.audio = this.audioFactory(); audio.autoplay = true;
      pc.ontrack = (event) => { if (generation === this.generation && event.streams?.[0]) { audio.srcObject = event.streams[0]; void audio.play?.().catch(() => {}); } };
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      pc.onconnectionstatechange = () => {
        if (generation !== this.generation) return;
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) { this.stop(); this.status('error', 'Voice disconnected. Start it again when you’re ready.'); }
      };
      const dc = this.dc = pc.createDataChannel('oai-events');
      dc.onmessage = (event) => { if (generation === this.generation) void this.receive(event.data, generation); };
      dc.onopen = () => {
        if (generation !== this.generation) return;
        this.active = true; this.connecting = false; this.status('listening', 'Realtime voice is on. Describe your model.');
        this.inputTimer = setTimeout(() => void this.checkInput(generation), this.inputCheckMs);
        this.inputTimer.unref?.();
        this.send({ type: 'response.create', response: { instructions: 'Briefly introduce yourself as Rivet and ask what the user would like to model. Do not call a tool until they describe a model.' } });
      };
      dc.onclose = () => { if (generation === this.generation) { this.stop(); this.status('idle', 'Voice session ended.'); } };
      const offer = await pc.createOffer();
      if (generation !== this.generation) return;
      await pc.setLocalDescription(offer);
      if (generation !== this.generation) return;
      const answer = await this.negotiate({ sdp: offer.sdp });
      if (generation !== this.generation) return;
      if (typeof answer?.sdp !== 'string' || !answer.sdp.startsWith('v=0')) throw new Error('Realtime returned an invalid voice connection.');
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      if (generation !== this.generation) return;
      // A connection that never opens must not leave the microphone running.
      this.timer = setTimeout(() => { if (generation === this.generation && !this.active) { this.stop(); this.status('error', 'Voice could not connect. Try again.'); } }, 20000);
    } catch (error) {
      if (generation !== this.generation) return;
      this.stop(); this.status('error', error?.message || 'Voice could not connect.');
      throw error;
    }
  }
  send(event) { if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(event)); }
  async receive(raw, generation = this.generation) {
    if (generation !== this.generation || typeof raw !== 'string' || raw.length > 100000) return;
    let event; try { event = JSON.parse(raw); } catch { return; }
    if (!event || typeof event !== 'object') return;
    if (event.type === 'error') { this.status('error', 'The voice service could not complete that turn. Try again.'); return; }
    if (event.type === 'input_audio_buffer.speech_started' || event.type === 'conversation.item.input_audio_transcription.completed') {
      this.heardSpeech = true;
      this.waitingForInput = false;
      clearTimeout(this.inputTimer);
    }
    if (event.type === 'input_audio_buffer.speech_started') { this.onSpeechStart(); this.status('listening', 'Listening…'); }
    if (event.type === 'input_audio_buffer.speech_stopped') this.status('thinking', 'Heard you. Rivet is thinking…');
    if (event.type === 'conversation.item.input_audio_transcription.completed' && typeof event.transcript === 'string') this.onTranscript(event.transcript.slice(0, 2000));
    if (event.type === 'conversation.item.input_audio_transcription.failed') this.status('error', 'Could not understand that. Speak again or type your idea.');
    if (event.type === 'response.output_audio_transcript.done' && typeof event.transcript === 'string') {
      if (!this.waitingForInput) this.status('listening', 'Realtime voice is on. Describe your model.');
      this.onAssistant(event.transcript.slice(0, 2000));
    }
    if (event.type !== 'response.function_call_arguments.done') return;
    if (event.name !== 'propose_sketch' || typeof event.call_id !== 'string' || !event.call_id || event.call_id.length > 128 || this.calls.has(event.call_id) || this.calls.size >= 20) return;
    this.calls.add(event.call_id);
    let output;
    try {
      if (typeof event.arguments !== 'string' || event.arguments.length > 5000) throw new Error('Please describe a shorter model idea.');
      const args = JSON.parse(event.arguments);
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some((key) => key !== 'brief') || typeof args.brief !== 'string' || !args.brief.trim() || args.brief.length > 2000) throw new Error('Please describe one model idea.');
      this.status('thinking', 'Sketching your idea…');
      const result = await this.onProposal(args.brief.trim());
      const concept = result?.concept;
      output = { ok: true, title: concept?.title || 'Concept', parts: concept?.parts?.length || 0, message: 'The sketch is ready for review. It has not been sent to Blender.' };
    } catch { output = { ok: false, message: 'The sketch could not be generated. Ask the user to check the app notice and try again.' }; }
    if (generation !== this.generation) return;
    this.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: event.call_id, output: JSON.stringify(output) } });
    this.send({ type: 'response.create' });
    this.status('listening', 'Realtime voice is on. Refine the sketch or end voice.');
  }
  stop() {
    ++this.generation; this.active = false; this.connecting = false; clearTimeout(this.timer); this.timer = null;
    clearTimeout(this.inputTimer); this.inputTimer = null; this.heardSpeech = false; this.waitingForInput = false;
    if (this.dc) { this.dc.onmessage = null; this.dc.onopen = null; this.dc.onclose = null; try { this.dc.close(); } catch {} }
    if (this.pc) { this.pc.ontrack = null; this.pc.onconnectionstatechange = null; try { this.pc.close(); } catch {} }
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.audio) { this.audio.pause?.(); this.audio.srcObject = null; }
    this.dc = this.pc = this.stream = this.audio = null; this.calls.clear();
    try { const result = this.cancelNegotiation?.(); result?.catch?.(() => {}); } catch {}
  }
  dispose() { this.stop(); }
}
