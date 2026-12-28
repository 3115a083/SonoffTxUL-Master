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
        assert await hass.config_entries.async_reload(entry.entry_id)
        assert await hass.config_entries.async_unload(entry.entry_id)


asyncio.run(run())
