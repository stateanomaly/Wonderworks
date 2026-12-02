# Wonderworks desktop app

`npm start` opens Wonderworks Studio: a Blender-inspired design workspace with ChatGPT account sign-in, Realtime voice, a local Three.js concept preview, and an explicit **Send to Blender** action that creates an editable primitive blockout in a new scene. It also includes the original Rolling Rover challenges and guided Blender lessons. Double-click **Launch Wonderworks.command** at the repository root for the same launcher. See [Wonderworks setup and controls](STUDIO.md).

The new Design flow uses the signed-in ChatGPT account for concept sketch generation and standard WebRTC Realtime voice; it does not ask for an API key. Its experimental adapter stores encrypted app-owned credentials through Electron `safeStorage` and does not read Codex CLI credentials. It calls nonpublic ChatGPT subscription endpoints, which may change, and access may be unavailable or declined for an account. The legacy guided client below has a separate configuration and authentication path; its API key and OAuth settings do not configure the new Design flow.

## Legacy guided client

Electron overlay client for MSMD Guided mode. It connects to the Blender add-on TCP server on `127.0.0.1:41797`, loads the current quest, renders the mascot and hotspot over the Blender window, and can optionally escalate stuck/off-track moments through OpenAI or Claude plus ElevenLabs TTS from the main process only.

On normal startup, the companion connects to the Guided add-on TCP server. If the add-on is not reachable and `autoLaunchBlender` is enabled, it launches Blender with the Guided add-on bootstrap and waits for the add-on hello before starting the quest flow.

## Setup

```sh
cd companion
npm install
npm run guided:legacy
```

Create `companion/config.json` from `config.example.json` when you need a non-default quest path or API keys. `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `ELEVENLABS_API_KEY` override file values.

This section applies only to the legacy CUA client. Its OpenAI ChatGPT OAuth setup is separate from Wonderworks Studio's Design account. To sign in to legacy CUA with the built-in PKCE flow:

```sh
cd companion
npx electron main/index.js --login-openai
```

Legacy CUA OAuth may use its configured app-owned credentials or Codex CLI authentication according to that legacy provider's behavior. To use an OpenAI API key instead, set `cua.openai.auth` to `"api-key"` and provide `openaiApiKey` or `OPENAI_API_KEY`. To keep using Anthropic, set `cua.provider` to `"anthropic"` and provide `anthropicApiKey` or `ANTHROPIC_API_KEY`. None of these legacy settings configure Design sketches or Realtime voice.

`blenderPath` defaults to `/Applications/Blender.app/Contents/MacOS/Blender`. Set `"autoLaunchBlender": false` to keep the old manual Blender startup flow.

## Packaged App

To build the portable x64 car demo on Windows, run `npm run dist:win` in `companion`. Open the resulting `Wonderworks-Car-Demo-Windows-x64.exe` in `dist-app`. Install Blender separately. Wonderworks looks for standard Blender installations and also accepts a full `blenderPath` in `%APPDATA%\Wonderworks\config.json`.

The Windows executable opens at **Build a car with Rivet**. The recorded guide, buttons, and typed commands work offline. The portable build includes the Blender add-on and recordings.

```sh
cd companion
npm run dist
```

The packaged macOS app is written to `companion/dist-app/`. It includes the committed quest content and Guided add-on bootstrap under the app `Resources` directory.

In packaged builds, user config is read from Electron's `userData` directory instead of the repo file. On macOS this is typically `~/Library/Application Support/Wonderworks/config.json`. Relative `questPath` values in packaged user config are resolved from that directory; the default packaged quest is `Contents/Resources/quests/snowman/quest.json`.

## Fake Mode

```sh
cd companion
MSMD_FAKE_ADDON=1 npm run guided:legacy
```

Fake mode starts `test/fake-addon.js`, uses an inline 3-step quest, and uses a fixed `1280x800` overlay rectangle when Blender is not open. The fake server sends `step_verified` every 4 seconds and one major deviation on step 2; with CUA disabled this is logged only.

## macOS Permissions

Guided play does not require macOS privacy permissions. The overlay bounds come from Blender itself over the add-on TCP protocol, using Blender's client-area window geometry, so the overlay covers the drawable Blender surface instead of the title bar.

Screen Recording is required only for CUA screenshot capture. Grant the app or Terminal before using `cua.enabled`. The legacy JXA/System Events window probes remain as a fallback for older add-ons that do not send geometry.

The overlay is always transparent, always on top, and click-through. It calls `setIgnoreMouseEvents(true)` unconditionally, so Blender keeps receiving all clicks.

## Real Blender E2E

1. Put the authored quest at `../quests/snowman/quest.json` relative to `companion/`, or set `questPath` in `companion/config.json`.
2. Run `npm run guided:legacy` from `companion/`, or double-click the packaged app.
3. If `autoLaunchBlender` is enabled, wait for the companion to launch Blender and the Guided add-on bootstrap. Otherwise, start Blender and the Guided add-on TCP server on `127.0.0.1:41797` manually.
4. Confirm the mascot appears over the Blender window, narration plays on step begin, and the hotspot aligns with the step target.
5. Complete each Blender action. The add-on should send `step_verified`; the companion advances only on that event and sends the next `step_begin`.
6. For CUA testing, set `cua.enabled: true` and sign in with ChatGPT, provide an OpenAI API key, or configure Anthropic. Run `npx electron main/index.js --cua-dry-run` to log the prompt and save the screenshot without calling a model.

## Verification

```sh
cd companion
npm test
node --check main/cua.js main/cua-providers/*.js main/index.js test/openai-auth.test.js test/openai-oauth-smoke.js
npx electron main/index.js --smoke
MSMD_FAKE_ADDON=1 npx electron main/index.js --smoke
npm run dist && "./dist-app/mac-arm64/Wonderworks.app/Contents/MacOS/Wonderworks" --smoke
```
