const html = value => String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))
const tabs={actions:"Bedienung",lights:"Statuslicht",bells:"Klingel",rest:"Ruhe"}
const verbs={toggle:"Umschalten",on:"Einschalten",off:"Ausschalten",up:"Heller",down:"Dunkler",scene:"Szene / Skript starten",play:"Play / Pause",louder:"Lauter",softer:"Leiser",next:"Nächster Titel",previous:"Vorheriger Titel",open:"Öffnen",close:"Schließen",stop:"Anhalten"}
const labels={click:"Tippen",double_click:"Doppeltippen",long_press:"Halten",multiple_click:"Mehrfach tippen",multi:"Mehrfinger-Tippen",left:"Wischen links",right:"Wischen rechts",up:"Wischen hoch",down:"Wischen runter"}
const title=g=>g?.includes(":")?`Taste ${g[0]} · ${labels[g.slice(2)]}`:labels[g]||g
const empty=()=>({actions:[],lights:[],bells:[],sleep:"",home:""})
const options=(items,v)=>Object.entries(items).map(([id,name])=>`<option value="${html(id)}" ${id===v?"selected":""}>${html(name)}</option>`).join("")
const button=(id,label,style="")=>`<button type="button" class="${style}" data-cmd="${id}">${html(label)}</button>`
const select=(key,label,items,value)=>`<label>${label}<select data-key="${key}">${options(Object.hasOwn(items,value)?items:{[value]:"Fehlt · "+value,...items},value)}</select></label>`
const field=(key,label,v,type="text")=>`<label>${label}<input type="${type}" data-key="${key}" value="${html(v)}" ${type==="number"?'min="1" max="100"':""}></label>`
class Editor extends HTMLElement {
  constructor(){
    super()
    this.root=this.attachShadow({mode:"open"})
    this.tab="actions"
    this.root.addEventListener("click",event=>{
      const b=event.target.closest("[data-cmd]")
      if(b&&!this.busy)this.command(b.dataset.cmd)
    })
    this.root.addEventListener("input",event=>{if(event.target.matches("input,select"))this.input(event.target)})
    this.root.addEventListener("change",event=>{
      const el=event.target
      if(el.id==="devices")this.choose(el.value)
      else if(el.matches("select[data-key]"))this.draw()
      else if(el.dataset.key)this.preview()
    })
  }
  set hass(value){
    this.h=value
    if(!this.started){this.started=true;this.prepare()}
    else if(this.profile && !this.frame && this.isConnected){
      this.frame=requestAnimationFrame(()=>{
        this.frame=null
        for(const el of this.root.querySelectorAll("ha-selector"))el.hass=this.h
        this.preview()
      })
    }
  }
  disconnectedCallback(){
    cancelAnimationFrame(this.frame)
    this.frame=null
  }
  async load(){
    if(this.busy)return
    this.busy=true
    if(this.profile)this.draw()
    try{
      this.data=await this.h.callWS({type:"txul_master/read"})
      this.choose((this.data.devices[this.key]||this.data.profiles[this.key]?this.key:null)||Object.keys(this.data.devices)[0]||Object.keys(this.data.profiles)[0],true)
    }catch(e){this.error=e.message||"Verbindung fehlgeschlagen"}
    finally{this.busy=false;this.draw()}
  }
  choose(key,force=false){
    if(!force&&this.dirty&&!confirm("Ungespeicherte Änderungen verwerfen?")){this.draw();return}
    this.key=key
    this.chosen=this.selected=this.sample=null
    this.profile=structuredClone(this.data.profiles[key]||empty())
    this.profile.sequences??={}
    this.dirty=false
    this.note=""
    this.error=""
    if(!this.busy)this.draw()
  }
  get device(){return this.data?.devices[this.key]}
  get states(){return this.h.states}
  async save(remove=false){
    if(remove&&!confirm("Alle Regeln dieses Schalters entfernen?"))return
    this.busy=true
    this.error=this.note=""
    this.draw()
    try{
      const payload=structuredClone(this.profile)
      for(const row of payload.actions)row.step=Number(row.step)
      for(const row of payload.lights)row.level=Number(row.level)
      this.data=await this.h.callWS({type:"txul_master/save",revision:this.data.revision,device:this.key,profile:remove?{}:payload})
      if(remove)this.choose(Object.keys(this.data.devices)[0],true)
      this.dirty=false
      this.note=remove?"Regeln entfernt":"Gespeichert"
    }catch(e){this.error=e.message||"Speichern fehlgeschlagen"}
    finally{this.busy=false;this.draw()}
  }
  mark(){
    this.dirty=true
    this.note=this.error=""
    this.root.querySelector("#note").textContent="Ungespeichert"
    this.root.querySelector("[data-cmd=save]").disabled=false
  }
  input(el){
    if(this.busy||!el.dataset.key)return
    const index=el.closest("article")?.dataset.index
    const row=index===undefined?this.profile:this.profile[this.tab][index]
    const key=el.dataset.key
    if(key.startsWith("target"))row.targets[Number(key.slice(6))]=el.value
    else row[key]=el.value
    this.mark()
    this.preview()
  }
  command(cmd){
    const [op,n,k]=cmd.split("/")
    if(op==="refresh"){
      if(!this.dirty||confirm("Entwurf verwerfen und neu laden?"))this.load()
      return
    }
    if(op==="pick"){
      this.selected=this.selected===n?null:n
      this.chosen=this.selected?this.selected+":click":null
      this.tab="actions"
      this.draw()
      this.root.querySelector('[data-cmd="pick/'+n+'"]')?.focus({preventScroll:true})
      return
    }
    if(op==="gesture"){this.chosen=n;this.draw();return}
    if(op==="sample"){this.sample=this.sample===+n?null:+n;this.draw();return}
    if(op==="delete"||op==="raise")this.sample=null
    if(op==="tab"){this.sample=null;this.tab=n;this.draw();return}
    if(op==="save"||op==="reset"){this.save(op==="reset");return}
    if(op==="add"){
      const item={
        actions:{gesture:this.gesture,action:"toggle",targets:[""],step:15},
        lights:{source:"",op:"is",value:"on",targets:[""],color:"#29c6aa",level:35},
        bells:{source:"",tone:"double"}
      }[this.tab]
      this.profile[this.tab].push(item)
      if(this.tab==="lights")this.sample=this.profile.lights.length-1
    }
    const list=this.profile[this.tab]
    if(op==="delete")list.splice(+n,1)
    if(op==="target")list[n].targets.push("")
    if(op==="minus")list[n].targets.splice(+k,1)
    if(op==="raise"&&+n>0)list.splice(n-1,0,...list.splice(+n,1))
    this.mark()
    this.draw()
    if(op==="add")[...this.root.querySelectorAll("article[data-index]")].at(-1)?.scrollIntoView({block:"nearest"})
  }

  async prepare(){
    try{
      if(!customElements.get("ha-selector")){
        const resolver=document.createElement("partial-panel-resolver")
        const config={component_name:"config",url_path:"config"}
        await resolver._getRoutes({config}).routes.config.load()
        const panel=document.createElement("ha-panel-config")
        await panel.routerOptions.routes.automation.load()
      }
      this.native=!!customElements.get("ha-selector")
    }catch{this.native=false}
    await this.load()
  }
  get gesture(){
    return this.chosen||this.device?.gestures.find(g=>!g.includes(":"))
  }
  entity(key,label,v,domains,include){
    const idx=this.inputs.push({key,label,v,selector:{entity:{filter:[{domain:domains.split(" ")}],...(include?{include_entities:include}:{})}}})-1
    return `<div class="picker" data-slot="${idx}"></div>`
  }
  mount(){
    for(const host of this.root.querySelectorAll("[data-slot]")){
      const {key,label,v,selector}=this.inputs[+host.dataset.slot]
      const el=document.createElement("ha-selector")
      Object.assign(el,{selector,label,hass:this.h,narrow:this.clientWidth<850,value:structuredClone(v),disabled:this.busy,required:!["sleep","home","sequence"].includes(key),name:key})
      el.dataset.key=key
      el.addEventListener("value-changed",event=>{
        event.stopPropagation()
        if(this.busy||!host.isConnected)return
        const value=event.detail.value
        if(key==="sequence"){
          if(!Array.isArray(value))return
          const seq=this.profile.sequences
          if(JSON.stringify(seq[this.gesture]||[])===JSON.stringify(value))return
          if(value.length)seq[this.gesture]=structuredClone(value)
          else delete seq[this.gesture]
          el.value=value
          this.mark()
          this.counts()
          this.preview()
        }else{
          if(value!=null&&typeof value!=="string")return
          el.value=value||""
          this.input(el)
        }
      })
      host.append(el)
    }
  }
  counts(){
    for(const chip of this.root.querySelectorAll("[data-gesture]")){
      const code=chip.dataset.gesture
      const count=this.profile.actions.filter(a=>a.gesture===code).length+(this.profile.sequences[code]?.length||0)
      chip.querySelector("span").textContent=count||""
    }
  }
  actions(){
    const code=this.gesture
    const gestures=this.device.gestures.filter(g=>this.selected?g.startsWith(this.selected+":"):!g.includes(":"))
    const chips=gestures.map(g=>`<button data-gesture="${html(g)}" data-cmd="gesture/${html(g)}" aria-pressed="${code===g}">${html(labels[g.split(":").pop()])}<span></span></button>`).join("")
    const quick=this.profile.actions.map((r,i)=>r.gesture===code?this.card(r,i):"").join("")
    const seq=this.profile.sequences[code]||[]
    const idx=this.inputs.push({key:"sequence",label:"",v:seq,selector:{action:{optionsInSidebar:false}}})-1
    return `<h2>${this.selected?"Taste "+this.selected:"Flächengesten"}</h2><div class="chips">${chips}</div>
    ${quick}${button("add","+ Kurzbefehl","add")}
    <article class="sequence"><h3>Home Assistant</h3><div class="picker" data-slot="${idx}"></div></article>`
  }
  preview(){
    const host=this.root.querySelector("#preview")
    if(!host||!this.device)return
    const p=this.profile
    const state=e=>this.states[e]?.state
    const muted=(p.sleep&&state(p.sleep)!=="off")||(p.home&&!["home","on"].includes(state(p.home)))
    const colors=new Map()
    const sample=this.tab==="lights"?this.sample:null
    for(const [i,r] of p.lights.entries()){
      if(sample!=null?i!==sample:muted)continue
      const v=state(r.source)
      if(!/^#[0-9a-f]{6}$/i.test(r.color))continue
      if(sample==null&&(!v||["unavailable","unknown"].includes(v)||
        !(r.op==="is"?v===r.value:r.value.trim()!==""&&(r.op==="gt"?+v>+r.value:+v<+r.value))))continue
      const level=Math.min(100,Math.max(1,Number(r.level)||1))
      for(const e of r.targets)if(e&&!colors.has(e))colors.set(e,{color:r.color,level})
    }
    const edgeColors=["top","right","bottom","left"].map(edge=>{
      const hit=[...colors].find(([e])=>new RegExp("\\b("+edge+"|all)\\b","i").test(this.device.leds[e]))?.[1]
      return hit?`color-mix(in srgb, ${hit.color} ${hit.level}%, #152130)`:"#415364"
    })
    const keys=this.device.gestures.filter(g=>g.endsWith(":click")).map(g=>g[0])
    const body=`<div class="plate" style="border-color:${edgeColors.join(" ")}">${keys.map(key=>{
      const rows=p.actions.filter(a=>a.gesture.startsWith(key+":"))
      const bound=rows.length||Object.keys(p.sequences).some(g=>g.startsWith(key+":"))
      const ids=[...new Set(rows.flatMap(r=>r.targets).filter(Boolean))]
      const on=ids.some(e=>["on","playing","open"].includes(state(e)))
      return `<button aria-label="Taste ${key}" aria-pressed="${key===this.selected}" data-cmd="pick/${key}" class="${on?"on":bound?"bound":""}">${key}</button>`
    }).join("")}</div><b>${sample!=null?"Vorschau · Regel "+(sample+1):muted?"Ruhe aktiv":this.selected?"Taste "+this.selected:"Live-Vorschau"}</b>
    <div>${[...colors].map(([e,c])=>`<span><i style="background:${c.color}"></i>${html(this.device.leds[e])} · ${c.level} %</span>`).join("")}</div>
    ${this.tab==="actions"?`<small>${this.selected?html(title(this.gesture)):"Taste zum Bearbeiten auswählen"}</small>`:""}`
    if(this.previous!==body||!host.firstChild){
      const focus=this.root.activeElement?.dataset.cmd
      host.innerHTML=body
      this.previous=body
      if(focus?.startsWith("pick/"))host.querySelector(`[data-cmd="${focus}"]`)?.focus({preventScroll:true})
    }
  }
  draw(){
    this.inputs=[]
    const choices=Object.fromEntries(Object.keys(this.data?.profiles||{}).map(k=>[k,"Nicht gefunden · "+k.slice(0,8)]))
    for(const [id,d] of Object.entries(this.data?.devices||{}))choices[id]=d.name
    const present=!!this.device
    const icon=(id,name,label)=>`<button class="tool" data-cmd="${id}" title="${label}" aria-label="${label}"><ha-icon icon="mdi:${name}"></ha-icon></button>`
    this.root.innerHTML=`<style>${css}</style><header><ha-menu-button></ha-menu-button><h1>TxMaster</h1>${icon("refresh","refresh","Neu laden")}${icon("save","content-save-outline","Speichern")}</header>
    <main><fieldset ${this.busy?"disabled":""}><div class="line"><select aria-label="Gerät" id="devices">${options(choices,this.key)}</select>${this.key?icon("reset","restore","Belegungen zurücksetzen"):""}</div>
    <div role="status" id="note">${html(this.error||this.note||(this.dirty?"Ungespeichert":""))}</div>
    ${present?`<div class="layout"><aside id="preview"></aside><section><nav>${Object.entries(tabs).map(([k,v])=>button("tab/"+k,v,k===this.tab?"active":"")).join("")}</nav>
    ${!this.native?"<p>Home-Assistant-Editor nicht geladen. Öffne einmal Einstellungen, Automationen und lade die Seite neu.</p>":this.tab==="actions"?this.actions():this.content()}</section></div>`:`<p>${this.busy?"Lade Geräte …":"Kein Schalter gefunden. TX Ultimate Easy über ESPHome hinzufügen und neu laden."}</p>`}
    </fieldset></main>`
    this.root.querySelector("ha-menu-button").hass=this.h
    if(this.error)this.scrollTop=0
    this.root.querySelector("[data-cmd=save]").disabled=!this.dirty||this.busy||!present
    this.mount()
    this.counts()
    this.preview()
  }
  targets(row,i){
    return row.targets.map((v,j)=>`<div class="line">${this.tab==="lights"?this.entity("target"+j,"LED",v,"light",Object.keys(this.device.leds)):this.entity("target"+j,"Ziel",v,this.data.domains[row.action])}${row.targets.length>1?button("minus/"+i+"/"+j,"Entfernen"):""}</div>`).join("")+button("target/"+i,"+ Weiteres Ziel","link")
  }
  card(row,i){
    let body=""
    if(this.tab==="actions"){
      body=select("action","Aktion",verbs,row.action)+
        (["up","down"].includes(row.action)?field("step","Schritt in %",row.step,"number"):"")+this.targets(row,i)
    }else if(this.tab==="lights"){
      body=this.entity("source","Signalquelle",row.source,"light switch sensor binary_sensor input_boolean input_number person cover fan media_player schedule group device_tracker")+
        `<div class="grid">${select("op","Bedingung",{is:"Ist gleich",gt:"Über",lt:"Unter"},row.op)}${field("value","Wert",row.value)}${field("color","Farbe",row.color,"color")}${field("level","Helligkeit in %",row.level,"number")}</div>`+this.targets(row,i)
    }else{
      body=this.entity("source","Klingel · Signal oder Ereignis",row.source,"binary_sensor input_boolean event")+select("tone","Signalton",{short:"Kurz",double:"Zweiklang",soft:"Einzelton"},row.tone)
    }
    return `<article data-index="${i}"><div class="line"><strong>${this.tab==="actions"?"Kurzbefehl":tabs[this.tab]+" "+(i+1)}</strong>${this.tab==="lights"?button("sample/"+i,this.sample===i?"Live anzeigen":"Vorschau","link"):""}${i&&this.tab==="lights"?button("raise/"+i,"Nach oben"):""}${button("delete/"+i,"Löschen","danger")}</div>${body}</article>`
  }
  content(){
    const p=this.profile
    if(this.tab==="rest")return `<p>Bei aktivem Schlafmodus oder Abwesenheit bleiben verwaltete LEDs und Klingelsignale aus. Leere Felder deaktivieren die Bedingung. Bei unbekanntem Zustand bleibt es ruhig.</p><article>${this.entity("sleep","Schlafmodus · aktiv bei on",p.sleep,"input_boolean binary_sensor switch schedule")}${this.entity("home","Anwesend · on oder home",p.home,"binary_sensor input_boolean person device_tracker group")}</article>`
    const info={
      lights:"Die erste passende Regel je LED zählt. Beispiel: CO2 über 1000 in Rot, darunter Lampenstatus mit Wert on. Für oben und unten zwei Ziele wählen. Fehlende Seiten oder Einzel-LEDs in ESPHome aktivieren.",
      bells:this.device.speaker?"Verknüpfe denselben Klingelsensor in mehreren Räumen. Zwei Sekunden Sperrzeit pro Schalter.":"Kein RTTTL-Ausgang erkannt. ESPHome-Speaker-Modul und Verbindung prüfen."
    }
    const canAdd=this.tab==="actions"||(this.tab==="lights"?Object.keys(this.device.leds).length:this.device.speaker)
    return `<p>${info[this.tab]}</p>`+p[this.tab].map((r,i)=>this.card(r,i)).join("")+(canAdd?button("add","+ "+({lights:"Lichtregel",bells:"Klingel",actions:"Geste"}[this.tab]),"add"):this.tab==="lights"?"Keine Lichtausgänge verfügbar.":"")
  }
}
const css=`
:host{display:block;height:100%;overflow:auto;color:var(--primary-text-color,#202a35);background:var(--primary-background-color,#f3f6fa);font:15px/1.5 var(--paper-font-body1_-_font-family,system-ui);--accent:var(--primary-color,#007a80);--surface:var(--card-background-color,#fff);--line:var(--divider-color,#d7dfe7)}
*{box-sizing:border-box}
header,.line,nav{display:flex;align-items:center;gap:12px}
header{position:sticky;top:0;z-index:3;height:60px;background:var(--surface);padding:0 18px;border-bottom:1px solid var(--line)}
h1{font-size:20px;margin:0}h1,strong,label,.line>select,#note{flex:1}
main{max-width:1080px;padding:24px;margin:auto}
fieldset{margin:0;padding:0;min-width:0;border:0}
.layout{display:grid;grid-template-columns:32% minmax(0,1fr);gap:30px;margin:24px 0}
aside{text-align:center;background:radial-gradient(ellipse at 50% 30%,#314657,#121e2c);color:#e6f4ff;border-radius:22px;padding:30px 12px;align-self:start;position:sticky;top:76px}
.plate{display:flex;width:82%;aspect-ratio:1;margin:6% auto 13%;border:5px solid;border-radius:22px;overflow:hidden;isolation:isolate;background:linear-gradient(140deg,#364452,#18232e 65%);box-shadow:0 12px 26px #0005}
.plate button{flex:1;padding:0;background:transparent;color:#dae5f0;font-size:20px;position:relative;border-radius:0}
.plate button+button{border-left:1px solid #ffffff24}
.plate button[aria-pressed=true]{background:#148dca55;color:white;box-shadow:inset 0 -3px #63dafa}
.plate button:focus-visible{outline-offset:-5px;outline:white solid 2px}
.plate button:after{content:"";position:absolute;bottom:20%;height:4px;width:32%;left:34%;background:#738398;border-radius:3px}
.plate .bound:after{background:#a9c8d7}
.plate .on:after{background:#54ebcc;box-shadow:0 0 12px #54ebcc}
aside span,small{display:block;font-size:13px;margin:8px;overflow-wrap:anywhere}small{color:#c1d1df}
i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px}
nav{flex-wrap:wrap;gap:4px;padding-bottom:8px;border-bottom:1px solid var(--line)}
button,input,select{font:inherit;border:0;border-radius:10px;min-height:44px;background:var(--surface);color:inherit;padding:9px 14px;max-width:100%}
button{cursor:pointer;font-size:14px;font-weight:600}
button:hover{filter:brightness(.92)}
button:disabled{opacity:.55;cursor:default}
.primary,.active{background:var(--accent);color:var(--text-primary-color,white)}
.link,.danger{background:transparent;padding:6px;color:var(--accent)}
.danger{color:var(--error-color,#b62b36)}
.add{border:1px dashed var(--accent);width:100%;color:var(--accent)}
article{border:1px solid var(--line);border-radius:18px;padding:18px;margin:16px 0;background:var(--surface)}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 14px}
label{display:block;min-width:0;font-size:13px;font-weight:500;margin:8px 0}
input,select{display:block;margin-top:5px;font-size:16px;border:1px solid var(--line);width:100%;background:var(--primary-background-color,#f4f6fa)}
input[type=color]{padding:4px}
#note{overflow-wrap:anywhere;font-size:14px;color:var(--secondary-text-color);margin:4px}
.tool{background:transparent;padding:8px;min-width:44px;border-radius:50%}
.tool:not(:disabled):hover,.chips button[aria-pressed=true]{color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent)}
.tool[data-cmd=save]:enabled{color:var(--accent)}
#devices{flex:1;min-width:0;margin:0;background:var(--surface)}
.picker{flex:1;min-width:0;margin:10px 0}
ha-selector{display:block;width:100%;min-width:0}
h2,h3{font-size:17px;margin:18px 0 10px}
h3{margin-top:0}
.chips{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:16px}
.chips button{border-radius:24px;padding:8px 12px}
.chips span:not(:empty){background:var(--accent);color:var(--text-primary-color,white);margin-left:6px;border-radius:14px;padding:1px 7px}
section,.layout>*{min-width:0}
article>.line{flex-wrap:wrap}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:740px){main{padding:12px}.layout{grid-template-columns:1fr;gap:16px;margin-top:12px}aside{position:static;padding:14px}.plate{width:clamp(150px,48vw,216px);margin:4px auto 12px}nav button{padding:6px 9px}article{padding:12px}.line{gap:6px}}
@media(max-width:430px){.grid{grid-template-columns:1fr}nav button{flex:1 0 40%}}
`
if(!customElements.get("txul-editor"))customElements.define("txul-editor",Editor)

