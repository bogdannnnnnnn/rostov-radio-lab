import React, { useEffect, useMemo, useRef, useState } from "react";

const BASE = import.meta.env.BASE_URL;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ink = (value, threshold, max) => {
  const t = clamp((value - threshold) / (max - threshold || 1), 0, 1);
  return [Math.round(34 + 148 * t), Math.round(100 + 105 * t), Math.round(133 - 37 * t)];
};

function FootprintMap({ data, camera, setCamera, probe, setProbe, showSites, sitePositions, maxPower }) {
  const ref = useRef(null), drag = useRef(null);
  const { origin: [xmin, ymin], width, height, stepM: step } = data;
  const image = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, j = ((height - 1 - y) * width + x) * 4;
      const rgb = data.passMask[i] === "1" ? ink(data.powerCdbm[i] / 100, data.thresholdDbm, maxPower) : [221, 226, 216];
      pixels.data[j] = rgb[0]; pixels.data[j + 1] = rgb[1]; pixels.data[j + 2] = rgb[2]; pixels.data[j + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  }, [data, width, height, maxPower]);
  useEffect(() => {
    const canvas = ref.current;
    const draw = () => {
      const box = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(box.width * dpr); canvas.height = Math.round(box.height * dpr);
      const c = canvas.getContext("2d"); c.scale(dpr, dpr);
      const scale = Math.min(box.width, box.height) / (2 * camera.extent);
      const xy = (x, y) => [box.width / 2 + (x - camera.x) * scale, box.height / 2 - (y - camera.y) * scale];
      c.fillStyle = "#f3f4ed"; c.fillRect(0, 0, box.width, box.height);
      const [left, top] = xy(xmin - step / 2, ymin + (height - .5) * step);
      c.imageSmoothingEnabled = false;
      c.drawImage(image, left, top, width * step * scale, height * step * scale);
      if (showSites) sitePositions.forEach(([x, y]) => {
        const [px, py] = xy(x, y);
        c.fillStyle = "#203d2c"; c.strokeStyle = "#fff"; c.lineWidth = 1.5;
        c.beginPath(); c.arc(px, py, 4, 0, Math.PI * 2); c.fill(); c.stroke();
      });
      if (probe) {
        const [x, y] = xy(probe.x, probe.y);
        c.strokeStyle = "#fff"; c.lineWidth = 4; c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2); c.stroke();
        c.strokeStyle = "#1d3029"; c.lineWidth = 1.5; c.stroke();
      }
      c.fillStyle = "#21392b"; c.font = "bold 12px sans-serif"; c.fillText("N ↑", 14, 22);
    };
    draw(); const observer = new ResizeObserver(draw); observer.observe(canvas);
    return () => observer.disconnect();
  }, [image, camera, probe, xmin, ymin, width, height, step, showSites, sitePositions]);
  const position = e => {
    const b = ref.current.getBoundingClientRect(), s = Math.min(b.width, b.height) / (2 * camera.extent);
    return { x: camera.x + (e.clientX - b.left - b.width / 2) / s, y: camera.y - (e.clientY - b.top - b.height / 2) / s };
  };
  const choose = p => {
    const col = Math.round((p.x - xmin) / step), row = Math.round((p.y - ymin) / step);
    if (col < 0 || col >= width || row < 0 || row >= height) {
      setProbe({ x: p.x, y: p.y, index: -1 }); return;
    }
    setProbe({ x: xmin + col * step, y: ymin + row * step, index: row * width + col });
  };
  return <canvas ref={ref} tabIndex={0} role="application" aria-label="Карта расчётной мощности. Нажмите для выбора точки; стрелки перемещают точку, плюс и минус меняют масштаб."
    onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY, camera }; e.currentTarget.setPointerCapture(e.pointerId); }}
    onPointerMove={e => {
      if (!drag.current) return;
      const d = drag.current, b = ref.current.getBoundingClientRect(), s = Math.min(b.width, b.height) / (2 * d.camera.extent);
      setCamera({ ...d.camera, x: d.camera.x - (e.clientX - d.x) / s, y: d.camera.y + (e.clientY - d.y) / s });
    }}
    onPointerUp={e => { if (drag.current && Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y) < 4) choose(position(e)); drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
    onKeyDown={e => {
      if (e.key.startsWith("Arrow")) {
        e.preventDefault(); const p = probe || { x: 0, y: 0 };
        choose({ x: p.x + (e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0), y: p.y + (e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0) });
      } else if (e.key === "+" || e.key === "-" || e.key === "=") {
        e.preventDefault(); setCamera(c => ({ ...c, extent: clamp(c.extent * (e.key === "-" ? 1.25 : .8), 100, 100000) }));
      }
    }} />;
}

export default function AtlasFootprint({ sites }) {
  const [data, setData] = useState(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const [camera, setCamera] = useState({ x: 0, y: 0, extent: 5000 }), [probe, setProbe] = useState(null);
  const [showSites, setShowSites] = useState(true);
  const sitePositions = useMemo(() => data ? sites(data.metadata.interSiteDistanceM) : [], [data, sites]);
  const maxPower = useMemo(() => data ? data.powerCdbm.reduce((max, value) => Math.max(max, value), -Infinity) / 100 : 0, [data]);
  const fitted = d => {
    const [left, right, bottom, top] = d.passBounds, half = d.stepM / 2;
    return { x: (left + right) / 2, y: (bottom + top) / 2, extent: Math.max(right - left + 2 * half, top - bottom + 2 * half) * .55 };
  };
  useEffect(() => {
    const controller = new AbortController();
    setError(""); setData(null);
    fetch(`${BASE}data/atlas/A-footprint.json`, { signal: controller.signal }).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json();
    }).then(d => {
      if (d.version !== 1 || !Array.isArray(d.powerCdbm) || d.powerCdbm.length !== d.width * d.height || d.passMask?.length !== d.width * d.height || !d.passBounds || !d.passCount) throw new Error("Неверный формат данных");
      const col = Math.round(-d.origin[0] / d.stepM), row = Math.round(-d.origin[1] / d.stepM);
      setProbe(col >= 0 && col < d.width && row >= 0 && row < d.height ? { x: d.origin[0] + col * d.stepM, y: d.origin[1] + row * d.stepM, index: row * d.width + col } : null);
      setData(d); setCamera(fitted(d));
    }).catch(e => { if (e.name !== "AbortError") setError(e.message); });
    return () => controller.abort();
  }, [attempt]);
  if (error) return <div className="atlas-footprint-status" role="alert">Не удалось загрузить карту сигнала: {error}. <button onClick={() => setAttempt(n => n + 1)}>Попробовать снова</button></div>;
  if (!data) return <p className="atlas-footprint-status" role="status">Загружаем расчёт сигнала варианта A…</p>;
  const valid = probe && probe.index >= 0, passing = valid && data.passMask[probe.index] === "1";
  const value = valid ? data.powerCdbm[probe.index] / 100 : null;
  return <>
    <div className="atlas-layout atlas-footprint-layout">
      <aside className="atlas-controls">
        <p className="atlas-eyebrow">01 / LTE B20 · 806 МГц</p>
        <h3>Мощность DL</h3>
        <p className="atlas-hint">19 площадок · 57 секторов<br />RMa · шаг {data.stepM} м</p>
        <label className="atlas-check"><input type="checkbox" checked={showSites} onChange={e => setShowSites(e.target.checked)} /> 19 площадок</label>
        <button className="atlas-fit" onClick={() => setCamera(fitted(data))}>⌖ Показать всю зону</button>
        <p className="atlas-hint">Перетаскивайте карту для перемещения. Выберите точку, чтобы узнать мощность.</p>
        <div className="atlas-zoom"><button aria-label="Приблизить" onClick={() => setCamera(c => ({ ...c, extent: clamp(c.extent * .8, 100, 100000) }))}>＋</button><button aria-label="Отдалить" onClick={() => setCamera(c => ({ ...c, extent: clamp(c.extent * 1.25, 100, 100000) }))}>−</button></div>
      </aside>
      <div className="atlas-map"><FootprintMap {...{ data, camera, setCamera, probe, setProbe, showSites, sitePositions, maxPower }} /><div className="atlas-map-caption"><span>Вариант A · расчётная мощность DL · шаг {data.stepM} м</span><span>По крайним точкам: {((data.passBounds[1]-data.passBounds[0])/1000).toFixed(2).replace(".", ",")} × {((data.passBounds[3]-data.passBounds[2])/1000).toFixed(2).replace(".", ",")} км</span><span>Цветом показана зона, где мощность не ниже порога</span></div></div>
      <aside className="atlas-detail">
        <p className="atlas-eyebrow">02 / ВЫБРАННАЯ ТОЧКА</p>
        <h3>{!probe ? "Выберите точку" : valid ? `${value.toFixed(2)} дБм` : "Нет расчёта"}</h3>
        <p>{valid ? (passing ? "На уровне порога или выше" : "Ниже порога мощности") : probe ? "За пределами расчётной сетки" : "Нажмите на карту или используйте стрелки"}</p>
        {valid && <dl><div><dt>Восток</dt><dd>{probe.x.toFixed(0)} м</dd></div><div><dt>Север</dt><dd>{probe.y.toFixed(0)} м</dd></div><div><dt>Широта</dt><dd>{(data.center[0] + probe.y / 111320).toFixed(5)}°</dd></div><div><dt>Долгота</dt><dd>{(data.center[1] + probe.x / (111320 * Math.cos(data.center[0] * Math.PI / 180))).toFixed(5)}°</dd></div></dl>}
        <div className="atlas-legend atlas-footprint-legend"><strong>Мощность DL · дБм</strong><div /><span><span>{data.thresholdDbm.toFixed(2)} · порог</span><span>{maxPower.toFixed(2)}</span></span></div>
        <p className="atlas-note">Серый цвет — мощность ниже порога; светлый фон за сеткой — нет расчёта.</p>
      </aside>
    </div>
    <p className="atlas-footnote">Плановый расчёт мощности нисходящей линии (DL), порог {data.thresholdDbm.toFixed(2)} дБм. Это не проверка восходящей линии (UL) или SINR и не полевое измерение. Наличие сигнала не гарантирует качество связи.</p>
  </>;
}
