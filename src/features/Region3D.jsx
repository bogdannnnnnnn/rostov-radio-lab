import React, { useEffect, useRef, useState } from "react";
import { loadRegion } from "./region-data";
import "./Region3D.css";

const PRESETS = {
  city: null,
  A: { lat: 47.245548, lon: 39.632857 },
  B: { lat: 47.290112, lon: 39.706128 },
  C: { lat: 47.236126, lon: 39.705410 },
};

/** Region is a lazy route. Three itself is imported only after this component mounts. */
export default function Region3D({ role = "B", setRole }) {
  const host = useRef(null), engine = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("loading");
  const [scenario, setScenario] = useState("base");
  const [direction, setDirection] = useState("twoWay");
  const [selected, setSelected] = useState(null);
  const [show, setShow] = useState({ buildings: true, sites: true, coverage: true, context: true });
  const [status, setStatus] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    loadRegion(controller.signal).then(setData).catch(e => { if (e.name !== "AbortError") setError(e.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!data || !host.current) return;
    let active = true;
    let instance;
    (async () => {
      try {
        const probe = document.createElement("canvas");
        if (!probe.getContext("webgl2")) throw new Error("WebGL2 недоступен");
        const { createRegionRenderer } = await import("./region-renderer");
        if (!active) return;
        instance = await createRegionRenderer(host.current, data, setSelected, setStatus);
        if (!active) { instance.dispose(); return; }
        engine.current = instance; setMode("3d");
      } catch {
        if (!active) return;
        const { createRegionFallback } = await import("./region-fallback");
        if (!active) return;
        instance = createRegionFallback(host.current, data, setSelected, setStatus);
        engine.current = instance; setMode("2d");
      }
    })();
    return () => { active = false; engine.current = null; instance?.dispose(); };
  }, [data]);
  useEffect(() => { engine.current?.setScenario(scenario); }, [scenario, mode]);
  useEffect(() => { engine.current?.setDirection(direction); }, [direction, mode]);
  useEffect(() => { engine.current?.setVisibility(show); }, [show, mode]);
  const preset = name => {
    if (name !== "city") setRole?.(name);
    engine.current?.fit(PRESETS[name]);
  };
  const site = data?.plan.sites.find(s => s.id === selected);
  const stats = data?.plan.scenarios?.[scenario]?.[direction];
  const total = Number.isFinite(stats?.rasterCovered) && Number.isFinite(stats?.rasterUncovered) ? stats.rasterCovered + stats.rasterUncovered : null;
  const dirLabel = { twoWay: "Двусторонняя связь с одной площадкой", DL: "Линия вниз (DL)", UL: "Линия вверх (UL)" }[direction];
  return <main className="region-page">
    <header className="region-intro">
      <div><p className="region-kicker">РОСТОВ-НА-ДОНУ / СЕТЕВОЙ СЦЕНАРИЙ</p><h1>Город <em>в объёме.</em></h1>
        <p>Рельеф, здания и учебный план размещения антенн — в одной модели.</p></div>
      <div className="region-intro-note"><strong>3D / OSM</strong><span>Городская территория<br />расчётный сценарий</span></div>
    </header>
    <div className="region-notice"><strong>Весь городской округ Ростов-на-Дону · 355,78 км².</strong> Учебная модель, не действующая сеть: позиции антенн и покрытие — расчёт, не данные оператора и не полевые измерения. Вся Ростовская область не представлена. План с дополнениями не гарантирует связь в каждом помещении.</div>
    {error ? <div className="region-error" role="alert"><strong>Карта не загрузилась.</strong><p>{error}</p><p>Проверьте доступность локальных данных и обновите страницу.</p></div> : <>
      <div className="region-workspace">
        <section className="region-viewport" aria-label="Интерактивная модель города">
          <div className="region-map-meta"><span><i /> {mode === "2d" ? "ПЛАН · 2D" : "МОДЕЛЬ · 3D"}</span><span>РОСТОВ-НА-ДОНУ</span></div>
          {mode === "3d" && <div className="region-relief-note">Рельеф SRTM ×6 · высоты зданий и антенн ×1</div>}
          <div className="region-canvas" ref={host} tabIndex={0} aria-label="Карта: перетаскивайте для перемещения или вращения, прокручивайте для масштаба" onKeyDown={e => { if (e.key === "+" || e.key === "=") { e.preventDefault(); engine.current?.zoom(.7); } if (e.key === "-") { e.preventDefault(); engine.current?.zoom(1.4); } }} />
          {mode === "loading" && <div className="region-loading">Загружаем рельеф и город…</div>}
          <div className="region-compass" aria-label="Север">С<span>↑</span></div>
          <div className="region-scale"><span /><b>Масштаб</b></div>
          <div className="region-view-controls">
            <button onClick={() => engine.current?.zoom(0.7)} aria-label="Приблизить">+</button>
            <button onClick={() => engine.current?.zoom(1.4)} aria-label="Отдалить">−</button>
            <button onClick={() => preset("city")}>Весь город</button>
          </div>
          {status && <div className="region-map-status" role="status">{status}</div>}
        </section>
        <aside className="region-panel">
          <p className="region-kicker">01 / СЦЕНАРИЙ</p><h2>План сети</h2>
          <div className="region-segment" aria-label="Выбор сценария">
            <button aria-pressed={scenario === "base"} onClick={() => setScenario("base")}>Исходный</button>
            <button aria-pressed={scenario === "complete"} onClick={() => setScenario("complete")}>С дополнениями</button>
          </div>
          <p className="region-copy">Цвет показывает покрытие LTE B20 для 2 Мбит/с вниз и 256 кбит/с вверх. К исходным 525 площадкам можно добавить 644 позиции B20; существующие в модели слои B3 и n78 при этом не меняются. Маркеры увеличены для видимости.</p>
          <div className="region-stat"><span>Точек в сценарии</span><strong>{data?.plan.scenarios?.[scenario]?.count ?? "—"}</strong></div>
          <label className="region-site-select">Показатель покрытия <select value={direction} onChange={e => setDirection(e.target.value)}>
            <option value="twoWay">Двусторонняя · одна площадка</option><option value="DL">Линия вниз · DL</option><option value="UL">Линия вверх · UL</option>
          </select></label>
          <p className="region-copy"><strong>{dirLabel}</strong><br />{total != null && total > 0 ? `${(stats.rasterCovered / total * 100).toLocaleString("ru-RU",{maximumFractionDigits:1})}% · не прошли ${stats.rasterUncovered.toLocaleString("ru-RU")} из ${total.toLocaleString("ru-RU")} точек сетки 20 м` : "Статистика сетки недоступна."}</p>
          <div className="region-divider" />
          <p className="region-kicker">02 / СЛОИ</p>
          <div className="region-switches">{[["buildings", "Здания"], ["sites", "Антенны"], ["coverage", "Расчёт покрытия"], ["context", "Дороги и вода"]].map(([key, label]) =>
            <label key={key}><span>{label}</span><input type="checkbox" checked={show[key]} onChange={e => setShow({ ...show, [key]: e.target.checked })} /></label>)}</div>
          <div className="region-divider" />
          <p className="region-kicker">03 / ВЫБРАННАЯ ТОЧКА</p>
          <label className="region-site-select">Найти точку
            <select value={selected ?? ""} onChange={e => engine.current?.selectSite(e.target.value)}>
              <option value="">Не выбрана</option>
              {data?.plan.sites.filter(s => scenario === "complete" || !s.added).map(s => <option key={s.id} value={s.id}>{s.id}{s.added ? " · дополнение" : ""}</option>)}
            </select>
          </label>
          {site ? <div className="region-site"><h3>{site.id}</h3><p>{site.added ? "Дополнительная позиция" : "Исходная позиция"} · учебный план</p><dl>
            <div><dt>Координаты</dt><dd>{site.lat?.toFixed(5)}° с. ш.<br />{site.lon?.toFixed(5)}° в. д.</dd></div>
            <div><dt>Высота антенны</dt><dd>{site.h} м</dd></div>
            <div><dt>Азимуты секторов</dt><dd>{site.azimuths?.join("° / ")}°</dd></div>
          </dl></div> : <p className="region-copy">Выберите антенну на карте, чтобы посмотреть её параметры и направления секторов.</p>}
        </aside>
      </div>
      <div className="region-footer-grid">
        <div><p className="region-kicker">МАРШРУТЫ ПО ГОРОДУ</p><div className="region-presets">
          {["city", "A", "B", "C"].map(n => <button key={n} onClick={() => preset(n)} aria-label={n === "city" ? "Показать весь город" : `Приблизить район ${n}`}>{n === "city" ? "Весь город" : `Район ${n}`} ↗</button>)}
          <button onClick={() => preset(PRESETS[role] ? role : "B")}>Крупный план улиц ↗</button>
        </div></div>
        <div><p className="region-kicker">КАК ЧИТАТЬ КАРТУ</p><div className="region-legend"><span><i className="region-green" /> {dirLabel}: проходит</span><span><i className="region-amber" /> {dirLabel}: не проходит</span><span><i className="region-red" /> Исходная плановая антенна</span><span><i className="region-blue" /> Дополнительная плановая антенна</span></div><p>Покрытие рассчитано на сетке 20 м. Вдали цвета соседних ячеек сглажены; приблизьте карту, чтобы различить их. Голубым показана вода, а не уровень сигнала. Отключите «Дороги и вода», чтобы увидеть расчёт в русле Дона.</p><p>Рельеф SRTM с шагом 80 м увеличен по вертикали в 6 раз. Высоты зданий и мачт над землёй — без увеличения; стрелки секторов условны. Берега нанесены на рельеф, уровень воды не моделируется. Из {data?.manifest.counts?.publishedClippedRecords?.toLocaleString("ru-RU") ?? "—"} контуров зданий издалека показаны только крупные. Высоты взяты из OSM, рассчитаны по этажности (3 м за этаж) или оценены по типу здания.</p></div>
        <div><p className="region-kicker">УПРАВЛЕНИЕ И ИСТОЧНИКИ</p><p>{mode === "2d" ? "Устройство не поддерживает WebGL2: доступен упрощённый план. Выберите точку нажатием." : "Перетаскивание — поворот; правая кнопка — сдвиг; колесо — масштаб. На сенсорном экране: один палец — поворот, два — масштаб и сдвиг. Стрелки клавиатуры — сдвиг, +/− — масштаб."}</p><p>Берега, здания и граница города — © <a href="https://www.openstreetmap.org/copyright">участники OpenStreetMap</a>, ODbL. <a href="https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/REGION-DATA.md">Рельеф NASA SRTM и источники ↗</a> · <a href="https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/REGION-COVERAGE.md">Описание расчёта ↗</a></p><p>Координаты: <a href={`${import.meta.env.BASE_URL}data/region/coverage/sites.csv`} download>CSV ↗</a> · <a href={`${import.meta.env.BASE_URL}data/region/coverage/sites.geojson`} download>GeoJSON ↗</a> · <a href={`${import.meta.env.BASE_URL}data/region/coverage/plan.json`} download>план JSON ↗</a></p></div>
      </div>
    </>}
  </main>;
}
