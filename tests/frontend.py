"""Load real selectors in an ephemeral, loopback-only HA frontend."""
import secrets
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

url = "http://127.0.0.1:8123"
client = url + "/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 390, "height": 850})
    page.on("pageerror", lambda e: print("Frontend:", e.name, e.message[:160]))
    api = page.request
    for _ in range(90):
        try:
            if api.get(url + "/api/onboarding").ok:
                break
        except Exception:
            pass
        time.sleep(1)
    result = api.post(url + "/api/onboarding/users", data=dict(
        username="test", password=secrets.token_urlsafe(24), name="Test", language="en", client_id=client))
    assert result.ok, result.status
    token = api.post(url+"/auth/token", form=dict(grant_type="authorization_code",
                     client_id=client, code=result.json()["auth_code"])).json()
    token.update(hassUrl=url, clientId=client, expires=int((time.time()+1500)*1000))
    headers = {"Authorization": "Bearer " + token["access_token"]}
    for step, data in [("core_config", {}), ("analytics", {}), ("integration", dict(client_id=client, redirect_uri=client))]:
        if any(s["step"] == step and s["done"] for s in api.get(url + "/api/onboarding").json()):
            continue
        result = api.post(url+"/api/onboarding/"+step, data=data, headers=headers)
        assert result.ok, (step, result.status)
    import json
    page.add_init_script("localStorage.setItem('hassTokens', JSON.stringify("+json.dumps(token)+"))")
    api.post(url+"/api/states/light.tx_test",headers=headers,data={"state":"on","attributes":{"friendly_name":"Tx Test Lamp"}})
    page.goto(url+"/config")
    page.wait_for_timeout(3000)
    print("Page",page.evaluate("location.pathname"), page.title(), page.evaluate("Array.from(document.body.children,e=>e.tagName)"))
    page.wait_for_function("() => !!document.querySelector('home-assistant')?.hass?.states")
    page.wait_for_function("() => !!customElements.get('partial-panel-resolver')")
    page.add_script_tag(content=Path("custom_components/txul_master/www/editor.js").read_text(), type="module")
    page.evaluate("""async () => {
      await customElements.whenDefined("txul-editor")
      const root=document.querySelector("home-assistant")
      const el=document.createElement("txul-editor")
      root.shadowRoot.append(el)
      el.style.cssText="position:fixed;inset:0;z-index:10"
      el.hass={...root.hass,callWS:async()=>({devices:{x:{name:"Test",leds:{},gestures:["1:click","left"]}},profiles:{},last:{},domains:{toggle:"light switch"}})}
    }""")
    page.locator("txul-editor [data-cmd='pick/1']").click(timeout=15000)
    page.locator("txul-editor ha-automation-action").wait_for(timeout=15000)
    page.locator("txul-editor [data-cmd='add']").click()
    selector = page.locator("txul-editor ha-entity-picker")
    selector.wait_for(timeout=10000)
    assert selector.evaluate("el=>el.getBoundingClientRect().width>100")
    assert page.locator("txul-editor").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    selector.locator("ha-picker-field").click(timeout=6000)
    search = page.locator("ha-picker-combo-box input:visible").first
    search.fill("Tx Test Lamp", timeout=6000)
    page.get_by_text("Tx Test Lamp",exact=True).first.click(timeout=6000)
    editor = page.locator("txul-editor")
    for _ in range(40):
        if editor.evaluate("el=>el.profile.actions[0].targets[0]") == "light.tx_test":
            break
        page.wait_for_timeout(100)
    else:
        print("Selection",selector.evaluate("el=>el.value"),editor.evaluate("el=>el.profile.actions[0]"))
        raise AssertionError("Native selection did not reach draft")
    page.locator("txul-editor [data-cmd='gesture/left']").click()
    page.locator("txul-editor summary").click()
    page.locator("txul-editor ha-area-picker").wait_for(timeout=10000)
    assert page.locator("txul-editor [data-cmd='room']").is_disabled()
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.evaluate("""() => {
        history.pushState({}, "", "/other-panel")
        window.dispatchEvent(new CustomEvent("location-changed"))
    }""")
    assert page.evaluate("location.pathname") != "/other-panel"
    assert editor.evaluate("el=>el.dirty")
    print("Native action editor and entity picker rendered")
    browser.close()
