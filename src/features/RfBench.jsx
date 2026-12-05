import React, { useEffect, useMemo, useState } from 'react';
import { budget, bestUL, range, getRole } from '../rf/engine.js';
import './RfBench.css';

const names = ['Плотная', 'Городская', 'Пригородная', 'Открытая'];
const classKeys = ['dense', 'urban', 'suburban', 'rural'];
const reasons = { 'spectral-efficiency-cap': 'требуемая спектральная эффективность превышает допустимую', 'unbounded-interference-margin': 'при η = 1 запас на помехи не имеет конечного значения', 'no-frame-resources': 'для направления нет ресурсов кадра', 'invalid-budget': 'бюджет не определён', 'range-below-bracket': 'радиус ниже 10 м', 'range-above-bracket': 'радиус выше 10 км', 'invalid-mapl': 'допустимые потери не определены', 'invalid-path-loss': 'модель потерь не определена', 'invalid-input': 'некорректные входные данные' };
const reasonText = r => reasons[r] || r || 'нет допустимого решения';
const fmt = (v, n = 2) => Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v).toLocaleString('ru-RU', { maximumFractionDigits: n }) : '—';
const valid = (v, min, max) => v !== '' && Number.isFinite(Number(v)) && +v >= min && +v <= max;
const colors = ['#166d72', '#d06539', '#86619b', '#a28b45'];

function Field({ label, value, set, min, max, step = 'any' }) {
  return <label className="rf-field">{label}<input type="number" value={value} min={min} max={max} step={step} onChange={e => set(e.target.value)} aria-invalid={!valid(value, min, max)} /><small>{min}–{max}</small></label>;
}
function Plot({ series, xLabel, yLabel, threshold, bandTop, chosen }) {
  const [focus, setFocus] = useState(null);
  const pts = series.flatMap(s => s.points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
  if (!pts.length) return <p>Нет допустимых точек для графика.</p>;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const extraY = [threshold, bandTop].filter(Number.isFinite);
  const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys, ...extraY), ymax = Math.max(...ys, ...extraY);
  const X = x => 57 + (x - xmin) / (xmax - xmin || 1) * 500;
  const Y = y => 208 - (y - ymin) / (ymax - ymin || 1) * 165;
  return <div className="rf-plot"><div className="rf-legend">{series.map((s, i) => <span key={s.name}><i style={{ background: colors[i % colors.length] }}/>{s.name}</span>)}{Number.isFinite(threshold) && <span><i className="rf-dash"/>Порог</span>}</div>
    <svg viewBox="0 0 590 255" role="img" aria-label={`${yLabel} по ${xLabel}`}>
      {[0, 0.5, 1].map(t => <g key={t}><line x1="57" x2="557" y1={208 - 165*t} y2={208 - 165*t} stroke="#d7e1dc"/><text x="49" y={212 - 165*t} textAnchor="end">{fmt(ymin + (ymax-ymin)*t, 1)}</text><text x={57+500*t} y="226" textAnchor="middle">{fmt(xmin+(xmax-xmin)*t, 1)}</text></g>)}
      {Number.isFinite(threshold) && Number.isFinite(bandTop) && <rect x="57" y={Y(bandTop)} width="500" height={Math.max(0, Y(threshold)-Y(bandTop))} fill="#d9eae0"/>}
      {Number.isFinite(threshold) && <line x1="57" x2="557" y1={Y(threshold)} y2={Y(threshold)} stroke="#333" strokeDasharray="5 4"/>}
      {series.map((s, i) => {
        const p = s.points.filter(v => Number.isFinite(v.x) && Number.isFinite(v.y));
        const stride = Math.max(1, Math.ceil(p.length / 80));
        return <g key={s.name}><polyline fill="none" stroke={colors[i % colors.length]} strokeWidth="2" points={p.map(v => `${X(v.x)},${Y(v.y)}`).join(' ')}/>{p.filter((v, j) => j % stride === 0 || v.x === chosen || j === p.length - 1).map((v, j) => <circle key={j} cx={X(v.x)} cy={Y(v.y)} r={v.x === chosen ? 5 : 3} fill={v.x === chosen ? 'white' : colors[i % colors.length]} stroke={colors[i % colors.length]} strokeWidth="2" tabIndex="0" onFocus={() => setFocus(`${s.name}: ${fmt(v.x, 3)} ${xLabel}, ${fmt(v.y, 3)} ${yLabel}`)} onMouseEnter={() => setFocus(`${s.name}: ${fmt(v.x, 3)} ${xLabel}, ${fmt(v.y, 3)} ${yLabel}`)}><title>{s.name}: {fmt(v.x, 3)} / {fmt(v.y, 3)}</title></circle>)}</g>;
      })}
      <text x="307" y="249" textAnchor="middle">{xLabel}</text><text x="13" y="120" textAnchor="middle" transform="rotate(-90 13 120)">{yLabel}</text>
    </svg><p className="rf-readout" aria-live="polite">{focus || 'Наведите на точку или выделите её клавиатурой.'}</p>
  </div>;
}
function Metric({ label, value, unit }) { return <div className="rf-metric"><span>{label}</span><strong>{fmt(value)} <small>{unit}</small></strong></div>; }

function BudgetBench({ role, data }) {
  const passport = getRole(role);
  const [link, setLink] = useState('UL'), [rate, setRate] = useState(() => String(passport.rUL)), [rb, setRb] = useState(() => String(bestUL(role, passport.rUL).bestRB)), [eta, setEta] = useState('0.5'), [tol, setTol] = useState('0.5'), [auto, setAuto] = useState(true), [metric, setMetric] = useState('percent'), [caseFilter, setCaseFilter] = useState('all');
  const reset = (direction = link) => { setLink(direction); setRate(String(direction === 'UL' ? passport.rUL : passport.rDL)); setRb(String(direction === 'UL' ? bestUL(role, passport.rUL).bestRB : passport.nRB)); setEta('0.5'); setTol('0.5'); setAuto(direction === 'UL'); };
  const ok = valid(rate, .001, 1000) && valid(rb, 1, passport.nRB) && Number.isInteger(+rb) && valid(eta, 0, 1) && valid(tol, 0, 30);
  let opt, result, error;
  if (ok) try { opt = bestUL(role, +rate, +eta, +tol); if (!(auto && link === 'UL' && !opt.bestRB)) result = budget(role, link, +rate, auto && link === 'UL' ? opt.bestRB : +rb, +eta); } catch (e) { error = e.message; }
  const points = opt?.points || [], good = points.filter(p => p.feasible && Number.isFinite(p.hw)), max = good.length ? Math.max(...good.map(p => p.hw)) : NaN;
  const curves = Object.entries(data?.official || {}).filter(([k]) => k.startsWith(role + '_') && (caseFilter === 'all' || k.includes(`_${caseFilter}`))).map(([name, v]) => ({ name: name.replace(role + '_', ''), points: v.rows.map(r => ({ x: r.SNRdB, y: metric === 'percent' ? r.ThroughputPercent : r.Goodputbps / 1e6 })) }));
  return <><div className="rf-panel"><div className="rf-heading"><div><span className="rf-eyebrow">01 / РАСЧЁТ В БРАУЗЕРЕ</span><h2>Бюджет линии</h2></div><span className="rf-chip">Вариант {role}</span></div>
    <p>Меняйте условия и наблюдайте, как число ресурсных блоков влияет на восходящую линию.</p><div className="rf-fields">
      <label className="rf-field">Направление<select value={link} onChange={e => reset(e.target.value)}><option>DL</option><option>UL</option></select></label>
      <Field label="Скорость, Мбит/с" value={rate} set={setRate} min={.001} max={1000}/><Field label="Загрузка η" value={eta} set={setEta} min={0} max={1} step=".05"/><Field label="Допуск от максимума, дБ" value={tol} set={setTol} min={0} max={30} step=".1"/>
      <Field label="Ресурсные блоки вручную, RB" value={rb} set={setRb} min={1} max={passport.nRB} step="1"/>
    </div><label className="rf-check"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)}/> Автоматический выбор RB для UL</label>
    <button type="button" className="rf-reset" onClick={() => reset()}>Вернуть паспорт</button><p className="rf-note">При смене направления или варианта загружаются соответствующие паспортные скорости и ресурсы. Автоматический выбор UL использует рассчитанное число RB, а не значение ручного поля.</p>
    {!ok && <p role="alert">Проверьте диапазоны: RB — целое число, скорость должна быть положительной.</p>}{error && <p role="alert">{error}</p>}
    {result && <><div className="rf-metrics"><Metric label="Аппаратный бюджет" value={result.hw} unit="дБ"/><Metric label="Требуемый SINR" value={result.sinr} unit="дБ"/><Metric label="Шум" value={result.noise} unit="дБм"/><Metric label="Чувствительность" value={result.sens} unit="дБм"/><Metric label="EIRP" value={result.eirp} unit="дБм"/><Metric label="Фактически выделено" value={result.nRB} unit="RB"/><Metric label="Полоса выделенных RB" value={result.bandwidthHz / 1e6} unit="МГц"/></div>{result.feasible ? <p>Выделение допустимо: {result.nRB} RB, {fmt(result.bandwidthHz / 1e6, 3)} МГц.</p> : <p role="alert">Выделение недопустимо: {reasonText(result.reason)}.</p>}</>}
    <h3>Поиск оптимума UL</h3><p>Для введённой скорости, даже когда выбран DL, показан отдельный поиск для UL. Первое допустимое число RB находится в пределах допуска от максимального бюджета. Пунктир — максимум минус допуск; кольцо — выбранная точка.</p>
    <Plot series={[{ name: 'Бюджет UL', points: good.map(p => ({ x: p.rb, y: p.hw })) }]} xLabel="RB" yLabel="Бюджет, дБ" threshold={Number.isFinite(max) ? max - +tol : undefined} bandTop={max} chosen={opt?.bestRB}/>{opt && (opt.bestRB ? <p>Первое допустимое выделение в полосе допуска: {opt.bestRB} RB; запас от максимума {fmt(opt.maxHW - opt.hw, 3)} дБ.</p> : <p role="alert">Допустимый вариант не найден: {reasonText(opt.reason)}.</p>)}
    <h3>Требуемый SINR UL</h3><p>Отдельная шкала в дБ; показаны допустимые по спектральной эффективности точки.</p><Plot series={[{name: 'SINR UL', points: good.map(p => ({x: p.rb, y: p.sinr}))}]} xLabel="RB" yLabel="SINR, дБ" chosen={opt?.bestRB}/>
  </div><div className="rf-panel"><span className="rf-eyebrow">02 / СОХРАНЁННЫЙ ЭКСПЕРИМЕНТ</span><h2>Практический CSI + HARQ</h2><p>Семь завершённых опытов для трёх вариантов. Линии соединяют измеренные узлы; это не пересчёт введённой скорости.</p>
    <div className="rf-fields"><label className="rf-field">Показатель<select value={metric} onChange={e => setMetric(e.target.value)}><option value="percent">Доля пропускной способности, %</option><option value="goodput">Полезная скорость, Мбит/с</option></select></label><label className="rf-field">Направление опыта<select value={caseFilter} onChange={e => setCaseFilter(e.target.value)}><option value="all">Все направления</option><option value="DL">DL</option><option value="UL">UL</option></select></label></div>
    <Plot series={curves} xLabel="SNR, дБ" yLabel={metric === 'percent' ? 'Доля, %' : 'Goodput, Мбит/с'} threshold={metric === 'percent' ? 90 : undefined}/>
    <p className="rf-note">Порог 90%: первый измеренный узел на линии или выше пунктира. Источник: results/channel/official/*/curve.csv.</p>
    <div className="rf-table-wrap"><table><thead><tr><th>Опыт</th><th>MCS</th><th>Цель, Мбит/с</th><th>Первый узел ≥ 90%, дБ</th></tr></thead><tbody>{(data?.screening || []).filter(r => r.Case.startsWith(role + '_') && (caseFilter === 'all' || r.Case.includes(`_${caseFilter}`))).map(r => <tr key={r.Case}><th>{r.Case}</th><td>{r.OfficialMCS}</td><td>{fmt(+r.RequiredRatebps / 1e6)}</td><td>{fmt(r.OfficialThreshold90dB)}</td></tr>)}</tbody></table></div>
    {data?.comparison?.[role] && <><h3>Три разных подхода</h3><div className="rf-table-wrap"><table><thead><tr><th>Направление</th><th>Ближайшая MCS</th><th>С учётом goodput</th><th>CSI + HARQ</th><th>Цель</th></tr></thead><tbody>{Object.entries(data.comparison[role]).map(([k, v]) => <tr key={k}><th>{k}</th>{['canonical', 'goodput_aware', 'official'].map(key => <td key={key}>{fmt(v[key].goodput_bps / 1e6, 4)} Мбит/с<br/><small>{fmt(v[key].snr_db)} дБ</small></td>)}<td>{fmt(v.target_bps / 1e6)} Мбит/с</td></tr>)}</tbody></table></div><p className="rf-note">Первые два опыта — идеальный CSI без HARQ; при совпадении MCS это одна и та же выборка. Практический CSI + HARQ — отдельный опыт.</p></>}
  </div></>;
}

function CoverageBench({ role, data }) {
  const passport = getRole(role);
  const [pEdge, setPEdge] = useState('0.9'), [pHL, setPHL] = useState('0.3'), [customPHL, setCustomPHL] = useState(false), [eta, setEta] = useState('0.5'), [cls, setCls] = useState('1'), [rDL, setRDL] = useState(() => String(passport.rDL)), [rUL, setRUL] = useState(() => String(passport.rUL));
  const reset = () => { setPEdge('0.9'); setPHL('0.3'); setCustomPHL(false); setEta('0.5'); setRDL(String(passport.rDL)); setRUL(String(passport.rUL)); };
  const ok = valid(pEdge, .5, .999) && (!customPHL || valid(pHL, 0, 1)) && valid(eta, 0, 1) && valid(rDL, .001, 1000) && valid(rUL, .001, 1000);
  let result, err;
  if (ok) try { result = classKeys.map(c => range(role, c, { pEdge: +pEdge, eta: +eta, rDL: +rDL, rUL: +rUL, ...(customPHL && { pHL: +pHL }) })); } catch (e) { err = e.message; }
  const baseline = classKeys.map(c => range(role, c));
  const axes = data?.layer?.[role]?.['4']?.axes || [];
  const selected = axes.find(a => a.title === (+cls <= 2 ? 'UMa' : 'RMa')) || axes[0];
  const curves = (selected?.lines || []).map((l, i) => ({ name: i === 0 ? 'Собственная модель' : 'nrPathLoss', points: l.x.map((x, j) => ({ x, y: l.y[j] })) }));
  return <><div className="rf-panel"><span className="rf-eyebrow">03 / МОДЕЛЬ ПОКРЫТИЯ</span><h2>От бюджета к радиусу</h2><p>Радиус ограничен худшим из направлений DL и UL. Сравните четыре типа местности при одинаковых условиях.</p>
    <div className="rf-fields"><Field label="Вероятность на границе pEdge" value={pEdge} set={setPEdge} min={.5} max={.999}/>{customPHL && <Field label="Общая доля высоких потерь pHL" value={pHL} set={setPHL} min={0} max={1}/>}<Field label="Загрузка η" value={eta} set={setEta} min={0} max={1}/><Field label="Скорость DL, Мбит/с" value={rDL} set={setRDL} min={.001} max={1000}/><Field label="Скорость UL, Мбит/с" value={rUL} set={setRUL} min={.001} max={1000}/><label className="rf-field">Местность для модели<select value={cls} onChange={e => setCls(e.target.value)}>{names.map((n,i) => <option value={i+1} key={n}>{i+1} · {n}</option>)}</select></label></div>
    <label className="rf-check"><input type="checkbox" checked={customPHL} onChange={e => setCustomPHL(e.target.checked)}/> Задать общую pHL для эксперимента</label><p className="rf-note">По умолчанию pHL зависит от класса: 0,3 / 0,1 / 0 / 0. При включении эксперимента одно значение применяется ко всем четырём классам.</p><button type="button" className="rf-reset" onClick={reset}>Вернуть паспорт</button>
    {!ok && <p role="alert">Проверьте диапазоны вероятностей и нагрузки.</p>}{err && <p role="alert">{err}</p>}
    {result && <div className="rf-table-wrap"><table><thead><tr><th>Местность</th><th>pHL</th><th>MAPL DL / UL, дБ</th><th>Радиус DL / UL, м</th><th>R, м</th><th>Паспортный R, м</th><th>ISD, м</th><th>Запас DL / UL, дБ</th><th>Ограничение</th></tr></thead><tbody>{result.map((r,i) => <tr key={i}><th>{names[i]}</th><td>{fmt(r.pHL)}</td><td>{fmt(r.maplDL)} / {fmt(r.maplUL)}</td><td>{fmt(r.rDL)} / {fmt(r.rUL)}</td><td>{fmt(r.r)}</td><td>{fmt(baseline[i].r)}</td><td>{fmt(r.isd)}</td><td>{fmt(r.marginDL)} / {fmt(r.marginUL)}</td><td>{r.feasible ? r.limitingLink : reasonText(r.reason)}</td></tr>)}</tbody></table></div>}
    <p className="rf-note">Паспортный R — расчёт этой же модели при паспортных скоростях, η = 0,5 и классовых pHL; текущий R пересчитывается при изменении полей.</p>
    <p className="rf-note">MAPL — допустимые потери на трассе, дБ; R — ограничивающий радиус, м; ISD — расстояние между площадками, м. pEdge и pHL — доли от 0 до 1.</p></div>
    <div className="rf-panel"><span className="rf-eyebrow">04 / ПРОВЕРКА МОДЕЛИ</span><h2>Потери с расстоянием</h2><p>Сохранённые линии собственного расчёта и nrPathLoss, NLOS · {selected?.title}. Совпадающие линии могут перекрывать друг друга.</p><Plot series={curves} xLabel="Расстояние, м" yLabel="Потери, дБ"/><p className="rf-note">Модель калибрована до 5 км; за этой границей результат — экстраполяция.</p>
    <h3>UMa и COST-Hata</h3><Plot series={['UMa_dB','Hata_COST_dB'].map((key,i) => ({name: i ? 'COST-Hata' : 'UMa', points:(data?.hata?.[role] || []).map(r => ({x:+r.distance_m,y:+r[key]}))}))} xLabel="Расстояние, м" yLabel="Потери, дБ"/><p className="rf-note">Сохранённые узлы из results/layers/{role}/hata_comparison.csv. {data?.hata?.[role]?.some(r => +r.invalidFrequencyExtrapolation) ? 'Частота вне области применимости COST-Hata: показана экстраполяция.' : 'Область применимости зависит также от высот антенн и расстояния.'}</p></div></>;
}

function InterferenceBench({ role, data }) {
  const [kind, setKind] = useState('SINR (dB)'), [system, setSystem] = useState('FDD 10+10 MHz'), [cls, setCls] = useState('urban');
  const axis = data?.layer?.[role]?.['5']?.axes.find(a => a.xlabel === kind);
  const curves = useMemo(() => (axis?.lines || []).map(l => ({ name: l.color[0] < .1 ? 'Загрузка η = 0,5' : 'Загрузка η = 1', points: l.x.map((x, i) => ({ x, y: l.y[i] })) })), [axis]);
  const coverage = data?.duplex?.coverage || [], comparison = data?.duplex?.comparison || [];
  const row = coverage.find(r => r.system === system && r.class === cls);
  return <><div className="rf-panel"><span className="rf-eyebrow">05 / МОНТЕ-КАРЛО</span><h2>Распределение в соте</h2><p>Эмпирические распределения из сохранённых объектов MATLAB, а не аппроксимация. Две линии показывают разные нагрузки соседних сот.</p><label className="rf-field rf-short">Показатель<select value={kind} onChange={e => setKind(e.target.value)}><option value="SINR (dB)">SINR, дБ</option><option value="SE (bit/s/Hz)">Спектральная эффективность</option></select></label><Plot series={curves} xLabel={kind === 'SINR (dB)' ? 'SINR, дБ' : 'SE, бит/с/Гц'} yLabel="Доля абонентов"/><p className="rf-note">Источник: results/rev4/layer_charts/source_{role}_graph5.json · исходные массивы graph5.fig.</p></div>
    {role === 'B' && <div className="rf-panel"><span className="rf-eyebrow">06 / РАВНЫЙ СПЕКТР</span><h2>B7 и B38: сравнение дуплекса</h2><p>Общий спектр 20 МГц: FDD 10+10 МГц и два шаблона TDD по 20 МГц. Это сохранённый расчёт, не новая симуляция.</p><div className="rf-fields"><label className="rf-field">Система<select value={system} onChange={e => setSystem(e.target.value)}>{comparison.map(r => <option key={r.system}>{r.system}</option>)}</select></label><label className="rf-field">Местность<select value={cls} onChange={e => setCls(e.target.value)}>{['dense','urban','suburban','rural'].map((c,i) => <option value={c} key={c}>{names[i]}</option>)}</select></label></div>
      {row && <div className="rf-metrics"><Metric label="Радиус" value={row.R_m} unit="м"/><Metric label="Площадки в классе" value={row.sites} unit=""/><Metric label="ISD" value={row.ISD_m} unit="м"/></div>}
      <h3>Все системы в выбранной местности</h3><div className="rf-table-wrap"><table><thead><tr><th>Система</th><th>R DL / UL, м</th><th>R, м</th><th>Площадки в классе</th></tr></thead><tbody>{coverage.filter(r => r.class === cls).map(r => <tr key={r.system}><th>{r.system}</th><td>{fmt(r.R_DL_m)} / {fmt(r.R_UL_m)}</td><td>{fmt(r.R_m)}</td><td>{fmt(r.sites)}</td></tr>)}</tbody></table></div>
      <h3>Ёмкость сектора</h3><div className="rf-table-wrap"><table><thead><tr><th>Система</th><th>Площадки всего</th><th>Сектор DL, Мбит/с</th><th>Сектор UL, Мбит/с</th></tr></thead><tbody>{comparison.map(r => <tr key={r.system}><th>{r.system}</th><td>{fmt(r.sites)}</td><td>{fmt(r.sectorDL_Mbps)}</td><td>{fmt(r.sectorUL_Mbps)}</td></tr>)}</tbody></table></div><p className="rf-note">Источник: results/layers/duplex/coverage.csv и comparison.csv. Площадки в классе и общее число площадок — разные показатели.</p></div>}
  </>;
}

export default function RfBench({ section, role = 'A' }) {
  const [data, setData] = useState(null), [error, setError] = useState(false);
  useEffect(() => { fetch(`${import.meta.env.BASE_URL}data/rf/charts.json`).then(r => { if (!r.ok) throw Error(); return r.json(); }).then(setData).catch(() => setError(true)); }, []);
  const activeRole = ['A','B','C'].includes(role) ? role : 'A';
  return <section className="rf-bench" aria-label="Радиолаборатория">{error && <p role="alert">Не удалось загрузить сохранённые данные графиков.</p>}{String(section) === '2' && <BudgetBench key={activeRole} role={activeRole} data={data}/>}
    {String(section) === '4' && <CoverageBench key={activeRole} role={activeRole} data={data}/>}
    {String(section) === '5' && <InterferenceBench role={activeRole} data={data}/>}</section>;
}
