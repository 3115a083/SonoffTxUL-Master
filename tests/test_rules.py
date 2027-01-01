import sys
import unittest

sys.path.insert(0, "custom_components/txul_master")
import rules


class Tests(unittest.TestCase):
    def setUp(self):
        self.p = dict(sleep="input_boolean.sleep", home="person.test", actions=[], bells=[], lights=[
            dict(source="sensor.co2", op="gt", value="1000", color="#ff0000", level=30, targets=["light.left"]),
            dict(source="light.room", op="is", value="on", color="#00ff00", level=10, targets=["light.left", "light.top"])])
        self.s = {"input_boolean.sleep": "off", "person.test": "home", "sensor.co2": "1010", "light.room": "on"}
        self.d = dict(leds=["light.left", "light.top"], gestures=["left"], speaker="speaker")

    def validate(self):
        rules.validate(self.p, self.d, lambda e: True)

    def test_priority_and_restore(self):
        self.validate()
        self.assertEqual(rules.lighting(self.p, self.s.get)["light.left"], ("#ff0000", 30))
        self.s["sensor.co2"] = "1000"
        self.assertEqual(rules.lighting(self.p, self.s.get)["light.left"], ("#00ff00", 10))

    def test_sleep(self):
        self.s["input_boolean.sleep"] = "on"
        self.assertFalse(any(rules.lighting(self.p, self.s.get).values()))

    def test_home(self):
        for state in ("unknown", "work", "not_home", None):
            self.s["person.test"] = state
            self.assertTrue(rules.quiet(self.p, self.s.get))

    def test_foreign(self):
        self.p["lights"][0]["targets"] = ["light.outside"]
        self.assertRaises(ValueError, self.validate)

    def test_cycle(self):
        self.p["lights"][0]["source"] = "light.top"
        self.assertRaises(ValueError, self.validate)

    def test_gestures(self):
        for action in ("double_click", "double-click"):
            self.assertEqual(rules.gesture(dict(domain="touch", type="button", button_id="2", action=action)), "2:double_click")
        self.assertIsNone(rules.gesture(dict(domain="boot", type="swipe", action="left")))
        self.assertEqual(rules.gesture(dict(domain="touch", type="multi_touch", action="release")), "multi")

    def test_action(self):
        self.p["actions"] = [dict(gesture="left", action="up", step=15, targets=["light.room"])]
        self.validate()
        self.p["actions"] *= 2
        self.assertRaises(ValueError, self.validate)

    def test_arbitrary_service(self):
        self.p["actions"] = [dict(gesture="left", action="restart", step=1, targets=["homeassistant.all"])]
        self.assertRaises(ValueError, self.validate)

    def test_bell(self):
        self.p["bells"] = [dict(source="event.bell", tone="double")]
        self.validate()
        self.d["speaker"] = None
        self.assertRaises(ValueError, self.validate)

    def test_threshold(self):
        self.p["lights"][0]["value"] = "NaN"
        self.assertRaises(ValueError, self.validate)

    def test_existing_profile_does_not_need_sequences(self):
        self.assertNotIn("sequences", self.p)
        self.validate()

    def test_sequences_require_known_gesture(self):
        self.p["sequences"] = {"absent": [{"delay": 1}]}
        self.assertRaises(ValueError, self.validate)

    def test_sequence_types(self):
        for invalid in ("text", [], ["text"], [{}] * 65):
            self.p["sequences"] = {"left": invalid}
            self.assertRaises(ValueError, self.validate)

    def test_swipe_directions(self):
        for direction in ("left", "right", "up", "down"):
            data = {"domain": "touch", "type": "swipe", "swipe-direction": direction}
            self.assertEqual(rules.gesture(data), direction)
            self.assertEqual(rules.gesture(dict(data, action=direction)), direction)
        self.assertIsNone(rules.gesture({"domain": "touch", "type": "swipe", "action": "invalid"}))

    def test_mirror(self):
        self.p["lights"][1]["mirror"] = "both"
        self.validate()
        attrs = {"rgb_color": [32, 64, 255], "brightness": 128}
        outputs = rules.lighting(self.p, self.s.get, lambda _: attrs)
        self.assertEqual(outputs["light.top"], ("#2040ff", 50))
        self.assertEqual(outputs["light.left"], ("#ff0000", 30))
        self.assertEqual(rules.lighting(self.p, self.s.get)["light.top"], ("#00ff00", 10))
        self.s["input_boolean.sleep"] = "on"
        self.assertIsNone(rules.lighting(self.p, self.s.get, lambda _: attrs)["light.top"])
