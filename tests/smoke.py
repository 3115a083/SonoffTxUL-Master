"""Run in the official HA container with a temporary configuration."""
import asyncio
import tempfile
from homeassistant import bootstrap, loader
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component


async def run():
    with tempfile.TemporaryDirectory() as path:
        import os
        os.symlink("/repo/custom_components", path + "/custom_components")
        hass = HomeAssistant(path)
        loader.async_setup(hass)
        hass.config.skip_pip = True
        assert await bootstrap.async_from_config_dict({"frontend": {}}, hass)
        assert await async_setup_component(hass, "txul_master", {})
        result = await hass.config_entries.flow.async_init("txul_master", context={"source": "user"})
        assert result["type"] == "form", result
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
        assert result["type"] == "create_entry", result
        await hass.async_block_till_done()
        entry = result["result"]
        assert entry.state.value == "loaded", entry.state
        from custom_components.txul_master import devices, save_profile
        from types import SimpleNamespace
        from unittest.mock import patch, Mock
        from homeassistant.core import callback

        dev = SimpleNamespace(id="node", model="tx_ultimate_easy", disabled_by=None,
                              name="Test", name_by_user=None)
        entity = SimpleNamespace(original_name="Button 2 - Click event", domain="binary_sensor")
        node = SimpleNamespace(entry_id="fake", runtime_data=None)
        hass.states.async_set("light.test", "off")
        calls = []

        @callback
        def record(call):
            calls.append(call.data["brightness_step_pct"])

        hass.services.async_register("light", "turn_on", record)
        with patch.object(type(hass.config_entries), "async_entries", return_value=[node]), \
             patch("homeassistant.helpers.device_registry.async_entries_for_config_entry", return_value=[dev]), \
             patch("homeassistant.helpers.entity_registry.async_entries_for_device", return_value=[entity]):
            assert "2:click" in devices(hass)["node"]["gestures"]
            connection = Mock()
            connection.user.is_admin = True
            profile = dict(actions=[dict(gesture="2:click", action="up", targets=["light.test"], step=15)],
                           lights=[], bells=[], sleep="", home="")
            await save_profile(hass, connection, dict(id=1, revision=0, device="node", profile=profile))
            connection.send_result.assert_called_once()
            updated = dict(profile, sequences={"left": [{
                "if": [{"condition": "state", "entity_id": "light.test", "state": "off"}],
                "then": [{"action": "light.turn_on", "target": {"entity_id": "light.test"},
                          "data": {"brightness_step_pct": 24}}]
            }]})
            await save_profile(hass, connection, dict(id=2, revision=1, device="node", profile=updated))
            assert connection.send_result.call_count == 2, connection.send_error.call_args
            bad = dict(updated, sequences={"left": [{"not_an_action": True}]})
            await save_profile(hass, connection, dict(id=3, revision=2, device="node", profile=bad))
            connection.send_error.assert_called_once()
        hass.bus.async_fire("esphome.tx_ultimate_easy", dict(domain="touch", device_id="node",
                            type="button", button_id="2", action="click"))
        await hass.async_block_till_done()
        assert calls == [15], calls
        assert await hass.config_entries.async_reload(entry.entry_id)
        assert entry.runtime_data.profiles["node"] == updated
        hass.bus.async_fire("esphome.tx_ultimate_easy", dict(domain="touch", device_id="node",
                            type="swipe", action="left"))
        await hass.async_block_till_done()
        await asyncio.sleep(.2)
        assert calls == [15, 24], calls
        entry.runtime_data.trigger("node", "left", None, "sensor")
        await asyncio.sleep(.1)
        assert calls == [15, 24], calls
        entry.runtime_data.trigger("node", "left", None, "sensor")
        await asyncio.sleep(.1)
        assert calls == [15, 24, 24], calls
        await save_profile(hass, connection, dict(id=4, revision=2, device="node", profile={}))
        assert "node" not in entry.runtime_data.profiles
        assert await hass.config_entries.async_reload(entry.entry_id)
        assert entry.options["undo"]["node"] == updated
        with patch("custom_components.txul_master.devices", return_value={"node": {
                "gestures": ["left", "2:click"], "leds": {}, "speaker": None}}):
            await save_profile(hass, connection, dict(id=5, revision=3, device="node",
                                                      profile=entry.options["undo"]["node"]))
        assert entry.runtime_data.profiles["node"] == updated
        assert not entry.options["undo"]
        led_calls = []

        @callback
        def led(call):
            led_calls.append(call.data)

        @callback
        def night(call):
            hass.states.async_set("switch.night", "on" if call.service == "turn_on" else "off")

        hass.services.async_register("light", "turn_on", led)
        hass.services.async_register("switch", "turn_on", night)
        hass.services.async_register("switch", "turn_off", night)
        hass.states.async_set("switch.night", "off")
        hass.states.async_set("input_boolean.sleep", "off")
        hass.states.async_set("light.side", "off")
        hass.states.async_set("light.room", "on", {"rgb_color": [1, 2, 3], "brightness": 128})
        mirror = dict(source="light.room", targets=["light.side"], op="is", value="on",
                      color="#aaaaaa", level=40, mirror="both")
        profile = dict(updated, night_sync=True, sleep="input_boolean.sleep", lights=[mirror])
        device = dict(gestures=["2:click", "left"], leds={"light.side": "Left"},
                      night={"mode": "switch.night"}, speaker=None)
        with patch("custom_components.txul_master.devices", return_value={"node": device}):
            await save_profile(hass, connection, dict(id=6, revision=4, device="node", profile=profile))
        await asyncio.sleep(.35)
        assert led_calls[-1]["brightness_pct"] == 50, led_calls
        hass.states.async_set("light.room", "on", {"rgb_color": [20, 40, 60], "brightness": 255})
        await asyncio.sleep(.35)
        assert led_calls[-1]["brightness_pct"] == 100
        assert list(led_calls[-1]["rgb_color"]) == [20, 40, 60]
        hass.states.async_set("input_boolean.sleep", "on")
        await asyncio.sleep(.35)
        assert hass.states.get("switch.night").state == "on"
        count = len(led_calls)
        hass.states.async_set("light.room", "on", {"brightness": 64})
        await asyncio.sleep(.35)
        assert count == len(led_calls)
        hass.states.async_set("input_boolean.sleep", "off")
        await asyncio.sleep(1.1)
        assert hass.states.get("switch.night").state == "off"
        assert led_calls[-1]["brightness_pct"] == 25
        assert await hass.config_entries.async_unload(entry.entry_id)


asyncio.run(run())
