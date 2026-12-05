import React, { useEffect, useMemo, useState } from "react";
import "./Research.css";

const ROOT = import.meta.env.BASE_URL || "/";
const BASE = `${ROOT}data/radio/`;
const researchPath = path => {
  if (!path) return "";
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  const clean = path.replace(/^\/+/, "");
  return `${ROOT}${clean.startsWith("data/") ? clean : `data/research/${clean}`}`;
};
const SITE = { lat: 47.24554834022498, lon: 39.63285707146702 };
const Z = 10, WORLD = 256 * 2 ** Z;
const point = (lat, lon) => ({
  x: (lon + 180) / 360 * WORLD,
  y: (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * WORLD,
});
const site = point(SITE.lat, SITE.lon);
const bounds = { north: 47.42553, south: 47.06557, west: 39.36774, east: 39.89798 };
const nw = point(bounds.north, bounds.west), se = point(bounds.south, bounds.east);
const fmt = (n, digits = 0) => Number(n).toLocaleString("ru-RU", { maximumFractionDigits: digits });
const distance = (a, b) => {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
};

function MapView({ summary, direction, mask, analytic, azimuth, radius }) {
  const [view, setView] = useState({ x: site.x, y: site.y, width: 720 });
  const [drag, setDrag] = useState(null);
  const [reference, setReference] = useState([]);
  useEffect(() => { fetch(`${BASE}reference.geojson`).then(r => r.json()).then(d => setReference(d.features || [])).catch(() => {}); }, []);
  const height = view.width * 440 / 720;
  const scale = WORLD / (40075017 * Math.cos(SITE.lat * Math.PI / 180));
  const r = (summary?.[direction]?.analytic_RMa_radius_m || 0) * scale;
  const theta = azimuth * Math.PI / 180;
  const paths = reference.map((f, index) => {
    const lines = f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates.flat() : [f.geometry.coordinates];
    const d = lines.map(line => line.map(([lon, lat], i) => { const p = point(lat, lon); return `${i ? "L" : "M"}${p.x},${p.y}`; }).join(" ")).join(" ");
    const kind = f.properties.kind;
    return <path key={index} d={d} fill={kind === "boundary" ? "#e5eadc" : "none"} stroke={kind === "river" ? "#91b8bd" : kind === "road" ? "#d5c9b4" : "#a8b7a5"} strokeWidth={kind === "river" ? 2 : 1} vectorEffect="non-scaling-stroke" />;
  });
  const zoom = (factor) => setView(v => ({ ...v, width: Math.max(100, Math.min(1400, v.width * factor)) }));
  return <div className="rr-map-shell">
    <svg className="rr-map" role="img" aria-label="Географическая карта расчётного окна. Перетаскивайте карту; для масштаба используйте кнопки." viewBox={`${view.x - view.width / 2} ${view.y - height / 2} ${view.width} ${height}`}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ x: e.clientX, y: e.clientY, cx: view.x, cy: view.y }); }}
      onPointerMove={e => { if (drag) { const rect = e.currentTarget.getBoundingClientRect(); setView(v => ({ ...v, x: drag.cx - (e.clientX - drag.x) * v.width / rect.width, y: drag.cy - (e.clientY - drag.y) * v.width / rect.width })); } }}
      onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
      <rect x={view.x - view.width / 2} y={view.y - height / 2} width={view.width} height={height} fill="#e7e9dd" />
      {paths}
      <rect x={nw.x} y={nw.y} width={se.x - nw.x} height={se.y - nw.y} fill="none" stroke="#313d35" strokeWidth="1.5" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
      {mask && <image x={nw.x} y={nw.y} width={se.x - nw.x} height={se.y - nw.y} href={`${BASE}${direction}_mask.png`} opacity=".55" preserveAspectRatio="none" />}
      {analytic && <circle cx={site.x} cy={site.y} r={r} fill="none" stroke="#d85e3f" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
      {radius != null && <line x1={site.x} y1={site.y} x2={site.x + Math.sin(theta) * radius * scale} y2={site.y - Math.cos(theta) * radius * scale} stroke="#182f28" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
      <circle cx={site.x} cy={site.y} r={4 * view.width / 720} fill="#172f27" stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="rr-map-controls"><button onClick={() => zoom(.7)} aria-label="Увеличить">+</button><button onClick={() => zoom(1.43)} aria-label="Уменьшить">−</button><button onClick={() => setView({ x: site.x, y: site.y, width: 720 })}>Всё</button></div>
    <div className="rr-north">↑<span>С</span></div>
    <div className="rr-scale"><span style={{ width: `${5000 * scale / view.width * 100}%` }} />5 км</div>
    <a className="rr-attribution" href="https://www.openstreetmap.org/copyright">© участники OpenStreetMap, ODbL</a>
  </div>;
}

function Compass({ rows, direction, selected, onSelect }) {
  const data = rows.filter(r => r.direction === direction);
  const max = 10000;
  const xy = (a, r) => [120 + Math.sin(a * Math.PI / 180) * r / max * 95, 120 - Math.cos(a * Math.PI / 180) * r / max * 95];
  const path = data.map((r, i) => { const [x, y] = xy(r.azimuth, r.radius); return `${i ? "L" : "M"}${x},${y}`; }).join(" ") + "Z";
  return <div className="rr-compass-wrap"><svg className="rr-compass" viewBox="0 0 240 240" role="img" aria-label="Первая потеря связи по азимуту. Выберите направление ползунком.">
    {[2500, 5000, 7500, 10000].map(n => <circle key={n} cx="120" cy="120" r={n / max * 95} fill="none" stroke="#d4dbd1" strokeWidth="1" />)}
    <path d="M25 120H215M120 25V215" stroke="#d4dbd1" />
    {data.length > 0 && <path d={path} fill="#769d79" fillOpacity=".3" stroke="#416c4d" strokeWidth="2" />}
    {data.map(r => { const [x, y] = xy(r.azimuth, r.radius); return <circle key={r.azimuth} cx={x} cy={y} r={r.azimuth === selected ? 4 : 3} fill={r.azimuth === selected ? "#d85e3f" : "transparent"} onClick={() => onSelect(r.azimuth)} />; })}
    <text x="120" y="13" textAnchor="middle">С</text><text x="228" y="124" textAnchor="middle">В</text><text x="120" y="238" textAnchor="middle">Ю</text><text x="12" y="124" textAnchor="middle">З</text>
  </svg><div className="rr-compass-caption">Внешняя окружность — 10 км · выберите точку или используйте ползунок</div></div>;
}

function Comparison() {
  const [data, setData] = useState(null), [grid, setGrid] = useState(null), [status, setStatus] = useState("loading");
  const [link, setLink] = useState("twoWay"), [pair, setPair] = useState("1"), [cell, setCell] = useState(0), [mode, setMode] = useState("coverage");
  useEffect(() => { fetch(`${ROOT}data/research/index.json`).then(r => { if (!r.ok) throw Error(); return r.json(); }).then(async d => {
    if (d.schemaVersion !== 1 || !d.grid?.path || !Array.isArray(d.sites) || !Array.isArray(d.results)) throw Error();
    const r = await fetch(researchPath(d.grid.path)); if (!r.ok) throw Error();
    const g = await r.json(); if (!g.bands?.twoWay || !g.redundancy?.twoWay) throw Error();
    setData(d); setGrid(g); setPair(String(d.sites[0]?.pairId ?? 1)); setStatus("ready");
  }).catch(() => setStatus("unavailable")); }, []);
  const pairs = [...new Set(data?.sites.map(s => String(s.pairId)) || [])];
  const siteA = data?.sites.find(s => s.scenario === "baseline" && String(s.pairId) === pair);
  const siteB = data?.sites.find(s => s.scenario === "roofs" && String(s.pairId) === pair);
  const a = data?.results.find(r => r.scenario === "baseline" && r.link === link);
  const b = data?.results.find(r => r.scenario === "roofs" && r.link === link);
  const values = grid?.bands?.[link], redundancy = grid?.redundancy?.[link];
  const counts = values?.reduce((acc, v) => { acc[v] = (acc[v] || 0) + 1; return acc; }, {}) || {};
  const change = data?.changes?.find(c => c.link === link);
  const descriptions = { 0: "Нет покрытия в обоих сценариях", 1: "Покрытие потеряно", 2: "Покрытие появилось", 3: "Покрытие в обоих сценариях", 255: "Исключённая ближняя зона" };
  const palette = ["#eef0eb", "#b35531", "#4385a3", "#699a73", "#c5c9c4"];
  const redPalette = ["#842c1d", "#ad5034", "#d5967e", "#eef0eb", "#95bdce", "#4d90b0", "#245d7b"];
  const geo = (s) => ({ x: (s.lon - grid.bounds[0]) / (grid.bounds[2] - grid.bounds[0]) * grid.width, y: (grid.bounds[3] - s.lat) / (grid.bounds[3] - grid.bounds[1]) * grid.height });
  const drawMap = (scenario) => <div className="rr-grid-card"><h3>{scenario === "baseline" ? "До переноса · геометрическая схема" : scenario === "roofs" ? "После переноса · крыши" : "Изменение числа доступных БС"}</h3>
    <svg viewBox={`0 0 ${grid.width} ${grid.height}`} role="img" aria-label="Расчётная сетка; выберите ячейку на карте или полями ниже" className="rr-grid-svg">
      {values.map((v, i) => { const diff = redundancy.differenceCode[i]; const covered = scenario === "baseline" ? v & 1 : v & 2; const color = v === 255 ? palette[4] : scenario === "difference" ? redPalette[diff] : covered ? palette[3] : palette[0]; return <rect key={i} x={i % grid.width} y={Math.floor(i / grid.width)} width="1.02" height="1.02" fill={color} onClick={() => setCell(i)} />; })}
      {data.sites.map(s => { const p = geo(s); return <g key={s.id} onClick={() => setPair(String(s.pairId))}><circle cx={p.x} cy={p.y} r={String(s.pairId) === pair ? 1.15 : .8} fill={s.scenario === "baseline" ? "#182f28" : "#c65f3a"} stroke="white" strokeWidth=".2" /><text x={p.x + .7} y={p.y - .7} fontSize="1.65" fill="#192d24" paintOrder="stroke" stroke="white" strokeWidth=".3">{s.id}</text></g>; })}
      <rect x={cell % grid.width} y={Math.floor(cell / grid.width)} width="1" height="1" fill="none" stroke="#111" strokeWidth=".24" pointerEvents="none" />
    </svg></div>;
  return <section className="rr-section rr-comparison"><div className="rr-section-head"><div><p className="rr-kicker">09.2 / ВОПРОС 7 · НОВЫЙ ЭКСПЕРИМЕНТ</p><h2>Геометрическая схема и крыши</h2></div><p>Отдельный расчёт района B на общей сетке. Сравнение не связано с проверкой площадки А выше.</p></div>
    {status !== "ready" ? <div className="rr-pending" role="status"><span>◌</span><div><strong>{status === "loading" ? "Загрузка данных" : "Данные эксперимента недоступны"}</strong><p>Для сравнения необходимы опубликованные index.json и grid.json версии 1. Значения не оцениваются по исходной модели.</p></div></div> : <>
      <p className="rr-intro">{data.title}. {data.source?.engine} {data.source?.version} · {data.band}: DL {fmt(data.frequency?.dlMHz, 1)} МГц, UL {fmt(data.frequency?.ulMHz, 1)} МГц. Три позиции до и после переноса, высота антенны одинакова.</p>
      <div className="rr-compare-controls"><label>Направление <select value={link} onChange={e => setLink(e.target.value)}><option value="twoWay">Двусторонняя связь</option><option value="DL">DL · нисходящая</option><option value="UL">UL · восходящая</option></select></label><label>Пара позиций <select value={pair} onChange={e => setPair(e.target.value)}>{pairs.map(p => <option key={p} value={p}>{p}</option>)}</select></label><label>Третья карта <select value={mode} onChange={e => setMode(e.target.value)}><option value="coverage">Покрытие до и после</option><option value="difference">Изменение числа БС</option></select></label></div>
      <p className="rr-small">Двусторонняя связь: DL и UL должны выполняться от одной и той же БС. Серым показаны общие исключённые области в радиусе 200 м от шести позиций. Тёмная точка — исходная позиция, оранжевая — крыша. Выберите ячейку или пару на карте.</p>
      <div className="rr-grid-maps">{drawMap("baseline")}{drawMap("roofs")}{mode === "difference" && drawMap("difference")}</div>
      <div className="rr-map-legend"><span><i style={{background:palette[3]}} />Покрыто</span><span><i style={{background:palette[0]}} />Не покрыто</span><span><i style={{background:palette[4]}} />Исключено</span>{mode === "difference" && redPalette.map((color, i) => <span key={i}><i style={{background:color}} />{i - 3 > 0 ? "+" : ""}{i - 3} БС</span>)}</div>
      <div className="rr-metrics"><div><span>Смещение выбранной пары</span><strong>{siteA && siteB ? fmt(distance(siteA, siteB)) : "—"} <small>м</small></strong></div><div><span>Площадь покрытия · крыши − схема</span><strong>{a && b ? fmt(b.coveredKm2 - a.coveredKm2, 3) : "—"} <small>км²</small></strong><p>{a && b ? `${fmt(a.coveredKm2, 3)} → ${fmt(b.coveredKm2, 3)} км² · ${fmt(a.coveredPct, 2)} → ${fmt(b.coveredPct, 2)} %` : "—"}</p></div><div><span>Ячейки: появилось / потеряно</span><strong>{fmt(counts[2] || 0)} / {fmt(counts[1] || 0)}</strong><p>Общая область: {fmt(grid.effectiveCellCount)} ячеек</p></div></div>
      <div className="rr-inspector"><div><h3>Выбранная ячейка</h3><div className="rr-cell-inputs"><label>Строка <input type="number" min="1" max={grid.height} value={Math.floor(cell / grid.width) + 1} onChange={e => setCell(Math.max(0, Math.min(grid.height - 1, (+e.target.value || 1) - 1)) * grid.width + cell % grid.width)} /></label><label>Столбец <input type="number" min="1" max={grid.width} value={cell % grid.width + 1} onChange={e => setCell(Math.floor(cell / grid.width) * grid.width + Math.max(0, Math.min(grid.width - 1, (+e.target.value || 1) - 1)))} /></label></div><p>{descriptions[values[cell]]}</p><p>{values[cell] === 255 ? "Число БС не определяется в исключённой зоне." : `Доступно БС: ${redundancy.baseline[cell]} → ${redundancy.roofs[cell]} (изменение ${redundancy.differenceCode[cell] - 3 > 0 ? "+" : ""}${redundancy.differenceCode[cell] - 3}).`}</p><p>Центр: {fmt(grid.bounds[3] - (Math.floor(cell / grid.width) + .5) * (grid.bounds[3] - grid.bounds[1]) / grid.height, 6)}° с. ш., {fmt(grid.bounds[0] + (cell % grid.width + .5) * (grid.bounds[2] - grid.bounds[0]) / grid.width, 6)}° в. д.</p></div>
        <div><h3>Выбранная пара</h3>{[siteA, siteB].map((s, i) => <p key={i}>{s ? <>{s.id}: {fmt(s.lat, 6)}° с. ш., {fmt(s.lon, 6)}° в. д. · {fmt(s.heightAglM)} м над землёй {s.osmId ? `· OSM ${s.osmId}` : ""} {s.levels != null ? `· ${s.levels} этажей` : ""}</> : "Позиция не найдена"}</p>)}<p>Покрытые ячейки: {fmt(a?.coveredCells ?? 0)} → {fmt(b?.coveredCells ?? 0)}; связные: {fmt(a?.connectedCells ?? 0)} → {fmt(b?.connectedCells ?? 0)}.</p></div></div>
      <div className="rr-inspector"><div><h3>Кратность покрытия</h3><p>Количество ячеек по числу доступных БС: до → после</p>{[0, 1, 2, 3].map(n => <p key={n}>{n} БС: {fmt(a?.passingSiteCountHistogram?.[n] ?? 0)} → {fmt(b?.passingSiteCountHistogram?.[n] ?? 0)}</p>)}{change && <p>Площадь с увеличением кратности: {fmt(change.redundancyGainKm2, 3)} км²; с уменьшением: {fmt(change.redundancyLossKm2, 3)} км².</p>}</div><div><h3>Классы сравнения</h3>{[0, 1, 2, 3, 255].map(n => <p key={n}>{descriptions[n]}: {fmt(counts[n] || 0)} ячеек</p>)}</div></div>
      <div className="rr-downloads"><a href={researchPath(data.grid.path)} download>↓ Сетка JSON</a>{data.maps?.filter(m => m.link === link && m.scenario === "comparison").map(m => <a key={m.id} href={researchPath(m.path)} download>↓ {m.kind === "redundancy" ? "Карта изменения числа БС" : "Карта изменения покрытия"} · PNG</a>)}{Object.entries(data.assets || {}).map(([key, path]) => <a key={key} href={researchPath(path)} download>↓ {({methods:"Методика",provenance:"Происхождение",radials:"Радиальные данные",measurements:"Измерения",jobs:"Задания",osm:"Объекты OSM"})[key] || key}</a>)}<a href={`${ROOT}data/research/index.json`} download>↓ Индекс эксперимента</a></div>
      {data.limitations?.length > 0 && <div className="rr-small"><strong>Ограничения</strong><ul>{data.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
    </>}
  </section>;
}

export default function Research() {
  const [summary, setSummary] = useState(null), [rows, setRows] = useState([]), [error, setError] = useState(false);
  const [direction, setDirection] = useState("DL"), [mask, setMask] = useState(true), [analytic, setAnalytic] = useState(true), [azimuth, setAzimuth] = useState(0);
  useEffect(() => { Promise.all([fetch(`${BASE}actual_summary.json`).then(r => { if (!r.ok) throw Error(); return r.json(); }), fetch(`${BASE}directional_radii.csv`).then(r => { if (!r.ok) throw Error(); return r.text(); })]).then(([s, csv]) => { setSummary(s); setRows(csv.trim().split(/\r?\n/).slice(1).map(line => { const c = line.split(","); return { direction: c[0], azimuth: +c[1], radius: +c[2], recovered: +c[6] }; })); }).catch(() => setError(true)); }, []);
  const current = useMemo(() => rows.find(r => r.direction === direction && r.azimuth === azimuth), [rows, direction, azimuth]);
  const s = summary?.[direction];
  return <main className="rr-page" id="research">
    <header className="rr-hero"><div><p className="rr-kicker">ИССЛЕДОВАНИЕ / 07А · B20</p><h1>Радиопокрытие<br /><em>с учётом рельефа</em></h1><p className="rr-intro">Сравнение аналитической модели и результатов Radio Mobile для площадки А в Ростове-на-Дону.</p></div><div className="rr-hero-aside"><span>РОСТОВ-НА-ДОНУ</span><strong>47,24555° с. ш.<br />39,63286° в. д.</strong><p>Площадка А · 806 / 847 МГц<br />Расчёт с учётом рельефа</p></div></header>
    <section className="rr-section"><div className="rr-section-head"><div><p className="rr-kicker">01 / ПРОВЕРКА ИСХОДНОЙ МОДЕЛИ</p><h2>Одна площадка, два направления.</h2></div><p>Бинарный результат Radio Mobile 11.6.8 на географической основе. Расчётное окно — 20 км.</p></div>
      {error && <div role="alert" className="rr-pending">Не удалось загрузить исходные данные.</div>}
      <div className="rr-workspace"><div><div className="rr-toolbar"><div className="rr-segment" aria-label="Направление связи"><button className={direction === "DL" ? "active" : ""} aria-pressed={direction === "DL"} onClick={() => setDirection("DL")}>Нисходящая линия</button><button className={direction === "UL" ? "active" : ""} aria-pressed={direction === "UL"} onClick={() => setDirection("UL")}>Восходящая линия</button></div><div className="rr-toggles"><label><input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} /> Маска Radio Mobile</label><label><input type="checkbox" checked={analytic} onChange={e => setAnalytic(e.target.checked)} /> Аналитическая RMa</label></div></div>
        <MapView summary={summary} direction={direction} mask={mask} analytic={analytic} azimuth={azimuth} radius={current?.radius} />
        <div className="rr-map-legend"><span><i className="rr-green" />Покрытие по порогу Radio Mobile</span><span><i className="rr-orange" />Аналитический радиус</span><span><i className="rr-dash" />Окно экспорта</span><span>Перетаскивание · +/− масштаб</span></div>
      </div><aside className="rr-panel"><p className="rr-kicker">АНАЛИЗ ПО АЗИМУТУ</p><div className="rr-panel-title"><h3>Первая потеря связи</h3><span>{direction} · {direction === "DL" ? "806" : "847"} МГц</span></div><Compass rows={rows} direction={direction} selected={azimuth} onSelect={setAzimuth} /><label className="rr-slider-label" htmlFor="rr-bearing">Азимут <strong>{azimuth}°</strong></label><input id="rr-bearing" type="range" min="0" max="359" value={azimuth} onChange={e => setAzimuth(+e.target.value)} /><div className="rr-reading"><span>Первая потеря связи<br />от 200 м</span><strong>{current ? fmt(current.radius) : "—"} <small>м</small></strong></div><p className="rr-small">По часовой стрелке от севера. Отсчётов покрытия после потери: {current?.recovered ?? "—"}. Это могут быть отдельные острова покрытия.</p></aside></div>
      <div className="rr-metrics"><div><span>Медиана первой потери · {direction}</span><strong>{s ? fmt(s.directional_first_outage_from_200m_p50_m) : "—"} <small>м</small></strong><p>От кольца 200 м</p></div><div><span>Аналитический радиус RMa · {direction}</span><strong>{s ? fmt(s.analytic_RMa_radius_m) : "—"} <small>м</small></strong><p>Другая модель распространения</p></div><div><span>Площадь покрытия Radio Mobile · {direction}</span><strong>{s ? fmt(s.native_grid_covered_area_km2, 1) : "—"} <small>км²</small></strong><p>Только внутри расчётного окна</p></div></div>
      <div className="rr-notes"><div><p className="rr-kicker">ИНТЕРПРЕТАЦИЯ</p><h3>Центральная область не рассчитана.</h3></div><div><p>Исходный экспорт 400 × 400 имеет шаг около 100 м. Центральные 2 × 2 пикселя пусты: покрытие в пределах 0–200 м не считается рассчитанным. Первая потеря определяется от кольца 200 м с шагом 50 м по радиусу и 1° по азимуту; небольшие разрывы между отсчётами могут быть пропущены.</p><p>Площадь включает отдельные острова покрытия и ограничена окном радиусом 20 км. Это не радиус обслуживания. Модель использует рельеф SRTM, но не откалибрована полевыми измерениями и не подтверждает реальное покрытие. Данные землепользования не применялись.</p><div className="rr-downloads"><a href={`${BASE}directional_extract.csv`} download>↓ Выборка через 30° · CSV</a><a href={`${BASE}${direction}_native_overlay.kmz`} download>↓ Исходный {direction} · KMZ</a><a href={`${BASE}directional_radii.csv`} download>↓ Все 360 направлений · CSV</a></div></div></div>
    </section><Comparison />
    <footer className="rr-footer"><span>РАДИОПОКРЫТИЕ / ИССЛЕДОВАНИЕ</span><span>Моделирование не заменяет измерения.</span></footer>
  </main>;
}
