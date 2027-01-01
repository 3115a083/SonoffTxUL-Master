"""Local event-driven TX Ultimate editor."""
import asyncio
from copy import deepcopy
import json
import logging
from pathlib import Path
import re
from time import monotonic

from homeassistant.components import frontend, panel_custom, websocket_api as ws
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers import config_validation as cv, script
from homeassistant.helpers.event import async_track_state_change_event

from .rules import ACTIONS, TONES, UNKNOWN, check, gesture, lighting, quiet, validate

DOMAIN = "txul_master"
PATH = "txul-master"
LOG = logging.getLogger(__name__)


def devices(hass):
    result = {}
    registry = er.async_get(hass)
    devices_registry = dr.async_get(hass)
    nodes = ((entry, dev) for entry in hass.config_entries.async_entries("esphome")
             for dev in dr.async_entries_for_config_entry(devices_registry, entry.entry_id))
    for entry, dev in nodes:
        if dev.disabled_by:
            continue
        entries = er.async_entries_for_device(registry, dev.id, include_disabled_entities=True)
        if dev.model != "tx_ultimate_easy" and not any(
            "tx ultimate easy firmware" in (e.original_name or "").lower() for e in entries
        ):
            continue
        leds, buttons, directions = {}, set(), set()
        night, swipes = {}, {}
        speaker = None
        info = getattr(getattr(entry, "runtime_data", None), "device_info", None)
        if info:
            service = info.name.replace("-", "_") + "_rtttl_play"
            if hass.services.has_service("esphome", service):
                speaker = service
        for e in entries:
            name = (e.original_name or e.entity_id).lower().replace("_", " ")
            if match := re.search(r"button ([1-4])\b", name):
                buttons.add(match[1])
            if match := re.search(r"swipe[ -]+(left|right|up|down)", name):
                directions.add(match[1])
                if e.domain == "binary_sensor" and not e.disabled_by:
                    swipes[e.entity_id] = match[1]
            if "night mode" in name and not e.disabled_by and e.platform == "esphome":
                if e.domain == "light" and name.endswith("color"):
                    night["color"] = e.entity_id
                elif e.domain == "switch":
                    for suffix in ("sound", "vibration", "relay leds", "night mode"):
                        if name.endswith(suffix):
                            night["mode" if suffix == "night mode" else suffix] = e.entity_id
                            break
            if e.domain == "light" and e.platform == "esphome" and not e.disabled_by and "night mode" not in name:
                leds[e.entity_id] = e.original_name or e.entity_id
        if not directions:
            directions.update(("left", "right", "up", "down"))
        keys = [b + ":" + kind for b in sorted(buttons or {"1"})
                for kind in ("click", "double_click", "long_press", "multiple_click")]
        result[dev.id] = dict(name=dev.name_by_user or dev.name or dev.id,
                              leds=leds, speaker=speaker, night=night, swipes=swipes,
                              gestures=keys + sorted(directions) + ["multi"])
    return result


async def compile_sequences(hass, profile):
    """Keep JSON drafts separate from HA's compiled templates and conditions."""
    sequences = profile.get("sequences", {})
    check(len(json.dumps(sequences)) <= 262144, "Aktionsfolge zu groß")
    result = {}
    for code, steps in sequences.items():
        try:
            actions = cv.SCRIPT_SCHEMA(deepcopy(steps))
            validated = await script.async_validate_actions_config(hass, actions)
            result[code] = script.Script(hass, validated, f"TxMaster {code}", DOMAIN,
                                         script_mode="single")
        except Exception as err:
            raise ValueError(f"{code} · Home Assistant konnte die Aktionen nicht prüfen") from err
    return result


class Runtime:
    def __init__(self, hass, entry):
        self.hass = hass
        self.entry = entry
        self.profiles = entry.options.get("profiles", {})
        self.last = {}
        self.sent = {}
        self.rings = {}
        self.unsubscribe = None
        self.task = None
        self.dirty = False
        self.pending = set()
        self.scripts = {}
        self.swipe_times = {}
        self.swipes = {}
        self.nights = {}
        self.night_tasks = {}
        self.resume_at = {}

    def state(self, entity):
        value = self.hass.states.get(entity)
        return value.state if value else None

    def attributes(self, entity):
        source = self.hass.states.get(entity)
        return source.attributes if source else {}

    def bind(self):
        if self.unsubscribe:
            self.unsubscribe()
            self.unsubscribe = None
        watched = set()
        self.swipes.clear()
        self.nights.clear()
        nodes = devices(self.hass) if self.profiles else {}
        for key, profile in self.profiles.items():
            dev = nodes.get(key, {})
            for sensor, direction in dev.get("swipes", {}).items():
                self.swipes[sensor] = (key, direction)
                watched.add(sensor)
            if night := dev.get("night", {}).get("mode"):
                self.nights[key] = night
                watched.add(night)
                self.sync_night(key, profile)
        for p in self.profiles.values():
            watched.update((p["sleep"], p["home"]))
            watched.update(row["source"] for row in p["lights"] + p["bells"])
            watched.update(led for row in p["lights"] for led in row["targets"])
        watched.discard("")
        if watched:
            self.unsubscribe = async_track_state_change_event(self.hass, watched, self.changed)
        self.refresh()

    def sync_night(self, key, profile):
        if not profile.get("night_sync") or key not in self.nights:
            return
        if key in self.night_tasks and not self.night_tasks[key].done():
            return

        async def sync():
            current = self.nights.get(key)
            if current and self.profiles.get(key) is profile:
                desired = self.state(profile["sleep"])
                actual = self.state(current)
                if desired in ("on", "off") and actual in ("on", "off") and desired != actual:
                    await self.call("switch", "turn_" + desired, {"entity_id": current})
                    if self.state(profile["sleep"]) != desired:
                        self.hass.loop.call_soon(self.sync_night, key, profile)

        self.night_tasks[key] = self.entry.async_create_background_task(self.hass, sync(), "TxMaster night")

    def refresh(self):
        if self.hass.data.get(DOMAIN) is not self:
            return
        self.dirty = True
        if self.task is None or self.task.done():
            self.task = self.entry.async_create_background_task(self.hass, self.render(), "TX LEDs")

    async def call(self, domain, action, data):
        try:
            async with asyncio.timeout(12):
                await self.hass.services.async_call(domain, action, data, blocking=True)
            return True
        except (HomeAssistantError, TimeoutError, ValueError) as err:
            LOG.warning("TX action %s.%s failed (%s)", domain, action, type(err).__name__)
            return False

    async def render(self):
        while self.dirty:
            self.dirty = False
            await asyncio.sleep(.08)
            outputs = {}
            for key, p in self.profiles.items():
                if key in self.nights and (self.state(self.nights[key]) != "off"
                                          or self.resume_at.get(key, 0) > monotonic()):
                    for rule in p["lights"]:
                        for target in rule["targets"]:
                            self.sent.pop(target, None)
                    continue
                outputs.update(lighting(p, self.state, self.attributes))
            for led in self.sent.keys() - outputs.keys():
                outputs[led] = None
            for led, value in outputs.items():
                if self.dirty:
                    break
                if self.state(led) in UNKNOWN:
                    self.sent.pop(led, None)
                    continue
                if led in self.sent and self.sent[led] == value:
                    continue
                data = {"entity_id": led}
                if value:
                    color, level = value
                    data.update(rgb_color=list(bytes.fromhex(color[1:])), brightness_pct=level)
                if await self.call("light", "turn_on" if value else "turn_off", data):
                    self.sent[led] = value
                else:
                    self.sent.pop(led, None)
            if not self.dirty:
                active = {e for p in self.profiles.values() for row in p["lights"] for e in row["targets"]}
                self.sent = {e: v for e, v in self.sent.items() if e in active}

    def dispatch(self, domain, service, data):
        if len(self.pending) < 128:
            task = self.entry.async_create_background_task(
                self.hass, self.call(domain, service, data), "TX action")
            self.pending.add(task)
            task.add_done_callback(self.pending.discard)

    @callback
    def changed(self, event):
        e = event.data["entity_id"]
        old, new = event.data["old_state"], event.data["new_state"]
        for key, night in self.nights.items():
            profile = self.profiles[key]
            if e == night and new and new.state == "off":
                self.resume_at[key] = monotonic() + .6
                self.hass.loop.call_later(.7, self.refresh)
            if e == profile["sleep"] or (e == night and (not old or old.state in UNKNOWN)):
                self.sync_night(key, profile)
        if not old or old.state in UNKNOWN or not new or new.state in UNKNOWN:
            self.sent.pop(e, None)
            self.refresh()
            return
        if old.state == new.state:
            if any(old.attributes.get(k) != new.attributes.get(k) for k in ("brightness", "rgb_color")):
                if any(r["source"] == e and r.get("mirror", "fixed") != "fixed"
                       for p in self.profiles.values() for r in p["lights"]):
                    self.refresh()
            return
        if e in self.swipes and old.state == "off" and new.state == "on":
            self.trigger(*self.swipes[e], event.context, "sensor")
        if e not in self.sent:
            self.refresh()
        if not (e.startswith("event.") or (old.state == "off" and new.state == "on")):
            return
        for key, p in self.profiles.items():
            for bell in p["bells"]:
                if (bell["source"] != e or quiet(p, self.state) or
                        (key in self.nights and self.state(self.nights[key]) != "off")):
                    continue
                if monotonic() - self.rings.get(key, -10) < 2:
                    continue
                speaker = devices(self.hass).get(key, {}).get("speaker")
                if speaker:
                    self.rings[key] = monotonic()
                    self.dispatch("esphome", speaker, {"tone": TONES[bell["tone"]]})

    @callback
    def touch(self, event):
        key = event.data.get("device_id")
        code = gesture(event.data)
        if not isinstance(key, str) or not code:
            return
        self.trigger(key, code, event.context, "event")

    @callback
    def trigger(self, key, code, context, source):
        if key in self.profiles and code in ("left", "right", "up", "down"):
            pair = (key, code)
            previous, when = self.swipe_times.get(pair, (None, -1))
            now = monotonic()
            if previous and previous != source and now - when < .6:
                self.swipe_times.pop(pair, None)
                return
            self.swipe_times[pair] = (source, now)
        if key in self.profiles or key in self.last or key in devices(self.hass):
            self.last[key] = code
        sequence = self.scripts.get(key, {}).get(code)
        if sequence and not sequence.is_running:
            self.entry.async_create_background_task(
                self.hass, sequence.async_run(context=context), "TxMaster sequence")
        for row in self.profiles.get(key, {}).get("actions", []):
            if row["gesture"] != code:
                continue
            action = row["action"]
            for target in row["targets"]:
                data = {"entity_id": target}
                if action in ("up", "down"):
                    data["brightness_step_pct"] = row["step"] * (1 if action == "up" else -1)
                self.dispatch(target.split(".")[0], ACTIONS[action][1], data)


def snapshot(hass, rt):
    return {"devices": devices(hass), "profiles": rt.profiles, "last": rt.last,
            "revision": rt.entry.options.get("revision", 0),
            "undo": rt.entry.options.get("undo", {}),
            "domains": {k: v[0] for k, v in ACTIONS.items()}}


@ws.websocket_command({"type": DOMAIN + "/read"})
@ws.require_admin
@callback
def read(hass, connection, msg):
    if not (rt := hass.data.get(DOMAIN)):
        connection.send_error(msg["id"], "unavailable", "Editor inaktiv")
        return
    connection.send_result(msg["id"], snapshot(hass, rt))


@ws.websocket_command({"type": DOMAIN + "/save", "device": str, "revision": int, "profile": dict})
@ws.require_admin
@ws.async_response
async def save(hass, connection, msg):
    await save_profile(hass, connection, msg)


async def save_profile(hass, connection, msg):
    try:
        rt = hass.data.get(DOMAIN)
        check(rt is not None, "Editor inaktiv")
        check(msg["revision"] == rt.entry.options.get("revision", 0), "Zwischenzeitlich geändert. Neu laden.")
        key, profile = msg["device"], msg["profile"]
        profiles = dict(rt.profiles)
        undo = dict(rt.entry.options.get("undo", {}))
        if profile:
            dev = devices(hass).get(key)
            check(dev, "Gerät nicht gefunden")
            validate(profile, dev, lambda e: hass.states.get(e) is not None)
            profiles[key] = profile
            undo.pop(key, None)
        elif key in profiles:
            undo[key] = profiles.pop(key)
        else:
            raise ValueError("Keine gespeicherte Belegung")
        outputs = {e for p in profiles.values() for rule in p["lights"] for e in rule["targets"]}
        check(all(row["source"] not in outputs for p in profiles.values() for row in p["lights"]),
              "Verwaltete LEDs können keine Signalquelle sein")
        compiled = await compile_sequences(hass, profile)
        check(hass.data.get(DOMAIN) is rt and msg["revision"] == rt.entry.options.get("revision", 0),
              "Zwischenzeitlich geändert. Neu laden.")
        hass.config_entries.async_update_entry(
            rt.entry, options={"profiles": profiles, "undo": undo, "revision": msg["revision"] + 1})
        for previous in rt.scripts.pop(key, {}).values():
            if previous.is_running:
                rt.entry.async_create_background_task(hass, previous.async_stop(), "TxMaster stop")
        if compiled:
            rt.scripts[key] = compiled
        rt.profiles = profiles
        rt.bind()
    except (TypeError, KeyError, ValueError) as err:
        connection.send_error(msg["id"], "invalid", str(err) if isinstance(err, ValueError) else "Eingaben prüfen")
        return
    connection.send_result(msg["id"], snapshot(hass, rt))


async def async_setup(hass, config):
    await hass.http.async_register_static_paths([
        StaticPathConfig("/txul-assets", str(Path(__file__).parent / "www"), False)])
    ws.async_register_command(hass, read)
    ws.async_register_command(hass, save)
    return True


async def async_setup_entry(hass, entry):
    await panel_custom.async_register_panel(
        hass, PATH, "txul-editor", sidebar_title="TxMaster",
        sidebar_icon="mdi:gesture-tap-button", module_url="/txul-assets/editor.js?v=0.3.0",
        require_admin=True)
    rt = entry.runtime_data = hass.data[DOMAIN] = Runtime(hass, entry)
    for key, profile in rt.profiles.items():
        try:
            rt.scripts[key] = await compile_sequences(hass, profile)
        except ValueError:
            LOG.warning("TxMaster sequence unavailable, check device profile in editor")
    entry.async_on_unload(hass.bus.async_listen("esphome.tx_ultimate_easy", rt.touch))
    rt.bind()
    return True


async def async_unload_entry(hass, entry):
    rt = hass.data.pop(DOMAIN)
    if rt.unsubscribe:
        rt.unsubscribe()
    for sequences in rt.scripts.values():
        for sequence in sequences.values():
            await sequence.async_stop()
    frontend.async_remove_panel(hass, PATH)
    return True
