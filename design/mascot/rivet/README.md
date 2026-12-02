# Rivet — original engineering companion

Rivet is a working name for our original workshop companion, designed for children ages 7–9. The first concept shows the same character welcoming, measuring, and thinking. It uses the engineering app's mint, ivory, coral, and charcoal palette.

Its silhouette comes from a rounded hexagonal ring, with an inset expressive face. A blunt caliper hand connects its gestures to measurement; a three-finger hand can point; a small coral lever and three engraved ticks provide recognizable details. The geometry is intended to be approachable for a future Blender modeling activity.

Personality: curious, patient, and willing to try again. Rivet asks children to predict and explain, directs attention to the relevant part, listens during speech, and celebrates effort and discoveries. It should never imply that the child failed because an experiment did not meet a design requirement.

The concept sheets were generated with the built-in imagegen tool. The native Blender model is built from editable geometry, curves, materials, and mechanical pivots. It uses ordinary transform drivers; it requires no add-on, external textures, or startup script. This is the first model and rig, with a simplified interpretation of the concept. Replacing the app's fly still needs the final performance clips and integration with pointing, entrance/speech timing, and reduced-motion behavior.

## Open and pose the model

Open **rivet-v1.blend** in Blender. The saved view frames the character and selects **Rivet_Controls**. In **Object Properties → Custom Properties**, adjust these controls:

| Control | Values | Effect |
| --- | --- | --- |
| `flight` | 0–1 | Fold the rotors behind the shoulders → spread them for flight |
| `landing_gear` | 0–1 | Tuck the feet → extend them |
| `rotor_phase` | radians | Spin the two propellers in opposite directions |
| `blink` | 0–1 | Open → closed eyes |
| `claw_open` | 0–1 | Close → open the caliper-like gripper |
| `smile` | 0–1 | Shallow → open smile |

For a landed pose, use `flight=0`, `landing_gear=1`, and `rotor_phase=0`. For a hovering pose, use `flight=1` and `landing_gear=0`. The two controls are independent so an animator can time deployment separately from rotor folding.

Select **Rivet_Master** to move or tilt the whole character. The named **Arm_L/R**, **Elbow_L/R**, and **Wrist_L/R** pivots pose the arms. The **Rivet** collection contains the character; **Presentation** contains the camera and lights. The view opens with overlays hidden; toggle **Show Overlays** to see the rig helpers. Numpad 0 exits the camera view for orbiting.

The landed preview's small ledge is presentation geometry created by the renderer, not part of Rivet. The source uses illustrative character units, not manufacturing dimensions. Its rig poses and sampled blade clearances are animation geometry checks, not a flight simulation.

## Rebuild and verify

From this directory, with Blender available as `blender`:

```sh
blender --background --factory-startup --python-exit-code 1 --python build_rivet.py -- --output rivet-rebuilt.blend
blender --background --factory-startup rivet-rebuilt.blend --python-exit-code 1 --python validate_rivet.py
blender --background --factory-startup rivet-rebuilt.blend --python-exit-code 1 --python render_rivet.py -- --output-dir previews/rebuilt
```

The builder runs only in a background process and refuses to overwrite an existing file unless `--force` is explicit. Validation reopens the saved rig and checks the hierarchy, material assignments, working controls, and blade surface clearance at five fold positions and three rotor angles. The renderer changes poses only in its own process and does not resave the master.

For a quick four-second motion study, add `--quick --size 480 --motion` to the render command. That creates 48 frames at 12 fps; the motion is generated from the actual rig. Raw motion frames are ignored by Git.

## Assets

- `rivet-v1.blend`: editable first model, 58 meshes plus curves and mechanical controls, camera, materials, and lights.
- `build_rivet.py`: reproducible model construction.
- `validate_rivet.py`: independent checks after reopening the file.
- `render_rivet.py`: hover, landed, and optional motion previews.
- `previews/v1/rivet-hover.png` and `rivet-landed.png`: transparent renders of the actual model.
- `previews/motion-v1/rivet-motion.mp4`: four-second study of folding, takeoff, hover, blink, an arm gesture, and landing, rendered from the actual rig.
- `validation-v1.json`: results from reopening and checking the delivered model in Blender 5.1.2.
- `concept-v1.png`: transparent concept sheet, three poses.
- `prompt.txt`: the exact generation prompt.
- `flying-concept-v2.png`: flying evolution with folding twin rotors, tucked landing feet, and hover, pointing-flight, and landed poses. Created with the built-in imagegen tool using the first concept as the identity reference.
- `flying-prompt-v2.txt`: the exact flying-evolution prompt.

