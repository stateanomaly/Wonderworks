from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPTS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_DIR))

from gen_web_voice import build_plan, group_outputs, narration_text  # noqa: E402


class WebVoicePlanTests(unittest.TestCase):
    def test_primary_click_fallback_never_instructs_right_or_middle_click(self) -> None:
        for button in ("right", "middle"):
            text = narration_text(
                {"type": "mouse", "button": button, "modifiers": []}, 0
            )
            self.assertIn("normal click", text.lower())
            self.assertNotIn(button, text.lower())

    def test_key_and_modifier_instructions_are_spoken(self) -> None:
        self.assertEqual(
            narration_text(
                {"type": "key", "name": "r", "modifiers": ["left ctrl"]}, 0
            ),
            "Hold Control and press R, dude!",
        )

    def test_plan_produces_one_indexed_output_per_hotspot(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir_name:
            content_root = Path(temp_dir_name)
            level_dir = content_root / "000"
            level_dir.mkdir()
            (level_dir / "hotspots.json").write_text(
                json.dumps(
                    {
                        "000000": {
                            "type": "mouse",
                            "button": "left",
                            "modifiers": [],
                            "position": [10, 10],
                        },
                        "000001": {
                            "type": "key",
                            "name": "s",
                            "modifiers": [],
                        },
                    }
                ),
                encoding="utf-8",
            )

            plan = build_plan(content_root)
            outputs = [path.name for paths in group_outputs(plan).values() for path in paths]
            self.assertCountEqual(outputs, ["say0.mp3", "say1.mp3"])


if __name__ == "__main__":
    unittest.main()
