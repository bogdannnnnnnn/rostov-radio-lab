import React, { useEffect, useState } from 'react';
import './LabEvidence.css';

const base = import.meta.env.BASE_URL;
const fmt = (n, d = 3) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: d });
const clsNames = ['','плотная городская','городская','пригородная','открытая'];
function useEvidence() {
  const [data, setData] = useState(null), [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(`${base}data/lab/evidence.json`).then(r => { if (!r.ok) throw Error(); return r.json(); })
      .then(x => { if (active) setData(x); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  return { data, error };
}
function Figure({ figure }) {
  return <figure className="lab-evidence-figure"><img src={`${base}${figure.url}`} alt={`Материал отчёта, рисунок ${figure.id}`} loading="lazy"/><figcaption><strong>Рисунок {figure.id}.</strong> {figure.criterion}<br/>{figure.credit} {figure.sourceUrl && <a href={figure.sourceUrl} target="_blank" rel="noreferrer">Источник ↗</a>} {figure.licenseUrl && <a href={figure.licenseUrl} target="_blank" rel="noreferrer">Лицензия ↗</a>}</figcaption></figure>;
}
function CellExplorer({ data }) {
  const [id, setId] = useState('949'), [figIndex, setFigIndex] = useState(0), [view, setView] = useState('model');
  const cell = data.cells.find(c => String(c.id) === id);
  const fig = cell.figures[Math.min(figIndex, cell.figures.length - 1)];
  return <section className="lab-evidence"><p className="lab-evidence-eyebrow">Проверка на местности</p><h2>Проверить реальную ячейку</h2><p>Сопоставьте исходный класс сетки с видом места. Идентификаторы соответствуют строкам исходной сетки; спутниковый пиксель и наземный обзор не измеряют FAR и число этажей.</p>
    <label className="lab-evidence-field">Ячейка<select value={id} onChange={e => { setId(e.target.value); setFigIndex(0); }}>{data.cells.map(c => <option value={c.id} key={c.id}>№ {c.id} · класс {c.cls}{c.panorama ? ' · есть панорама' : ''}</option>)}</select></label>
    <div className="lab-evidence-tabs" role="group" aria-label="Вид проверки"><button aria-pressed={view === 'model'} onClick={() => setView('model')}>Класс по сетке</button><button aria-pressed={view === 'observed'} onClick={() => setView('observed')}>Что видно на местности</button></div>
    {view === 'model' ? <><div className="lab-evidence-metrics"><div><small>Площадь</small><strong>{fmt(cell.area_km2, 4)} км²</strong></div><div><small>BCR · доля площади</small><strong>{fmt(cell.bcr, 4)}</strong></div><div><small>Средневзвешенная этажность</small><strong>{fmt(cell.floors, 3)}</strong></div><div><small>FAR</small><strong>{fmt(cell.far, 4)}</strong></div><div><small>Исходный класс {cell.cls}</small><strong>{clsNames[cell.cls]}</strong></div></div><p>Числа — исходная сетка OSM с поправкой на отношения; BCR и FAR относятся к целой обрезанной клетке, не к отдельному пикселю изображения. Пороговая классификация — модель, не назначение здания.</p>{cell.id === 406 && <p className="lab-evidence-warning"><strong>Кандидат семантической ошибки:</strong> огромная промышленная крыша даёт BCR {fmt(cell.bcr, 3)} и формально класс 1, но это не плотная высотная жилая среда. Перенос в класс 3 — только сценарий чувствительности, исходная сетка не изменена.</p>}</> :
      <><p><strong>Наблюдение:</strong> {cell.observed || cell.panorama?.satellite_observed || fig?.criterion || 'Выберите изображение и сравните локальный вид с границей клетки.'}</p>{cell.observed && <p className="lab-evidence-note">Описание из журнала осмотра Esri World Imagery, доступ 19.11.2026, дата съёмки неизвестна. Ниже показан отдельный лицензированный материал EOX/Commons.</p>}<p><strong>Ограничение:</strong> {cell.agreement || cell.panorama?.agreement || fig?.criterion}</p>{cell.panorama ? <p className="lab-evidence-warning"><strong>Проверенная наружная панорама:</strong> {cell.panorama.panorama_observed} Автор: {cell.panorama.author}; съёмка {cell.panorama.date}, проверка {cell.panorama.access}. <a href={cell.panorama.url} target="_blank" rel="noreferrer">Открыть панораму Google ↗</a> (внешний сайт; изображение не встроено).</p> : <p>Подтверждённой наружной сферической панорамы для этой ячейки в выбранных материалах нет. Обычная фотография не является панорамой.</p>}</>}
    {cell.figures.length > 1 && <label className="lab-evidence-field">Материал для сравнения<select value={Math.min(figIndex, cell.figures.length - 1)} onChange={e => setFigIndex(Number(e.target.value))}>{cell.figures.map((f, i) => <option key={f.id} value={i}>Рисунок {f.id} · {Number(f.id.split('.')[1]) >= 17 ? 'спутник и обзор' : Number(f.id.split('.')[1]) >= 9 ? 'наземная фотография Commons' : 'спутниковый композит EOX'}</option>)}</select></label>}
    {fig && <Figure figure={fig}/>}<p className="lab-evidence-note">EOxCloudless, композит Sentinel 2025, около 10 м, точные даты снимков неизвестны; доступ 20.11.2026. Данные сетки и контуров © OpenStreetMap contributors, ODbL. Ни спутниковый композит, ни отдельная фотография не устанавливают этажность.</p>
  </section>;
}
const X = lon => 20 + (lon - 39.39) / (39.87 - 39.39) * 860;
const Y = lat => 20 + (47.38 - lat) / (47.38 - 47.14) * 600;
const pathRing = ring => ring.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(2)},${Y(y).toFixed(2)}`).join(' ') + 'Z';
const palette = ['#d9ece1','#a5d2b7','#69ad8d','#33765f','#153f36'];
function color(value, metric) {
  const thresholds = metric === 'latency' ? [40, 80, 120, 200] : metric === 'ul' ? [5, 10, 20, 40] : [10, 30, 60, 100];
  return palette[thresholds.filter(x => value >= x).length];
}
function MarketMap({ data }) {
  const [layer, setLayer] = useState('tiles'), [metric, setMetric] = useState('dl'), [tileId, setTileId] = useState(data.tiles[0].id), [landmark, setLandmark] = useState(0);
  const tile = data.tiles.find(t => t.id === tileId) || data.tiles[0], place = data.landmarks[landmark], m = { dl:'DL, Мбит/с', ul:'UL, Мбит/с', latency:'Задержка, мс' };
  const rings = data.boundary.type === 'Polygon' ? data.boundary.coordinates : data.boundary.coordinates.flat();
  const unique = data.landmarks.filter((p, i, arr) => arr.findIndex(q => p.lat === q.lat && p.lon === q.lon) === i);
  return <section className="lab-evidence"><p className="lab-evidence-eyebrow">Локальная карта · IV квартал 2025</p><h2>Где проводили измерения?</h2><p>Выберите тайл на карте или в списке. Тайл z16 показан целиком, если пересекает городской округ; это агрегат тестов в нём, не карта покрытия оператора.</p>
    <div className="lab-evidence-tabs" role="group" aria-label="Слой карты"><button aria-pressed={layer === 'tiles'} onClick={() => setLayer('tiles')}>307 тайлов Ookla</button><button aria-pressed={layer === 'places'} onClick={() => setLayer('places')}>Места услуг операторов</button></div>
    {layer === 'tiles' ? <label className="lab-evidence-field">Показатель<select value={metric} onChange={e => setMetric(e.target.value)}><option value="dl">Загрузка DL, Мбит/с</option><option value="ul">Отдача UL, Мбит/с</option><option value="latency">Задержка, мс</option></select></label> : <label className="lab-evidence-field">Сообщение оператора<select value={landmark} onChange={e => setLandmark(Number(e.target.value))}>{data.landmarks.map((p, i) => <option key={i} value={i}>{p.operator} · {p.landmark}</option>)}</select></label>}
    <div className="lab-evidence-map"><svg viewBox="0 0 900 640" role="img" aria-label="Граница Ростова-на-Дону и выбранный слой данных"><path d={rings.map(pathRing).join(' ')} fill="#f3f5eb" fillRule="evenodd" stroke="#607367" strokeWidth="2"/>
      {layer === 'tiles' && data.tiles.map(t => <path key={t.id} d={pathRing(t.polygon)} fill={color(t[metric], metric)} stroke={t.id === tile.id ? '#a82f1d' : '#fff'} strokeWidth={t.id === tile.id ? 3 : .7} tabIndex="0" role="button" aria-label={`Тайл ${t.id}: ${fmt(t[metric])} ${m[metric]}, тестов ${t.tests}`} onClick={() => setTileId(t.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTileId(t.id); } }}><title>{t.id}: {fmt(t[metric])} · {t.tests} тестов</title></path>)}
      {layer === 'places' && unique.map(p => <circle key={p.landmark} cx={X(Number(p.lon))} cy={Y(Number(p.lat))} r="9" fill="#b94d2f" stroke="#fff" strokeWidth="3" tabIndex="0" role="button" aria-label={p.landmark} onClick={() => setLandmark(data.landmarks.indexOf(p))} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLandmark(data.landmarks.indexOf(p)); } }} />)}
      <path d={rings.map(pathRing).join(' ')} fill="none" stroke="#4b6255" strokeWidth="1.5" pointerEvents="none"/></svg></div>
    {layer === 'tiles' ? <><div className="lab-evidence-legend">{palette.map((c, i) => <React.Fragment key={c}><i style={{ backgroundColor:c }}/><span>{(metric === 'dl' ? ['&lt;10','10–30','30–60','60–100','≥100'] : metric === 'ul' ? ['&lt;5','5–10','10–20','20–40','≥40'] : ['&lt;40','40–80','80–120','120–200','≥200'])[i].replace('&lt;', '<')}</span></React.Fragment>)}<span>{m[metric]}</span></div><label className="lab-evidence-field">Выбранный тайл<select value={tile.id} onChange={e => setTileId(e.target.value)}>{data.tiles.map(t => <option key={t.id} value={t.id}>{t.id} · {t.tests} тестов</option>)}</select></label><div className="lab-evidence-metrics"><div><small>DL</small><strong>{fmt(tile.dl)} Мбит/с</strong></div><div><small>UL</small><strong>{fmt(tile.ul)} Мбит/с</strong></div><div><small>Задержка</small><strong>{fmt(tile.latency)} мс</strong></div><div><small>Тестов</small><strong>{tile.tests}</strong></div></div></> :
      <div><h3>{place.landmark}</h3><p><strong>{place.operator}</strong> · {place.publication_date} {place.date_precision.startsWith('month') && '(точность до месяца)'}<br/>{place.technology_quote}</p><p>{place.lat}° с. ш., {place.lon}° в. д. · <a href={place.url} target="_blank" rel="noreferrer">Источник сообщения ↗</a></p><p>Четыре сообщения относятся к трём разным местам: МегаФон и билайн назвали один ЖК. Эти точки описывают место услуги, не положение реальной антенны.</p></div>}
    <p className="lab-evidence-note">Граница: © OpenStreetMap contributors, ODbL. Speedtest by Ookla Global Mobile Network Performance Maps, CC BY-NC-SA 4.0, IV кв. 2025; 307 пересекающих город тайлов, 779 тестов. Городской показатель — среднее значений тайлов, взвешенное по числу тестов; это не равновесное среднее тайлов и не случайная выборка населения.</p>
  </section>;
}
export default function LabEvidence({ mode }) {
  const { data, error } = useEvidence();
  if (error) return <p role="alert">Не удалось загрузить локальные материалы сравнения.</p>;
  if (!data) return <p>Загружаем материалы сравнения…</p>;
  return mode === 'market' ? <MarketMap data={data}/> : <CellExplorer data={data}/>;
}
