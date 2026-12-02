#!/usr/bin/env python3
"""Generate indexed ElevenLabs narration for a screenshot lesson."""

from __future__ import annotations

import argparse
import json
import os
import tempfile
from collections import defaultdict
from pathlib import Path

from gen_voice import synth_one


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONTENT_ROOT = REPO_ROOT / "csb_carmsmd"
DEFAULT_VOICE = "Mtmp3KhFIjYpWYRycDe3"

CLICK_VARIANTS = (
    "Click the glowing spot, dude!",
    "Tap that glowing target to keep cruising!",
    "Nice! Click the next glowing spot.",
    "Follow the glow and click, dude!",
)
FALLBACK_CLICK_VARIANTS = (
    "A normal click on the glowing spot works here, dude!",
    "Just click the glowing target to keep cruising!",
    "Follow the glow with a normal click, dude!",
)
SHIFT_CLICK_VARIANTS = (
    "Hold Shift and click the glowing spot, dude!",
    "Keep Shift held, then click that glowing target!",
)
KEY_VARIANTS = (
    "Press {key}, dude!",
    "Tap {key} to keep cruising!",
    "Hit {key}, and you're rolling!",
)

KEY_LABELS = {
    "backspace": "Backspace",
    "delete": "Delete",
    "enter": "Enter",
    "esc": "Escape",
    "space": "Space",
    "tab": "Tab",
}
MODIFIER_LABELS = {
    "ctrl": "Control",
    "meta": "Command",
    "shift": "Shift",
    "alt": "Alt",
}


def key_label(name: object) -> str:
    value = str(name).strip().lower()
    return KEY_LABELS.get(value, value.upper())


def modifier_label(name: object) -> str:
    value = str(name).strip().lower()
    for side in ("left ", "right "):
        if value.startswith(side):
            value = value[len(side) :]
            break
    return MODIFIER_LABELS.get(value, value.title())


def narration_text(step: dict[str, object], variant_index: int) -> str:
    step_type = step.get("type")
    modifiers = [modifier_label(value) for value in step.get("modifiers", [])]

    if step_type == "mouse":
        button = str(step.get("button", "left")).lower()
        if modifiers:
            modifier_text = " and ".join(modifiers)
            if modifiers == ["Shift"]:
                return SHIFT_CLICK_VARIANTS[variant_index % len(SHIFT_CLICK_VARIANTS)]
            return f"Hold {modifier_text} and click the glowing spot, dude!"
        variants = FALLBACK_CLICK_VARIANTS if button in {"middle", "right"} else CLICK_VARIANTS
        return variants[variant_index % len(variants)]

    if step_type == "key":
        key = key_label(step.get("name", ""))
        if modifiers:
            modifier_text = " and ".join(modifiers)
            return f"Hold {modifier_text} and press {key}, dude!"
        if str(step.get("name", "")).lower() == "enter":
            return "Press Enter to lock it in, dude!"
        if str(step.get("name", "")).lower() == "esc":
            return "Tap Escape to cancel that move, dude!"
        if str(step.get("name", "")).lower() == "tab":
            return "Press Tab to switch modes, dude!"
        return KEY_VARIANTS[variant_index % len(KEY_VARIANTS)].format(key=key)

    raise ValueError(f"unsupported hotspot type: {step_type!r}")


def load_hotspots(level_dir: Path) -> dict[str, dict[str, object]]:
    path = level_dir / "hotspots.json"
    with path.open("r", encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise ValueError(f"{path} must contain an object")
    keys = sorted(value)
    expected = [f"{index:06d}" for index in range(len(keys))]
    if keys != expected:
        raise ValueError(f"{path} keys must be sequential from 000000")
    return {key: value[key] for key in keys}


def build_plan(content_root: Path) -> list[tuple[Path, dict[str, str]]]:
    plan = []
    global_index = 0
    for level_dir in sorted(path for path in content_root.iterdir() if path.is_dir()):
        hotspots = load_hotspots(level_dir)
        narration = {}
        for key, step in hotspots.items():
            narration[key] = narration_text(step, global_index)
            global_index += 1
        plan.append((level_dir, narration))
    return plan


def write_narration_maps(plan: list[tuple[Path, dict[str, str]]]) -> None:
    for level_dir, narration in plan:
        path = level_dir / "narration.json"
        with path.open("w", encoding="utf-8") as handle:
            json.dump(narration, handle, indent=2)
            handle.write("\n")


def group_outputs(plan: list[tuple[Path, dict[str, str]]]) -> dict[str, list[Path]]:
    groups: dict[str, list[Path]] = defaultdict(list)
    for level_dir, narration in plan:
        for key, text in narration.items():
            groups[text].append(level_dir / f"say{int(key)}.mp3")
    return groups


def generate_audio(
    groups: dict[str, list[Path]], voice: str, api_key: str, force: bool
) -> tuple[int, int]:
    synthesized = 0
    written = 0
    with tempfile.TemporaryDirectory(prefix="msmd-web-tts-") as temp_dir_name:
        temp_dir = Path(temp_dir_name)
        for phrase_index, (text, outputs) in enumerate(sorted(groups.items())):
            if not force and all(path.is_file() for path in outputs):
                continue

            reusable = next((path for path in outputs if path.is_file()), None)
            if reusable is not None and not force:
                payload = reusable.read_bytes()
            else:
                cache_path = temp_dir / f"phrase-{phrase_index}.mp3"
                synth_one(text, voice, api_key, cache_path)
                payload = cache_path.read_bytes()
                synthesized += 1

            for output in outputs:
                if force or not output.is_file():
                    output.write_bytes(payload)
                    written += 1
    return synthesized, written


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("content_root", type=Path, nargs="?", default=DEFAULT_CONTENT_ROOT)
    parser.add_argument("--voice", default=DEFAULT_VOICE)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    content_root = args.content_root.resolve()
    plan = build_plan(content_root)
    groups = group_outputs(plan)
    step_count = sum(len(narration) for _, narration in plan)
    print(
        f"{content_root.name}: {len(plan)} levels, {step_count} steps, "
        f"{len(groups)} unique narration phrases"
    )
    if args.dry_run:
        return 0

    api_key = os.environ.get("ELEVENLABS_API_KEY", "")
    if not api_key:
        raise SystemExit("error: ELEVENLABS_API_KEY is not set")

    write_narration_maps(plan)
    synthesized, written = generate_audio(groups, args.voice, api_key, args.force)
    print(f"synthesized {synthesized} phrases; wrote {written} MP3 files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
