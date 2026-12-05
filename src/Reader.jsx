import React, { useEffect, useMemo, useRef, useState } from 'react';

const asset = (url='') => /^(https?:)?\/\//i.test(url) || /^(data:|blob:)/i.test(url) ? url : `${import.meta.env.BASE_URL}${url.replace(/^\/+/, '')}`;
const safeLink = (url='') => /^(https?:\/\/|\/(?!\/)|[a-z0-9._-])/i.test(url) && !/^[a-z][a-z0-9+.-]*:/i.test(url.replace(/^https?:/i, '')) ? asset(url) : undefined;
const mathTags=new Set(['math','semantics','mrow','mi','mn','mo','mtext','mspace','mfrac','msub','msup','msubsup','msqrt','mroot','munder','mover','munderover','mtable','mtr','mtd','mfenced','mstyle']);
function Equation({block}) {
  const plain=(block.text||'').replace(/^\s*\([^)]+\)\s*/, '');
  const tree=useMemo(()=>{
    if(!block.mathml)return null;
    try {
      const doc=new DOMParser().parseFromString(block.mathml,'application/xml');
      if(doc.querySelector('parsererror') || doc.documentElement.localName!=='math')return null;
      const convert=(node,key)=>{
        if(node.nodeType===3)return node.nodeValue;
        if(node.nodeType!==1 || !mathTags.has(node.localName))return null;
        const props={key}; if(node.localName==='math'){props.display='block';props['aria-label']=plain;}
        return React.createElement(node.localName,props,...Array.from(node.childNodes).map((child,i)=>convert(child,i)));
      };
      return convert(doc.documentElement,0);
    } catch {return null;}
  },[block.mathml,plain]);
  return <div className="equation"><div className="equation-math">{tree || plain}</div>{block.id && <span className="equation-number">({block.id})</span>}</div>;
}
function Figure({figure}) {
  const [open,setOpen]=useState(false);
  const trigger=useRef(null), close=useRef(null);
  useEffect(()=>{if(open)close.current?.focus();},[open]);
  const collapse=()=>{setOpen(false);trigger.current?.focus();};
  if(!figure)return <p>Рисунок не найден в каталоге.</p>;
  return <figure className="reader-figure"><button ref={trigger} className="figure-button" onClick={()=>open?collapse():setOpen(true)} aria-expanded={open}><img src={asset(figure.url)} alt={figure.title || `Рисунок ${figure.id}`} loading="lazy" /><span>{open?'Свернуть изображение':'Увеличить изображение'} ↗</span></button><figcaption><strong>Рисунок {figure.id}. {figure.title}</strong>{figure.page && <> · стр. {figure.page}</>}{figure.credit && <><br />{figure.credit}</>}{figure.note && <><br />{figure.note}</>}{figure.method && <><br />Метод: {figure.method}</>}{figure.criterion && <><br />Критерий: {figure.criterion}</>}{safeLink(figure.sourceUrl) && <><br /><a href={safeLink(figure.sourceUrl)}>Источник ↗</a></>}{safeLink(figure.licenseUrl) && <> · <a href={safeLink(figure.licenseUrl)}>Лицензия ↗</a></>}</figcaption>{open && <div className="figure-full" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();collapse();}}}><button ref={close} onClick={collapse}>Свернуть ×</button><img src={asset(figure.url)} alt={figure.title || `Рисунок ${figure.id}`} /></div>}</figure>;
}
function Block({block,figures}) {
  if(block.kind==='heading')return <h2>{block.text}</h2>;
  if(block.kind==='p')return <p>{block.text}{block.links?.filter(link=>safeLink(link.url)).map((link,i)=><React.Fragment key={i}>{' '}<a className="reader-link" href={safeLink(link.url)}>{link.label || 'Открыть источник'} ↗</a></React.Fragment>)}</p>;
  if(block.kind==='eq')return <Equation block={block}/>;
  if(block.kind==='code')return <pre><code>{block.text}</code></pre>;
  if(block.kind==='table')return <div className="table-wrap">{block.title && <h3>{block.title}</h3>}<table><tbody>{block.rows?.map((row,i)=><tr key={i}>{row.map((cell,j)=>i===0?<th scope="col" key={j}>{cell}</th>:<td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>;
  if(block.kind==='fig')return <Figure figure={figures.find(f=>String(f.id)===String(block.id))}/>;
  return null;
}
export default function Reader({route,chapter}) {
  const [index,setIndex]=useState(null); const [error,setError]=useState(''); const [data,setData]=useState(null); const [query,setQuery]=useState('');
  useEffect(()=>{let alive=true;fetch(asset('data/library/index.json')).then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{if(alive)setIndex(d);}).catch(()=>{if(alive)setError('Не удалось загрузить каталог материалов. Попробуйте обновить страницу.');});return()=>{alive=false;};},[]);
  const chapters=index?.chapters || [];
  const current=chapters.find(c=>String(c.id)===decodeURIComponent(chapter||'')) || chapters[0];
  useEffect(()=>{setQuery('');setData(null);if(route!=='report'||!current?.url)return;let alive=true;fetch(asset(current.url)).then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{if(alive)setData(d);}).catch(()=>{if(alive)setData({error:true});});return()=>{alive=false;};},[route,current?.url]);
  const blocks=useMemo(()=>{const all=data?.blocks||[];if(!query.trim())return all;const q=query.trim().toLocaleLowerCase('ru');return all.filter(b=>JSON.stringify(b).toLocaleLowerCase('ru').includes(q) || (b.kind==='fig' && JSON.stringify(index?.figures?.find(f=>String(f.id)===String(b.id))||'').toLocaleLowerCase('ru').includes(q)));},[data,query,index]);
  return <main className="reader"><div className="reader-intro"><span className="kicker">Библиотека исследования</span><h1>{route==='report'?'Отчёт':route==='defense'?'Материалы к защите':'Источники и файлы'}</h1><p>{route==='report'?'Текст работы, расчёты и иллюстрации.':route==='defense'?'Основные положения работы.':'Материалы, использованные в исследовании.'}</p><div className="reader-tabs"><a className={route==='report'?'current':''} href="#/report">Отчёт</a><a className={route==='defense'?'current':''} href="#/defense">Защита</a><a className={route==='sources'?'current':''} href="#/sources">Источники и файлы</a></div></div>
    {route==='report' && index?.downloads?.[0] && safeLink(index.downloads[0].url) && <p className="reader-download"><a className="button" href={safeLink(index.downloads[0].url)}>{index.downloads[0].label} ↗</a><span>{index.downloads[0].note}</span></p>}
    {route==='report' && current && ['s03','s05','s06','s07','s08','s09','s10','s12','s13','s14','s15'].includes(current.id) && <p className="reader-related">Материал на карте: <a href={current.id==='s12'?'#/arena':['s13','s14','s15'].includes(current.id)?'#/research':['s08','s09','s10'].includes(current.id)?'#/city':`#/atlas${({s05:'/A',s06:'/B',s07:'/C'})[current.id]||''}`}>Открыть интерактивный раздел ↗</a> · <a href="#/region">3D-карта города ↗</a></p>}
    {error?<p role="alert">{error}</p>:!index?<p>Загружаем материалы…</p>:route==='report'?<div className="reader-layout"><aside className="chapter-nav"><span className="kicker">Содержание</span><nav aria-label="Главы отчёта">{chapters.map((c,i)=><a key={c.id} href={`#/report/${encodeURIComponent(c.id)}`} className={current?.id===c.id?'current':''} aria-current={current?.id===c.id?'page':undefined}><span className="num">{String(i+1).padStart(2,'0')}</span>{c.title}</a>)}</nav></aside><article className="reader-sheet"><div className="sheet-heading"><span className="kicker">Отчёт / глава {chapters.indexOf(current)+1}</span><h1>{current?.title || index.title}</h1><label className="search-label">Поиск в этой главе<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Слово или фраза" /></label></div>{!data?<p>Загружаем главу…</p>:data.error?<p role="alert">Не удалось загрузить главу.</p>:<>{query && <p className="search-count">Найдено блоков: {blocks.length}</p>}{blocks.map((b,i)=><Block key={i} block={b} figures={index.figures||[]}/>)}{query && !blocks.length && <p>Совпадений не найдено. Попробуйте другой запрос.</p>}</>}<div className="chapter-pagination">{chapters.indexOf(current)>0 && <a href={`#/report/${encodeURIComponent(chapters[chapters.indexOf(current)-1].id)}`}>← Предыдущая глава</a>}{chapters.indexOf(current)<chapters.length-1 && <a href={`#/report/${encodeURIComponent(chapters[chapters.indexOf(current)+1].id)}`}>Следующая глава →</a>}</div></article></div>:<article className="reader-sheet standalone">{route==='defense'?(index.defense||[]).map((item,i)=><section key={i}><h2>{item.title}</h2>{item.paragraphs?.map((p,j)=><p key={j}>{p}</p>)}</section>):<>{[['Файлы',index.downloads],['Источники',index.sources]].map(([title,items])=><section key={title}><h2>{title}</h2><div className="source-list">{(items||[]).filter(item=>safeLink(item.url)).map((item,i)=><a href={safeLink(item.url)} key={i}><strong>{item.label} ↗</strong>{item.note && <span>{item.note}</span>}</a>)}</div></section>)}</>}</article>}
  </main>;
}
