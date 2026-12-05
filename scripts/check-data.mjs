// Standalone publication gate. No private checkout, MATLAB, npm packages or network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBase, checkPlan } from './check-region.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)), pub = join(root, 'public');
const json = name => JSON.parse(readFileSync(join(pub, name), 'utf8'));
const rb = path => readFileSync(path), hash = path => createHash('sha256').update(rb(path)).digest('hex');
const near = (a,b,eps=1e-6) => assert(Math.abs(a-b)<=eps,`Expected ${a} ≈ ${b} ±${eps}`);
const pathIn = (base, name) => {
  const p = resolve(base, name); assert(p.startsWith(resolve(base)+sep), 'Unexpected asset path: '+name);
  assert(statSync(p).isFile(),name); return p;
};
const exactFile = (base,name,digest) => assert.equal(hash(pathIn(base,name)), digest, name);
const log = (name, facts) => console.log(`✓ ${name}: ${facts}`);
function* walk(dir) {
  for (const f of readdirSync(dir,{withFileTypes:true})) {
    assert(!f.isSymbolicLink(),'Symlink in published tree: '+f.name);
    if(f.isDirectory()) yield* walk(join(dir,f.name));
    else yield join(dir,f.name);
  }
}

const idx=json('data/library/index.json'), origin=idx.origin;
assert.deepEqual([origin.pages,origin.headings,origin.tables,origin.equations,origin.figures],[199,64,62,17,122]);
const chapters=idx.chapters.map(x=>json(x.url)), blocks=chapters.flatMap(x=>x.blocks);
assert.equal(chapters.length,22); assert.equal(new Set(chapters.map(c=>c.id)).size,22);
assert.deepEqual(['heading','table','eq','fig'].map(k=>blocks.filter(b=>b.kind===k).length),[64,62,17,122]);
assert.equal(new Set(idx.figures.map(f=>f.id)).size,122);
assert.deepEqual(blocks.filter(b=>b.kind==='fig').map(b=>b.id),idx.figures.map(f=>f.id));
assert(blocks.filter(b=>b.kind==='eq').every(b=>b.mathml.startsWith('<math')&&b.tex&&b.text));
assert(blocks.filter(b=>b.kind==='table').every(b=>b.rows.length>1&&b.rows[0].length));
assert(idx.defense.length===13 && idx.defense.every(x=>x.title&&x.paragraphs.length>=3));
for(const f of idx.figures){
  exactFile(pub,f.url,f.sha256); assert(f.credit&&f.criterion&&f.method&&f.page);
  if(f.method.match(/^3\.(949|964|594|1232|1048|406)$/))assert(/EOxCloudless/.test(f.credit)&&f.licenseUrl.includes('by-nc-sa'));
  if(f.method.startsWith('3б'))assert(/CC BY/.test(f.credit)&&/^https?:/.test(f.sourceUrl)&&/^https?:/.test(f.licenseUrl));
}
assert.equal(idx.figures.filter(f=>f.url.startsWith('data/native/')).length,12);
for(const item of idx.downloads.filter(i=>!i.url.startsWith('https:')))pathIn(pub,item.url);
const print=rb(join(pub,'downloads/report.html')).toString('utf8');
assert.equal([...print.matchAll(/<img\s/g)].length,124); // 122 V4 + 2 new region study plates
assert.equal([...print.matchAll(/<table>/g)].length,62);
assert.equal([...print.matchAll(/<table class="supplement-metrics">/g)].length,1);
assert.equal([...print.matchAll(/<math\s/g)].length,17);
for(const m of print.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) pathIn(pub,relative(pub,resolve(pub,'downloads',m[1])));
log('Публичный отчёт', '22 раздела · 64 заголовка · 62 таблицы · 17 формул · 122 проверенных иллюстрации; печатная версия и 13 листов защиты');

const nat=json('data/native/manifest.json');assert(nat.not_ui_screenshot);
function checkAFootprint(local) {
  const {version,center,origin,width,height,stepM,thresholdDbm,idealRadiusM,passBounds,passCount,powerCdbm,passMask}
    = json('data/atlas/A-footprint.json');
  assert.equal(version,1);
  assert.equal(stepM,40);
  assert([width,height].every(n=>Number.isSafeInteger(n)&&n>51), 'A footprint must extend the local grid');
  assert(Array.isArray(center)&&center.length===2&&center.every(Number.isFinite));
  assert(Array.isArray(origin)&&origin.length===2&&origin.every(n=>Number.isSafeInteger(n)&&n%stepM===0));
  const [lat,lon]=center, [xmin,ymin]=origin;
  const size=width*height;
  assert(Array.isArray(powerCdbm)&&powerCdbm.length===size&&powerCdbm.every(Number.isSafeInteger));
  assert(typeof passMask==='string'&&passMask.length===size&&/^[01]+$/.test(passMask));
  // Calibrated role A suburban DL total received power; not the historical local SINR threshold.
  assert([thresholdDbm,idealRadiusM].every(Number.isFinite));
  near(thresholdDbm,-72.29929143850461);
  near(idealRadiusM,1933.21035279692);
  const localOrigin=local.own.find(p=>p.X_m===0&&p.Y_m===0);
  near(lat,localOrigin.Latitude,5.1e-6);
  near(lon,localOrigin.Longitude,5.1e-6);
  const mPerLon=111320*Math.cos(lat*Math.PI/180);
  for(const p of local.own){
    const col=(p.X_m-xmin)/stepM, row=(p.Y_m-ymin)/stepM;
    assert(Number.isInteger(col)&&col>=0&&col<width&&Number.isInteger(row)&&row>=0&&row<height,
      `Missing original A sample (${p.X_m},${p.Y_m})`);
    // Both the power match and WGS84 positions attest west-to-east, south-to-north orientation.
    near(powerCdbm[row*width+col]/100,p.Received_dBm,.006);
    near(lat+(ymin+row*stepM)/111320,p.Latitude,5.1e-6);
    near(lon+(xmin+col*stepM)/mPerLon,p.Longitude,5.1e-6);
  }
  const bounds=[Infinity,-Infinity,Infinity,-Infinity];
  let count=0, passesBeyondIdeal=false;
  for(let i=0;i<size;i++){
    const pass=passMask[i]==='1', delta=powerCdbm[i]/100-thresholdDbm;
    // Mask is computed before centi-dBm rounding; only the half-bin around the threshold is ambiguous.
    assert(pass ? delta>=-.005-1e-10 : delta<=.005+1e-10, `A footprint mask disagrees with power at sample ${i}`);
    if(!pass)continue;
    const col=i%width, row=Math.floor(i/width), x=xmin+col*stepM, y=ymin+row*stepM;
    assert(col>0&&col<width-1&&row>0&&row<height-1, `Passing A sample touches frame at (${x},${y})`);
    bounds[0]=Math.min(bounds[0],x); bounds[1]=Math.max(bounds[1],x);
    bounds[2]=Math.min(bounds[2],y); bounds[3]=Math.max(bounds[3],y);
    passesBeyondIdeal ||= Math.hypot(x,y)>idealRadiusM;
    count++;
  }
  assert(count>0&&count<size);
  assert.equal(passCount,count);
  assert.deepEqual(passBounds,bounds);
  assert(bounds[0]<-1500&&bounds[1]>1500&&bounds[2]<-1500&&bounds[3]>1500,
    'A signal bounds must extend well past the local ±1 km frame on all four sides');
  assert(passesBeyondIdeal,'The multicell power footprint is distinct from the ideal per-site radius');
  // Independent MATLAB R2024a own-model reference on a larger 9.6 × 9.6 km frame.
  assert.equal(count,28231);
  assert.deepEqual(bounds,[-4160,3760,-3720,3720]);
  for(const [x,power,pass] of [[2000,-51.54954,'1'],[4000,-79.07789,'0']]){
    const col=(x-xmin)/stepM, row=-ymin/stepM;
    assert(col>=0&&col<width&&row>=0&&row<height,`Missing MATLAB reference sample (${x},0)`);
    const i=row*width+col;
    near(powerCdbm[i]/100,power,.006);
    assert.equal(passMask[i],pass);
  }
  log('Мощность DL варианта A',`${width} × ${height}, ${count} точек на уровне порога или выше; сверены все 2601 точки исходного участка`);
}

for(const r of ['A','B','C']){
  const a=json(`data/atlas/${r}.json`), m=a.metrics;
  assert.deepEqual([a.own.length,a.graph.length],[2601,1681]);
  function grid(rows,kx,ky,n,step){
    const seen=new Set();
    for(const p of rows){
      for(const k of [kx,ky]) assert(Number.isFinite(p[k])&&p[k]>=-1000&&p[k]<=1000&&(p[k]+1000)%step===0);
      seen.add(`${p[kx]},${p[ky]}`);
    } assert.equal(seen.size,n*n);
  }
  grid(a.own,'X_m','Y_m',51,40);grid(a.graph,'East_m','North_m',41,50);
  if(r==='A')checkAFootprint(a);
  for(const [aKey,bKey,d] of [['CloseInBest_dBm','ITMBest_dBm','PowerDelta_dB'],['CloseInFullSINR_dB','ITMFullSINR_dB','FullSINRDelta_dB'],['CloseInLoadedSINR_dB','ITMLoadedSINR_dB','LoadedSINRDelta_dB']])
    for(const p of a.graph)near(p[bKey]-p[aKey],p[d],1.6e-5);
  for(const model of ['CloseIn','ITM']) for(const load of ['Full','Loaded'])
    near(a.graph.filter(p=>p[model+load+'SINR_dB']>=m.RequiredSINR_dB).length/1681,m[model+load+'AreaFraction']);
  if(r==='B'){near(m.CloseInFullAreaFraction,1633/1681);near(m.ITMFullAreaFraction,1324/1681)}
  const n=nat.roles[r];assert.equal(n.tx_count,57);assert.equal(n.site_coordinates_WGS84.length,19);
  const [x0,x1,y0,y1]=n.extent_m_Emin_Emax_Nmin_Nmax,[ux0,ux1,uy0,uy1]=n.union_bbox_m_Emin_Emax_Nmin_Nmax;
  assert(Math.min(ux0-x0,x1-ux1,uy0-y0,y1-uy1)>=349.9);
  for(const kind of ['coverage-ci','sinr-ci','coverage-lr','sinr-lr']){
    const f=n.figures[kind], dir=join(pub,'data/native');exactFile(dir,f.csv,f.csv_sha256);exactFile(dir,f.file,f.webp_sha256);
    const lines=rb(join(dir,f.csv)).toString().trim().split(/\r?\n/);
    assert.equal(lines.length-1,f.count);assert.equal(f.resolution_argument_m,200);assert.equal(f.max_range_per_site_m,1000);
    const values=lines.slice(1).map(l=>+l.split(',')[2]);assert(values.every(Number.isFinite));
    near(Math.min(...values),f.min);near(Math.max(...values),f.max);
  }
}
const q=json('data/quarter/quarter.json');
assert.deepEqual([q.buildings.length,q.receivers.length,q.receivers.filter(x=>x.sbr==null).length],[115,81,7]);
for(const p of q.receivers){if(p.sbr===null)assert.equal(p.rays,0);else{assert(p.rays>0);near(p.sbr-p.uma,p.delta)}}
const rays=json('data/quarter/rays.json'), plate=json('data/quarter/ray-plate.json');
assert.equal(rays.version,1);assert.deepEqual(rays.origin,q.origin);assert.equal(rays.receivers.length,81);
assert.deepEqual(rays.provenance.repeatCountMismatchIndices,[]);assert(rays.provenance.sampleReplayComparison.same);
const nrays=rays.receivers.reduce((total,row,i)=>{
  const receiver=q.receivers[i];assert.equal(row.index,i);
  near(row.lat,receiver.lat);near(row.lon,receiver.lon);assert.equal(row.paths.length,receiver.rays);
  for(const path of row.paths){
    assert(path.pathLossDb>0 && path.delayS>0);
    assert(path.vertices.every(v=>v.length===3&&v.every(Number.isFinite)));
    assert.equal(path.vertices.length,path.interactionTypes.length+2);
    const tx=path.vertices[0],rx=path.vertices.at(-1);
    near(tx[0],0,0.01);near(tx[1],0,0.01);
    near(rx[0],receiver.xy[0],0.01);near(rx[1],receiver.xy[1],0.01);
  } return total+row.paths.length;
},0);
assert.equal(nrays,2174);assert.equal(plate.receiver.pathCount,12);
const publicRay=idx.figures.find(f=>f.id==='4.82');
assert.equal(publicRay.url,'data/quarter/ray-plate.webp');assert.equal(publicRay.sha256,plate.imageSha256);
for(const name of ['quarter.json','rays.json'])exactFile(join(pub,'data/quarter'),name,plate.sourceHashesSha256[name]);
assert.equal(plate.matlabSourceSha256,rays.provenance.sourceMatSha256);
log('Радиоатлас', 'A/B/C: 51² и 41² координат, три пары Δ, 12 нативных полей. 2174 пути SBR по вершинам MATLAB; у семи из 81 приёмника путь не найден');

const city=json('data/city/city.json'), arena=json('data/city/arena.json');
assert.equal(city.grid.length,1593);near(city.grid.reduce((s,f)=>s+f.properties.area,0),355.7822635544,1e-5);
assert.deepEqual(city.sites.map(s=>s.length),[525,563]);
for(const row of city.summary){assert.equal(+row.unserved_Mbps,0);assert.equal(+row.all_cell_centroids_satisfied,1);}
assert.deepEqual([...new Set(city.tornado.map(x=>x.factor))].sort(),['base','high_loss','edge_probability','load_eta','UL_rate','UE_PC2','antenna'].sort());
assert.equal(city.tornado.length,13);
assert(city.tornado.every(x=>Math.abs(+x.residual_DL_Mbps)<1e-8 && Math.abs(+x.residual_UL_Mbps)<1e-8));
const pooled=json('data/city/pooled.json');
assert.equal(pooled.sites_now.length,262);assert.deepEqual(pooled.cells.map(r=>r.length),[1593,1593]);
for(const row of pooled.summary){
  const cells=pooled.cells[Number(row.year)===0?0:1],k=`unserved_${row.direction}_Mbps`;
  near(cells.reduce((s,c)=>s+c[k],0),Number(row.unserved_Mbps),2e-6);
  assert(Number(row.unserved_Mbps)>0);
}
assert.deepEqual([arena.mesh.length,arena.local4.length,arena.local7.length],[2054,4,7]);
const sumcol=n=>arena.mesh.reduce((sum,row)=>sum+row[n],0);
near(sumcol(2),2250);near(sumcol(3),2239.934,1e-3);near(sumcol(4),2250);near(sumcol(5),2245.26987,1e-5);near(sumcol(6),2250);
assert.deepEqual([5,6].map(k=>arena.mesh.filter(row=>row[2]-row[k]>1e-6).length),[6,0]);
const rf=json('data/rf/charts.json'), lab=json('data/lab/data.json');
assert.equal(Object.keys(rf.official).length,7);
assert.equal(rf.screening.length,7);
for(const c of rf.screening){assert(c.Status==='executed'&&+c.RatePassed===1&&+c.FramesPerSNR>=10&&+c.ActualGoodputbps>=+c.RequiredRatebps);}
assert.deepEqual(rf.duplex.comparison.map(x=>+x.sites),[1351,2280,3418]);assert.equal(lab.tests.rows.length,23);
const evid=json('data/lab/evidence.json');
assert.equal(evid.cells.length,13);assert.equal(evid.cells.filter(c=>c.panorama?.verified_360).length,5);
assert.equal(evid.cells.find(c=>c.id===406).cls,1);
for(const c of evid.cells)for(const f of c.figures)assert.equal(f.url,idx.figures.find(i=>i.id===f.id)?.url);
assert.equal(evid.tiles.length,307);assert.equal(new Set(evid.tiles.map(t=>t.id)).size,307);
assert.equal(evid.tiles.reduce((n,t)=>n+t.tests,0),779);
for(const [metric,mean] of [['dl',57.10459949],['ul',12.45153530]])near(evid.tiles.reduce((n,t)=>n+t[metric]*t.tests,0)/779,mean);
assert.equal(new Set(evid.landmarks.map(l=>l.operator)).size,4);
assert.equal(new Set(evid.landmarks.map(l=>l.lat+','+l.lon)).size,3);
log('Город, арена и PHY','1593 клетки; 525/563 площадки; 2054 точки арены, 6→0 дефицитных; 7 опытов и 3 дуплексных сценария');

const base=json('data/radio/actual_summary.json'), grid=json('data/research/grid.json'), roof=json('data/research/index.json');
assert.deepEqual(['DL','UL'].map(s=>base[s].native_covered_pixels),[62276,20811]);
assert.deepEqual(['DL','UL'].map(s=>base[s].directional_first_outage_from_200m_p50_m),[4475,2625]);
assert.equal(rb(join(pub,'data/radio/directional_radii.csv')).toString().trim().split(/\r?\n/).length,721);
assert.equal(roof.status,'complete-native');assert.deepEqual([grid.width,grid.height,grid.effectiveCellCount],[50,50,2133]);
assert.equal(roof.sites.length,6);
assert.deepEqual(roof.sites.filter(s=>s.scenario==='roofs').map(s=>String(s.osmId).replace(/\D/g,'')),['85194305','86533644','98241656']);
assert(roof.sites.every(s=>s.heightAglM===44));
for(const band of ['DL','UL','twoWay']){
  const bits=grid.bands[band],rr=grid.redundancy[band];assert.equal(bits.length,2500);
  let valid=0,plus=0,minus=0;
  for(let i=0;i<bits.length;i++){
    const a=rr.baseline[i],b=rr.roofs[i],d=rr.differenceCode[i];
    if(bits[i]===255){assert(a===-1&&b===-1&&d===255);continue;}
    valid++; assert(a>=0&&a<=3&&b>=0&&b<=3);assert.equal(d,b-a+3);assert.equal(bits[i],(a>0?1:0)+(b>0?2:0));if(b>a)plus++; if(b<a)minus++;
  }
  assert.equal(valid,2133);assert(plus>0&&minus>0);
  for(const row of roof.results.filter(x=>x.link===band)){
    assert.equal(row.coveredCells,valid);assert.equal(row.connectedCells,valid);near(row.coveredKm2,3.405124716,1e-8);
  }
}
const rdir=join(pub,'data/research'), jobs=json('data/research/jobs.json'), prov=json('data/research/provenance.json');
assert.equal(jobs.length,12);assert(prov.antennaAudit.nativeRepeatByteIdentical&&prov.antennaAudit.verifiedSuccessfulFileOpen);
for(const j of jobs){assert.equal(j.exitCode,0);exactFile(rdir,j.nativeMask,j.maskSha256);const l=rb(pathIn(rdir,j.nativeLog)).toString();assert(/COMPUTE_COV[\s\S]+SAVE_PIC[\s\S]+END/.test(l));}
for(const [file,sha] of Object.entries(json('data/research/manifest.sha256.json')))exactFile(rdir,file,sha);
log('Новый опыт Radio Mobile','12 парных направленных расчётов, подтверждённая ДН, 3 крыши, пороговые и разностные карты по реальным клеткам');
checkPlan(checkBase());

// Keep Pages small enough to serve without a private server and prevent publishing
// a lab working directory, binary runtime or a full, rights-restricted report.
const files=[...walk(pub)];let bytes=0;
for(const file of files) {
  const s=statSync(file).size;bytes+=s;assert(s<8*1024**2,`Large individual Pages asset: ${relative(pub,file)}`);
  assert.notEqual(hash(file),'938dfc4f71c02dd0128d4df0af13948e170fbbf73e32cff03b79b8a3646ad96c','Rights-restricted screenshot must not be published');
  assert(!/\.(dll|exe|hgt|dt2|pbf|mat|docx|pdf|zip|pem|key|p12)$/i.test(file),`Unexpected binary/private original: ${relative(pub,file)}`);
  assert(!/^(?:\.env|\.DS_Store|Thumbs\.db)$/.test(basename(file)));
  if(/\.(json|html|svg|txt|log|csv|md|m|js|kml|geo|inf|xml)$/i.test(file)){
    const text=rb(file).toString('utf8');
    assert(!/(?:\/Users\/[^/\s]+\/|\/private\/var\/folders\/|\/home\/runner\/work\/|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{32,})/.test(text),`Local path or credential in ${relative(pub,file)}`);
  }
}
exactFile(pub,'downloads/radio-budget.xlsx','8607dfc083628f9a1e5ca1549bba9e473da35b967cb03688602ebfcaa3408d83');
assert(bytes<105*1024**2,`Pages payload grew to ${bytes} bytes`);
log('Размер и публикация',`${files.length} файлов, ${(bytes/1024**2).toFixed(1)} МиБ всего; тяжёлые документы — только Releases по запросу`);
