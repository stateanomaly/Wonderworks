# Wonderworks Studio

Wonderworks is a Blender-inspired design and engineering workspace, with a flying guide built from our native Blender character. Its dark gray surfaces, Inter typography, and blue selections echo Blender's default interface. It opens a control panel beside a real Blender window. `npm start` opens the unified app.

## Open it

Double-click **Launch Wonderworks.command** in the repository root, or run:

```sh
cd companion
npm start
```

In **Model**, click **Build a rover** to start our original Rolling Rover activity. Change wheel diameter, wheelbase, or track width in millimeters, then inspect the real geometry measurements. Try “set track width to 54 mm” and compare its −1 mm side overlap with the default 4 mm gap at 64 mm. “What is the side clearance?” reads the measured value. Pick a part in Blender or open **Pick a part** in the panel for individual edits. Undo an individual geometry edit to restore the coherent template controls. Open **Lessons → Rolling Rover · predict and explain** for the original prediction and explanation prompts. Press **Talk**, speak one change, then press **Done**. Escape cancels recording or an interpretation that has not reached Blender.

The **Design** workspace is a separate idea-to-blockout path:

1. In **Account**, choose **Continue with ChatGPT** and sign in. Model choices come from the available ChatGPT catalog; Wonderworks prefers an available Luna model by default.
2. In **Design**, describe an idea to Rivet with **Realtime voice**, or type it. Realtime voice uses standard WebRTC audio. Its only tool can propose a sketch brief; it cannot make Blender changes.
3. Optionally open **Concept image → Choose image** to attach a JPG, PNG, or WebP from your computer, including art you made in Midjourney. The file stays local until you request a sketch. Wonderworks sends a resized copy with the brief, then previews the returned primitives, tapered forms, and custom meshes locally. Review or refine the result.
4. Choose **Send to Blender** to create editable geometry in a new Blender scene. Your previous scene stays in the file. The send button is the explicit point at which the concept changes Blender.

To change one part, click it in the preview or choose it in the **Edit** menu. Then say or type a change, such as “make this cape longer.” The update affects only that part. Use **Undo sketch edit** to restore the previous preview, or choose **Whole sketch** to refine the overall design again. These preview edits do not change Blender until you send the sketch.

The result is an editable starting model; a concept image guides its silhouette and details. Use Blender to refine the surfaces, proportions, and materials. If Realtime reports no microphone signal, check **System Settings → Sound → Input** and try speaking again. Local dictation is available as an explicit voice-mode choice. It records speech locally for transcription and then uses the same signed-in ChatGPT sketch service; if local speech is not ready, type the idea instead.

Design account sign-in and sketch generation use an experimental adapter to nonpublic ChatGPT subscription endpoints. It uses OAuth at `https://auth.openai.com`, generates sketches through `chatgpt.com/backend-api/codex/responses`, and negotiates standard WebRTC Realtime voice through `chatgpt.com/backend-api/codex/realtime/calls` (without AVAS). Wonderworks keeps encrypted tokens in its own Electron app data using Electron `safeStorage` and never borrows Codex CLI credentials. No separate API key is used for this Design flow. Because the service endpoints are private, they may change, and an account or request may be declined. Live sign-in, WebRTC transcription and the sketch tool were verified with a prerecorded synthetic utterance; the physical microphone is separate. A live reference request also returned a validated sketch with a custom mesh.

The older local voice and command path remains available for workshop edits and guided mode. Initial setup is explicit:

```sh
cd voice
./setup.sh --download-model
./setup-text.sh
```

The models are downloaded on this development machine. The app starts their local services and shows voice readiness. This local command path does not require ChatGPT sign-in or an API key. Simple typed commands and mouse controls work without either model. Microphone access is requested only when you press Talk; allow the macOS microphone prompt to use voice. Spoken confirmations use the system voice. These local-service settings are separate from the Design account and Realtime voice settings above. Packaged voice distribution still needs its local runtime and model installer.

## Guided lessons

The car demo includes Rivet's recorded welcome, build steps, and color-specific celebrations. Its narration, buttons, and typed commands work offline without an account, API key, or connected model. Talk is available when the local speech-recognition service is running.

For built-in workshop confirmations outside the car demo, you can still configure `ELEVENLABS_API_KEY` or `elevenLabsApiKey` and choose a voice with `ELEVENLABS_VOICE_ID` or `elevenLabsVoiceId`. Development uses the ignored `companion/config.json`. Packaged apps use the config in their user data folder. The app falls back to system speech if a recording or synthesized clip fails.

Double-click **Launch Car Demo.command**, or open **Lessons → Build a car with Rivet → Start building**. Rivet reads five short steps aloud. Have the child add the body, wheels, and cabin, pick a paint color, then finish with lights. Watch each part appear in the Blender window. Use **Hear step** to replay a prompt. The buttons and typed commands work without an account. **Talk** uses local speech when it’s ready. Try “add four wheels” during the wheel step or “paint it blue” during the paint step.

The car’s parts are editable Blender objects in a separate scene. Choose **File → Save As** in Blender to keep the car. **Back to workshop** returns to the scene you had open before the demo.

Rivet makes brief, click-through flights on the display running the car demo. Watch Rivet draw attention to Blender and settle beside your next action. The caption and control highlight stay available with Reduce Motion enabled.

Open **Lessons**, then **Choose a lesson** to select the car or snowman tutorial. Rivet guides the child inside the live Blender window with narration and verification of Blender actions. A lesson opens a fresh scene, preserving the workshop model. **Back to workshop** disarms tutorial checks, closes the guide overlay, and restores the previous scene. The lesson model remains in the Blender file; use Blender’s scene selector to revisit it and save the file to keep all scenes. Workshop commands are disabled until the return is confirmed.

The car and snowman tutorials are introductory modeling practice. The original Rolling Rover activity supplies the engineering questions, real measurements, and clearance checks. This prototype does not yet provide a free-form conversational tutor.

## Creations and printing

Open **Files** to save or export. Save writes a new `.blend` copy; Export writes a unique STL, with numeric coordinates in millimetres. **Open Creations** opens the output folder (`output/engineering-lab` in development). Export joins overlapping parts on a temporary mesh and leaves the editable parts intact. Separated pieces can remain disconnected; a grown-up should check the model in a slicer, choose supports and settings, and supervise the printer. The mesh check does not certify printability.

Undo and Redo cover the last twenty app edits. Mouse selection changes the target of the next request. A manual geometry/transform edit in Blender clears app history so an old checkpoint cannot overwrite the manual work. Regular Blender tools and their own undo remain available.

## Original engineering content

The executable starter, parameter relationships, and [Rolling Rover activity](../quests/originals/rolling-rover/lesson.json) are original Wonderworks material. The app loads the lesson prompts from that file; it does not grade understanding. The `carmsmd` reference archive in Downloads supplies a car-modeling sequence, reviewed separately from our original content. No third-party frames or narration are copied into this engineering mode.

The rover is a static geometry model. Side gaps and axle placement checks do not simulate rolling, balance, load capacity, bearings, or print tolerances. The exported combined STL is a display model, not a kit of functional moving parts. A future build-and-test course needs separate part exports, actual fit tests, and explicit simulations where appropriate.

## Implementation boundaries

The workshop and guided lessons share one Blender connection on loopback port 41800. The standalone legacy guide keeps 41797. Local audio uses 41801 and local language uses 41802, protected with a fresh per-run token. Audio and prompts are not saved by the studio. Models can only propose allowlisted actions; Blender validates object IDs, bounds and the scene revision before applying a change. A timed-out or disconnected edit is never automatically retried.

Local workshop speech remains separate from Design's account-backed Realtime voice. The Realtime adapter follows the standard WebRTC call shape and the Cells subscription approach, but uses nonpublic ChatGPT endpoints rather than a public Realtime API. Jev is not required on either path.

The [product architecture](../design/product-direction.md#provider-contracts) describes future replaceable providers for speech, concept imagery, image understanding, planning, and tutoring. The current Design preview renders validated primitive, loft, and indexed mesh data in local Three.js. Attached images are optional visual references rather than output assets. Shared lesson state, scene verification, and action validation belong to Wonderworks; provider adapters handle model-specific formats. Configurable provider selection and the adaptive tutoring controller remain planned work.

This is a desktop development prototype. The app packaging includes the new source assets, but standalone voice distribution needs a packaged local Python runtime and a model-install location; the development launcher uses the environment under `voice/`. Children's speech accuracy and response time must be evaluated with actual ages 7–9.

## Verification

```sh
cd companion
npm test
npm run studio:smoke
npm run studio:ui
```

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python addon/tests/test_studio_bg.py
python3 -m unittest discover -s voice -p 'test_*.py'
```

See [the voice runtime guide](../voice/README.md) for setup and real model smoke tests.
