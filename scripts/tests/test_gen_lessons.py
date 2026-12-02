from __future__ import annotations

import sys
import unittest
from pathlib import Path


SCRIPTS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS_DIR))

from gen_lessons import CAR_MILESTONE_FRAMES, build_curated_car_manifest  # noqa: E402


class CuratedCarLessonTests(unittest.TestCase):
    def test_distills_raw_capture_into_nineteen_narrated_steps(self) -> None:
        manifest = build_curated_car_manifest()
        level = manifest["levels"][0]

        self.assertEqual(manifest["totalInteractiveSteps"], 19)
        self.assertEqual(level["interactiveStepCount"], 19)
        self.assertEqual(level["frameCount"], 20)
        self.assertEqual(len(level["audio"]["say"]), 19)
        self.assertEqual(len(level["hotspots"]), 19)
        self.assertEqual(tuple(level["frames"]), CAR_MILESTONE_FRAMES)


if __name__ == "__main__":
    unittest.main()
