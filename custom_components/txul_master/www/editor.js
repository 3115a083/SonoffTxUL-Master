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
    this.root.addEventListener("input",event=>this.input(event.target))
    this.root.addEventListener("change",event=>{
      const el=event.target
      if(el.id==="devices")this.choose(el.value)
      else if(el.matches("select[data-key]"))this.draw()
      else if(el.dataset.key)this.preview()
    })
  }
  set hass(value){
    this.h=value
    if(!this.started){this.started=true;this.load()}
    else if(this.profile && !this.frame && this.isConnected){
      if(!this.profile.lights.length&&!this.profile.home&&!this.profile.sleep)return
      this.frame=requestAnimationFrame(()=>{this.frame=null;this.preview()})
    }
  }
  disconnectedCallback(){
    cancelAnimationFrame(this.frame)
    this.frame=null
  }
  async load(){
    if(this.busy)return
    this.busy=true
    try{
      this.data=await this.h.callWS({type:"txul_master/read"})
      this.choose((this.data.devices[this.key]||this.data.profiles[this.key]?this.key:null)||Object.keys(this.data.devices)[0]||Object.keys(this.data.profiles)[0],true)
    }catch(e){this.error=e.message||"Verbindung fehlgeschlagen"}
    finally{this.busy=false;this.draw()}
  }
  choose(key,force=false){
    if(!force&&this.dirty&&!confirm("Ungespeicherte Änderungen verwerfen?")){this.draw();return}
    this.key=key
    this.profile=structuredClone(this.data.profiles[key]||empty())
    this.dirty=false
    this.note=""
    this.error=""
    this.draw()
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
  }
  command(cmd){
    const [op,n,k]=cmd.split("/")
    if(op==="refresh"){
      if(!this.dirty||confirm("Entwurf verwerfen und neu laden?"))this.load()
      return
    }
    if(op==="tab"){this.tab=n;this.draw();return}
    if(op==="save"||op==="reset"){this.save(op==="reset");return}
    if(op==="add"){
      if(n)this.tab="actions"
      const item={
        actions:{gesture:n||this.device.gestures[0],action:"toggle",targets:[""],step:15},
        lights:{source:"",op:"is",value:"on",targets:[""],color:"#29c6aa",level:35},
        bells:{source:"",tone:"double"}
      }[this.tab]
      this.profile[this.tab].push(item)
    }
    const list=this.profile[this.tab]
    if(op==="delete")list.splice(+n,1)
    if(op==="target")list[n].targets.push("")
    if(op==="minus")list[n].targets.splice(+k,1)
    if(op==="raise"&&+n>0)list.splice(n-1,0,...list.splice(+n,1))
    this.mark()
    this.draw()
    if(op==="add")this.root.querySelector("article:last-of-type")?.scrollIntoView({block:"nearest"})
  }
  entity(key,label,v,domains){
    const id="list"+this.lists.size
    if(!this.lists.has(domains)){
      const allowed=new Set(domains.split(" "))
      this.lists.set(domains,{id,content:`<datalist id="${id}">${Object.entries(this.states).filter(([e])=>allowed.has(e.split(".")[0])).map(([e,s])=>`<option value="${html(e)}">${html(s.attributes.friendly_name||e)}</option>`).join("")}</datalist>`})
    }
    return `<label>${label}<input autocomplete="off" placeholder="Entität suchen" list="${this.lists.get(domains).id}" data-key="${key}" value="${html(v)}"></label>`
  }
  targets(row,i){
    return row.targets.map((v,j)=>`<div class="line">${this.tab==="lights"?select("target"+j,"LED",{"":"Ausgang wählen",...this.device.leds},v):this.entity("target"+j,"Ziel",v,this.data.domains[row.action])}${row.targets.length>1?button("minus/"+i+"/"+j,"Entfernen"):""}</div>`).join("")+button("target/"+i,"+ Weiteres Ziel","link")
  }
  card(row,i){
    let body=""
    if(this.tab==="actions"){
      const gestures=Object.fromEntries(this.device.gestures.map(g=>[g,title(g)]))
      body=`<div class="grid">${select("gesture","Geste",gestures,row.gesture)}${select("action","Aktion",verbs,row.action)}</div>`+
        (["up","down"].includes(row.action)?field("step","Schritt in %",row.step,"number"):"")+this.targets(row,i)
    }else if(this.tab==="lights"){
      body=this.entity("source","Signalquelle",row.source,"light switch sensor binary_sensor input_boolean input_number person cover fan media_player schedule group device_tracker")+
        `<div class="grid">${select("op","Bedingung",{is:"Ist gleich",gt:"Über",lt:"Unter"},row.op)}${field("value","Wert",row.value)}${field("color","Farbe",row.color,"color")}${field("level","Helligkeit in %",row.level,"number")}</div>`+this.targets(row,i)
    }else{
      body=this.entity("source","Klingel · Signal oder Ereignis",row.source,"binary_sensor input_boolean event")+select("tone","Signalton",{short:"Kurz",double:"Zweiklang",soft:"Einzelton"},row.tone)
    }
    return `<article data-index="${i}"><div class="line"><strong>${tabs[this.tab]} ${i+1}</strong>${i&&this.tab==="lights"?button("raise/"+i,"Nach oben"):""}${button("delete/"+i,"Löschen","danger")}</div>${body}</article>`
  }
  content(){
    const p=this.profile
    if(this.tab==="rest")return `<p>Bei aktivem Schlafmodus oder Abwesenheit bleiben verwaltete LEDs und Klingelsignale aus. Leere Felder deaktivieren die Bedingung. Bei unbekanntem Zustand bleibt es ruhig.</p><article>${this.entity("sleep","Schlafmodus · aktiv bei on",p.sleep,"input_boolean binary_sensor switch schedule")}${this.entity("home","Anwesend · on oder home",p.home,"binary_sensor input_boolean person device_tracker group")}</article>`
    const info={
      actions:"Tippe auf eine Taste in der Vorschau oder füge eine Geste hinzu. Für reine HA-Steuerung die lokale Button Action in ESPHome auf None stellen.",
      lights:"Die erste passende Regel je LED zählt. Beispiel: CO2 über 1000 in Rot, darunter Lampenstatus mit Wert on. Für oben und unten zwei Ziele wählen. Fehlende Seiten oder Einzel-LEDs in ESPHome aktivieren.",
      bells:this.device.speaker?"Verknüpfe denselben Klingelsensor in mehreren Räumen. Zwei Sekunden Sperrzeit pro Schalter.":"Kein RTTTL-Ausgang erkannt. ESPHome-Speaker-Modul und Verbindung prüfen."
    }
    const canAdd=this.tab==="actions"||(this.tab==="lights"?Object.keys(this.device.leds).length:this.device.speaker)
    return `<p>${info[this.tab]}</p>`+p[this.tab].map((r,i)=>this.card(r,i)).join("")+(canAdd?button("add","+ "+({lights:"Lichtregel",bells:"Klingel",actions:"Geste"}[this.tab]),"add"):this.tab==="lights"?"Keine Lichtausgänge verfügbar.":"")
  }
  preview(){
    const host=this.root.querySelector("#preview")
    if(!host||!this.device)return
    const p=this.profile
    const state=e=>this.states[e]?.state
    const muted=(p.sleep&&state(p.sleep)!=="off")||(p.home&&!["home","on"].includes(state(p.home)))
    const colors=new Map()
    if(!muted)for(const r of p.lights){
      const v=state(r.source)
      if(!v||["unavailable","unknown"].includes(v)||!/^#[0-9a-f]{6}$/i.test(r.color))continue
      if(r.op==="is"?v===r.value:r.value.trim()!==""&&(r.op==="gt"?+v>+r.value:+v<+r.value)){
        for(const e of r.targets)if(e&&!colors.has(e))colors.set(e,r.color)
      }
    }
    const edges=["top","right","bottom","left"].map(edge=>[...colors].find(([e])=>new RegExp(edge+"|all","i").test(this.device.leds[e]))?.[1]||"#ffffff26")
    const keys=this.device.gestures.filter(g=>g.endsWith(":click"))
    const body=`<div class="plate" style="border-color:${edges.join(" ")}">${keys.map(g=>button("add/"+g,g[0],p.actions.some(a=>a.gesture.startsWith(g[0]+":"))?"bound":"")).join("")}</div><b>${muted?"Ruhe aktiv":"Vorschau"}</b><div>${[...colors].map(([e,c])=>`<span><i style="background:${c}"></i>${html(this.device.leds[e])}</span>`).join("")}</div><small>Zuletzt beim Laden · ${html(title(this.data.last[this.key])||"Keine Geste")}</small>`
    if(this.previous!==body||!host.firstChild){host.innerHTML=body;this.previous=body}
  }
  draw(){
    this.lists=new Map()
    const choices=Object.fromEntries(Object.keys(this.data?.profiles||{}).map(k=>[k,"Nicht gefunden · "+k.slice(0,8)]))
    for(const [id,d] of Object.entries(this.data?.devices||{}))choices[id]=d.name
    const present=!!this.device
    this.root.innerHTML=`<style>${css}</style><header><ha-menu-button></ha-menu-button><h1>TX Ultimate</h1>${button("refresh","Neu laden")}</header>
    <main><fieldset ${this.busy?"disabled":""}><div class="line"><label>Schalter<select id="devices">${options(choices,this.key)}</select></label>${this.key?button("reset","Zurücksetzen","danger"):""}</div>
    ${present?`<div class="layout"><aside id="preview"></aside><section><nav>${Object.entries(tabs).map(([k,v])=>button("tab/"+k,v,k===this.tab?"active":"")).join("")}</nav>${this.content()}</section></div>`:`<p>${this.busy?"Lade Geräte …":"Kein passender Schalter gefunden. TX Ultimate Easy über ESPHome hinzufügen und neu laden."}</p>`}
    ${[...this.lists.values()].map(l=>l.content).join("")}</fieldset>
    <footer><span role="status" id="note">${html(this.error||this.note||(this.dirty?"Ungespeichert":""))}</span>${present?button("save","Speichern","primary"):""}</footer></main>`
    this.root.querySelector("ha-menu-button").hass=this.h
    const save=this.root.querySelector("[data-cmd=save]")
    if(save)save.disabled=!this.dirty||this.busy
    this.preview()
  }
}

const css=`
:host{display:block;height:100%;overflow:auto;color:var(--primary-text-color,#202a35);background:var(--primary-background-color,#f3f6fa);font:15px/1.5 var(--paper-font-body1_-_font-family,system-ui);--accent:var(--primary-color,#007a80);--surface:var(--card-background-color,#fff);--line:var(--divider-color,#d7dfe7)}
*{box-sizing:border-box}
header,footer,.line,nav{display:flex;align-items:center;gap:12px}
header{height:60px;background:var(--surface);padding:0 18px;border-bottom:1px solid var(--line)}
h1{font-size:20px;margin:0}h1,strong,label,.line>select,#note{flex:1}
main{max-width:1080px;padding:24px;margin:auto}
fieldset{margin:0;padding:0;min-width:0;border:0}
.layout{display:grid;grid-template-columns:32% minmax(0,1fr);gap:30px;margin:24px 0}
aside{text-align:center;background:radial-gradient(ellipse at 50% 30%,#314657,#121e2c);color:#e6f4ff;border-radius:22px;padding:30px 12px;align-self:start;position:sticky;top:14px}
.plate{display:flex;align-items:stretch;width:78%;aspect-ratio:1;margin:8% auto 13%;border:5px solid;border-radius:17px;background:linear-gradient(140deg,#3b4755,#18232e 65%);box-shadow:0 16px 30px #0006,inset 0 0 0 2px #ffffff18}
.plate button{flex:1;padding:2px;background:transparent;color:#c5d3df;font-size:15px;position:relative}
.plate button+button{border-left:1px solid #ffffff14;border-radius:0}
.plate button:after{content:"";position:absolute;bottom:20%;height:4px;width:32%;left:34%;background:#7f91a5;border-radius:3px}
.plate .bound:after{background:#54ebcc;box-shadow:0 0 12px #54ebcc}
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
footer{padding:12px;position:sticky;bottom:0;background:var(--surface);border:1px solid var(--line);border-radius:14px;box-shadow:0 4px 20px #0001}
#note{overflow-wrap:anywhere;font-size:14px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:740px){main{padding:12px}.layout{grid-template-columns:1fr;gap:16px;margin-top:12px}aside{position:static;padding:14px}.plate{width:144px;margin:4px auto 12px}nav button{padding:6px 9px}article{padding:12px}.line{gap:6px}}
@media(max-width:430px){.grid{grid-template-columns:1fr}nav button{flex:1 0 40%}}
`
if(!customElements.get("txul-editor"))customElements.define("txul-editor",Editor)
