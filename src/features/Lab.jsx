import React, { Suspense, lazy, useEffect, useState } from 'react';
import './Lab.css';

const RfBench = lazy(() => import('./RfBench.jsx'));
const LabEvidence = lazy(() => import('./LabEvidence.jsx'));
const titles = ['Подготовка и проверка', 'Паспорт радиосети', 'Бюджет линии', 'Городская среда', 'Радиус соты', 'Помехи и Монте-Карло', 'Трафик и ёмкость', 'Сравнение моделей', 'Планирование сети', 'Специальные исследования'];
const short = ['Проверка', 'Паспорт', 'Бюджет', 'Среда', 'Радиус', 'Помехи', 'Ёмкость', 'Карты', 'План', 'Исследования'];
const nice = (v, digits = 3) => {
  const n = Number(v);
  return v !== '' && v != null && Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: digits }) : String(v ?? '—');
};
const valid = (v, min, max) => v !== '' && Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max;
const formats = { 0: [14, 0], 1: [0, 14], 2: [0, 0], 28: [12, 1], 29: [11, 1], 30: [10, 1], 31: [11, 2], 32: [10, 2], 45: [6, 6] };
const ltePatterns = { 1: 'DSUUDDSUUD', 2: 'DSUDDDSUDD' };

function Field({ label, value, set, min, max, step = 1 }) {
  return <label className="lab-field">{label}<input type="number" value={value} min={min} max={max} step={step} onChange={e => set(e.target.value)} /><small>Допустимо: {min}–{max}</small></label>;
}
function Values({ row, fields }) {
  return <dl className="lab-values">{fields.filter(([k]) => row?.[k] !== undefined && row[k] !== '' && row[k] !== 'NaN').map(([key, label, unit, scale]) => <div key={key}><dt>{label}{unit ? `, ${unit}` : ''}</dt><dd>{nice(scale ? Number(row[key]) * scale : row[key])}</dd></div>)}</dl>;
}
const schemas = {
  passport: [['band','Диапазон'],['tech','Технология'],['duplex','Дуплекс'],['fDL','Частота DL','ГГц'],['fUL','Частота UL','ГГц'],['bw','Полоса','МГц'],['scs','Шаг поднесущих','кГц'],['nRB','Число PRB'],['pBS','Мощность передатчика БС','дБм'],['pUE','Мощность терминала','дБм'],['nTx','Передающие ветви'],['nElem','Элементы антенны'],['slotFormat','Формат специального слота'],['pattern','Шаблон слотов']],
  capacity: [['sectorDL_Mbps','Средняя ёмкость сектора DL','Мбит/с'],['sectorUL_Mbps','Средняя ёмкость сектора UL','Мбит/с'],['peakDL_Mbps','Пиковая скорость DL','Мбит/с'],['peakUL_Mbps','Пиковая скорость UL','Мбит/с'],['KMU','Коэффициент многопользовательского усиления']],
  a5: [['Height_m','Высота БС','м'],['Mechanical_deg','Механический наклон','°'],['Electrical_deg','Электрический наклон','°'],['ISD_m','Межсайтовое расстояние','м'],['MedianSINR_dB','Медиана SINR','дБ'],['P05SINR_dB','5-й процентиль SINR','дБ'],['P05SE','5-й процентиль спектральной эффективности','бит/с/Гц'],['OutageFraction','Доля отказов','%',100],['MeanSectorDL_Mbps','Средняя скорость сектора DL','Мбит/с']],
  c4: [['Pattern','Шаблон'],['SpecialFormat','Формат специального слота'],['DLFraction','Ресурс DL','%',100],['ULFraction','Ресурс UL','%',100],['UrbanRDL_m','Радиус DL в городе','м'],['UrbanRUL_m','Радиус UL в городе','м'],['UrbanRadius_m','Ограничивающий радиус','м'],['SectorDL_Mbps','Ёмкость сектора DL','Мбит/с'],['SectorUL_Mbps','Ёмкость сектора UL','Мбит/с'],['ArenaSectors','Секторов для арены']],
  arena: [['Scenario','Сценарий'],['Nodes','Узлы'],['RadiatingSectors','Излучающие секторы'],['SectorBandwidth_MHz','Полоса сектора','МГц'],['RadioCoverageFraction','Радиопокрытие сетки','%',100],['Rate2_1_PassFraction','Доля точек с целевой скоростью','%',100],['OfferedDL_Mbps','Предложенная нагрузка DL','Мбит/с'],['OfferedUL_Mbps','Предложенная нагрузка UL','Мбит/с'],['ServedDL_Mbps','Обслуженная нагрузка DL','Мбит/с'],['ServedUL_Mbps','Обслуженная нагрузка UL','Мбит/с']],
};
function Saved({ data, name, label, schema, chooseLabel, optionLabel }) {
  const [index, setIndex] = useState(0);
  const item = data?.[name];
  if (!item) return null;
  const rows = item.rows, selected = Math.min(index, rows.length - 1), row = rows[selected];
  if (!row) return null;
  return <section className="lab-snapshot"><div className="lab-snapshot-head"><div><p className="lab-kicker">Результат из файлов расчёта</p><h3>{label}</h3></div>
    {rows.length > 1 && <label>{chooseLabel || 'Сценарий'}<select value={selected} onChange={e => setIndex(Number(e.target.value))}>{rows.map((r, i) => <option value={i} key={i}>{optionLabel ? optionLabel(r, i) : i + 1}</option>)}</select></label>}</div>
    <Values row={row} fields={schemas[schema]}/><p className="lab-source">Источник: <code>{item.source}</code>. Сохранённый результат, не новый запуск MATLAB.</p></section>;
}

function Frame({ role }) {
  const [mode, setMode] = useState(role === 'C' ? 'NR TDD' : 'FDD');
  const [pattern, setPattern] = useState('DDDSU'), [format, setFormat] = useState('32'), [cfg, setCfg] = useState('1');
  useEffect(() => { setMode(role === 'C' ? 'NR TDD' : 'FDD'); setPattern('DDDSU'); setFormat('32'); }, [role]);
  const p = mode === 'LTE TDD' ? ltePatterns[cfg] : pattern.toUpperCase();
  const ok = /^[DUSF]+$/.test(p), special = mode === 'LTE TDD' ? [10, 0] : formats[format];
  const f = ok ? [...p].reduce((a, x) => [a[0] + (x === 'D' ? 14 : x === 'S' ? special[0] : 0), a[1] + (x === 'U' ? 14 : x === 'S' ? special[1] : 0)], [0, 0]).map(x => x / (14 * p.length)) : [0, 0];
  return <section className="lab-panel"><p className="lab-kicker">Расчёт кадра</p><h3>Как делится ресурс?</h3><div className="lab-fields">
    <label className="lab-field">Технология и дуплекс<select value={mode} onChange={e => setMode(e.target.value)}><option value="FDD">LTE FDD · B20 / B3</option><option value="LTE TDD">LTE TDD · B38</option><option value="NR TDD">NR TDD · n78</option></select></label>
    {mode === 'LTE TDD' && <label className="lab-field">Конфигурация LTE<select value={cfg} onChange={e => setCfg(e.target.value)}><option value="1">Конфигурация 1</option><option value="2">Конфигурация 2</option></select><small>Спецсубкадр SSF7: 10 DL-символов, UL не учитывается.</small></label>}
    {mode === 'NR TDD' && <><label className="lab-field">Шаблон слотов<input value={pattern} onChange={e => setPattern(e.target.value)} aria-invalid={!ok} /><small>Непустая последовательность D, U, S, F</small></label><label className="lab-field">Формат S-слота<select value={format} onChange={e => setFormat(e.target.value)}>{Object.entries(formats).map(([k, v]) => <option key={k} value={k}>{k}: {v[0]} DL / {v[1]} UL символов</option>)}</select></label></>}
  </div>{mode === 'FDD' ? <p className="lab-answer">DL 100% <span> / </span> UL 100%</p> : ok ? <><div className="lab-frame" aria-label={`Шаблон ${p}`}>{[...p].map((x, i) => <span className={`slot-${x}`} key={i}>{x}</span>)}</div><p className="lab-answer">DL {nice(f[0] * 100)}% <span> / </span> UL {nice(f[1] * 100)}%</p></> : <p role="alert">Введите непустую последовательность D, U, S, F.</p>}
  <p>В FDD направления используют отдельные полосы. В TDD D и U — полные слоты или субкадры, S — специальный, F — гибкий; защитные символы не принадлежат ни одному направлению. Источник: <code>frame_fraction.m</code>.</p></section>;
}

function Morphology() {
  const [bcr, setBcr] = useState('0.2'), [floors, setFloors] = useState('5');
  const ok = valid(bcr, 0, 1) && valid(floors, 0, 100), far = Number(bcr) * Number(floors);
  const cls = far >= 1.2 || Number(bcr) >= .3 ? 'плотная городская' : far >= .5 && Number(floors) >= 4 ? 'городская' : Number(bcr) >= .03 ? 'пригородная' : 'открытая';
  return <section className="lab-panel"><p className="lab-kicker">Классификатор</p><h3>Определите класс квартала</h3><div className="lab-fields"><Field label="BCR · доля площади под зданиями" value={bcr} set={setBcr} min={0} max={1} step={0.01}/><Field label="Средневзвешенная этажность" value={floors} set={setFloors} min={0} max={100} step={0.1}/></div>
    {ok ? <p className="lab-answer">FAR {nice(far)} <span>→</span> {cls}</p> : <p role="alert">Проверьте диапазоны входных данных.</p>}
    <p>FAR = BCR × этажность. Плотная: FAR ≥ 1,2 или BCR ≥ 0,30; городская: FAR ≥ 0,5 и этажность ≥ 4; пригородная: BCR ≥ 0,03. Остальное — открытая местность. Приоритет — у более плотного класса.</p><a href="#/city">Открыть карту города ↗</a></section>;
}

function Traffic({ role, data }) {
  const [volume, setVolume] = useState('25'), [busy, setBusy] = useState('8'), [dlShare, setDlShare] = useState('90'), [population, setPopulation] = useState('100000'), [share, setShare] = useState('25'), [util, setUtil] = useState('70');
  const row = data?.[`${role}_capacity`]?.rows[0];
  const [dlCap, setDlCap] = useState(''), [ulCap, setUlCap] = useState('');
  useEffect(() => { if (row) { setDlCap(row.sectorDL_Mbps); setUlCap(row.sectorUL_Mbps); } }, [role, row]);
  const ok = valid(volume, 0, 10000) && valid(busy, 0, 100) && valid(dlShare, 0, 100) && valid(population, 0, 100000000) && valid(share, 0, 100) && valid(util, 0.01, 100) && valid(dlCap, 0.001, 100000) && valid(ulCap, 0.001, 100000);
  const per = Number(volume) * 8e9 * (Number(busy) / 100) / (30 * 3600) / 1e6;
  const n = Number(population) * Number(share) / 100, d = per * Number(dlShare) / 100, u = per * (1 - Number(dlShare) / 100);
  const nd = Math.ceil(n * d / (Number(util) / 100 * 3 * Number(dlCap))), nu = Math.ceil(n * u / (Number(util) / 100 * 3 * Number(ulCap)));
  return <section className="lab-panel"><p className="lab-kicker">Формулы (14) и (15)</p><h3>От месячного трафика к числу площадок</h3><p>Учебный сценарий: один абонент данных на жителя оператора. Параметры можно менять; это не новая оценка рынка и не пересчёт географической модели.</p><div className="lab-fields">
    <Field label="V · объём на абонента, ГБ/мес." value={volume} set={setVolume} min={0} max={10000} step={0.1}/><Field label="kЧНН · доля суток в ЧНН, %" value={busy} set={setBusy} min={0} max={100} step={0.1}/><Field label="kDL · доля DL, %" value={dlShare} set={setDlShare} min={0} max={100} step={0.1}/><Field label="Население территории, чел." value={population} set={setPopulation} min={0} max={100000000}/><Field label="Доля оператора, %" value={share} set={setShare} min={0} max={100} step={0.1}/><Field label="u · допустимая загрузка, %" value={util} set={setUtil} min={0.01} max={100} step={0.1}/><Field label="Ёмкость сектора DL, Мбит/с" value={dlCap} set={setDlCap} min={0.001} max={100000} step={0.1}/><Field label="Ёмкость сектора UL, Мбит/с" value={ulCap} set={setUlCap} min={0.001} max={100000} step={0.1}/></div>
    {ok ? <><p className="lab-answer">DL {nice(d, 6)} / UL {nice(u, 6)} <small>Мбит/с на абонента</small></p><p className="lab-answer">{Math.max(nd, nu)} площадок <small>по ёмкости · DL {nd}, UL {nu}</small></p><p>Для {nice(n)} абонентов: DL {nice(n * d)} и UL {nice(n * u)} Мбит/с в ЧНН.</p></> : <p role="alert">Проверьте диапазоны входных данных и положительную ёмкость.</p>}
    <p>rDL = V × 8 × 10⁹ × kЧНН × kDL / (30 × 3600); для UL используется 1 − kDL. N = ⌈P × доля оператора × r / (u × 3Cсектора)⌉. Берём худшее направление; покрытие проверяется отдельно. kЧНН уже доля суток: повторно на 24 не делим. u не равен загрузке соседей η.</p></section>;
}

function Preparation({ data }) {
  const [testIndex, setTestIndex] = useState(0), [checks, setChecks] = useState(null);
  async function runChecks() {
    try { const mod = await import('../rf/engine.js'); setChecks({ value: await mod.runReferenceChecks() }); }
    catch (e) { setChecks({ error: `Проверка браузера недоступна: ${e.message}` }); }
  }
  return <><section className="lab-panel"><p className="lab-kicker">До расчёта</p><h3>Подготовьте среду</h3><ol><li>Распакуйте комплект, сохраняя дерево каталогов и оригиналы <code>test_example.m</code>, <code>ref_example.json</code>, <code>lte_tbs.csv</code>.</li><li>В MATLAB R2024a проверьте <code>pwd; ver; which nrPathLoss -all; which lteTBS -all; which siteviewer</code>. Для полного опыта нужны 5G, LTE, Communications, Antenna и Phased Array System Toolbox.</li><li>Запустите <code>test_example</code>; для карт проверьте WebGL. Отсутствие Toolbox не является ошибкой формулы.</li></ol><a href="#/report">Методика и отчёт ↗</a></section>
  <section className="lab-panel"><p className="lab-kicker">Журнал исходного запуска</p><h3>23 контрольных примера MATLAB</h3><p>Записанные результаты из <code>results/test_example.txt</code>, а не проверка этого браузера.</p>{data && <><label className="lab-field">Контрольный пример<select value={testIndex} onChange={e => setTestIndex(Number(e.target.value))}>{data.tests.rows.map((x, i) => <option key={i} value={i}>{i + 1}. {x.split(':')[0].replace('OK  ', '')}</option>)}</select></label><p className="lab-test">{data.tests.rows[testIndex]}</p></>}
  <button type="button" className="lab-button" onClick={runChecks}>Запустить доступные проверки в браузере</button><p>Проверяется только реализованное подмножество формул; это не запуск MATLAB и не проверка Toolbox.</p>{checks?.error && <p role="alert">{checks.error}</p>}{checks?.value && <div aria-live="polite"><p><strong>Пройдено: {checks.value.passed}; не совпало: {checks.value.failed}; только MATLAB: {checks.value.skipped}.</strong></p><details><summary>Посмотреть проверенные формулы и отклонения</summary><ul className="lab-check-list">{checks.value.cases.map(c => <li key={c.name}><strong>{c.status === 'pass' ? 'Совпало' : c.status === 'fail' ? 'Не совпало' : 'Только MATLAB'}</strong> · <code>{c.name}</code>{c.maxError !== null && <> · максимальное отклонение {nice(c.maxError, 6)} при допуске {nice(c.tolerance, 6)}</>}</li>)}</ul></details></div>}</section><Frame role="C"/><Morphology/></>;
}

function Market({ data, role }) {
  const [index, setIndex] = useState(0), locations = data?.market_locations?.rows || [], l = locations[index];
  const overlay = data?.market_overlay?.rows.find(x => x.operator === l?.operator && x.layer === role);
  return <><section className="lab-panel"><p className="lab-kicker">Измерения, не модель</p><h3>Мобильный интернет в Ростове</h3><p>Speedtest by Ookla, IV квартал 2025 года: 307 тайлов, пересекающих город, и 779 тестов. Средние значения взвешены по числу тестов в тайле; выборка пользователей не представляет всех жителей.</p><div className="lab-values"><div><dt>Загрузка DL</dt><dd>57,10 Мбит/с</dd></div><div><dt>Отдача UL</dt><dd>12,45 Мбит/с</dd></div><div><dt>Задержка</dt><dd>111,07 мс</dd></div></div><p><a href="https://ookla-open-data.s3.us-west-2.amazonaws.com/parquet/performance/type=mobile/year=2025/quarter=4/2025-10-01_performance_mobile_tiles.parquet">Исходные данные Ookla ↗</a> CC BY-NC-SA 4.0 · доступ 19.11.2026.</p></section>
  {l && <section className="lab-snapshot"><p className="lab-kicker">Четыре сообщения, три уникальных места</p><h3>Сопоставление с проектом</h3><label className="lab-field">Сообщение оператора<select value={index} onChange={e => setIndex(Number(e.target.value))}>{locations.map((x, i) => <option value={i} key={x.operator}>{x.operator} · {x.landmark}</option>)}</select></label><p><strong>{l.operator}</strong> · {l.publication_date} {l.date_precision.startsWith('month') ? '(точность до месяца)' : ''}<br/>{l.technology_quote}</p><p>Место оказания услуги: {l.landmark}, {nice(l.lat, 6)}° с. ш., {nice(l.lon, 6)}° в. д. <a href={l.url} target="_blank" rel="noreferrer">Открыть сообщение ↗</a></p>{overlay && <p className="lab-answer">{nice(overlay.distance_WGS84_geodesic_m, 1)} м <small>до ближайшей проектной площадки {role} №{overlay.project_site_id}</small></p>}<p>Точка объекта из OSM — не координата антенны. Расстояние до синтетической площадки не доказывает совпадение БС или наличие покрытия. МТС 2100 МГц не доказывает n78; LTE-2600 МегаФона не определяет B7 или B38. МегаФон и билайн указывают один и тот же ЖК «Вересаево».</p><p className="lab-source">Источники: results/market/locations/service_landmarks.csv и project_overlay.csv · © OpenStreetMap contributors.</p></section>}</>;
}

const sayings = [
  { A:'Сначала отделяю исходный журнал MATLAB от повторной проверки в браузере.', B:'Наличие Toolbox проверяю отдельно от корректности формул.', C:'Численное совпадение подмножества не заменяет полный нативный запуск.' },
  { A:'Мой слой B20 использует FDD и полосу 10 МГц.', B:'Мой слой B3 использует FDD и полосу 20 МГц.', C:'Мой слой n78 использует DDDSU с форматом S=32.' },
  { A:'Сопоставляю ограничения DL и UL для B20.', B:'Сопоставляю ограничения DL и UL для B3.', C:'Для n78 учитываю асимметрию TDD и ограничение UL.' },
  { A:'Класс местности определяю по BCR и FAR, а не только по названию района.', B:'Класс местности определяю по BCR и FAR, а не только по названию района.', C:'Класс местности определяю по BCR и FAR, а не только по названию района.' },
  { A:'Радиус B20 определяется худшим направлением.', B:'Радиус B3 определяется худшим направлением.', C:'Для n78 отдельно проверяю ограничение UL.' },
  { A:'Результаты Монте-Карло зависят от загрузки и помех.', B:'Результаты Монте-Карло зависят от загрузки и помех.', C:'Результаты Монте-Карло зависят от загрузки и помех.' },
  { A:'Для B20 сравниваю спрос с ёмкостью DL и UL отдельно.', B:'Для B3 сравниваю спрос с ёмкостью DL и UL отдельно.', C:'Высокая ёмкость DL n78 не устраняет ограничение UL.' },
  { A:'Снимок карты и численная сетка — не одно измерение.', B:'Снимок карты и численная сетка — не одно измерение.', C:'Снимок карты и численная сетка — не одно измерение.' },
  { A:'План с несколькими слоями не равен сумме трёх альтернативных сетей.', B:'262 и 396 — агрегированная оценка; проверенный по центроидам план требует 525 и 563 площадки.', C:'В многослойной сети UL необходимо проверять отдельно.' },
  { A:'A5 сравнивает высоту и наклон при зафиксированных остальных настройках.', B:'B11 показывает рост потребности за пять лет, а не линейный прогноз числа площадок.', C:'C4 показывает компромисс между DL и UL при изменении TDD.' }
];
export default function Lab({ section = '0', role = 'A', setRole }) {
  const [data, setData] = useState(null), [error, setError] = useState(false);
  useEffect(() => { let active = true; fetch(`${import.meta.env.BASE_URL}data/lab/data.json`).then(r => { if (!r.ok) throw Error(); return r.json(); }).then(d => { if (active) setData(d); }).catch(() => { if (active) setError(true); }); return () => { active = false; }; }, []);
  const key = String(section), r = ['A', 'B', 'C'].includes(role) ? role : 'A';
  const title = key === 'market' ? 'Рынок и источники' : titles[Number(key)] || titles[0];
  const individualChapter = { A: 's05', B: 's06', C: 's07' }[r];
  const reportChapter = ({ '0': 's01', '1': individualChapter, '2': individualChapter, '3': 's03', '4': individualChapter, '5': individualChapter, '6': 's09', '7': individualChapter, '8': 's10', '9': 's12', market: 's16' })[key] || 's01';
  return <main className="lab" aria-label={title}><nav className="lab-nav" aria-label="Разделы лабораторной работы">{short.map((label, i) => <a key={i} href={`#/lab/${i}`} aria-current={key === String(i) ? 'page' : undefined}><span>{i}</span>{label}</a>)}<a href="#/lab/market" aria-current={key === 'market' ? 'page' : undefined}>Рынок</a></nav><header className="lab-hero"><div><p className="lab-kicker">{key === 'market' ? 'Источники и наблюдения' : `Лабораторная работа · часть ${key}`}</p><h1>{title}<span>.</span></h1><p>Ростов-на-Дону · радиопланирование</p></div><label className="lab-role">Вариант <select value={r} onChange={e => setRole?.(e.target.value)}><option>A</option><option>B</option><option>C</option></select></label></header>
    {error && <p role="alert">Не удалось загрузить результаты. Проверьте наличие data/lab/data.json.</p>}
    {key === '0' && <Preparation data={data}/>}
    {key === '1' && <><Saved data={data} name={`${r}_passport`} label={`Паспорт варианта ${r}`} schema="passport"/><Frame role={r}/></>}
    {['2','4','5'].includes(key) && <Suspense fallback={<p>Загружаем расчёт…</p>}><RfBench section={key} role={r}/></Suspense>}
    {key === '3' && <><Morphology/><Suspense fallback={<p>Загружаем материалы…</p>}><LabEvidence mode="cell"/></Suspense></>}
    {key === '6' && <><Saved data={data} name={`${r}_capacity`} label={`Ёмкость сектора · вариант ${r}`} schema="capacity"/><Traffic role={r} data={data}/></>}
    {key === '7' && <section className="lab-panel"><h3>Сравните карты</h3><p>В атласе выберите роль и модель close-in или ITM. Снимок Site Viewer, численная сетка и Radio Mobile имеют разные условия и не являются одним измерением. Калибровку ЭИИМ не прибавляют повторно к физическому бюджету.</p><a href={`#/atlas/${r}`}>Открыть атлас ↗</a><a href="#/research">Сравнить исследования ↗</a></section>}
    {key === '8' && <><Forecast data={data}/><Traffic role={r} data={data}/><a href="#/city">Открыть многослойный план города ↗</a></>}
    {key === '9' && <><Saved data={data} name="arena" schema="arena" label="Стадион: сценарии сети" optionLabel={x => x.Scenario === 'Distributed_LTE' ? 'Распределённая LTE' : 'Микросекторы n78'}/><a href="#/arena">Открыть арену ↗</a><a href="#/report/s12">Арена в отчёте ↗</a><Saved data={data} name="a5" schema="a5" label="A5 · высота и наклон" optionLabel={x => `${x.Height_m} м · механический ${x.Mechanical_deg}° · электрический ${x.Electrical_deg}°`}/><a href="#/report/s13">A5 в отчёте ↗</a><Forecast data={data}/><a href="#/report/s14">B11 в отчёте ↗</a><Saved data={data} name="c4" schema="c4" label="C4 · сценарии TDD" optionLabel={x => `${x.Pattern} · формат ${x.SpecialFormat}`}/><a href="#/report/s15">C4 в отчёте ↗</a><a href="#/research">Открыть исследования ↗</a></>}
    {key === 'market' && <><Suspense fallback={<p>Загружаем карту измерений…</p>}><LabEvidence mode="market"/></Suspense><Market data={data} role={r}/></>}
    <aside className="lab-explain"><strong>Как сказать</strong><p>{key === 'market' ? 'Историческое место услуги не является координатой реальной базовой станции.' : sayings[Number(key)]?.[r]} <a href={`#/report/${reportChapter}`}>Открыть соответствующую главу отчёта ↗</a></p></aside>
  </main>;
}

function Forecast({ data }) {
  const [year, setYear] = useState('0');
  const row = data?.b11?.rows.find(x => x.year === year);
  return <section className="lab-snapshot"><p className="lab-kicker">B11 · опубликованный сценарий</p><h3>Рост трафика за пять лет</h3><div className="lab-choice" role="group" aria-label="Год прогноза"><button type="button" aria-pressed={year === '0'} onClick={() => setYear('0')}>Сейчас</button><button type="button" aria-pressed={year === '5'} onClick={() => setYear('5')}>Через 5 лет</button></div>{row && <dl className="lab-values"><div><dt>Множитель трафика</dt><dd>{nice(row.traffic_multiplier)}×</dd></div><div><dt>Площадки в агрегированной модели</dt><dd>{nice(row.required_unique_sites)}</dd></div><div><dt>Множитель спектра при фиксированной сети</dt><dd>{nice(row.fixed_now_uniform_spectrum_multiplier)}×</dd></div></dl>}<p>Агрегированная оценка ёмкости даёт 262 → 396 площадок при удвоении спроса, но объединяет ресурс без проверки географической достижимости. Уточнённый план с проверкой достижимости центроидов ячеек требует 525 → 563 физических площадки и удовлетворяет спросу в проверенных центроидах. Это проверка реализуемости в принятой модели, а не гарантия покрытия каждой точки.</p><p>Альтернатива фиксированной агрегированной сети — равномерно увеличить спектр приблизительно в 2 раза. Это сценарий, не обещание развития сети.</p><p className="lab-source">Источники: results/plan/question_B11.csv и refined_summary.csv.</p></section>;
}
