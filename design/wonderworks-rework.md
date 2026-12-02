# Wonderworks rework

## Identity

Wonderworks is the app. **Imagine it. Make it.** is the main tagline; **Big ideas. Little beginnings.** is the welcome sentiment. Rivet remains the mint-and-coral flying mechanical companion, with folding rotors and retractable landing feet.

The GitHub repository is `stateanomaly/Wonderworks`. The development checkout may retain its old `MSMD-Player` directory name. Legacy launchers, protocol names, environment variables, storage identifiers, and Python tools remain compatible; the primary launcher and Electron product name are Wonderworks.

## Session work brought together

| Session | Decisions and working assets carried forward |
| --- | --- |
| Brainstorm app and character names | Wonderworks + Rivet; both accepted taglines |
| Explore a kid-friendly Blender layer | Live Blender workshop, local speech and bounded commands, original Rolling Rover, measurements and clearance checks, undo/redo, save/export, car and snowman lessons that preserve the workshop scene |
| Explore a kid-friendly Blender layer — character work | Native editable Rivet Blender model, controls, folding/flight concepts, tested motion, and rendered animation frames |
| Design Kids’ Voice Modeling System | Talk → design → guided modeling as the product goal; visible references and achievable plans; import-first concept workflow |
| Blender styling and Design flow | Blender's native gray surfaces, Inter typography, and blue selection; app-owned ChatGPT sign-in; standard Realtime WebRTC voice; local Three.js primitive sketch; explicit send to an editable blockout in a new scene |
| Build an LFM Blender Tutor | One-step teaching, scene-based completion evidence, mistake recovery, model-independent provider interfaces, and evaluation before training |
| Existing MSMD work | Python player and robot tools, browser lesson catalogs, tutorial content generation, hotspot/input behavior, and guided Blender verification |

All of these sessions used the same checkout. Their source and assets are retained here; no history rewrite or wholesale replacement is needed to combine them.

## Current experience

The workshop is the main desktop entry point. Rivet accompanies the child while they design, build, measure, change, learn, and save. The Design flow uses ChatGPT account sign-in, standard WebRTC Realtime voice, and a local Three.js preview of a structured primitive sketch. Only the child's explicit **Send to Blender** action creates an editable blockout, in a new scene that preserves the prior scene. Blender remains a real adjacent application. The browser player remains available for guided input practice, and the original Python player is documented in `docs/legacy-msmd.md`.

The UI rework began from an AIDesigner artifact and ports its structure into the existing Electron HTML/CSS/JavaScript renderer. The current visual direction follows Blender's default grays, Inter typography, and blue selection accents. Existing IPC and validated Blender actions remain the authority. Connection status, microphone readiness, lesson progress, and engineering checks come from actual application state.

## Product boundaries

Bounded commands, measured rover relationships, authored guided lessons, and the primitive sketch-to-blockout path are implemented. The sketch is structured primitive data shown in Three.js; it is not a raster concept image, detailed generated mesh, or adaptive lesson. The full conversational design tutor remains future work, as specified in `product-direction.md`. An attractive interface does not implement novel lesson planning, persistent reference state, runtime provider switching, or evidence of a child’s understanding.

The current Design account adapter follows the Cells subscription approach: OAuth with `https://auth.openai.com`, model discovery through the ChatGPT catalog, sketch generation through `chatgpt.com/backend-api/codex/responses`, and standard WebRTC voice negotiation through `chatgpt.com/backend-api/codex/realtime/calls`. It stores encrypted credentials in Wonderworks' own Electron storage through `safeStorage` and never borrows Codex CLI credentials. The adapter uses nonpublic ChatGPT endpoints, which can change, and account access can be declined; it is not a public Realtime API integration. Realtime tools can only propose a sketch brief, and the app keeps Blender mutation behind the child's explicit send action. Keep speech recognition, synthesis, images, vision, planning, and tutoring separate behind replaceable providers. Application-owned state and Blender checks must survive provider changes. Do not automatically route local work to a cloud provider.

## First complete tutoring slice

Extend the existing primitive sketch flow into the first complete tutoring slice, using the original rover activity as the teaching baseline: capture a brief, agree on supported parts, teach one manual step at a time, verify the real scene, recover from a mistake, and save a resumable project. Preserve design intent and distinguish child actions from app demonstrations. Compare local Liquid candidates and a stronger hosted baseline on the same scenarios before choosing models or preparing fine-tuning data.

A primitive creature can follow through the same controller. The editable Rivet model is also a future original lesson source.

## AIDesigner adoption record

- Prompt: a calm, tactile, inventive workshop companion for ages 7–9, 380–460 px wide, with real rover controls, progressive disclosure, and a persistent Rivet conversation dock. The full prompt is stored with the run.
- Local run: `.aidesigner/runs/2026-10-30T20-47-47-712Z-wonderworks-studio/`.
- Transport: AIDesigner API-key fallback; the supplied credential was rejected by the MCP endpoint. No remote run ID was returned. The key was passed only through the process environment, not stored in the project.
- Only a standalone product brief was supplied to the service; the helper scanned an isolated temporary folder, not the source checkout.
- Reference: `design.html`; rendered reference: `preview.png`; adoption analysis: `adoption.json` in the run directory.
- Integrated targets: `companion/renderer/studio.html`, `studio.css`, `workshop-controls.css`, `studio-navigation.js`, and existing `studio.js` handlers. The browser practice player receives the Wonderworks name; the full redesign targets the desktop workshop.
- Original artifact design decisions (historical): Outfit, #f7f5f2 paper, #292524 ink, #e5e3de borders, #fb7185 coral, #4ade80 accents, 24 px panel corners, 2 px outlines, 4 px tactile shadows, segmented navigation, and a dark dialogue bubble.
- Product adaptations: existing local Rivet animation replaces the reference placeholder; real wheel diameter/wheelbase/track parameters replace illustrative chassis sliders; dark text on coral improves contrast; color swatches match actual Blender materials. Fonts and styles are bundled locally under the existing content policy.
- Current Blender follow-up: the artifact remains the historical design record; the current studio uses Blender's native gray palette, Inter typography, and blue selection accents. The Design workspace adds ChatGPT sign-in, standard Realtime WebRTC voice, a local primitive sketch preview, and explicit send that creates a blockout in a new scene.
- Original rework verification: 50 companion tests, 4 browser tests, 4 content tests, Electron entry smoke, 16 fixture renderer checks including keyboard tabs and narrow layouts, plus actual Blender rover/form/clearance/undo/save/STL/lesson-restoration verification. Independent review identified and resolved focus recovery after starting a rover and returning from a lesson. Fixture screenshots are named `integrated-*.png`; they do not establish actual scene measurements.

## Blender flow verification

The companion suite passes 78 tests. The current UI passed 22 fixture checks, including concept preview rendering, generation without import, explicit handoff, account-data clearing, keyboard focus, and layouts at 380 and 460 pixels. Real Blender integration verified the concept service creates editable geometry in a separate scene, starts a separate app history, and supports resize and undo; the rover controls, checks, save/STL, and lesson restoration still pass. Authentication protocol tests use a local callback and stubbed subscription responses. Live authenticated ChatGPT voice remains to be checked in the running app.
