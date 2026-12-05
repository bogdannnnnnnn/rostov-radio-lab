import React, { useEffect, useRef, useState, Suspense, lazy } from "react";
import "./Atlas.css";

const Quarter = lazy(() => import("./Quarter.jsx"));
const AtlasFootprint = lazy(() => import("./AtlasFootprint.jsx"));
const BASE = import.meta.env.BASE_URL;
const FIELDS = {
  rsl: ["Received_dBm", "Уровень сигнала", "дБм", -110, -45],
  sector: ["ServingSector", "Обслуживающий сектор", "ID", 1, 57],
  loaded: ["LoadedSINR_dB", "SINR при η = 0,5", "дБ", -10, 30],
  full: ["FullCochannelSINR_dB", "SINR при полной нагрузке", "дБ", -10, 30],
  close: ["CloseInBest_dBm", "3GPP Close-in · мощность", "дБм", -110, -45],
  itm: ["ITMBest_dBm", "Longley–Rice", "дБм", -110, -45],
  delta: ["PowerDelta_dB", "Разница Longley–Rice − Close-in", "дБ", -30, 30],
  closeFull: ["CloseInFullSINR_dB", "Close-in · SINR, полная нагрузка", "дБ", -10, 30],
  itmFull: ["ITMFullSINR_dB", "Longley–Rice · SINR, полная нагрузка", "дБ", -10, 30],
  deltaFull: ["FullSINRDelta_dB", "Разница SINR, полная нагрузка", "дБ", -20, 20],
  closeLoaded: ["CloseInLoadedSINR_dB", "Close-in · SINR, η = 0,5", "дБ", -10, 30],
  itmLoaded: ["ITMLoadedSINR_dB", "Longley–Rice · SINR, η = 0,5", "дБ", -10, 30],
  deltaLoaded: ["LoadedSINRDelta_dB", "Разница SINR, η = 0,5", "дБ", -20, 20],
  terrain: ["elevation", "Рельеф SRTM", "м над ур. моря", 0, 150],
};
const GRAPH = ["close","itm","delta","closeFull","itmFull","deltaFull","closeLoaded","itmLoaded","deltaLoaded"];
const PAIR = {close:"itm",itm:"close",closeFull:"itmFull",itmFull:"closeFull",closeLoaded:"itmLoaded",itmLoaded:"closeLoaded"};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function color(value, field) {
  if (field === "sector") return `hsl(${(value * 137.508) % 360} 58% 55%)`;
  const [, , , lo, hi] = FIELDS[field];
  const t = clamp((value - lo) / (hi - lo), 0, 1);
  if (field.startsWith("delta")) return t < .5 ? `rgb(${Math.round(45+360*t)},${Math.round(100+240*t)},${Math.round(165+140*t)})` : `rgb(${Math.round(225+40*(t-.5))},${Math.round(220-270*(t-.5))},${Math.round(220-290*(t-.5))})`;
  return `hsl(${Math.round(202 - 160 * t)} 66% ${Math.round(37 + 19 * t)}%)`;
}
function sites(isd) {
  const result = [[0, 0]];
  for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++)
    if ([1, 2].includes(Math.max(Math.abs(q), Math.abs(r), Math.abs(-q-r)))) result.push([isd*(q+r/2), isd*r*Math.sqrt(3)/2]);
  return result;
}

function MapCanvas({ data, field, compare, swipe, osm, rings, showSites, camera, setCamera, probe, setProbe }) {
  const ref = useRef(null), drag = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !data) return;
    const draw = () => {
      const box = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      canvas.width = box.width*dpr; canvas.height = box.height*dpr;
      const c = canvas.getContext("2d"); c.scale(dpr,dpr);
      const w=box.width,h=box.height, scale=Math.min(w,h)/(2*camera.extent);
      const xy=(x,y)=>[w/2+(x-camera.x)*scale,h/2-(y-camera.y)*scale];
      c.fillStyle="#e9e9df"; c.fillRect(0,0,w,h);
      const paint = (which) => {
        const graph = GRAPH.includes(which), terrain=which==="terrain";
        const list = terrain ? data.terrain.values.map((elevation,i)=>({East_m:-1000+(i%41)*50,North_m:-1000+Math.floor(i/41)*50,elevation})) : graph ? data.graph : data.own, step=graph||terrain?50:40, key=FIELDS[which][0];
        c.save(); c.beginPath(); const [left,top]=xy(-1000-step/2,1000+step/2); c.rect(left,top, (2000+step)*scale,(2000+step)*scale); c.clip();
        for (const row of list) {
          if(row[key]==null)continue;
          const x=graph||terrain?row.East_m:row.X_m, y=graph||terrain?row.North_m:row.Y_m;
          const [px,py]=xy(x-step/2,y+step/2);
          c.fillStyle=color(row[key],which); c.fillRect(px,py,step*scale+.5,step*scale+.5);
        }
        c.restore();
      };
      paint(field);
      if (compare && PAIR[field]) { c.save(); c.beginPath(); c.rect(w*swipe/100,0,w,h); c.clip(); paint(PAIR[field]); c.restore(); c.strokeStyle="#fff"; c.lineWidth=2; c.beginPath(); c.moveTo(w*swipe/100,0); c.lineTo(w*swipe/100,h); c.stroke(); }
      const path=(points,close=false)=>{ if(!points.length)return; c.beginPath(); points.forEach(([x,y],i)=>{const [px,py]=xy(x,y); i?c.lineTo(px,py):c.moveTo(px,py)}); if(close)c.closePath(); c.stroke(); };
      c.strokeStyle="#24392e";c.lineWidth=1.5;c.setLineDash([6,3]);path([[-1000,-1000],[1000,-1000],[1000,1000],[-1000,1000]],true);c.setLineDash([]);const [sx,sy]=xy(-1000,1000);c.fillStyle="#24392e";c.font="11px sans-serif";c.fillText("Область анализа 2 × 2 км",sx+4,sy-7);
      if(osm) {
        c.strokeStyle="rgba(38,51,48,.42)"; c.lineWidth=.6;
        data.context.buildings.forEach(p=>path(p,true));
        Object.entries(data.context.lines).forEach(([kind,lines])=>{ c.strokeStyle=kind==="water"?"#a9dce6":kind==="rail"?"#373e3b":"rgba(255,255,255,.75)"; c.lineWidth=kind==="road"?1:1.3; lines.forEach(p=>path(p)); });
        c.fillStyle="#263b36"; c.font="11px sans-serif";
        data.context.names.slice(0,10).forEach(([name,p])=>{const [x,y]=xy(...p); c.fillText(name,x,y)});
      }
      const ss=sites(data.metrics.ISD_m), radius=data.metrics.ISD_m/1.5;
      if(rings) { c.strokeStyle="rgba(31,43,38,.65)"; c.lineWidth=1; c.setLineDash([4,4]); ss.forEach(([x,y])=>{const [px,py]=xy(x,y); c.beginPath(); c.arc(px,py,radius*scale,0,Math.PI*2); c.stroke()}); c.setLineDash([]); }
      if(showSites) { ss.forEach(([x,y],i)=>{const [px,py]=xy(x,y); c.fillStyle="#1d3029"; c.beginPath(); c.arc(px,py,3.5,0,Math.PI*2); c.fill(); c.fillStyle="#fff"; c.font="10px sans-serif"; c.fillText(String(i+1),px+5,py-5); [30,150,270].forEach(a=>{let rad=a*Math.PI/180;c.strokeStyle="#1d3029"; c.beginPath();c.moveTo(px,py);c.lineTo(px+Math.sin(rad)*12,py-Math.cos(rad)*12);c.stroke()})}); }
      if(probe) { const [x,y]=xy(probe.x,probe.y); c.strokeStyle="#fff";c.lineWidth=2;c.beginPath();c.arc(x,y,6,0,2*Math.PI);c.stroke(); }
      c.fillStyle="#1d3029"; c.font="bold 12px sans-serif";c.fillText("N ↑",14,22);
    };
    draw(); const observer = new ResizeObserver(draw); observer.observe(canvas); return ()=>observer.disconnect();
  }, [data,field,compare,swipe,osm,rings,showSites,camera,probe]);
  const position = e => {const b=ref.current.getBoundingClientRect(), s=Math.min(b.width,b.height)/(2*camera.extent); return {x:camera.x+(e.clientX-b.left-b.width/2)/s,y:camera.y-(e.clientY-b.top-b.height/2)/s};};
  const choose = p => {const step=GRAPH.includes(field)||field==="terrain"?50:40; setProbe({x:clamp(Math.round(p.x/step)*step,-1000,1000),y:clamp(Math.round(p.y/step)*step,-1000,1000)});};
  return <canvas ref={ref} tabIndex={0} role="application" aria-label="Карта расчёта. Нажмите для выбора точки; стрелки перемещают точку, плюс и минус меняют масштаб."
    onPointerDown={e=>{drag.current={start:position(e),clientX:e.clientX,clientY:e.clientY,camera};e.currentTarget.setPointerCapture(e.pointerId)}}
    onPointerUp={e=>{if(drag.current && Math.hypot(e.clientX-drag.current.clientX,e.clientY-drag.current.clientY)<4)choose(position(e));drag.current=null}}
    onPointerMove={e=>{if(!drag.current)return;const d=drag.current,b=ref.current.getBoundingClientRect(),s=Math.min(b.width,b.height)/(2*d.camera.extent);setCamera({...d.camera,x:d.camera.x-(e.clientX-d.clientX)/s,y:d.camera.y+(e.clientY-d.clientY)/s})}}
    onKeyDown={e=>{const step=GRAPH.includes(field)||field==="terrain"?50:40;let p=probe||{x:0,y:0};if(e.key.startsWith("Arrow")){e.preventDefault();choose({x:p.x+(e.key==="ArrowRight"?step:e.key==="ArrowLeft"?-step:0),y:p.y+(e.key==="ArrowUp"?step:e.key==="ArrowDown"?-step:0)})}else if(e.key==="+"||e.key==="-")setCamera(c=>({...c,extent:clamp(c.extent*(e.key==="+"?.8:1.25),250,10000)}))}} />;
}

function NativeMaps({role}) {
  const [kind,setKind]=useState("coverage-ci"),[manifest,setManifest]=useState(null),[points,setPoints]=useState(null),[error,setError]=useState(""),[index,setIndex]=useState(0),[cam,setCam]=useState({x:0,y:0,extent:5000});
  const ref=useRef(null), drag=useRef(null);
  useEffect(()=>{const a=new AbortController();setError("");fetch(`${BASE}data/native/manifest.json`,{signal:a.signal}).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(setManifest).catch(e=>{if(e.name!=="AbortError")setError(String(e))});return()=>a.abort()},[]);
  useEffect(()=>{if(!manifest)return;const a=new AbortController(), info=manifest.roles[role], figure=info.figures[kind], [lat,lon]=info.center_WGS84;setPoints(null);setIndex(0);setError("");const ex=info.extent_m_Emin_Emax_Nmin_Nmax;setCam({x:(ex[0]+ex[1])/2,y:(ex[2]+ex[3])/2,extent:Math.max(ex[1]-ex[0],ex[3]-ex[2])*.53});fetch(`${BASE}data/native/${figure.csv}`,{signal:a.signal}).then(r=>{if(!r.ok)throw Error(r.status);return r.text()}).then(text=>{const rows=text.trim().split(/\r?\n/).slice(1).map(line=>line.split(",").map(Number)).filter(r=>r.length===3&&r.every(Number.isFinite));if(!rows.length)throw Error("Пустой CSV");setPoints(rows.map(([la,lo,v])=>({lat:la,lon:lo,v,x:(lo-lon)*111320*Math.cos(lat*Math.PI/180),y:(la-lat)*111320}))) }).catch(e=>{if(e.name!=="AbortError")setError(String(e))});return()=>a.abort()},[manifest,role,kind]);
  const info=manifest?.roles[role], figure=info?.figures[kind];
  const fit=()=>{const ex=info.extent_m_Emin_Emax_Nmin_Nmax;setCam({x:(ex[0]+ex[1])/2,y:(ex[2]+ex[3])/2,extent:Math.max(ex[1]-ex[0],ex[3]-ex[2])*.53})};
  useEffect(()=>{const canvas=ref.current;if(!canvas||!points||!figure)return;const draw=()=>{const b=canvas.getBoundingClientRect(), d=window.devicePixelRatio||1;canvas.width=b.width*d;canvas.height=b.height*d;const c=canvas.getContext("2d");c.scale(d,d);const s=Math.min(b.width,b.height)/(2*cam.extent),xy=p=>[b.width/2+(p.x-cam.x)*s,b.height/2-(p.y-cam.y)*s];c.fillStyle="#e9ede4";c.fillRect(0,0,b.width,b.height);for(const p of points){const [x,y]=xy(p);const t=clamp((p.v-figure.min)/(figure.max-figure.min||1),0,1);c.fillStyle=`hsl(${202-160*t} 65% 48%)`;c.beginPath();c.arc(x,y,Math.max(2,90*s),0,Math.PI*2);c.fill()}const p=points[index];if(p){const [x,y]=xy(p);c.strokeStyle="#152f20";c.lineWidth=2;c.beginPath();c.arc(x,y,7,0,Math.PI*2);c.stroke()}c.fillStyle="#21392b";c.font="bold 12px sans-serif";c.fillText("N ↑",14,22);c.fillRect(16,b.height-24,200*s,3);c.fillText("200 м",16,b.height-30)};draw();const ro=new ResizeObserver(draw);ro.observe(canvas);return()=>ro.disconnect()},[points,cam,index,figure]);
  const coord=e=>{const b=ref.current.getBoundingClientRect(),s=Math.min(b.width,b.height)/(2*cam.extent);return {x:cam.x+(e.clientX-b.left-b.width/2)/s,y:cam.y-(e.clientY-b.top-b.height/2)/s}};
  const nearest=p=>{let best=0,dist=Infinity;points.forEach((v,i)=>{const d=(v.x-p.x)**2+(v.y-p.y)**2;if(d<dist){dist=d;best=i}});setIndex(best)};
  return <section className="atlas-native"><p className="atlas-eyebrow">ОТДЕЛЬНЫЙ РАСЧЁТ / MATLAB SITEVIEWER</p><h3>Карты исходного расчёта</h3><p>Данные propagationData, а не пересчёт плотной сетки. Аргумент разрешения 200 м; показаны только реальные точки CSV.</p><label>Карта <select value={kind} onChange={e=>setKind(e.target.value)}><option value="coverage-ci">Мощность · Close-in</option><option value="sinr-ci">SINR · Close-in</option><option value="coverage-lr">Мощность · Longley–Rice</option><option value="sinr-lr">SINR · Longley–Rice</option></select></label>
  {error?<p role="alert">Не удалось загрузить исходную карту: {error}</p>:!points?<p role="status">Загружаем исходные точки…</p>:<div className="atlas-native-layout"><div><canvas ref={ref} tabIndex={0} role="application" aria-label="Исходная карта: нажмите точку; стрелки выбирают соседнюю точку, кнопки меняют масштаб."
  onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY,cam};e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(!drag.current)return;const d=drag.current,b=ref.current.getBoundingClientRect(),s=Math.min(b.width,b.height)/(2*d.cam.extent);setCam({...d.cam,x:d.cam.x-(e.clientX-d.x)/s,y:d.cam.y+(e.clientY-d.y)/s})}} onPointerUp={e=>{if(drag.current&&Math.hypot(e.clientX-drag.current.x,e.clientY-drag.current.y)<4)nearest(coord(e));drag.current=null}} onKeyDown={e=>{if(!e.key.startsWith("Arrow"))return;e.preventDefault();const p=points[index],dx=e.key==="ArrowRight"?1:e.key==="ArrowLeft"?-1:0,dy=e.key==="ArrowUp"?1:e.key==="ArrowDown"?-1:0;let best=-1,score=Infinity;points.forEach((q,i)=>{const x=q.x-p.x,y=q.y-p.y,forward=x*dx+y*dy;if(forward<=1)return;const d=Math.hypot(x,y)+(Math.abs(x*dy-y*dx)*2);if(d<score){score=d;best=i}});if(best>=0)setIndex(best)}}/><div className="atlas-zoom"><button onClick={()=>setCam(c=>({...c,extent:clamp(c.extent*.8,250,20000)}))}>＋</button><button onClick={()=>setCam(c=>({...c,extent:clamp(c.extent*1.25,250,20000)}))}>−</button><button className="native-fit" onClick={fit}>⌖ Показать всё</button></div></div><div className="atlas-native-probe"><p className="atlas-eyebrow">БЛИЖАЙШАЯ ТОЧКА</p><h3>{points[index].v.toFixed(2)} {figure.units}</h3><p>{points[index].lat.toFixed(5)}°, {points[index].lon.toFixed(5)}°</p><p>Восток {points[index].x.toFixed(0)} м · север {points[index].y.toFixed(0)} м</p><p>Точек: {points.length}. Частота {(figure.frequency_Hz/1e6).toFixed(0)} МГц. Диапазон значений: {figure.min.toFixed(1)}–{figure.max.toFixed(1)} {figure.units}.</p></div></div>}</section>;
}

export default function Atlas({role="B", setRole=()=>{}}) {
  const [data,setData]=useState(null), [error,setError]=useState(""), [field,setField]=useState("rsl"), [compare,setCompare]=useState(false), [swipe,setSwipe]=useState(50), [osm,setOsm]=useState(true), [rings,setRings]=useState(false), [showSites,setShowSites]=useState(true), [nativeOpen,setNativeOpen]=useState(false), [camera,setCamera]=useState({x:0,y:0,extent:1500}), [probe,setProbe]=useState({x:0,y:0});
  const [aMode,setAMode]=useState("full");
  useEffect(()=>{setAMode("full");setData(null);setError("");setProbe({x:0,y:0})},[role]);
  useEffect(()=>{if(role==="A"&&aMode==="full")return;const controller=new AbortController();setData(null);setError("");fetch(`${BASE}data/atlas/${encodeURIComponent(role)}.json`,{signal:controller.signal}).then(r=>{if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json()}).then(d=>{setData(d);setCamera({x:0,y:0,extent:role==="A"?1100:Math.max(1450,d.metrics.ISD_m*2.9)})}).catch(e=>{if(e.name!=="AbortError")setError(e.message)});return()=>controller.abort()},[role,aMode]);
  const graph=GRAPH.includes(field), terrain=field==="terrain";
  const row=data && (terrain ? (()=>{const elevation=data.terrain.values[((probe.y+1000)/50)*41+(probe.x+1000)/50];return elevation == null ? null : {elevation,Latitude:data.context.lat+probe.y/111320,Longitude:data.context.lon+probe.x/(111320*Math.cos(data.context.lat*Math.PI/180))}})() : (graph?data.graph:data.own).find(r=>(graph?r.East_m:r.X_m)===probe.x&&(graph?r.North_m:r.Y_m)===probe.y));
  const threshold=data?.metrics.RequiredSINR_dB;
  const fit=()=>setCamera({x:0,y:0,extent:role==="A"?1100:Math.max(1450, (data?.metrics.ISD_m||500)*2.9)});
  return <section className="atlas" id="atlas">
    <header className="atlas-head"><div><p className="atlas-eyebrow">РАДИОПЛАНИРОВАНИЕ / РОСТОВ-НА-ДОНУ</p><h2>Географический атлас</h2><p>Исследуйте расчёт на карте и сравните модели распространения.</p></div><div className="atlas-role" aria-label="Роль">{["A","B","C"].map(r=><button key={r} className={role===r?"active":""} onClick={()=>setRole(r)} aria-pressed={role===r}>{r}</button>)}</div></header>
    {role==="A" && <div className="atlas-mode" role="group" aria-label="Область карты варианта A"><button type="button" aria-pressed={aMode==="full"} onClick={()=>setAMode("full")}>Вся зона сигнала</button><button type="button" aria-pressed={aMode==="local"} onClick={()=>{setAMode("local");fit()}}>Исходный участок 2 × 2 км</button></div>}
    {role==="A" && aMode==="full" ? <Suspense fallback={<p role="status">Загружаем карту…</p>}><AtlasFootprint sites={sites} /></Suspense> : error ? <div role="alert">Не удалось загрузить данные атласа: {error}. Попробуйте обновить страницу.</div> : !data ? <p role="status">Загружаем данные роли {role}…</p> : <>
    <div className="atlas-layout"><aside className="atlas-controls"><p className="atlas-eyebrow">01 / СЛОЙ КАРТЫ</p><label>Показатель<select value={field} onChange={e=>{setField(e.target.value);setCompare(false);setProbe({x:0,y:0})}}>{Object.entries(FIELDS).map(([k,v])=><option key={k} value={k}>{v[1]}</option>)}</select></label>
      <p className="atlas-eyebrow">02 / ОТОБРАЖЕНИЕ</p><label className="atlas-check"><input type="checkbox" checked={osm} onChange={e=>setOsm(e.target.checked)}/> Улицы и здания OSM</label><label className="atlas-check"><input type="checkbox" checked={showSites} onChange={e=>setShowSites(e.target.checked)}/> 19 площадок и секторы</label><label className="atlas-check"><input type="checkbox" checked={rings} onChange={e=>setRings(e.target.checked)}/> Радиусы площадок</label>
      {PAIR[field]&&<><label className="atlas-check"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/> Сравнить модели</label>{compare&&<label>Граница сравнения <input type="range" min="0" max="100" value={swipe} onChange={e=>setSwipe(+e.target.value)}/><small>Слева — {FIELDS[field][1]}, справа — {FIELDS[PAIR[field]][1]}</small></label>}</>}
      <button className="atlas-fit" onClick={fit}>⌖ Показать всё</button><p className="atlas-hint">Перетаскивайте карту для перемещения. Кнопки меняют масштаб; колесо прокручивает страницу.</p><div className="atlas-zoom"><button onClick={()=>setCamera(c=>({...c,extent:clamp(c.extent*.8,250,10000)}))}>＋</button><button onClick={()=>setCamera(c=>({...c,extent:clamp(c.extent*1.25,250,10000)}))}>−</button></div></aside>
      <div className="atlas-map"><MapCanvas {...{data,field,compare,swipe,osm,rings,showSites,camera,setCamera,probe,setProbe}}/><div className="atlas-map-caption"><span>Сетка: 2 × 2 км · шаг {graph||terrain?50:40} м</span><span>© OpenStreetMap contributors · ODbL</span></div></div>
      <aside className="atlas-detail"><p className="atlas-eyebrow">03 / ВЫБРАННАЯ ТОЧКА</p><h3>{row ? `${row[FIELDS[field][0]].toFixed(field==="sector"?0:1)} ${FIELDS[field][2]}` : "Выберите точку сетки"}</h3><p>{FIELDS[field][1]}</p><dl><div><dt>Восток</dt><dd>{probe.x} м</dd></div><div><dt>Север</dt><dd>{probe.y} м</dd></div>{row&&<><div><dt>Широта</dt><dd>{row.Latitude.toFixed(5)}°</dd></div><div><dt>Долгота</dt><dd>{row.Longitude.toFixed(5)}°</dd></div>{terrain ? <><div><dt>Источник</dt><dd>SRTM N47E039</dd></div></> : graph ? <><div><dt>Close-in</dt><dd>{row.CloseInBest_dBm.toFixed(1)} дБм</dd></div><div><dt>Longley–Rice</dt><dd>{row.ITMBest_dBm.toFixed(1)} дБм</dd></div><div><dt>Разница мощности</dt><dd>{row.PowerDelta_dB.toFixed(1)} дБ</dd></div><div><dt>SINR полный · CI / LR</dt><dd>{row.CloseInFullSINR_dB.toFixed(1)} / {row.ITMFullSINR_dB.toFixed(1)} дБ</dd></div><div><dt>Δ SINR полный</dt><dd>{row.FullSINRDelta_dB.toFixed(1)} дБ</dd></div><div><dt>SINR η = 0,5 · CI / LR</dt><dd>{row.CloseInLoadedSINR_dB.toFixed(1)} / {row.ITMLoadedSINR_dB.toFixed(1)} дБ</dd></div><div><dt>Δ SINR η = 0,5</dt><dd>{row.LoadedSINRDelta_dB.toFixed(1)} дБ</dd></div></> : <><div><dt>Сектор</dt><dd>{row.ServingSector}</dd></div><div><dt>Уровень</dt><dd>{row.Received_dBm.toFixed(1)} дБм</dd></div><div><dt>SINR, η = 0,5</dt><dd>{row.LoadedSINR_dB.toFixed(1)} дБ</dd></div><div><dt>SINR, полная</dt><dd>{row.FullCochannelSINR_dB.toFixed(1)} дБ</dd></div></>}</>}</dl><div className="atlas-legend"><strong>Шкала · {FIELDS[field][2]}</strong><div style={{background:field==="sector"?"linear-gradient(90deg, #d66b6b,#dcc45f,#70bd81,#68a6cb,#a779ba)":field.startsWith("delta")?"linear-gradient(90deg,#2d64a5,#e1dcdc,#e58883)":"linear-gradient(90deg,#206187,#4eaa9b,#bad964)"}}/><span><span>{FIELDS[field][3]}</span><span>{FIELDS[field][4]}</span></span></div><p className="atlas-note">Порог SINR: {threshold.toFixed(2)} дБ. Доля площади выше порога: Close-in {(data.metrics.CloseInFullAreaFraction*100).toFixed(4)}%, Longley–Rice {(data.metrics.ITMFullAreaFraction*100).toFixed(4)}% при полной нагрузке.</p></aside></div>
    <p className="atlas-footnote">Квадрат — область расчётной сетки; окружности — радиусы площадок и не являются границей сетки. Разница рассчитана как Longley–Rice минус Close-in. Доли относятся к точкам сетки 41 × 41. Рельеф: SRTM N47E039, AWS Skadi, выборка ближайшего пикселя 50 м. Данные OSM: снимок 18.11.2026.</p>
    </>}
    <details className="atlas-native-disclosure" onToggle={e=>setNativeOpen(e.currentTarget.open)}><summary>Открыть интерактивные карты SiteViewer</summary>{nativeOpen&&<NativeMaps role={role}/>}</details>
    {role==="C" && <Suspense fallback={<p role="status">Загружаем квартал…</p>}><Quarter/></Suspense>}
  </section>;
}
