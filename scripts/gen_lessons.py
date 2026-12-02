#!/usr/bin/env python3
"""Generate the lesson catalog and one manifest per content set."""

from __future__ import annotations

import json
from pathlib import Path

from gen_manifest import REPO_ROOT, build_manifest


WEB_CONTENT_ROOT = REPO_ROOT / "webapp" / "content"
CAR_QUEST_PATH = REPO_ROOT / "quests" / "low-poly-car" / "quest.json"

# Twenty visual milestones produce nineteen narrated lesson steps. The raw
# capture stays intact; the public lesson uses these checkpoints instead of
# replaying all 947 low-level mouse and keyboard events.
CAR_MILESTONE_FRAMES = (
    "../000/000003.png",
    "../000/000016.png",
    "../000/000030.png",
    "../000/000039.png",
    "../001/000030.png",
    "../001/000035.png",
    "../001/000049.png",
    "../002/000030.png",
    "../002/000084.png",
    "../003/000030.png",
    "../003/000060.png",
    "../003/000088.png",
    "../004/000045.png",
    "../004/000092.png",
    "../005/000100.png",
    "../005/000200.png",
    "../005/000301.png",
    "../006/000100.png",
    "../006/000250.png",
    "../006/000294.png",
)
LESSONS = (
    {
        "id": "csb_msmd001",
        "title": "Original MSMD",
        "content_root": REPO_ROOT / "csb_msmd001",
    },
    {
        "id": "csb_carmsmd",
        "title": "Build a Low-Poly Car!",
        "content_root": REPO_ROOT / "csb_carmsmd",
    },
)


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(value, handle, indent=2)
        handle.write("\n")


def build_curated_car_manifest() -> dict[str, object]:
    with CAR_QUEST_PATH.open("r", encoding="utf-8") as handle:
        quest = json.load(handle)

    steps = quest["steps"]
    if len(CAR_MILESTONE_FRAMES) != len(steps) + 1:
        raise ValueError("the curated car lesson needs exactly one more frame than step")

    for frame in CAR_MILESTONE_FRAMES:
        source_frame = REPO_ROOT / "csb_carmsmd" / frame.removeprefix("../")
        if not source_frame.is_file():
            raise FileNotFoundError(f"missing curated car milestone: {source_frame}")

    narration = [step["narration"] for step in steps]
    for filename in narration:
        audio_path = CAR_QUEST_PATH.parent / filename
        if not audio_path.is_file():
            raise FileNotFoundError(f"missing curated car narration: {audio_path}")

    hotspots = {
        f"{index:06d}": {
            "position": [960, 540],
            "modifiers": [],
            "type": "mouse",
            "button": "left",
        }
        for index in range(len(steps))
    }
    return {
        "contentSet": "csb_carmsmd-curated",
        "title": quest["title"],
        "sourceSize": {"width": 1920, "height": 1080},
        "hotSpotSize": 74,
        "totalInteractiveSteps": len(steps),
        "levels": [
            {
                "id": "curated",
                "path": "content/csb_carmsmd/curated",
                "frameCount": len(CAR_MILESTONE_FRAMES),
                "interactiveStepCount": len(steps),
                "frames": list(CAR_MILESTONE_FRAMES),
                "hotspots": hotspots,
                "audio": {"say": narration, "sound": []},
            }
        ],
    }


def main() -> int:
    catalog_lessons = []
    first_manifest = None

    for lesson in LESSONS:
        content_root = lesson["content_root"]
        raw_manifest = build_manifest(content_root, title=lesson["title"])
        manifest = (
            build_curated_car_manifest()
            if lesson["id"] == "csb_carmsmd"
            else raw_manifest
        )
        manifest_path = WEB_CONTENT_ROOT / lesson["id"] / "manifest.json"
        write_json(manifest_path, manifest)
        if lesson["id"] == "csb_carmsmd":
            write_json(WEB_CONTENT_ROOT / lesson["id"] / "raw-manifest.json", raw_manifest)
        if first_manifest is None:
            first_manifest = manifest
        catalog_lessons.append(
            {
                "id": lesson["id"],
                "title": lesson["title"],
                "manifest": f"./content/{lesson['id']}/manifest.json",
                "levelCount": len(manifest["levels"]),
                "stepCount": manifest["totalInteractiveSteps"],
            }
        )
        print(
            f"Wrote {manifest_path.relative_to(REPO_ROOT)}: "
            f"{len(manifest['levels'])} levels, "
            f"{manifest['totalInteractiveSteps']} interactive steps"
        )

    write_json(
        WEB_CONTENT_ROOT / "catalog.json",
        {"title": "Monkey See Monkey Do", "lessons": catalog_lessons},
    )
    # Preserve the original endpoint for older clients and bookmarks.
    write_json(WEB_CONTENT_ROOT / "manifest.json", first_manifest)
    print(f"Wrote {(WEB_CONTENT_ROOT / 'catalog.json').relative_to(REPO_ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
