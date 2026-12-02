# Wonderworks

**Imagine it. Make it.**

Big ideas. Little beginnings. Wonderworks is a creative engineering workshop for children, with **Rivet**, our flying mechanical guide. Its Blender-inspired desktop studio connects ChatGPT account sign-in, voice design conversations, local concept previews, and an explicit path into an editable Blender blockout. The project also keeps the original engineering activities, guided modeling lessons, local voice tools, and earlier tutorial player.

## Open the workshop

Double-click **Launch Wonderworks.command**, or:

```sh
cd companion
npm install
npm start
```

Blender must be installed. The development app opens beside a real Blender window. Sign in from Wonderworks to use the new sketch and Realtime voice flow; it does not require a separate API key. Local dictation remains an explicit fallback, and the older local command setup and launchers remain available. See [the workshop guide](companion/STUDIO.md) for the separate paths.

## Make something with Rivet

- **Rolling Rover:** build the original starter, change dimensions in millimeters, inspect wheel clearances, predict what will happen, and explain your choices.
- **Parts and shapes:** select a part in Blender or the panel, resize, turn, copy, color, or add geometry. Undo and redo cover app edits.
- **Design with Rivet:** talk with Rivet using the signed-in ChatGPT account, or choose local dictation. Describe an open-ended idea or attach a concept image, then review the sketch in the local 3D viewport. **Send to Blender** creates editable meshes in a new scene.
- **Talk or type in the workshop:** use the existing local voice and command services to request supported changes to a selected part.
- **Build a car with Rivet:** follow five narrated steps in live Blender, choose your own paint, and keep the editable car. Open **Lessons** or double-click **Launch Car Demo.command**. Longer car and snowman lessons are also available.
- **Keep your creations:** save an editable Blender file, inspect the mesh, and export STL. A grown-up should review the model in a slicer before printing.

Rivet has an editable [Blender model and animation controls](design/mascot/rivet/README.md). The app uses the rendered flying character assets.

## Where the project is headed

The shared goal is **talk → explore a design → learn to build it**, with a tutor that observes the actual scene and teaches one manageable step at a time. The app owns project state, lesson progress, and Blender verification; speech, image, planning, and tutor providers remain replaceable.

The Design workspace generates validated shapes, including curved and tapered forms, custom triangle meshes, and colors. **Concept image** accepts a local drawing, photo, or image made in Midjourney. The chosen image is sent to ChatGPT only when you request a sketch. The sketch is a starting model for editing in Blender. Automatic concept art generation, production sculpting, and adaptive modeling lessons are separate capabilities. ChatGPT subscription access uses an experimental app-owned adapter to nonpublic ChatGPT endpoints; endpoint availability and account access can change, and sign-in or service use can be declined. See [the product direction](design/product-direction.md) and [the session consolidation](design/wonderworks-rework.md) for current boundaries and plans.

## Repository map

| Path | Purpose |
| --- | --- |
| `companion/` | Electron workshop, guided lessons, local model adapters, and tests |
| `addon/msmd_guided/` | Blender scene observation, validated operations, and lesson checks |
| `quests/originals/` | Original engineering activities |
| `quests/low-poly-car/`, `quests/snowman/` | Guided modeling content |
| `voice/` | Local audio and language services |
| `design/mascot/rivet/` | Rivet concepts, editable model, and animation source |
| `webapp/` | Browser tutorial player with the original and car lesson catalogs |
| `scripts/` | Content generation and web build tools |

The original Python MSMD Player remains available. Its installation, robot integration, content format, and packaging instructions are preserved in [the legacy guide](docs/legacy-msmd.md).

## Check the work

```sh
cd companion
npm test
npm run studio:smoke
npm run studio:ui
```

```sh
python3 -m unittest discover -s scripts/tests
python3 -m unittest discover -s voice -p 'test_*.py'
node --test webapp/test/*.mjs
```

See [the workshop guide](companion/STUDIO.md) for real Blender verification. The browser player builds with `bash scripts/build-web.sh`; its existing hosting configuration is retained.

## Origins

Wonderworks continues the MSMD (Monkey See Monkey Do) educational player, originally authored by JohnPaul with contributions from Nick. Legacy modules, protocols, content identifiers, and configuration names retain their original names for compatibility.
