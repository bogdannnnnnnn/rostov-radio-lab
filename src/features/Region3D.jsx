import React, { useEffect, useRef, useState } from "react";
import { loadRegion, loadRegionExperiment, loadDemandCoverage } from "./region-data";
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
  const [experimentData, setExperimentData] = useState(null);
  const [experiment, setExperiment] = useState(false);
  const [experimentLoading, setExperimentLoading] = useState(false);
  const [experimentError, setExperimentError] = useState("");
  const experimentAbort = useRef(null);
  const [demandLayer, setDemandLayer] = useState(null);
  const demandLayerRef = useRef(null), retryAbort = useRef(null), experimentRef = useRef(false);
  const [coverageRetrying, setCoverageRetrying] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("loading");
  const [scenario, setScenario] = useState("base");
  const [direction, setDirection] = useState("twoWay");
  const [selected, setSelected] = useState(null);
  const [onlyNew, setOnlyNew] = useState(false);
  const [show, setShow] = useState({ buildings: true, sites: true, coverage: true, context: true });
  const [status, setStatus] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    loadRegion(controller.signal).then(result => {
      demandLayerRef.current = result.demandCoverage;
      setDemandLayer(result.demandCoverage);
      setData(result);
    }).catch(e => { if (e.name !== "AbortError") setError(e.message); });
    return () => { controller.abort(); experimentAbort.current?.abort(); retryAbort.current?.abort(); };
  }, []);
  const viewData = experiment ? experimentData : data;
  useEffect(() => {
    if (!viewData || !host.current) return;
    let active = true;
    let instance;
    (async () => {
      try {
        const probe = document.createElement("canvas");
        if (!probe.getContext("webgl2")) throw new Error("WebGL2 недоступен");
        const { createRegionRenderer } = await import("./region-renderer");
        if (!active) return;
        const effective = experiment ? viewData : { ...viewData, grid: demandLayerRef.current?.grid ?? null };
        instance = await createRegionRenderer(host.current, effective, setSelected, setStatus);
        if (!active) { instance.dispose(); return; }
        if (!experiment && demandLayerRef.current?.grid && effective.grid !== demandLayerRef.current.grid) instance.setGrid(demandLayerRef.current.grid);
        engine.current = instance; setMode("3d");
      } catch {
        if (!active) return;
        const { createRegionFallback } = await import("./region-fallback");
        if (!active) return;
        const effective = experiment ? viewData : { ...viewData, grid: demandLayerRef.current?.grid ?? null };
        instance = createRegionFallback(host.current, effective, setSelected, setStatus);
        engine.current = instance; setMode("2d");
      }
    })();
    return () => { active = false; engine.current = null; instance?.dispose(); };
  }, [viewData]);
  useEffect(() => { engine.current?.setScenario(scenario); }, [scenario, mode]);
  useEffect(() => { engine.current?.setDirection(direction); }, [direction, mode]);
  useEffect(() => { engine.current?.setVisibility(show); }, [show, mode]);
  useEffect(() => { engine.current?.setOnlyNew(onlyNew); }, [onlyNew, mode]);
  const switchExperiment = async () => {
    if (experiment) {
      experimentRef.current = false;
      setMode("loading"); setStatus(""); setSelected(null); setOnlyNew(false); setScenario("base"); setExperiment(false); return;
    }
    if (experimentLoading || !data) return;
    retryAbort.current?.abort();
    setExperimentError("");
    try {
      let next = experimentData;
      if (!next) {
        setExperimentLoading(true);
        const controller = new AbortController(); experimentAbort.current = controller;
        next = await loadRegionExperiment(data, controller.signal);
        if (controller.signal.aborted) return;
        setExperimentData(next);
      }
      experimentRef.current = true;
      setMode("loading"); setStatus(""); setSelected(null); setOnlyNew(false); setScenario("base"); setDirection("twoWay"); setExperiment(true);
    } catch (e) { if (e.name !== "AbortError") setExperimentError("Не удалось загрузить опыт покрытия. Попробуйте ещё раз."); }
    finally { setExperimentLoading(false); experimentAbort.current = null; }
  };
  const retryCoverage = async () => {
    if (!data || coverageRetrying || experiment) return;
    const controller = new AbortController(); retryAbort.current = controller; setCoverageRetrying(true);
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const layer = await loadDemandCoverage(data.manifest, data.plan, controller.signal);
      if (controller.signal.aborted) return;
      demandLayerRef.current = layer; setDemandLayer(layer);
      if (!experimentRef.current) engine.current?.setGrid(layer.grid);
    } catch (e) { if (e.name !== "AbortError") setDemandLayer(null); }
    finally { clearTimeout(timeout); if (retryAbort.current === controller) retryAbort.current = null; setCoverageRetrying(false); }
  };
  const changeScenario = value => { if (value === "base") setOnlyNew(false); setScenario(value); };
  const preset = name => {
    if (name !== "city") setRole?.(name);
    engine.current?.fit(PRESETS[name]);
  };
  const site = viewData?.plan.sites.find(s => s.id === selected);
  const stats = experiment ? viewData?.plan.scenarios?.[scenario]?.[direction] : demandLayer?.scenarios?.[scenario]?.[direction];
  const total = Number.isFinite(stats?.rasterCovered) && Number.isFinite(stats?.rasterUncovered) ? stats.rasterCovered + stats.rasterUncovered : null;
  const percent = total > 0 ? stats.rasterCovered / total * 100 : null;
  const percentText = percent == null ? null : stats.rasterUncovered > 0 && percent.toFixed(4) === "100.0000"
    ? "<100" : percent.toLocaleString("ru-RU", { maximumFractionDigits: 4 });
  const dirLabel = { twoWay: "Двусторонняя связь с одной площадкой", DL: "Линия вниз (DL)", UL: "Линия вверх (UL)" }[direction];
  const hasCoverage = experiment || !!demandLayer;
  const demandStats = !experiment ? viewData?.plan.scenarios?.[scenario] : null;
  const fmtMbps = value => Number.isFinite(value) ? value.toLocaleString("ru-RU", { maximumFractionDigits: 2 }) : "—";
  const className = { 1: "плотная застройка", 2: "городская", 3: "пригородная", 4: "открытая местность" };
  const newByClass = [1, 2, 3, 4].map(c => viewData?.plan.sites.filter(s => s.added && Number(s.class) === c).length ?? 0);
  const upgrades = viewData?.plan.sites.filter(s => !s.added && typeof s.layersNow === "string" &&
    typeof s.layersForecast === "string" && !s.layersNow.includes("C") && s.layersForecast.includes("C")).length;
  return <main className="region-page">
    <header className="region-intro">
      <div><p className="region-kicker">РОСТОВ-НА-ДОНУ / СЕТЕВОЙ СЦЕНАРИЙ</p><h1>Город <em>в объёме.</em></h1>
        <p>Рельеф, здания и учебный план размещения антенн — в одной модели.</p></div>
      <div className="region-intro-note"><strong>3D / OSM</strong><span>Городская территория<br />расчётный сценарий</span></div>
    </header>
    <div className="region-notice"><strong>Городской округ Ростов-на-Дону · 355,78 км².</strong> На карте проектные площадки, а не действующие вышки оператора. Спрос и доступность связи рассчитаны по модели, а не измерены на местности.</div>
    {error ? <div className="region-error" role="alert"><strong>Карта не загрузилась.</strong><p>{error}</p><p>Проверьте доступность локальных данных и обновите страницу.</p></div> : <>
      <div className="region-workspace">
        <section className="region-viewport" aria-label="Интерактивная модель города">
          <div className="region-map-meta"><span><i /> {mode === "loading" ? "ЗАГРУЗКА" : mode === "2d" ? "ПЛАН · 2D" : "МОДЕЛЬ · 3D"}</span><span>РОСТОВ-НА-ДОНУ</span></div>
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
          <p className="region-kicker">01 / {experiment ? "ОТДЕЛЬНЫЙ ОПЫТ" : "ПРОГНОЗ СПРОСА"}</p><h2>{experiment ? "Покрытие B20" : "План сети"}</h2>
          <button className="region-mode-link" onClick={switchExperiment} disabled={!data || experimentLoading}>
            {experimentLoading ? "Загружаем опыт…" : experiment ? "← Вернуться к плану по спросу" : "Опыт: сплошное покрытие B20 ↗"}
          </button>
          {experimentError && <p className="region-copy" role="alert">{experimentError}</p>}
          <div className="region-segment" aria-label="Выбор сценария">
            <button aria-pressed={scenario === "base"} onClick={() => changeScenario("base")}>{experiment ? "Исходный" : "Сейчас"}</button>
            <button aria-pressed={scenario !== "base"} onClick={() => changeScenario(experiment ? "complete" : "forecast")}>{experiment ? "С дополнениями" : "Через 5 лет"}</button>
          </div>
          {experiment ? <>
          <p className="region-copy">Отдельный опыт вне задания, не план строительства: включает водные и пустые участки. Цвет — расчёт LTE B20 для 2 Мбит/с вниз и 256 кбит/с вверх. Маркеры увеличены для видимости.</p>
          <div className="region-stat"><span>Точек в сценарии</span><strong>{viewData?.plan.scenarios?.[scenario]?.count ?? "—"}</strong></div>
          <label className="region-site-select">Показатель покрытия <select value={direction} onChange={e => setDirection(e.target.value)}>
            <option value="twoWay">Двусторонняя · одна площадка</option><option value="DL">Линия вниз · DL</option><option value="UL">Линия вверх · UL</option>
          </select></label>
          <p className="region-copy"><strong>{dirLabel}</strong><br />{percentText != null ? `${percentText}% · не прошли ${stats.rasterUncovered.toLocaleString("ru-RU")} из ${total.toLocaleString("ru-RU")} точек сетки 20 м` : "Статистика сетки недоступна."}</p>
          </> : <>
          <p className="region-copy">По заданию за пять лет удваивается трафик, а не число вышек. Новые площадки добавляются там, где есть спрос; на прежних можно установить ещё один диапазон без новой опоры. Синие метки новых площадок увеличены для видимости.</p>
          <div className="region-stat"><span>Физических площадок</span><strong>{demandStats?.count ?? "—"}</strong></div>
          {scenario === "forecast" && <><p className="region-copy">Новых площадок: {demandStats?.addedCount ?? "—"}. Плотная застройка — {newByClass[0]}, город — {newByClass[1]}, пригород — {newByClass[2]}; открытая местность — {newByClass[3]}. Ещё на {upgrades ?? "—"} существующих площадках добавлен n78.</p>
            <label className="region-new-filter"><input type="checkbox" checked={onlyNew} onChange={e => { setOnlyNew(e.target.checked); if (e.target.checked) setShow(v => ({ ...v, sites: true })); }} /> Только новые площадки</label>
            {onlyNew && <p className="region-copy">Фильтр меняет только метки. Зоны рассчитаны по всем {demandStats?.count ?? "—"} площадкам сценария.</p>}</>}
          <div className="region-demand-table"><div><span>Направление</span><span>Спрос</span><span>Обслужено</span><span>Остаток</span></div>
            {["DL", "UL"].map(key => <div key={key}><strong>{key === "DL" ? "Вниз" : "Вверх"}</strong><span>{fmtMbps(demandStats?.[key]?.offeredMbps)}</span><span>{fmtMbps(demandStats?.[key]?.servedMbps)}</span><span>{fmtMbps(demandStats?.[key]?.unservedMbps)}</span></div>)}
          </div><p className="region-copy">Мбит/с в час пик. Остаток — спрос, который сеть не может обслужить.</p>
          {scenario === "forecast" && demandStats && <p className="region-copy">Без расширения не хватило бы {fmtMbps(viewData.plan.fixedNetworkYear5.DL.unservedMbps)} Мбит/с вниз. После расширения дефицит остаётся в ячейке {demandStats.DL.unservedCellIds.join(", ")}.</p>}
          <a className="region-demand-link" href="#/city">Ячейки спроса и исходный отчёт ↗</a>
          <div className="region-demand-coverage">
            <p className="region-kicker">ЗОНЫ ПОКРЫТИЯ / LTE B20</p>
            <p className="region-copy">Пороги LTE B20: 2 Мбит/с вниз и 256 кбит/с вверх. Для двусторонней связи оба порога должна обеспечить одна станция. Цвет показывает покрытие, а не нагрузку сети.</p>
            <label className="region-site-select">Показатель покрытия <select value={direction} disabled={!demandLayer} onChange={e => setDirection(e.target.value)}>
              <option value="twoWay">Двусторонняя · одна площадка</option><option value="DL">Линия вниз · DL</option><option value="UL">Линия вверх · UL</option>
            </select></label>
            {demandLayer ? <><p className="region-copy"><strong>{dirLabel}</strong><br />{percentText != null ? `${percentText}% · не прошли ${stats.rasterUncovered.toLocaleString("ru-RU")} из ${total.toLocaleString("ru-RU")} точек сетки 20 м` : "Статистика сетки недоступна."}</p>
              <div className="region-legend region-coverage-legend"><span><i className="region-green" /> Проходит</span><span><i className="region-amber" /> Не проходит</span></div></> :
              <div className="region-coverage-error" role="status">{!data ? <p>Загружаем слой покрытия…</p> : <><p>Слой покрытия не загрузился. Карта и площадки доступны; отсутствие цвета не означает отсутствие связи.</p><button onClick={retryCoverage} disabled={coverageRetrying}>{coverageRetrying ? "Загружаем…" : "Повторить загрузку покрытия"}</button></>}</div>}
          </div>
          </>}
          <div className="region-divider" />
          <p className="region-kicker">02 / СЛОИ</p>
          <div className="region-switches">{[["buildings", "Здания"], ["sites", "Антенны"], ["coverage", "Расчёт покрытия"], ["context", "Дороги и вода"]].map(([key, label]) =>
            <label key={key}><span>{label}</span><input type="checkbox" disabled={key === "coverage" && !hasCoverage} checked={show[key] && (key !== "coverage" || hasCoverage)} onChange={e => setShow({ ...show, [key]: e.target.checked })} /></label>)}</div>
          <div className="region-divider" />
          <p className="region-kicker">03 / ВЫБРАННАЯ ТОЧКА</p>
          <label className="region-site-select">Найти точку
            <select value={selected ?? ""} onChange={e => engine.current?.selectSite(e.target.value)}>
              <option value="">Не выбрана</option>
              {viewData?.plan.sites.filter(s => (scenario !== "base" || !s.added) && (!onlyNew || s.added)).map(s => <option key={s.id} value={s.id}>{s.id}{s.added ? " · новая" : ""}</option>)}
            </select>
          </label>
          {site ? <div className="region-site"><h3>{site.id}</h3><p>{site.added ? "Дополнительная позиция" : "Исходная позиция"} · учебный план</p><dl>
            <div><dt>Координаты</dt><dd>{site.lat?.toFixed(5)}° с. ш.<br />{site.lon?.toFixed(5)}° в. д.</dd></div>
            <div><dt>Высота антенны</dt><dd>{site.h} м</dd></div>
            {Number.isFinite(site.shoreM) && <div><dt>До ближайшей учтённой воды</dt><dd>{site.shoreM.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} м</dd></div>}
            <div><dt>Азимуты секторов</dt><dd>{site.azimuths?.join("° / ")}°</dd></div>
             {!experiment && site.cellId != null && <div><dt>Ячейка спроса</dt><dd>{site.cellId}<br />{className[site.class] ?? "тип не указан"}</dd></div>}
             {!experiment && site.inAssignedCell === false && <div><dt>Место после переноса на сушу</dt><dd>Соседняя ячейка {site.geographicCellId}</dd></div>}
            {!experiment && <div><dt>Слои сейчас / через 5 лет</dt><dd>{site.layersNow || "—"} / {site.layersForecast || "—"}</dd></div>}
            {!experiment && Array.isArray(site.cellDlMbps) && <div><dt>Спрос в ячейке вниз</dt><dd>{fmtMbps(site.cellDlMbps[0])} → {fmtMbps(site.cellDlMbps[1])} Мбит/с</dd></div>}
            {!experiment && Array.isArray(site.cellUlMbps) && <div><dt>Спрос в ячейке вверх</dt><dd>{fmtMbps(site.cellUlMbps[0])} → {fmtMbps(site.cellUlMbps[1])} Мбит/с</dd></div>}
          </dl>{!experiment && <p>Слои: A — B20, B — B3, C — n78. Одна площадка может нести несколько слоёв.</p>}{Number.isFinite(site.shoreM) && <p>Расстояние по модели OSM; не глубина и не результат натурной проверки.</p>}</div> : <p className="region-copy">Выберите антенну на карте, чтобы посмотреть её параметры и направления секторов.</p>}
        </aside>
      </div>
      <div className="region-footer-grid">
        <div><p className="region-kicker">МАРШРУТЫ ПО ГОРОДУ</p><div className="region-presets">
          {["city", "A", "B", "C"].map(n => <button key={n} onClick={() => preset(n)} aria-label={n === "city" ? "Показать весь город" : `Приблизить район ${n}`}>{n === "city" ? "Весь город" : `Район ${n}`} ↗</button>)}
          <button onClick={() => preset(PRESETS[role] ? role : "B")}>Крупный план улиц ↗</button>
        </div></div>
        <div><p className="region-kicker">КАК ЧИТАТЬ КАРТУ</p><div className="region-legend">{hasCoverage && <><span><i className="region-green" /> {dirLabel}: проходит</span><span><i className="region-amber" /> {dirLabel}: не проходит</span></>}<span><i className="region-red" /> Исходная плановая площадка</span><span><i className="region-blue" /> Новая плановая площадка</span></div><p>{hasCoverage ? "Зоны LTE B20 рассчитаны на сетке 20 м, а не измерены. Вдали соседние ячейки сглажены. Голубым показана вода, а не уровень сигнала; отключите «Дороги и вода», чтобы увидеть расчёт в русле. " : data ? "Слой покрытия недоступен. " : "Загружаем слой покрытия. "}{!experiment && "Все новые позиции видны даже в общем виде; исходные вдалеке прорежены для читаемости."}</p><p>Рельеф SRTM с шагом 80 м увеличен по вертикали в 6 раз. Высоты зданий и мачт над землёй — без увеличения; стрелки секторов условны. Вода показана горизонтальной по контурам OSM; её уровень оценён по SRTM и не является измеренной или официальной отметкой. Для наглядного берега рельеф рядом с водой сглажен. Из {data?.manifest.counts?.publishedClippedRecords?.toLocaleString("ru-RU") ?? "—"} контуров зданий издалека показаны только крупные. Высоты взяты из OSM, рассчитаны по этажности (3 м за этаж) или оценены по типу здания.</p></div>
        <div><p className="region-kicker">УПРАВЛЕНИЕ И ИСТОЧНИКИ</p><p>{mode === "2d" ? "Устройство не поддерживает WebGL2: доступен упрощённый план. Выберите точку нажатием." : "Перетаскивание — поворот; правая кнопка — сдвиг; колесо — масштаб. На сенсорном экране: один палец — поворот, два — масштаб и сдвиг. Стрелки клавиатуры — сдвиг, +/− — масштаб."}</p><p>Берега, здания и граница города — © <a href="https://www.openstreetmap.org/copyright">участники OpenStreetMap</a>, ODbL. <a href="https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/REGION-DATA.md">Рельеф NASA SRTM и источники ↗</a> · <a href="https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/REGION-COVERAGE.md">{experiment ? "Описание опыта B20" : "Задание и расчёт пятилетнего плана"} ↗</a></p><p>Координаты: {experiment ? <><a href={`${import.meta.env.BASE_URL}data/region/coverage/sites.csv`} download>CSV ↗</a> · <a href={`${import.meta.env.BASE_URL}data/region/coverage/sites.geojson`} download>GeoJSON ↗</a> · <a href={`${import.meta.env.BASE_URL}data/region/coverage/plan.json`} download>план JSON ↗</a></> : <><a href={`${import.meta.env.BASE_URL}data/region/demand/sites.csv`} download>CSV ↗</a> · <a href={`${import.meta.env.BASE_URL}data/region/demand/plan.json`} download>план JSON ↗</a></>}</p></div>
      </div>
    </>}
  </main>;
}
