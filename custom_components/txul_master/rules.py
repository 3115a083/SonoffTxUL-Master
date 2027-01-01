"""Pure rules and strict editor payload validation."""
import math
import re

ACTIONS = {
    "toggle": ("light switch input_boolean fan", "toggle"),
    "on": ("light switch input_boolean fan", "turn_on"),
    "off": ("light switch input_boolean fan", "turn_off"),
    "up": ("light", "turn_on"), "down": ("light", "turn_on"),
    "scene": ("scene script", "turn_on"),
    "play": ("media_player", "media_play_pause"),
    "louder": ("media_player", "volume_up"),
    "softer": ("media_player", "volume_down"),
    "next": ("media_player", "media_next_track"),
    "previous": ("media_player", "media_previous_track"),
    "open": ("cover", "open_cover"), "close": ("cover", "close_cover"),
    "stop": ("cover", "stop_cover"),
}
TONES = {"short": "ping:d=8,o=5,b=140:c6", "double": "bell:d=8,o=5,b=120:g,8p,c6",
         "soft": "note:d=4,o=5,b=110:e"}
UNKNOWN = {None, "unknown", "unavailable"}


def gesture(data):
    if data.get("domain") != "touch":
        return None
    kind = data.get("type")
    action = str(data.get("action")).replace("-", "_")
    if kind == "swipe" and action not in ("left", "right", "up", "down"):
        action = data.get("swipe-direction", data.get("swipe_direction"))
    if kind == "swipe" and action in ("left", "right", "up", "down"):
        return action
    if kind == "multi_touch" and action == "release":
        return "multi"
    if kind == "button" and action in ("click", "double_click", "long_press", "multiple_click"):
        return f"{data.get('button_id')}:{action}"
    return None


def quiet(profile, state):
    sleep, home = profile["sleep"], profile["home"]
    return bool((sleep and state(sleep) != "off") or
                (home and state(home) not in ("on", "home")))


def matches(rule, value):
    if value in UNKNOWN:
        return False
    if rule["op"] == "is":
        return value == rule["value"]
    try:
        n = float(value)
        threshold = float(rule["value"])
        return n > threshold if rule["op"] == "gt" else n < threshold
    except ValueError:
        return False


def appearance(rule, attrs):
    color, level = rule["color"], rule["level"]
    mode = rule.get("mirror", "fixed")
    rgb = attrs.get("rgb_color")
    if mode in ("color", "both") and isinstance(rgb, (list, tuple)) and len(rgb) == 3:
        if all(type(c) is int and 0 <= c <= 255 for c in rgb):
            color = "#%02x%02x%02x" % tuple(rgb)
    brightness = attrs.get("brightness")
    if mode in ("brightness", "both") and type(brightness) is int and 0 <= brightness <= 255:
        level = max(1, round(100 * brightness / 255))
    return color, level


def lighting(profile, state, attributes=lambda _: {}):
    result = {}
    muted = quiet(profile, state)
    for rule in profile["lights"]:
        active = not muted and matches(rule, state(rule["source"]))
        for entity in rule["targets"]:
            if result.get(entity) is None:
                result[entity] = appearance(rule, attributes(rule["source"])) if active else None
    return result


def check(ok, message="Ungültige Eingabe"):
    if not ok:
        raise ValueError(message)


def validate(p, device, exists):
    def entity(e, domains):
        check(isinstance(e, str) and re.fullmatch(r"[a-z_]+\.[a-z0-9_]+", e)
              and e.split(".")[0] in domains.split() and exists(e),
              "Entität fehlt oder passt nicht zur Aktion")

    def targets(row, domains):
        items = row["targets"]
        check(isinstance(items, list) and 1 <= len(items) <= 32, "Bitte Ziele wählen")
        for item in items:
            entity(item, domains)
        check(len(set(items)) == len(items), "Doppeltes Ziel")

    sequences = p.get("sequences", {})
    check(isinstance(sequences, dict))
    for code, sequence in sequences.items():
        check(code in device["gestures"], "Unbekannte Geste")
        check(isinstance(sequence, list) and 1 <= len(sequence) <= 64
              and all(isinstance(step, dict) for step in sequence), "Aktionsfolge prüfen")
    check(type(p.get("night_sync", False)) is bool)
    if p.get("night_sync"):
        night = device.get("night", {}).get("mode")
        check(night and p["sleep"] and p["sleep"] != night, "Separates Schlafsignal wählen")
    check(set(p) - {"sequences", "night_sync"} == {"sleep", "home", "actions", "lights", "bells"})
    for key in ("actions", "lights", "bells"):
        check(isinstance(p[key], list) and len(p[key]) <= 64)
    if p["sleep"] != "":
        entity(p["sleep"], "binary_sensor input_boolean schedule switch")
    if p["home"] != "":
        entity(p["home"], "binary_sensor input_boolean person device_tracker group")
    occupied = set()
    for row in p["actions"]:
        check(set(row) == {"gesture", "action", "targets", "step"})
        check(row["gesture"] in device["gestures"], "Geste nicht verfügbar")
        check(row["action"] in ACTIONS)
        targets(row, ACTIONS[row["action"]][0])
        check(type(row["step"]) is int and 1 <= row["step"] <= 100, "Schritt 1 bis 100")
        for item in row["targets"]:
            pair = (row["gesture"], item)
            check(pair not in occupied, "Geste und Ziel sind bereits verknüpft")
            occupied.add(pair)
    check(len(occupied) <= 128 and all(
        sum(1 for code, _ in occupied if code == g) <= 32 for g in device["gestures"]
    ), "Maximal 32 Ziele pro Geste und 128 pro Schalter")
    leds = set()
    sources = set()
    for row in p["lights"]:
        check(row.get("mirror", "fixed") in ("fixed", "brightness", "color", "both"))
        check(set(row) - {"mirror"} == {"source", "op", "value", "color", "level", "targets"})
        entity(row["source"], "light switch sensor binary_sensor input_boolean input_number person cover fan media_player schedule group device_tracker")
        sources.add(row["source"])
        check(row["op"] in ("gt", "lt", "is"))
        check(isinstance(row["value"], str) and 0 < len(row["value"]) <= 100, "Vergleichswert fehlt")
        if row["op"] != "is":
            try:
                check(math.isfinite(float(row["value"])))
            except ValueError as err:
                raise ValueError("Zahl als Grenzwert eingeben") from err
        check(re.fullmatch("#[0-9A-Fa-f]{6}", row["color"]))
        check(type(row["level"]) is int and 1 <= row["level"] <= 100, "Helligkeit 1 bis 100")
        targets(row, "light")
        check(set(row["targets"]) <= set(device["leds"]), "Fremder LED-Ausgang")
        leds.update(row["targets"])
    check(not sources.intersection(leds), "LED darf nicht ihre eigene Quelle sein")
    seen = set()
    for row in p["bells"]:
        check(set(row) == {"source", "tone"})
        entity(row["source"], "binary_sensor input_boolean event")
        check(row["source"] not in seen, "Klingel bereits verbunden")
        seen.add(row["source"])
        check(device["speaker"] and row["tone"] in TONES, "RTTTL-Lautsprecher fehlt")
