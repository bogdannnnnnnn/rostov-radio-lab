import React, { lazy, Suspense, useEffect, useState } from 'react';
import Reader from './Reader.jsx';

const Atlas = lazy(() => import('./features/Atlas.jsx'));
const CityArena = lazy(() => import('./features/CityArena.jsx'));
const Research = lazy(() => import('./features/Research.jsx'));
const Lab = lazy(() => import('./features/Lab.jsx'));
const Region3D = lazy(() => import('./features/Region3D.jsx'));

const places = [
  {name:'Район A', lon:39.632857, lat:47.245548, note:'LTE-800 · пригородная зона', href:'#/atlas/A', label:'A'},
  {name:'Район B', lon:39.706128, lat:47.290112, note:'LTE-1800 · городская зона', href:'#/atlas/B', label:'B'},
  {name:'Район C', lon:39.705410, lat:47.236126, note:'5G NR-3500 · плотная застройка', href:'#/atlas/C', label:'C'},
  {name:'Ростов Арена', lon:39.737813, lat:47.209426, note:'Сценарий массового мероприятия', href:'#/arena', label:'Арена'},
];
const routes = [
  ['01', 'Атлас покрытия', 'Сравнить варианты сети на карте города.', '#/atlas'],
  ['02', 'Город и арена', 'Изучить два разных сценария нагрузки.', '#/city'],
  ['03', 'Исследование', 'Посмотреть результаты и сравнения.', '#/research'],
  ['04', 'Лабораторная работа', 'Пройти расчёты по разделам.', '#/lab/0'],
];

function Landing() {
  return <main className="landing">
    <section className="hero-heading">
      <div><div className="eyebrow"><span className="status-dot" /> Полевой журнал исследования <span className="eyebrow-sep">/</span> Ростов-на-Дону</div>
        <h1>Радиоплан<br /><em>Ростова-на-Дону.</em></h1>
      </div>
      <div className="hero-summary"><p>LTE и 5G NR: что меняется от диапазона и рельефа. Расчётные сценарии, карты и материалы лабораторной работы.</p><a className="button primary" href="#/region">3D-карта города <span>↗</span></a><small>Рельеф, здания и план сети на пять лет. Площадки проектные, не данные оператора.</small></div>
    </section>
    <section className="map-section" aria-labelledby="map-title">
      <div className="section-top"><div><span className="kicker">Территория исследования</span><h2 id="map-title">Ростов-на-Дону</h2></div><div className="map-index"><span>47°14′ с. ш.</span><span>39°42′ в. д.</span></div></div>
      <div className="map-layout">
        <div className="map-canvas" aria-label="Схема границы Ростова-на-Дону с выбранными точками исследования">
          <div className="map-grid" />
          <svg className="survey-map" viewBox="0 0 800 450" role="group" aria-label="Граница, водотоки и точки расчётных сценариев">
            <image href={`${import.meta.env.BASE_URL}brand/rostov-boundary.svg`} width="800" height="450" />
            <image href={`${import.meta.env.BASE_URL}brand/rostov-water.svg`} width="800" height="450" />
            <text x="290" y="220" className="survey-city">РОСТОВ-НА-ДОНУ</text><text x="470" y="335" className="survey-water">р. Дон</text>
            {places.map(p=><a key={p.label} href={p.href} aria-label={`${p.name}: открыть ${p.note}`} className="survey-pin" transform={`translate(${(p.lon-39.38)/.50*800} ${(47.39-p.lat)/.26*450})`}><circle r="19" className="pin-hit"/><circle r="9" className="pin-disc"/><text x="15" y="-10">{p.label} ↗</text></a>)}
          </svg>
          <span className="north" aria-hidden="true">↑<small>С</small></span>
          <div className="map-scale"><small>Схема · не для навигации</small></div>
        </div>
        <aside className="map-details">
          <div className="detail-top"><span>Точки исследования</span><span className="num">04</span></div>
          <div><h3>Выберите сценарий</h3><p>Три расчётных района и площадка стадиона. Точки ведут к соответствующим картам.</p></div>
          <div className="point-list">{places.map(p=><a href={p.href} key={p.label}><strong>{p.label}</strong><span>{p.note}</span><b>↗</b></a>)}</div>
        </aside>
      </div>
      <div className="map-caption"><span><i /> Граница и водотоки · © OpenStreetMap contributors</span><span>Выберите точку на карте</span></div>
    </section>
    <section className="explore" aria-labelledby="explore-title"><div className="explore-heading"><div><span className="kicker">Содержание журнала</span><h2 id="explore-title">С чего начнём?</h2></div><p>От карты к расчётам — выберите подходящий раздел.</p></div>
      <div className="route-grid">{routes.map(([num,title,description,href])=><a className="route-card" href={href} key={num}><span className="route-num">{num} <span>↗</span></span><div><h3>{title}</h3><p>{description}</p></div></a>)}</div>
    </section>
    <section className="quick-index"><h2>Маршруты работы</h2><div><a href="#/city">Город ↗</a><a href="#/region">3D-карта города ↗</a><a href="#/arena">Ростов Арена ↗</a>{Array.from({length:10},(_,i)=><a key={i} href={`#/lab/${i}`}>Раздел {i} ↗</a>)}<a href="#/lab/market">Рынок ↗</a></div></section>
    <section className="report-band"><div><span className="kicker">Материалы работы</span><h2>Всё исследование —<br />в одном отчёте.</h2><p>Главы, рисунки, таблицы и источники в удобном формате.</p></div><a className="button primary" href="#/report">Читать отчёт <span>↗</span></a></section>
  </main>;
}

class RouteError extends React.Component {
  constructor(props){super(props);this.state={error:false};}
  static getDerivedStateFromError(){return {error:true};}
  componentDidUpdate(prev){if(prev.route!==this.props.route && this.state.error)this.setState({error:false});}
  render(){return this.state.error?<main className="message"><h1>Раздел не загрузился</h1><p>Попробуйте обновить страницу или вернуться к содержанию.</p><a className="button" href="#/">На главную</a></main>:this.props.children;}
}
export default function App() {
  const [hash,setHash]=useState(()=>location.hash || '#/');
  const [role,setRoleState]=useState(()=>{try{return ['A','B','C'].includes(localStorage.getItem('radio-role'))?localStorage.getItem('radio-role'):'B';}catch{return 'B';}});
  const setRole=(value)=>{if(!['A','B','C'].includes(value))return;setRoleState(value);try{localStorage.setItem('radio-role',value);}catch{}};
  useEffect(()=>{const onHash=()=>{setHash(location.hash||'#/');window.scrollTo(0,0);};window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash);},[]);
  const parts=hash.replace(/^#\/?/,'').split('/'); const route=parts[0]; const shared={role,setRole};
  useEffect(()=>{if(route==='atlas' && ['A','B','C'].includes(parts[1]))setRole(parts[1]);},[hash]);
  let page;
  if(route==='atlas')page=<Atlas {...shared}/>;
  else if(route==='region')page=<Region3D {...shared}/>;
  else if(route==='city'||route==='arena')page=<CityArena {...shared} mode={route}/>;
  else if(route==='research')page=<Research {...shared}/>;
  else if(route==='lab' && (/^[0-9]$/.test(parts[1])||parts[1]==='market'))page=<Lab {...shared} section={parts[1]}/>;
  else if(['report','defense','sources'].includes(route))page=<Reader route={route} chapter={parts[1]} />;
  else if(!route)page=<Landing/>;
  else page=<main className="message"><h1>Страница не найдена</h1><a href="#/">Вернуться на главную</a></main>;
  return <><button className="skip" onClick={()=>document.getElementById('main-content')?.focus()}>К содержанию</button><header className="site-header"><a className="brand" href="#/" aria-label="Радиолаборатория, на главную"><span className="brand-mark">Р<span>∿</span></span><span>Радио<span>лаборатория</span><small>Ростов-на-Дону</small></span></a><nav aria-label="Основная навигация"><a className={route==='atlas'?'active':''} href="#/atlas">Атлас</a><a className={route==='region'?'active':''} href="#/region">3D-карта города</a><a className={['city','arena'].includes(route)?'active':''} href="#/city">Сценарии</a><a className={route==='research'?'active':''} href="#/research">Исследование</a><a className={route==='lab'?'active':''} href="#/lab/0">Расчёты</a><a className={route==='report'?'active':''} href="#/report">Отчёт</a></nav><label className="role-select">Роль <select value={role} onChange={e=>setRole(e.target.value)} aria-label="Выбрать роль"><option>A</option><option>B</option><option>C</option></select></label></header><div id="main-content" tabIndex="-1">{route==='city' && <div className="region-context"><a href="#/region"><strong>3D-карта города ↗</strong></a><span>Ниже — расчёт исходного отчёта. Пятилетний план после проверки берегов и пересчёта ёмкости — на 3D-карте.</span></div>}<RouteError route={hash}><Suspense fallback={<main className="message">Загружаем раздел…</main>}>{page}</Suspense></RouteError></div><footer className="site-footer"><div><strong>Радиолаборатория</strong><p>Учебное исследование · Ростов-на-Дону</p></div><div><a href="#/report">Отчёт</a><a href="#/defense">Защита</a><a href="#/sources">Источники</a></div><span>Данные карты © OpenStreetMap contributors</span></footer></>;
}
