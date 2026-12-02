# Will the wheels clear the deck?

An original geometry activity for ages 7–9 in MSMD Engineering Lab. The child changes one rover measurement at a time and compares what they predicted with the reported gap. The [lesson data](lesson.json) supplies prompts and expected measurements; an adult or teacher can ask the questions without treating the numbers as a score for understanding.

The activity's design requirement is at least **2 mm of side clearance** between each wheel and the deck. This is a chosen exercise target, not a fabrication tolerance or an assertion about how a physical wheel will work.

The `start_rover` action builds the default rover: a 48 mm wide, 110 mm long, 5 mm thick deck, with four wheels 8 mm wide and 32 mm across. Their centers are 64 mm apart from left to right and 80 mm apart from front to back. With those dimensions, the inner edge of each wheel sits 4 mm outside the deck's side. The bottom of the deck is 23 mm above the ground plane. Later `configure_rover` actions change the named measurements in millimeters.

The main experiment changes only **track width**, the distance between the left and right wheel centers:

| Track width | Wheel inner edge from center | Deck side from center | Side clearance |
| --- | ---: | ---: | ---: |
| 64 mm | 28 mm | 24 mm | +4 mm |
| 54 mm | 23 mm | 24 mm | −1 mm |
| Back to 64 mm | 28 mm | 24 mm | +4 mm |

A negative `side_clearance_mm` means the wheel's width overlaps the deck's side in this static geometry. It does not prove whether a real wheel could turn. The optional extension changes only `wheel_diameter_mm` from 32 to 40. The template rebuilds the assembled geometry with the deck higher, so `ground_clearance_mm` rises from 23 to 27 while side clearance stays at 4. This shows how this template places its parts; it does not prove a mechanism. These readings do not simulate rolling, collisions during motion, strength, or printer fit, and they do not certify a working or printable rover.
