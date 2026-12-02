# Build a Low-Poly Car!

This guided Blender overlay quest was distilled from the supplied 29-minute car-modeling video. It uses the same short, upbeat surfer-guide voice and the same ElevenLabs voice ID as the snowman overlay lesson.

The cleaned machine transcript is in `source-transcript.txt`. It keeps the tutorial content through the creator's closing explanation and removes the repeated hallucinated text after the video ends.

## Generate the narration

Preview every line and output filename without calling ElevenLabs:

```sh
python3 scripts/gen_voice.py quests/low-poly-car --dry-run
```

Generate `say0.mp3` through `say18.mp3`:

```sh
export ELEVENLABS_API_KEY="your-key"
python3 scripts/gen_voice.py quests/low-poly-car
```

Existing audio is preserved by default. Add `--force` to regenerate it.

## Run this overlay lesson

Copy `companion/config.example.json` to `companion/config.json`, then change `questPath` to:

```json
"questPath": "../quests/low-poly-car/quest.json"
```

From `companion/`, run `npm start`.

## Source-to-lesson outline

The original tutorial was condensed into these essential phases:

1. Learn orbit and pan navigation.
2. Stretch the default cube into the car body.
3. Add loop cuts, shape the silhouette, and extrude the cabin.
4. Apply transforms, then inset and recess the windows.
5. Model one detailed cylinder wheel.
6. Cut two wheel wells with a cylinder and Boolean modifiers.
7. Use Array and Mirror modifiers to place all four wheels.
8. Add bumpers, side mirrors, handles, and headlights from cubes.
9. Add a ground plane and soft Area light.
10. Add simple body, wheel, ground, glass, and metallic materials.
11. Brighten the World and save the finished scene.

The promotional intro, repeated explanations, optional hardware discussion, and corrupted transcription tail were intentionally omitted.
