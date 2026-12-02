import { SketchPreview } from './studio-sketch-preview.js';
import { StudioRealtime } from './studio-realtime.js';

export function setupWorkflow({ bridge, navigation, getState, onChange, tell, guide }) {
  const $ = (id) => document.getElementById(id);
  const preview = new SketchPreview($('sketch-preview'), { onSelect: choosePart });
  let previewId = null, accountId = null, voicePhase = 'idle', voiceMessage = '', localRecording = false, startingLocal = false, localToken = 0, uiBusy = false;
  let reference = null, referenceEpoch = 0;
  let selectedPartId = null, voiceTarget, localTarget = null;
  const ownsComposer = () => $('tab-design').getAttribute('aria-selected') === 'true';
  const state = () => getState();
  const auth = () => state().chatgpt || { session: { status: 'disconnected', sharing: false }, models: [], profiles: [], realtime: {} };
  const canGenerate = () => auth().session?.status === 'connected' && Boolean(auth().selectedModel);
  const currentPreview = () => state().concepts?.concept;
  const activeBrief = () => $(selectedPartId ? 'part-edit-brief' : 'design-brief');
  function selectedTarget() {
    const current = currentPreview();
    return current?.concept.parts.some((part) => part.id === selectedPartId) ? { id: current.id, partId: selectedPartId } : null;
  }
  function choosePart(id) {
    if (state().concepts?.busy || uiBusy) return;
    const next = currentPreview()?.concept.parts.some((part) => part.id === id) ? id : null;
    if (next !== selectedPartId) $('part-edit-brief').value = '';
    selectedPartId = next;
    onChange();
  }
  const log = (speaker, text) => {
    if (!text) return;
    const item = document.createElement('li'), label = document.createElement('strong'), copy = document.createElement('span');
    label.textContent = speaker; copy.textContent = String(text).slice(0, 2000); item.append(label, copy); $('conversation-log').append(item);
    while ($('conversation-log').children.length > 8) $('conversation-log').firstElementChild.remove();
  };
  const recorder = new window.StudioAudio.CaptureRecorder({ onLimit: () => void finishDictation() });
  const realtime = new StudioRealtime({
    negotiate: (offer) => bridge.realtimeConnect(offer), cancelNegotiation: () => bridge?.realtimeCancel?.(),
    onStatus: ({ phase, message }) => { voicePhase = phase; voiceMessage = message; if (phase === 'thinking') guide.thinking(); else if (phase === 'listening') guide.listening(); else if (phase === 'error' || phase === 'input') guide.feedback(message, { error: phase === 'error' }); onChange(); },
    onTranscript: (text) => log('You', text),
    onAssistant: (text) => { log('Rivet', text); guide.feedback(text); },
    onSpeechStart: () => { voiceTarget = selectedTarget(); },
    onProposal: (brief) => {
      const target = voiceTarget === undefined ? selectedTarget() : voiceTarget;
      voiceTarget = undefined;
      return generateSketch(brief, { fromVoice: true, target });
    },
  });
  function stopVoice() {
    realtime.stop(); ++localToken; recorder.cancel(); localRecording = startingLocal = false; voicePhase = 'idle'; voiceMessage = ''; voiceTarget = undefined; localTarget = null;
  }
  async function request(callback) {
    try { return await callback(); } catch (error) { tell(error?.message || 'That request could not be completed.', 'error'); return null; }
  }
  function populate(select, entries, selected) {
    const key = JSON.stringify(entries);
    if (select.dataset.options !== key) {
      select.replaceChildren(...entries.map(([value, label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; return option; }));
      select.dataset.options = key;
    }
    if (selected != null) select.value = selected;
  }
  function render(appState = state()) {
    const chat = auth(), session = chat.session || {}, sketch = appState.concepts || {};
    const design = ownsComposer(), connecting = session.status === 'connecting';
    document.querySelector('.app-shell').dataset.view = document.querySelector('[role=tab][aria-selected=true]')?.dataset.view || 'design';
    $('voice-mode').hidden = !design;
    const nextAccountId = session.status === 'connected' ? session.profileId || null : null;
    if (accountId !== null && accountId !== nextAccountId) {
      stopVoice(); $('conversation-log').replaceChildren(); $('design-brief').value = ''; $('prompt').value = '';
      selectedPartId = null; $('part-edit-brief').value = '';
      showReference(null);
    }
    accountId = nextAccountId;
    if ((session.status !== 'connected' || !chat.realtime?.available) && (realtime.active || realtime.connecting)) stopVoice();
    $('account-shortcut').textContent = session.status === 'connected' ? (session.identity?.name || 'ChatGPT account') : connecting ? 'Connecting…' : 'Continue with ChatGPT';
    $('account-shortcut').disabled = Boolean(uiBusy || connecting);
    $('chatgpt-status').textContent = session.status === 'connected' ? 'Connected' : connecting ? 'Connecting…' : session.status === 'reauth_required' ? 'Reconnect' : 'Not connected';
    $('chatgpt-description').textContent = session.status === 'connected'
      ? `Connected${session.identity?.email ? ` as ${session.identity.email}` : ''}. Sketching and voice use your ChatGPT account.`
      : 'Connect your ChatGPT account to generate sketches and speak with Rivet.';
    $('chatgpt-sign-in').hidden = session.status === 'connected';
    $('chatgpt-sign-in').textContent = 'Continue with ChatGPT';
    $('chatgpt-sign-in').disabled = Boolean(uiBusy || chat.busy || connecting);
    $('chatgpt-cancel').hidden = !connecting && !uiBusy;
    $('chatgpt-connected').hidden = session.status !== 'connected';
    populate($('chatgpt-profile'), (chat.profiles || []).map((profile) => [profile.id, profile.identity?.email || profile.label]), session.profileId);
    populate($('chatgpt-model'), (chat.models || []).map((model) => [model.slug, model.displayName]), chat.selectedModel);
    $('chatgpt-profile').disabled = Boolean(chat.busy || uiBusy);
    $('chatgpt-model').disabled = Boolean(chat.busy || uiBusy);
    $('plan-usage-label').textContent = 'Using ChatGPT account';
    $('chatgpt-error').hidden = !chat.error;
    $('chatgpt-error').textContent = chat.error?.message || '';
    $('realtime-availability').textContent = chat.realtime?.detail || 'Connect ChatGPT to enable Realtime voice.';
    $('composer-usage').hidden = !design || session.status !== 'connected';
    const current = sketch.concept;
    const parts = current?.concept.parts || [];
    const selectedPart = parts.find((part) => part.id === selectedPartId);
    if (!selectedPart) selectedPartId = null;
    if ((current?.id || null) !== previewId) {
      previewId = current?.id || null; preview.setConcept(current?.concept || null);
      $('concept-title').textContent = current?.concept?.title || 'Perspective · Concept preview';
      $('concept-parts').textContent = `${current?.concept?.parts?.length || 0} objects`;
      $('concept-description').textContent = current?.concept?.description || 'Speak or type an idea below. Review the sketch before creating geometry in Blender.';
      $('sketch-empty').hidden = Boolean(current);
    }
    preview.setSelection(selectedPartId);
    $('concept-scope').hidden = !current;
    populate($('concept-part'), [['', 'Whole sketch'], ...parts.map((part) => [part.id, part.name])], selectedPartId || '');
    $('concept-part').disabled = Boolean(sketch.busy || uiBusy);
    $('undo-sketch').disabled = !sketch.canUndo || Boolean(sketch.busy || uiBusy);
    $('part-brief').hidden = !selectedPart;
    $('whole-brief').hidden = Boolean(selectedPart);
    $('part-edit-label').textContent = selectedPart ? `Change ${selectedPart.name}` : 'What should change?';
    $('concept-phase').textContent = sketch.busy ? 'Generating…' : current ? 'Ready for review' : 'No concept';
    $('generate-sketch').textContent = selectedPart ? 'Preview change' : current ? 'Refine sketch' : 'Generate sketch';
    $('generate-sketch').disabled = !canGenerate() || Boolean(sketch.busy || uiBusy) || !activeBrief().value.trim();
    $('cancel-sketch').hidden = !sketch.busy;
    $('reference-add').disabled = $('reference-remove').disabled = Boolean(sketch.busy || uiBusy);
    $('send-to-blender').disabled = !current || Boolean(sketch.busy || appState.busy || appState.lesson || uiBusy) || !appState.connected;
    $('concept-notice').textContent = sketch.error || (!appState.connected && current ? 'Connect Blender to send this sketch. You can keep refining it here.' : 'Creates editable meshes in a new Blender scene. Your current scene stays intact.');
    if (!design) {
      $('prompt').placeholder = 'Change the selected part…'; $('prompt-label').textContent = 'Ask for one Blender change'; $('send-prompt').setAttribute('aria-label', 'Send Blender command');
      return;
    }
    const voiceRunning = realtime.active || realtime.connecting || localRecording || startingLocal;
    $('prompt').disabled = Boolean(sketch.busy || uiBusy);
    $('prompt').placeholder = selectedPart ? `Change ${selectedPart.name}…` : current ? 'Refine your sketch…' : 'Describe a model…';
    $('prompt-label').textContent = selectedPart ? `Change ${selectedPart.name}` : 'Describe your model';
    $('send-prompt').setAttribute('aria-label', selectedPart ? 'Preview change to selected part' : current ? 'Refine sketch' : 'Generate sketch');
    $('send-prompt').disabled = !canGenerate() || Boolean(sketch.busy || uiBusy) || !$('prompt').value.trim();
    const voiceMode = $('voice-mode').value;
    $('talk-button').disabled = !voiceRunning && Boolean(uiBusy || sketch.busy);
    $('talk-button').classList.toggle('is-recording', voiceRunning);
    $('talk-label').textContent = localRecording ? 'Done' : voiceRunning ? 'End' : session.status !== 'connected' ? 'Connect' : voiceMode === 'realtime' && !chat.realtime?.available ? 'Set up' : 'Talk';
    $('talk-button').setAttribute('aria-label', voiceRunning ? 'End voice session' : voiceMode === 'realtime' ? 'Start Realtime voice' : 'Dictate your design idea');
    $('voice-note').textContent = voiceMessage || (session.status !== 'connected' ? 'Connect ChatGPT in Account to generate a sketch.'
      : voiceMode === 'realtime' ? chat.realtime?.available ? 'ChatGPT Realtime voice. End voice at any time.' : 'Connect ChatGPT in Account, or select local dictation.'
      : appState.voice?.ready ? 'Local dictation. Press Done to generate your sketch.' : 'Local speech is starting. You can type an idea.');
  }
  async function generateSketch(brief, { fromVoice = false, target = selectedTarget() } = {}) {
    if (!canGenerate()) { navigation.show('account', { focus: true }); throw new Error('Connect ChatGPT to generate a sketch.'); }
    if (typeof brief !== 'string' || !brief.trim()) throw new Error('Describe a model first.');
    const current = currentPreview();
    const part = target && current?.id === target.id && current.concept.parts.find((item) => item.id === target.partId);
    if (target && !part) throw new Error('The sketch changed. Select the part and try again.');
    if (!target || target.partId === selectedPartId) $(target ? 'part-edit-brief' : 'design-brief').value = brief.slice(0, 2000);
    onChange();
    if (!fromVoice) log('You', brief);
    guide.thinking();
    try {
      const result = await bridge.generateConcept({ brief: brief.trim(), ...(reference ? { reference } : {}), ...(target ? { target } : {}) });
      const message = part
        ? `${part.name} updated in the preview. The rest of the sketch stayed the same.`
        : `${result.concept.title} is ready. Review it, then send it to Blender when you’re happy.`;
      guide.feedback(message);
      log('Rivet', message);
      return result;
    } catch (error) { guide.feedback(error?.message || 'The sketch could not be generated.', { error: true }); throw error; }
  }
  function referenceStatus(message) {
    $('reference-status').textContent = message;
    $('reference-status').hidden = !message;
  }
  function showReference(data) {
    ++referenceEpoch; reference = data;
    $('reference-file').value = '';
    const image = $('reference-preview');
    if (data) image.src = data;
    else image.removeAttribute('src');
    image.hidden = !data;
    $('reference-remove').hidden = !data;
    $('reference-indicator').textContent = data ? 'Image attached' : '';
    referenceStatus(data ? 'Attached for your next sketch.' : '');
  }
  async function attachReference(file) {
    const epoch = ++referenceEpoch;
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      referenceStatus('Choose a JPG, PNG, or WebP image under 10 MB.'); return;
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      if (epoch !== referenceEpoch) return;
      const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      showReference(canvas.toDataURL('image/jpeg', 0.84));
    } catch {
      if (epoch === referenceEpoch) referenceStatus('Could not open this image. Try a different JPG, PNG, or WebP.');
    } finally { bitmap?.close(); }
  }
  async function submitComposer() {
    const brief = $('prompt').value.trim();
    if (!brief) return;
    const result = await request(() => generateSketch(brief));
    if (result) { $('prompt').value = ''; onChange(); }
  }
  async function finishDictation() {
    if (!localRecording) return;
    localRecording = false; const token = localToken;
    voicePhase = 'thinking'; voiceMessage = 'Transcribing your idea…'; onChange();
    try {
      const clip = await recorder.stop();
      if (token !== localToken) return;
      const result = await bridge.transcribe({ audio: clip.base64 });
      if (token !== localToken) return;
      await generateSketch(result.text, { target: localTarget });
    } catch (error) { if (token === localToken) tell(error?.message || 'I could not hear that. Try typing your idea.', 'error'); }
    finally { if (token === localToken) { voicePhase = 'idle'; voiceMessage = ''; onChange(); } }
  }
  async function toggleVoice() {
    if (localRecording) return finishDictation();
    if (startingLocal || realtime.active || realtime.connecting) { stopVoice(); onChange(); return; }
    if (auth().session?.status !== 'connected') { navigation.show('account', { focus: true }); return; }
    if ($('voice-mode').value === 'realtime') {
      if (!auth().realtime?.available) { navigation.show('account', { focus: true }); return; }
      await request(() => realtime.start()); return;
    }
    if (!state().voice?.ready) { tell('Local dictation is not ready. Type an idea or connect ChatGPT voice.', 'error'); return; }
    const token = ++localToken; localTarget = selectedTarget(); startingLocal = true; onChange();
    try {
      await recorder.start();
      if (token !== localToken) { recorder.cancel(); return; }
      localRecording = true; voiceMessage = 'Listening locally. Press Done when finished.'; guide.listening();
    } catch (error) { if (token === localToken) tell(error?.message || 'Microphone could not start.', 'error'); }
    finally { if (token === localToken) { startingLocal = false; onChange(); } }
  }
  $('generate-sketch').addEventListener('click', () => void request(() => generateSketch(activeBrief().value)));
  $('concept-part').addEventListener('change', () => choosePart($('concept-part').value));
  $('part-edit-brief').addEventListener('input', onChange);
  $('undo-sketch').addEventListener('click', () => {
    const current = currentPreview();
    if (current) void request(async () => {
      await bridge.undoConcept({ id: current.id });
      guide.feedback('The previous sketch is back.');
    });
  });
  $('reference-add').addEventListener('click', () => { $('reference-file').value = ''; $('reference-file').click(); });
  $('reference-file').addEventListener('change', () => void attachReference($('reference-file').files?.[0]));
  $('reference-remove').addEventListener('click', () => showReference(null));
  $('design-brief').addEventListener('input', onChange);
  $('cancel-sketch').addEventListener('click', () => void request(() => bridge.cancelConcept()));
  $('reset-sketch-view').addEventListener('click', () => preview.resetView());
  $('send-to-blender').addEventListener('click', async () => {
    const current = state().concepts?.concept;
    if (!current || uiBusy) return;
    stopVoice(); uiBusy = true; onChange();
    try {
      const result = await bridge.sendConcept({ id: current.id, revision: state().snapshot?.revision });
      if (!result?.ok) throw new Error(result?.message || 'Blender could not receive the sketch.');
      navigation.show('workshop'); $('parts-browser').open = true;
      guide.feedback('Your concept is in a new Blender scene. Pick a part to keep modeling.');
      tell('Sent to Blender as editable geometry.');
      $('parts-browser').querySelector('summary').focus();
    } catch (error) { tell(error?.message || 'Could not send to Blender.', 'error'); }
    finally { uiBusy = false; onChange(); }
  });
  $('account-shortcut').addEventListener('click', () => navigation.show('account', { focus: true }));
  $('chatgpt-sign-in').addEventListener('click', async () => {
    stopVoice(); uiBusy = true; onChange();
    await request(() => bridge.chatgptSignIn({}));
    uiBusy = false; onChange();
  });
  $('chatgpt-cancel').addEventListener('click', () => { void bridge.chatgptCancelSignIn(); });
  $('chatgpt-sign-out').addEventListener('click', () => { stopVoice(); void request(() => bridge.chatgptSignOut()); });
  $('chatgpt-profile').addEventListener('change', () => { stopVoice(); void request(() => bridge.chatgptSelectProfile($('chatgpt-profile').value)); });
  $('chatgpt-model').addEventListener('change', () => void request(() => bridge.chatgptSelectModel($('chatgpt-model').value)));
  for (const id of ['chatgpt-manage', 'composer-usage']) $(id).addEventListener('click', () => void request(() => bridge.chatgptManageUsage()));
  $('voice-mode').addEventListener('change', () => { stopVoice(); onChange(); });
  const onView = () => { if (!ownsComposer()) stopVoice(); preview.resize(); onChange(); };
  document.addEventListener('studio:view-change', onView);
  function handleEscape() {
    if (realtime.active || realtime.connecting || localRecording || startingLocal) { stopVoice(); onChange(); return true; }
    if (ownsComposer() && state().concepts?.busy) { void bridge.cancelConcept(); return true; }
    return false;
  }
  function dispose() { stopVoice(); realtime.dispose(); preview.dispose(); document.removeEventListener('studio:view-change', onView); }
  return { ownsComposer, render, submitComposer, toggleVoice, handleEscape, dispose };
}
