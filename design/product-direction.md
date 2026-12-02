# Wonderworks conversational design and modeling tutor

Wonderworks’ end goal is a system where a child describes an idea aloud, develops a visual design with the app, and learns to model that design in Blender with a tutor that observes their progress. The child owns the creative choices. The app connects those choices to achievable modeling steps and helps recover when a step goes wrong.

This direction was clarified on 2026-10-28 and coordinated with the **Build an LFM Blender Tutor** session. “Mod journey” was provisionally interpreted as **Midjourney**; the image provider remains replaceable. The current Design flow now covers ChatGPT sign-in, voice conversation, a local freeform preview with optional image reference, and explicit creation of editable Blender meshes. The adaptive tutoring workflow described here remains a product and architecture target, not a claim that the complete experience is implemented.

The desktop studio now follows Blender's native gray surfaces, Inter typography, and blue selection accents. The Design flow uses an app-owned OAuth connection at `https://auth.openai.com`, catalog-listed ChatGPT models (preferring an available Luna by default), sketch generation through `chatgpt.com/backend-api/codex/responses`, and standard WebRTC Realtime voice through `chatgpt.com/backend-api/codex/realtime/calls`. It stores encrypted credentials in Wonderworks' own Electron app data through `safeStorage`; it does not read Codex CLI credentials or require a separate API key for this flow. These are nonpublic ChatGPT subscription endpoints, not the public Realtime API, so they may change and account access can be declined. Live sign-in and WebRTC speech-to-sketch events have been tested with a synthetic utterance.

## The experience

1. **Talk about an idea.** “I want a little moon rover with huge wheels.” The app asks a small number of questions about shape, purpose, and style, retaining the answers in a design brief.
2. **Explore a concept.** In the current Design flow, Rivet proposes a structured model with primitives, tapered lofts, and custom meshes for a local Three.js preview. The child can attach a concept image, revise the brief, and review the resulting model. Reference art is visual guidance, not a dimensionally reliable blueprint.
3. **Agree on a build.** The child explicitly sends the reviewed concept to Blender, where Wonderworks creates an editable blockout in a new scene and preserves the previous scene. Future lesson planning can turn that blockout into a short plan: body, wheels, axles, colors, and finishing. Each milestone needs an observable completion condition.
4. **Make it together.** The tutor gives one manageable instruction, explains its purpose, and checks the resulting Blender scene. The child can ask “where?”, “why?”, “did I do it?”, or “help me fix this.”
5. **Keep creating.** The child changes the design, revisits earlier steps, saves the editable model, and optionally exports it. The tutor adapts the plan to the actual scene.

Teaching is the default. Explicit requests such as “show me” can demonstrate one bounded, reversible operation. The interface distinguishes what the child performed from what the app demonstrated, so automatic construction is not counted as evidence of learning.

Realtime voice can call only `propose_sketch`; this produces a proposal for preview and cannot directly import geometry. The explicit **Send to Blender** action is the only Design-flow path that imports the approved concept. Local dictation is an opt-in fallback and uses the signed-in ChatGPT sketch service after local transcription.

## What the repository already provides

| Existing component | Role in this direction |
| --- | --- |
| `companion/main/studio-controller.js` and `studio-local.js` | Local voice/text interpretation, scene context, validated action proposals, cancellation, and revision checks. |
| `companion/main/studio-chatgpt.js` and `studio-subscription-auth.js` | App-owned ChatGPT sign-in, encrypted subscription credentials, model catalog selection, freeform sketch generation, and WebRTC Realtime negotiation. This experimental adapter uses nonpublic endpoints. |
| `companion/renderer/studio-sketch-preview.js` and `studio-workflow.js` | Local Three.js preview, explicit sketch review, and the **Send to Blender** step. Realtime may propose a brief but cannot call the Blender mutation path. |
| `addon/msmd_guided/studio.py` | Bounded Blender operations, editable rover/creature starters, measurements, undo, save, and STL export. |
| `voice/` | Local Liquid audio and text services. The current documented Mac path uses system speech for spoken feedback. |
| `addon/msmd_guided/checks.py` and `watcher.py` | Existing guided quest predicates and scene observations to build on for milestone verification. |
| `quests/originals/rolling-rover/lesson.json` | Original engineering activity and prediction/explanation prompts. Studio currently displays these prompts without grading understanding. |

The missing connection is a persistent tutoring controller between design intent, the lesson plan, and verified scene changes. The current sketch-to-model flow creates an editable starting point but does not plan or teach a modeling lesson. Successful command execution alone does not establish that the child completed a lesson or understood it.

## Proposed architecture

`voice or text → design brief → freeform sketch preview → explicit send to new Blender scene → constrained build planner → lesson controller ↔ Blender observations → tutor response or validated demonstration`

The application owns project state: design brief, reference version, supported parts, active milestone, scene revision, completion evidence, and recovery state. A changed reference or manual Blender edit must invalidate affected assumptions and trigger a fresh observation before continuing.

The planner initially maps creative requests onto supported project families and reviewed skills. Unsupported designs should receive an achievable alternative. Novel geometry and open-ended lesson generation can expand as verification improves.

The tutor receives the current plan and measured scene facts. Vision can help interpret references and questions about appearance; scene data supplies object identity, selection, transforms, and dimensions. Existing action validation and stale-scene protection remain authoritative regardless of the model provider. Arbitrary generated Python is not needed for the first slice.

## Provider choices

Model independence is a product requirement, confirmed by the user on 2026-10-28. Liquid, Opus, and image providers are replaceable candidates. Provider choices must be configurable without rewriting lesson logic or migrating a child's project.

### Provider contracts

Keep separate application interfaces for speech recognition, speech synthesis, concept image generation, reference image understanding, build planning, and tutoring. One provider may implement several capabilities, but the app must also support different providers for each capability. Reference import remains available without an image generation provider.

The application defines versioned input/output schemas for design briefs, build plans, tutor responses, scene observations, and action proposals. Provider adapters own authentication, native chat templates, tool-call serialization, response parsing, and runtime-specific settings. The lesson controller consumes validated application data rather than provider-specific messages or reasoning traces.

Keep the design brief, selected reference, lesson progress, scene revision, and completion evidence in application-owned state. A provider switch reconstructs context from that state. It must preserve the child's work and the distinction between a verified step and an unverified proposal. Blender checks and action validation remain authoritative across all providers.

Configuration selects the provider and model per capability, together with local/cloud execution, supported modalities, timeouts, and generation settings. Record the provider, model/checkpoint, adapter version, and settings in evaluation results so comparisons are reproducible. A model name alone does not establish runtime or schema compatibility.

New models must pass the same fixed tutoring and action-validation scenarios, then hardware, latency, and cost checks before becoming defaults. Keep the previous configuration available for rollback. Do not automatically switch from local inference to a cloud provider or replay an uncertain Blender mutation when a provider fails. These are architecture requirements; the current local Studio provider is not yet a complete interchangeable provider registry.

### Current evaluation candidates

**Current concept sketches:** ChatGPT accepts an optional local concept image and returns validated structured data for primitives, lofts, and indexed meshes; a local Three.js view previews them before an explicit Blender send. Image generation and dense surface reconstruction are separate capabilities. The adapter uses the nonpublic `backend-api/codex/responses` endpoint and may need replacement if that endpoint changes or becomes unavailable.

**Future concept images:** support importing a reference first, including an image created manually in Midjourney. Midjourney's published guidelines say it generally does not provide an API and prohibits unauthorized automation. Integrated generation therefore requires an authorized integration or a provider with a supported API. Keep this interface independent of the tutor. [Midjourney guidelines](https://docs.midjourney.com/hc/en-us/articles/32013696484109-Community-Guidelines)

**Tutoring:** benchmark the installed Liquid path before replacing or training it. Liquid's October 27 LFM3 announcement includes an Omni model combining audio, vision, language, and tool calling; it is a candidate for evaluation, not a verified upgrade for this app or this Mac. Use Opus as a comparison baseline for complex design planning and difficult tutoring situations, with cloud use explicit. Choose providers by measured teaching quality, scene accuracy, latency, hardware needs, and cost. No Blender tutoring head-to-head has established a winner. [Liquid LFM3 announcement](https://www.liquid.ai/blog/lfm3)

## First end-to-end milestone

Extend the sketch flow into a **design-your-own rover lesson** using the existing original activity. Start with a spoken or typed brief and a reviewed local concept preview. Map the design to supported rover parts and dimensions, then guide the child through a small sequence of manual Blender steps. Reuse the current action services while adding explicit lesson state and scene-based completion checks. The existing reference picker can provide visual guidance.

The initial Design flow already previews freeform concepts and imports them into a new Blender scene. A primitive creature can exercise the tutoring controller. The rover remains the recommended first complete lesson because it has original teaching prompts and measurable engineering relationships.

The tutoring demonstration should show a child reviewing a sketch, completing a step, making a recoverable mistake, receiving a useful hint based on the actual scene, changing a design choice, and saving the resulting editable model. The sketch and design intent should remain available throughout. The current concept generator and reference-image import are integrated. Automatic concept art generation remains a separate capability.

Acceptance evidence should include completion of each supported milestone, rejection of stale or ambiguous actions, recovery after manual edits, and a saved project that can resume with its reference and lesson state. Measure speech accuracy and response latency with the intended children and hardware; the existing adult synthetic speech smoke result does not establish child usability.

Before fine-tuning, compare providers on a fixed set of modeling, misunderstanding, interruption, and recovery scenarios. Record whether the tutor identifies the scene correctly, gives a correct next step, waits for real completion evidence, and helps the child continue. Use persistent failures to decide what training data is needed.

## Reference awaiting inspection

The user supplied [this Siddharth Ahuja post](https://x.com/sidahuj/status/2112923854809285029?s=46) as inspiration. Direct retrieval returned HTTP 403 on 2026-10-28. No capabilities of that particular demo are assumed here.
