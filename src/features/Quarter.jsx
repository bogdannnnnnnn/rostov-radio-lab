import React, { useEffect, useMemo, useRef, useState } from "react";
import "./Quarter.css";

const DATA = `${import.meta.env.BASE_URL}data/quarter/`;
// The optional asset is discovered at build time. Never request a missing export.
const RAY_ASSET = import.meta.glob("../../public/data/quarter/rays.json", { query: "?url", import: "default" });
const fmt = (n) => n == null ? "—" : n.toFixed(1);
const signed = (n) => n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(1)}`;

/** Standalone, intentionally self-contained quarter view; data is fetched on mount. */
export default function Quarter() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [angle, setAngle] = useState(-38);
  const [zoom, setZoom] = useState(1);
  const [roofs, setRoofs] = useState(true);
  const [receivers, setReceivers] = useState(true);
  const [selected, setSelected] = useState(0);
  const [bin, setBin] = useState(null);
  const [full, setFull] = useState(false);
  const [rayData, setRayData] = useState(null);
  const [rayState, setRayState] = useState("idle");
  const [raysVisible, setRaysVisible] = useState(false);
  const [selectedPath, setSelectedPath] = useState(0);
  const mapRef = useRef(null);
  const hasRayAsset = Object.keys(RAY_ASSET).length > 0;
  const rayRecord = rayData?.receivers.find(r => r.index === selected);
  const visiblePaths = raysVisible && rayRecord ? rayRecord.paths : [];
  const activePath = visiblePaths[selectedPath];
  const interactions = Array.isArray(activePath?.interactionTypes) ? activePath.interactionTypes : null;
  const knownInteractions = interactions && interactions.every(type => typeof type === "string" && /reflect|diffract|отраж|дифрак/i.test(type));
  useEffect(() => { setSelectedPath(0); }, [selected]);
  useEffect(() => {
    const change = () => setFull(document.fullscreenElement === mapRef.current);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${DATA}quarter.json`, { signal: controller.signal }).then((r) => {
      if (!r.ok) throw new Error("Data unavailable");
      return r.json();
    }).then(setData).catch((e) => { if (e.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, []);

  const scene = useMemo(() => {
    if (!data) return null;
    const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const rotate = ([x, y]) => [x * c - y * s, x * s + y * c];
    const raw = (point, z = 0) => {
      const [x, y] = rotate(point);
      return [x * .79, -y * .43 - z * 1.15];
    };
    const all = data.buildings.flatMap(b => b.points.flatMap(p => [raw(p), raw(p, b.height)]))
      .concat(data.receivers.map(r => raw(r.xy, 1.5)), [raw(data.tx.xy, data.tx.height)],
        visiblePaths.flatMap(path => path.vertices.map(([x, y, z]) => raw([x, y], z))));
    const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const scale = Math.min(850 / (maxX - minX), 440 / (maxY - minY)) * zoom;
    const project = (point, z = 0) => {
      const [x, y] = raw(point, z);
      return [500 + (x - (minX + maxX) / 2) * scale, 305 + (y - (minY + maxY) / 2) * scale];
    };
    const poly = (pts) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const blocks = data.buildings.map((b) => {
      const depth = b.points.reduce((sum, p) => sum + rotate(p)[1], 0) / b.points.length;
      const base = b.points.map((p) => project(p));
      const top = b.points.map((p) => project(p, b.height));
      return { ...b, depth, base, top };
    }).sort((a, b) => b.depth - a.depth);
    return { project, poly, blocks };
  }, [data, angle, zoom, rayRecord, raysVisible]);

  if (error) return <section className="quarter"><p>Не удалось загрузить данные квартала. Попробуйте позже.</p></section>;
  if (!data) return <section className="quarter"><p>Загружаем квартал…</p></section>;
  const selectedReceiver = data.receivers[selected];
  const bins = [[-Infinity, -100], [-100, -90], [-90, -80], [-80, -70], [-70, Infinity]];
  const inBin = (r, i) => r.sbr != null && r.sbr >= bins[i][0] && r.sbr < bins[i][1];
  const counts = bins.map((_, i) => data.receivers.filter((r) => inBin(r, i)).length);
  const selectBin = (i) => {
    const next = bin === i ? null : i;
    setBin(next);
    if (next != null) {
      const index = data.receivers.findIndex((r) => inBin(r, next));
      if (index >= 0) setSelected(index);
    }
  };
  const selectMissing = () => {
    setBin(null); setReceivers(true);
    const start = (selected + 1) % data.receivers.length;
    for (let n = 0; n < data.receivers.length; n++) {
      const i = (start + n) % data.receivers.length;
      if (data.receivers[i].sbr == null) { setSelected(i); break; }
    }
  };
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else mapRef.current?.requestFullscreen?.().catch(() => {});
  };
  const toggleRays = async () => {
    if (raysVisible) { setRaysVisible(false); return; }
    if (rayData) { setRaysVisible(true); setZoom(1); return; }
    if (!hasRayAsset || rayState === "loading") return;
    setRayState("loading");
    try {
      const response = await fetch(`${DATA}rays.json`);
      if (!response.ok) throw new Error("export unavailable");
      const payload = await response.json();
      if (payload.version !== 1 || !Array.isArray(payload.origin) ||
          payload.origin.length !== 2 || payload.origin.some((v, i) => !Number.isFinite(v) || Math.abs(v - data.origin[i]) > 1e-7) ||
          !Array.isArray(payload.receivers)) throw new Error("invalid origin or format");
      const seen = new Set();
      for (const r of payload.receivers) {
        const rx = data.receivers[r.index];
        if (!Number.isInteger(r.index) || !rx || seen.has(r.index) ||
            !Number.isFinite(r.lat) || !Number.isFinite(r.lon) ||
            Math.abs(rx.lat - r.lat) > 1e-7 || Math.abs(rx.lon - r.lon) > 1e-7 || !Array.isArray(r.paths) ||
            r.paths.some(p => !Array.isArray(p.vertices) || p.vertices.length < 2 ||
              p.vertices.some(v => !Array.isArray(v) || v.length !== 3 || v.some(n => !Number.isFinite(n))))) {
          throw new Error("invalid receiver or vertices");
        }
        seen.add(r.index);
      }
      setRayData(payload); setRayState("ready"); setRaysVisible(true); setZoom(1);
    } catch { setRayState("error"); }
  };
  const reset = () => { setAngle(-38); setZoom(1); setBin(null); };
  const bounds = data.extent;
  const corners = [[bounds[0][0], bounds[0][1]], [bounds[1][0], bounds[0][1]], [bounds[1][0], bounds[1][1]], [bounds[0][0], bounds[1][1]]];
  const [txX, txY] = scene.project(data.tx.xy, data.tx.height);
  const [txBaseX, txBaseY] = scene.project(data.tx.xy);
  return <section className="quarter" aria-label="Исследование квартала C">
    <header className="quarter-head">
      <div><p className="quarter-eyebrow">КВАРТАЛ 03 / РОСТОВ-НА-ДОНУ</p><h2>Квартал <em>в объёме.</em></h2>
        <p>Здания и расчётное радиопокрытие вокруг точки C.</p></div>
      <div className="quarter-headstat"><strong>115</strong><span>контуров зданий<br />из OpenStreetMap</span></div>
    </header>
    <div className="quarter-layout">
      <div className="quarter-map" ref={mapRef}>
        <div className="quarter-map-top"><span><i /> МОДЕЛЬ КВАРТАЛА</span><span>ЛОКАЛЬНЫЕ КООРДИНАТЫ · МЕТРЫ</span></div>
        <svg viewBox="0 0 1000 620" role="group" aria-label="Объёмная модель квартала C со зданиями и точками приёма">
          <polygon points={scene.poly(corners.map((p) => scene.project(p)))} fill="#e2e8de" stroke="#a8b8ac" strokeWidth="1.5" />
          {scene.blocks.map((b) => <g key={b.id}>
            {b.base.map((p, i) => <polygon key={i} points={scene.poly([p, b.base[(i + 1) % b.base.length], b.top[(i + 1) % b.top.length], b.top[i]])} fill={i % 2 ? "#9baea5" : "#b2c2b9"} stroke="#82998e" strokeWidth=".55" />)}
            {roofs && <polygon points={scene.poly(b.top)} fill="#f3f4e9" stroke="#81958a" strokeWidth="1" />}
          </g>)}
          {visiblePaths.map((path, i) => <polyline key={i} className="quarter-ray"
            points={scene.poly(path.vertices.map(([x, y, z]) => scene.project([x, y], z)))}
            fill="none" stroke={i === selectedPath ? "#c34a2d" : "#df9a68"}
            strokeWidth={i === selectedPath ? 3 : 1.5} opacity={i === selectedPath ? 1 : .65}
            pointerEvents="none" />)}
          <line x1={txBaseX} y1={txBaseY} x2={txX} y2={txY} stroke="#bf4930" strokeWidth="3" />
          <circle cx={txX} cy={txY} r="7" fill="#bf4930" stroke="white" strokeWidth="2" />
          <text x={txX + 11} y={txY - 5} className="quarter-tx">TX</text>
          {receivers && data.receivers.map((r, i) => {
            const [x, y] = scene.project(r.xy, 1.5);
            const missing = r.sbr == null;
            const muted = bin != null && !inBin(r, bin);
            return <g key={i} role="button" tabIndex="0" aria-label={`Приёмник ${i + 1}, ${missing ? "нет пути SBR" : `лучей: ${r.rays}, ${fmt(r.sbr)} дБм`}`} onClick={() => setSelected(i)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(i); } }} className="quarter-point" opacity={muted ? .25 : 1}>
              <circle cx={x} cy={y} r={i === selected ? 11 : 8} fill="transparent" />
              <circle cx={x} cy={y} r={i === selected ? 6.5 : 4.5} fill={missing ? "#f5f4e9" : "#164f48"} stroke={i === selected ? "#c35336" : missing ? "#536e65" : "white"} strokeWidth={i === selected ? 3 : 1.5} />
              {missing && <line x1={x - 3} y1={y + 3} x2={x + 3} y2={y - 3} stroke="#536e65" strokeWidth="1.3" />}
            </g>;
          })}
        </svg>
        <div className="quarter-map-bottom"><span>● Передатчик &nbsp; ● Приёмник &nbsp; ◌ Нет пути SBR</span><span>Север: +Y · Восток: +X</span></div>
        <div className="quarter-controls" aria-label="Управление видом">
          <button onClick={() => { setAngle(angle - 15); setZoom(1); }} aria-label="Повернуть влево">↶</button>
          <button onClick={() => { setAngle(angle + 15); setZoom(1); }} aria-label="Повернуть вправо">↷</button>
          <button onClick={() => setZoom(Math.max(.65, zoom - .15))} aria-label="Уменьшить">−</button>
          <button onClick={() => setZoom(Math.min(1.45, zoom + .15))} aria-label="Увеличить">+</button>
          <button className="quarter-reset" onClick={() => setZoom(1)}>Вписать</button>
          <button className="quarter-reset" onClick={reset}>Сброс</button>
          <button className="quarter-reset" onClick={fullscreen}>{full ? "Свернуть" : "На весь экран"}</button>
        </div>
      </div>
      <aside className="quarter-panel">
        <p className="quarter-eyebrow">ВЫБРАННЫЙ ПРИЁМНИК <span>/{String(selected + 1).padStart(2, "0")}</span></p>
        <h3>{selectedReceiver.sbr == null ? "Нет пути SBR" : `${fmt(selectedReceiver.sbr)} дБм`}</h3>
        <p className="quarter-sub">Расчётная мощность приёма SBR</p>
        <div className="quarter-readings">
          <div><span>Число лучей</span><strong>{selectedReceiver.rays}</strong></div>
          <div><span>Мощность UMa</span><strong>{fmt(selectedReceiver.uma)} дБм</strong></div>
          <div><span>SBR − UMa</span><strong>{signed(selectedReceiver.delta)}{selectedReceiver.delta == null ? "" : " дБ"}</strong></div>
          <div><span>Координаты</span><strong>{selectedReceiver.lat.toFixed(5)}° с. ш.<br />{selectedReceiver.lon.toFixed(5)}° в. д.</strong></div>
        </div>
        <p className="quarter-note">Выберите точку на карте. Отсутствие пути не означает нулевую мощность.</p>
        <button className="quarter-missing" onClick={selectMissing}>Показать точку без пути · 7 ↗</button>
        <div className="quarter-ray-control">
          <button className="quarter-missing" onClick={toggleRays} disabled={!hasRayAsset || rayState === "loading"}>
            {rayState === "loading" ? "Загрузка лучей…" : raysVisible ? "Скрыть лучи" : "Показать сохранённые лучи"}
          </button>
          <p role="status">
            {!hasRayAsset ? "Экспорт геометрии лучей не включён в эту сборку." :
              rayState === "error" ? "Не удалось загрузить или проверить геометрию лучей." :
              !raysVisible ? "Геометрия загружается только по запросу." :
              !rayRecord ? "Геометрия для этой точки не сохранена в экспорте." :
              rayRecord.paths.length === 0 ? "Для этой точки в экспорте нет лучей." :
              `Сохранено лучей для выбранной точки: ${rayRecord.paths.length}.`}
          </p>
          {raysVisible && visiblePaths.length > 0 && <>
            <label>Выбрать луч <select value={selectedPath} onChange={e => setSelectedPath(Number(e.target.value))}>
              {visiblePaths.map((_, i) => <option key={i} value={i}>Луч {i + 1}</option>)}
            </select></label>
            <p>Потери на пути: {Number.isFinite(activePath?.pathLossDb) ? `${fmt(activePath.pathLossDb)} дБ` : "нет данных"}.
              {" "}Взаимодействия: {interactions ? (interactions.map(t => typeof t === "string" && /reflection/i.test(t) ? "отражение" : typeof t === "string" && /diffraction/i.test(t) ? "дифракция" : String(t)).join(", ") || "нет") : "нет данных"}.
              {knownInteractions && <> Отражений: {interactions.filter(t => /reflect|отраж/i.test(t)).length}; дифракций: {interactions.filter(t => /diffract|дифрак/i.test(t)).length}.</>}</p>
            {typeof rayData?.scope === "string" && <p>Охват экспорта: {rayData.scope}</p>}
            <a href={`${DATA}rays.json`} download>Скачать экспорт лучей ↗</a>
          </>}
        </div>
        <div className="quarter-toggles">
          <label><input type="checkbox" checked={roofs} onChange={(e) => setRoofs(e.target.checked)} /> Крыши</label>
          <label><input type="checkbox" checked={receivers} onChange={(e) => setReceivers(e.target.checked)} /> Приёмники</label>
        </div>
      </aside>
    </div>
    <div className="quarter-bottom">
      <div><p className="quarter-eyebrow">РАСПРЕДЕЛЕНИЕ / МОЩНОСТЬ SBR</p><h3>74 точки с путями.<br /><em>7 точек без пути.</em></h3><p>Выберите диапазон, чтобы выделить точки. Точки без пути не включены в распределение.</p></div>
      <div className="quarter-histogram" aria-label="Распределение мощности SBR">
        {counts.map((count, i) => <button key={i} aria-pressed={bin === i} onClick={() => selectBin(i)} aria-label={`Диапазон ${["ниже −100", "от −100 до −90", "от −90 до −80", "от −80 до −70", "от −70"][i]} дБм: точек ${count}`}>
          <span>{count}</span><b style={{ height: `${Math.max(4, count / Math.max(...counts) * 90)}px` }} /><small>{["<−100", "−100", "−90", "−80", "≥−70"][i]}</small>
        </button>)}<span className="quarter-unit">дБм</span>
      </div>
    </div>
    <footer className="quarter-source">
      <p><strong>О модели.</strong> Контуры: © <a href="https://www.openstreetmap.org/copyright">участники OpenStreetMap</a>, <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL</a>. Высота взята из тега height; при его отсутствии — число этажей × 3 м, а если нет обоих тегов — условные 9 м. Начало координат — середина охвата узлов OSM ({data.origin[0].toFixed(7)}° с. ш., {data.origin[1].toFixed(7)}° в. д.); +X на восток, +Y на север. Высота передатчика 25 м, приёмника 1,5 м.</p>
      <p>Это расчёты SBR и UMa, а не полевые измерения. При наличии экспорта отображается только сохранённая геометрия для выбранного приёмника; для остальных точек она может быть недоступна. <a href={`${import.meta.env.BASE_URL}data/library/fig/4.81.webp`}>Рис. 7С.7: сравнение SBR и UMa ↗</a> · <a href={`${import.meta.env.BASE_URL}data/library/fig/4.82.webp`}>Рис. 7С.8: пример исходной сцены MATLAB ↗</a><br /><a href={`${DATA}raytracing_block.csv`} download>Скачать CSV приёмников ↗</a> &nbsp; <a href={`${DATA}quarter.json`} download>Скачать производные данные ↗</a> &nbsp; <a href={`${DATA}rostov_block.osm`} download>Скачать OSM ↗</a></p>
    </footer>
  </section>;
}
