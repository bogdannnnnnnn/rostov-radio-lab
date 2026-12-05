// Verify the shipped bytes, independently of the Python geoprocessing and the GPU.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../public/data/',import.meta.url));
const bdir=join(root,'region/base'), cdir=join(root,'region/coverage');
const read=(dir,path)=>readFileSync(join(dir,path)), json=(dir,path)=>JSON.parse(read(dir,path));
const sha=b=>createHash('sha256').update(b).digest('hex');
const near=(a,b,tol)=>assert(Math.abs(a-b)<=tol,`${a} differs from ${b} by more than ${tol}`);
const area=ring=>{
  let twice=0;for(let i=0,j=ring.length-1;i<ring.length;j=i++)twice+=ring[j][0]*ring[i][1]-ring[i][0]*ring[j][1];
  return Math.abs(twice)*.5;
};
const contains=(ring,x,y)=>{
  let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xa,ya]=ring[j],[xb,yb]=ring[i];
    if((ya>y)!==(yb>y) && x<(xb-xa)*(y-ya)/(yb-ya)+xa)yes=!yes;
  }return yes;
};
const inBounds=(xy,x,y)=>xy.coordinates.some(p=>contains(p[0],x,y)&&!p.slice(1).some(r=>contains(r,x,y)));

// Independent WGS84 -> UTM 37N forward series (Snyder); no production Python/proj code.
export function localUTM(lon,lat,origin){
  const phi=lat*Math.PI/180, lambda=(lon-39)*Math.PI/180;
  const a=6378137, f=1/298.257223563, ecc=f*(2-f), ep=ecc/(1-ecc);
  const sin=Math.sin(phi), cos=Math.cos(phi), t=Math.tan(phi)**2, c=ep*cos*cos;
  const n=a/Math.sqrt(1-ecc*sin*sin), q=lambda*cos;
  const meridian=a*((1-ecc/4-3*ecc**2/64-5*ecc**3/256)*phi
    -(3*ecc/8+3*ecc**2/32+45*ecc**3/1024)*Math.sin(2*phi)
    +(15*ecc**2/256+45*ecc**3/1024)*Math.sin(4*phi)
    -35*ecc**3/3072*Math.sin(6*phi));
  return [
    500000+.9996*n*(q+(1-t+c)*q**3/6+(5-18*t+t*t+72*c-58*ep)*q**5/120)-origin[0],
    .9996*(meridian+n*Math.tan(phi)*(q*q/2+(5-t+9*c+4*c*c)*q**4/24
      +(61-58*t+t*t+600*c-330*ep)*q**6/720))-origin[1],
  ];
}

function ringDistanceSquared(ring,x,y){
  let best=Infinity;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xa,ya]=ring[j],[xb,yb]=ring[i], dx=xb-xa, dy=yb-ya;
    const d=dx*dx+dy*dy;
    const t=d?Math.max(0,Math.min(1,((x-xa)*dx+(y-ya)*dy)/d)):0;
    best=Math.min(best,(x-xa-t*dx)**2+(y-ya-t*dy)**2);
  }
  return best;
}

export function waterSiteCheck(boundary,polygons,x,y,clearanceM){
  const inCity=inBounds(boundary,x,y);
  const wet=inBounds({coordinates:polygons},x,y);
  // Every exterior and hole ring is shoreline, including the shores of islands.
  let nearest=Infinity;
  for(const polygon of polygons)for(const ring of polygon){
    nearest=Math.min(nearest,ringDistanceSquared(ring,x,y));
  }
  const shoreDistanceM=Math.sqrt(nearest);
  const reason=!inCity?'outside-city':wet?'water':shoreDistanceM<clearanceM?'shore-clearance':null;
  return {inCity,wet,shoreDistanceM,reason};
}

const csvColumns=['id','e','n','h','lat','lon','A','B','C','added','azimuths'];
function csvFields(line,length){
  const fields=[];const token=/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/gy;
  let m,end=0;while((m=token.exec(line))){fields.push(m[1]?.replaceAll('""','"')??m[2]);end=token.lastIndex;if(end===line.length)break;}
  assert.equal(end,line.length,'Malformed CSV row');assert.equal(fields.length,length);
  return fields;
}

function checkSiteExports(sites){
  const [header,...lines]=read(cdir,'sites.csv').toString('utf8').trimEnd().split(/\r?\n/);
  const withShore=sites.some(t=>Object.hasOwn(t,'shoreM'));
  const columns=withShore?[...csvColumns,'shoreM']:csvColumns;
  assert.deepEqual(header.split(','),columns);
  const geo=json(cdir,'sites.geojson');
  assert.equal(geo.type,'FeatureCollection');
  assert(!Object.hasOwn(geo,'crs'),'Site GeoJSON must use default WGS84 longitude / latitude');
  assert.deepEqual([lines.length,geo.features.length],[sites.length,sites.length]);
  const numbers=['e','n','h','lat','lon',...(withShore?['shoreM']:[])], flags=['A','B','C','added'];
  for(const [i,site] of sites.entries()){
    const fields=csvFields(lines[i],columns.length);
    const csv=Object.fromEntries(columns.map((key,j)=>[key,fields[j]])), feature=geo.features[i];
    assert.equal(csv.id,site.id,`CSV row ${i+2}`);
    for(const key of numbers){
      assert(csv[key].trim()!==''&&Number.isFinite(site[key]),`${site.id}.${key}`);
      assert.equal(Number(csv[key]),site[key],`${site.id}.${key} JSON / CSV`);
    }
    for(const key of flags){
      assert(/^(true|false)$/i.test(csv[key])&&typeof site[key]==='boolean',`${site.id}.${key}`);
      assert.equal(csv[key].toLowerCase()==='true',site[key],`${site.id}.${key} JSON / CSV`);
    }
    assert.deepEqual(JSON.parse(csv.azimuths),site.azimuths,`${site.id} CSV azimuths`);
    assert.equal(feature.type,'Feature');assert.equal(feature.geometry.type,'Point');
    assert.deepEqual(feature.geometry.coordinates,[site.lon,site.lat],`${site.id} GeoJSON WGS84 point`);
    assert.deepEqual(feature.properties,site,`${site.id} GeoJSON / plan properties`);
  }
}

const demandDir=join(root,'region/demand');
const demandArrays={cellDlMbps:['cellDlNowMbps','cellDlYear5Mbps'],cellUlMbps:['cellUlNowMbps','cellUlYear5Mbps']};
const demandSiteFields=['id','sourceSiteId','cellId','class','e','n','lat','lon','h','added','shoreM','inAssignedCell',
  'layersNow','layersForecast',...Object.values(demandArrays).flat()];
const cityRoles=row=>row?[...'ABC'].filter(role=>row[role]==='1').join(''):'';
const carrierCounts=(sites,key)=>Object.fromEntries([...'ABC'].map(role=>[role,sites.filter(t=>t[key].includes(role)).length]));

function checkDemandCsv(sites){
  const [header,...lines]=read(demandDir,'sites.csv').toString('utf8').trimEnd().split(/\r?\n/);
  const columns=header.split(',');
  assert.equal(new Set(columns).size,columns.length,'Unique demand CSV columns');
  for(const key of demandSiteFields)assert(columns.includes(key),`Demand CSV missing ${key}`);
  assert.equal(lines.length,sites.length);
  for(const [i,site] of sites.entries()){
    const fields=csvFields(lines[i],columns.length);
    const csv=Object.fromEntries(columns.map((key,j)=>[key,fields[j]]));
    const numerics=['e','n','lat','lon','h','shoreM'];
    for(const key of numerics){
      assert(csv[key].trim()!==''&&Number.isFinite(site[key]));
      assert.equal(Number(csv[key]),site[key],`${site.id} demand CSV ${key}`);
    }
    for(const key of ['id','sourceSiteId','cellId','class','layersNow','layersForecast']){
      assert.equal(csv[key],String(site[key]),`${site.id} demand CSV ${key}`);
    }
    for(const key of ['added','inAssignedCell']){
      assert(/^(true|false)$/i.test(csv[key]));
      assert.equal(csv[key].toLowerCase()==='true',site[key],`${site.id} demand CSV ${key}`);
    }
    for(const [key,columns] of Object.entries(demandArrays)){
      assert(columns.every(k=>csv[k].trim()!==''));
      assert.deepEqual(columns.map(k=>Number(csv[k])),site[key],`${site.id} demand CSV ${key}`);
    }
  }
}

export function checkDemand(manifest,experimental){
  const plan=json(demandDir,'plan.json'); // Required by checkPlan/check:data, not an optional download.
  const city=json(root,'city/city.json'), hydro=json(root,'region/hydro.json').polygons;
  const now=new Map(city.sites[0].map(t=>[t.site_id,t]));
  const future=new Map(city.sites[1].map(t=>[t.site_id,t]));
  const dryBase=new Map(experimental.sites.filter(t=>!t.added).map(t=>[t.id,t]));
  const cells=new Map(city.grid.map(f=>[String(f.properties.id),f]));
  assert.equal(plan.version,1);assert.equal(plan.kind,'demand');assert.equal(plan.epsg,32637);
  assert.deepEqual(plan.originUTM,manifest.originUTM);
  assert.deepEqual([now.size,future.size,dryBase.size,cells.size],[525,563,525,1593]);
  assert.equal(plan.sites.length,future.size);
  assert.equal(new Set(plan.sites.map(s=>s.id)).size,future.size);
  assert.equal(new Set(plan.sites.map(s=>`${s.e},${s.n}`)).size,future.size,'Two demand sites share a location');
  const addedClasses=[0,0,0,0], newRows=new Set(), sourceIds=new Set();
  const upgrades=[];
  const clearance=experimental.siting.minShoreM;
  assert.equal(plan.siting.minShoreM,clearance);
  assert.equal(plan.siting.minCenterlineM,experimental.siting.minCenterlineM);
  assert.equal(plan.siting.movedBase,experimental.siting.movedBase);
  const moves=new Map(plan.siting.moves.map(r=>[r.id,r]));
  assert.equal(moves.size,plan.siting.moves.length);
  assert.equal(moves.size,plan.siting.movedAdded);
  for(const site of plan.sites){
    const sourceId=String(site.sourceSiteId);
    assert(!sourceIds.has(sourceId),`Duplicate city source site ${sourceId}`);sourceIds.add(sourceId);
    const before=now.get(sourceId), after=future.get(sourceId);
    assert(after,`No source site for ${site.id}`);
    assert.equal(site.added,!before);
    assert.equal(site.id,`${before?'region':'demand'}-${sourceId.padStart(4,'0')}`);
    assert.equal(String(site.cellId),after.grid_row);
    assert.equal(String(site.class),after.class);
    assert.equal(site.layersNow,cityRoles(before));
    assert.equal(site.layersForecast,cityRoles(after));
    const {properties:cell,geometry}=cells.get(after.grid_row);
    assert.equal(String(cell.cls),after.class);
    assert(['Polygon','MultiPolygon'].includes(geometry.type));
    const footprint={coordinates:geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates};
    assert.equal(site.inAssignedCell,inBounds(footprint,site.lon,site.lat),`${site.id} assigned cell membership`);
    for(const [dir,field] of [['DL','cellDlMbps'],['UL','cellUlMbps']]){
      assert.deepEqual(site[field],cell.demand.map(row=>Number(row[`offered_${dir}_Mbps`])),
        `${site.id} ${dir} source cell ${site.cellId}`);
    }
    if(before){
      assert.deepEqual([after.lat,after.lon,after.grid_row,after.class],[before.lat,before.lon,before.grid_row,before.class]);
      if(site.layersForecast!==site.layersNow){
        assert(!site.layersNow.includes('C')&&site.layersForecast===`${site.layersNow}C`,`${site.id} only n78 may be added`);
        upgrades.push(Number(sourceId));
      }
      const base=dryBase.get(site.id);
      assert(base,`${site.id} missing from the already repaired baseline`);
      for(const field of ['e','n','lat','lon','h','shoreM','azimuths'])assert.deepEqual(site[field],base[field],`${site.id} dry base ${field}`);
    }else{
      assert(!experimental.sites.some(t=>t.id===site.id),`${site.id} collides with experiment`);
      assert(!newRows.has(after.grid_row),`Two forecast additions share source cell ${after.grid_row}`);
      newRows.add(after.grid_row);addedClasses[+after.class-1]++;
      assert(site.cellDlMbps[1]>0&&site.cellUlMbps[1]>0,`${site.id} has no forecast demand in its source cell`);
      assert(site.inAssignedCell,`${site.id} no longer serves its assigned location`);
      const move=moves.get(site.id);
      const [oldE,oldN]=localUTM(+after.lon,+after.lat,manifest.originUTM);
      const original=waterSiteCheck(manifest.boundary,hydro,oldE,oldN,clearance);
      near(move?.from.lat??site.lat,+after.lat,1e-8);near(move?.from.lon??site.lon,+after.lon,1e-8);
      if(move){
        assert.deepEqual([move.sourceSiteId,move.cellId,move.inAssignedCell],[site.sourceSiteId,site.cellId,site.inAssignedCell]);
        near(move.from.e,oldE,.01);near(move.from.n,oldN,.01);
        for(const field of ['e','n','lat','lon'])assert.equal(move.to[field],site[field],`${site.id} move ${field}`);
        near(move.displacementM,Math.hypot(site.e-move.from.e,site.n-move.from.n),.001);
        const [raw,visible,axis]=move.from.rawDisplayedAxisM;
        const [rawAfter,visibleAfter,axisAfter]=move.to.rawDisplayedAxisM;
        assert([raw,visible,axis,rawAfter,visibleAfter,axisAfter].every(x=>Number.isFinite(x)&&x>=0));
        near(visible,original.wet?0:original.shoreDistanceM,.025);
        assert(Math.min(rawAfter,visibleAfter)>=clearance&&axisAfter>=plan.siting.minCenterlineM);
        const knownReasons=[];
        if(Math.min(raw,visible)===0)knownReasons.push('in-water-or-on-shore');
        else if(Math.min(raw,visible)<clearance)knownReasons.push('inside-shore-clearance');
        if(axis<=plan.siting.minCenterlineM)knownReasons.push('inside-river-axis-clearance');
        if(!original.inCity)knownReasons.push('outside-municipality');
        assert(knownReasons.length>0,`${site.id} move is not justified`);
        assert.deepEqual(move.reason.toSorted(),knownReasons.sort(),`${site.id} move reasons`);
        moves.delete(site.id);
      }else assert(!original.reason,`${site.id} original site requires a snap`);
    }
    assert.equal(site.h,[25,30,35,40][+after.class-1],`${site.id} antenna height`);
    assert.deepEqual(site.azimuths,[30,150,270]);
    const [x,y]=localUTM(site.lon,site.lat,manifest.originUTM);
    near(site.e,x,.01);near(site.n,y,.01);
    const local=waterSiteCheck(manifest.boundary,hydro,site.e,site.n,clearance);
    const wgs=waterSiteCheck(manifest.boundary,hydro,x,y,clearance);
    assert(!local.reason&&!wgs.reason,`${site.id} not safely on land: local ${local.reason}, WGS84 ${wgs.reason}`);
    assert(Number.isFinite(site.shoreM)&&site.shoreM>=clearance&&site.shoreM<=local.shoreDistanceM+.01,`${site.id} shoreM`);
  }
  assert.deepEqual([addedClasses,upgrades.length,newRows.size],[[5,12,21,0],13,38]);
  assert.deepEqual(plan.addedByClass,Object.fromEntries(addedClasses.map((n,i)=>[i+1,n])));
  assert.deepEqual(plan.cUpgradeSourceSiteIds,upgrades.sort((a,b)=>a-b));
  assert.equal(plan.siting.additionsInAssignedCell,newRows.size);
  assert.equal(moves.size,0,'Demand snap audit contains non-addition IDs');
  checkDemandCsv(plan.sites);

  function checkFlow(stats,offered,label,year,dir){
    for(const field of ['offeredMbps','servedMbps','unservedMbps']){
      assert(Number.isFinite(stats[field])&&stats[field]>=0,`${label}/${field}`);
    }
    near(stats.offeredMbps,offered,1e-6);
    near(stats.servedMbps+stats.unservedMbps,stats.offeredMbps,1e-6);
    assert(Number.isInteger(stats.unservedCellCount)&&stats.unservedCellCount>=0
      &&stats.unservedCellCount<=cells.size,`${label}/unservedCellCount`);
    assert.equal(stats.unservedMbps===0,stats.unservedCellCount===0,`${label} residual and unmet cells`);
    near(stats.minCutMbps,stats.servedMbps,1e-5);
    assert.equal(new Set(stats.unservedCellIds).size,stats.unservedCellCount,`${label} unique residual cells`);
    assert.equal(stats.unservedCellIds.length,stats.unservedCellCount);
    const unresolvedDemand=stats.unservedCellIds.map(id=>Number(cells.get(String(id))?.properties.demand[year][`offered_${dir}_Mbps`]));
    assert(unresolvedDemand.every(x=>x>0),`${label} unresolved IDs must be real cells with positive demand`);
    assert(stats.unservedMbps<=unresolvedDemand.reduce((sum,n)=>sum+n,0)+1e-6);
    assert(stats.maximumCellUnservedMbps>=0&&stats.maximumCellUnservedMbps<=stats.unservedMbps+1e-6);
    if(stats.unservedCellCount===1)near(stats.maximumCellUnservedMbps,stats.unservedMbps,1e-6);
  }
  for(const [i,key] of ['base','forecast'].entries()){
    const s=plan.scenarios[key];
    assert.deepEqual([s.count,s.addedCount],[i?563:525,i?38:0]);
    assert.deepEqual(s.layerCounts,carrierCounts(plan.sites,i?'layersForecast':'layersNow'));
    for(const dir of ['DL','UL']){
      const stats=s[dir], slot=`offered_${dir}_Mbps`;
      const offered=[...cells.values()].reduce((sum,c)=>sum+Number(c.properties.demand[i][slot]),0);
      const historical=city.summary.find(row=>Number(row.year)===(i?5:0)&&row.direction===dir);
      checkFlow(stats,offered,`${key}/${dir}`,i,dir);
      near(stats.offeredMbps,Number(historical.offered_Mbps),1e-6);
    }
  }
  for(const dir of ['DL','UL']){
    const f=plan.scenarios.forecast[dir], fixed=plan.fixedNetworkYear5[dir];
    near(f.offeredMbps,2*plan.scenarios.base[dir].offeredMbps,1e-6);
    checkFlow(fixed,f.offeredMbps,`fixedNetworkYear5/${dir}`,1,dir);
    assert(f.servedMbps+1e-6>=fixed.servedMbps,`Forecast ${dir} cannot serve less than the same load on its baseline subset`);
  }
  assert(['DL','UL'].some(dir=>plan.fixedNetworkYear5[dir].unservedMbps>0),
    'The fixed network at twice the demand is a real unmet-demand control');
  console.log('✓ Отчётный план спроса: 525 → 563 (38 новых ячеек с нагрузкой, 13 общих площадок с новым n78); сценарии DL и UL проверены отдельно');
  return plan;
}

export function checkDemandCoverage(manifest,plan,experimental,experimentBytes){
  const data=json(demandDir,'coverage.json'), grid=data.grid;
  assert.equal(data.version,1);assert.equal(data.kind,'demand-coverage');
  assert.equal(data.epsg,plan.epsg);assert.deepEqual(data.originUTM,manifest.originUTM);
  assert.equal(grid.url,'coverage.bin');
  for(const key of ['cols','rows','west','south','step','encoding','registration']){
    assert.equal(grid[key],experimental.grid[key],`Demand radio registration: ${key}`);
  }
  assert.deepEqual(grid.legend,{baseDL:1,baseUL:2,baseTwoWay:4,forecastDL:8,forecastUL:16,forecastTwoWay:32,outside:255});
  const bytes=read(demandDir,grid.url);
  assert.equal(bytes.length,grid.cols*grid.rows);
  assert.equal(bytes.length,experimentBytes.length);
  const counts=[0,0,0,0,0,0], oneLink=[0,0], grows=[0,0,0];
  let inside=0,differentExperiment=0;
  for(let i=0;i<bytes.length;i++){
    const word=bytes[i], experiment=experimentBytes[i];
    if(word===255||experiment===255){
      assert.equal(word,experiment,`Demand receiver geometry changed at bitmap byte ${i}`);
      continue;
    }
    inside++;
    assert(word<64,`Out-of-band bitmap bits at byte ${i}`);
    const base=word&7, forecast=word>>3;
    assert.equal(base,experiment&7,`Demand 525 baseline drift at byte ${i}`);
    assert.equal(base&forecast,base,`Adding forecast sites degrades an existing link at byte ${i}`);
    for(const [j,bits] of [base,forecast].entries()){
      assert(!(bits&4)||((bits&3)===3),`Same-site two-way bit cannot stand for a single link at byte ${i}`);
      if((bits&3)===1||(bits&3)===2)oneLink[j]++;
    }
    for(let k=0;k<6;k++)if(word&(1<<k))counts[k]++;
    for(let k=0;k<3;k++)if((forecast&(1<<k))&&!(base&(1<<k)))grows[k]++;
    if(forecast!==(experiment>>3))differentExperiment++;
  }
  assert.equal(inside,889481);
  assert.equal(data.rasterMunicipalSamples,inside);
  assert.equal(data.band,'LTE B20');
  assert.deepEqual(data.parameters.targetMbps,{DL:2,UL:.256});
  assert.equal(data.parameters.passingMarginDb,0);
  assert.match(data.parameters.method,/same site/i);
  assert.deepEqual(data.deltaRasterCovered,Object.fromEntries(['DL','UL','twoWay'].map((dir,k)=>[dir,grows[k]])));
  assert(grows[2]>0,'The forecast B20 raster must add real same-site bidirectional service');
  assert(oneLink.every(n=>n>0),'Single-link cells must stay distinct from same-site two-way coverage');
  assert(differentExperiment>0,'The forecast B20 raster must not be a copy of the experiment');
  // Independent per-station SRTM/Fresnel controls, calculated before reading this raster.
  // The first two gain bidirectional service at demand-0550 and demand-0537 respectively.
  for(const [x,y,expectedBase,expectedForecast,expectedExperiment] of [
    [10810,-4030,1,7], [10270,-4010,1,7], [1330,-11070,1,1,7],
  ]){
    const col=(x-grid.west)/grid.step-.5, row=(y-grid.south)/grid.step-.5;
    assert(Number.isInteger(col)&&Number.isInteger(row)&&col>=0&&col<grid.cols&&row>=0&&row<grid.rows,
      `Physical control must be a registered cell center: (${x}, ${y})`);
    const i=row*grid.cols+col;
    assert.deepEqual([bytes[i]&7,bytes[i]>>3],[expectedBase,expectedForecast],`Physical B20 control (${x}, ${y})`);
    if(expectedExperiment!=null)assert.equal(experimentBytes[i]>>3,expectedExperiment,`Distinct experiment control (${x}, ${y})`);
  }
  for(const [j,key] of ['base','forecast'].entries()){
    const scenario=data.scenarios[key];
    assert.equal(scenario.count,plan.scenarios[key].count);
    for(const [k,dir] of ['DL','UL','twoWay'].entries()){
      assert.equal(scenario[dir].rasterCovered,counts[3*j+k],`${key}/${dir} bitmap pass count`);
      assert.equal(scenario[dir].rasterUncovered,inside-counts[3*j+k],`${key}/${dir} bitmap fail count`);
    }
  }

  const sampleCounts={};
  for(const sample of data.samples){
    const {row,col,e,n}=sample;
    assert(Number.isInteger(col)&&Number.isInteger(row)&&col>=0&&col<grid.cols&&row>=0&&row<grid.rows);
    assert.deepEqual([e,n],[grid.west+(col+.5)*grid.step,grid.south+(row+.5)*grid.step]);
    const [x,y]=localUTM(sample.lon,sample.lat,manifest.originUTM);near(e,x,.01);near(n,y,.01);
    const word=bytes[row*grid.cols+col];assert.notEqual(word,255);
    assert.deepEqual([sample.baseBits,sample.forecastBits],[word&7,word>>3]);
    for(const [bits,margins] of [[sample.baseBits,sample.baseMarginsDb],[sample.forecastBits,sample.forecastMarginsDb]]){
      for(const [k,dir] of ['DL','UL','twoWay'].entries()){
        const margin=margins[dir];
        assert(margin===null||Number.isFinite(margin));
        assert.equal((bits&(1<<k))!==0,margin!==null&&margin>=0,`${sample.kind} ${dir} witness margin`);
      }
      if(margins.twoWay!==null){
        assert(margins.DL!==null&&margins.UL!==null
          &&margins.twoWay<=Math.min(margins.DL,margins.UL)+1e-8,'Same-site margin cannot beat either link maximum');
      }
    }
    if(sample.kind==='newly-served'){
      const neighbor=plan.sites.find(t=>t.id===sample.newServingSiteId);
      assert(neighbor?.added&&neighbor.layersForecast.includes('A'),'Witness must name a real additional LTE B20 station');
      assert(!(sample.baseBits&4)&&(sample.forecastBits&4));
    }else{
      assert.equal(sample.kind,'remains-uncovered');assert(!(sample.forecastBits&4));
    }
    sampleCounts[sample.kind]=(sampleCounts[sample.kind]??0)+1;
  }
  assert.deepEqual(sampleCounts,{'newly-served':3,'remains-uncovered':3});

  const provenance=data.provenance;
  assert.equal(provenance.demandPlanSha256,sha(read(demandDir,'plan.json')));
  assert.equal(provenance.deployedBasePlanSha256,sha(read(cdir,'plan.json')));
  assert.equal(provenance.deployedBaseGridSha256,sha(experimentBytes));
  assert.equal(provenance.baseBitsIdenticalToDeployed,true);
  assert.equal(provenance.coverageBinSha256,sha(bytes));
  assert.equal(provenance.coverageBinBytes,bytes.length);
  assert.equal(provenance.rfEngine,'scripts/region_coverage.py');
  assert.equal(provenance.rfEngineSha256,sha(readFileSync(new URL('./region_coverage.py',import.meta.url))));
  for(const name of ['geo/rostov-na-donu_grid.geojson','geo/boundary.geojson','results/layers/A/coverage.csv','results/maps/terrain/N47E039.hgt']){
    assert(Object.hasOwn(provenance.sourceSha256,name),`Missing RF raster source hash: ${name}`);
  }
  for(const [path,digest] of Object.entries(provenance.sourceSha256)){
    assert(/^[a-f0-9]{64}$/.test(digest)&&!path.includes('..')&&!path.startsWith('/'),`Invalid source hash: ${path}`);
    // Archive RF inputs need not ship; bind them to the published, unchanged B20 benchmark.
    assert.equal(digest,experimental.sourceSha256[path],path);
  }
  console.log(`✓ LTE B20 для плана спроса: ${inside} ячеек; прирост DL/UL/двусторонней ${grows.join('/')}; отличие от опыта: ${differentExperiment} ячеек`);
}

function checkRelocations(plan,manifest,hydro){
  const {auditUrl,minShoreM,minCenterlineM}=plan.siting;
  assert.equal(auditUrl,'siting.json');
  assert(Number.isFinite(minShoreM)&&minShoreM>=66,'Shore clearance must include the agreed 6 m geometry guard');
  assert(Number.isFinite(minCenterlineM)&&minCenterlineM>=60,'Retain at least 60 m to major river axes');
  const audit=json(cdir,auditUrl);
  assert.equal(audit.version,1);assert.equal(audit.epsg,plan.epsg);
  assert.deepEqual(audit.originUTM,manifest.originUTM);
  for(const key of ['minShoreM','minCenterlineM','movedBase','movedAdded','newAdditions']){
    assert.equal(audit[key],plan.siting[key],`Plan / siting audit ${key}`);
  }
  assert.equal(audit.provenance.publishedHydroSha256,sha(read(root,'region/hydro.json')));
  const moves=new Map(audit.moved.map(move=>[move.id,move]));
  assert.equal(moves.size,audit.moved.length,'Duplicate snap explanation');
  assert.equal(audit.moved.filter(move=>move.cohort==='base').length,audit.movedBase);
  assert.equal(audit.moved.filter(move=>move.cohort==='legacy-added').length,audit.movedAdded);
  const baseline=json(root,'city/city.json').sites[0];
  assert.equal(baseline.length,plan.scenarios.base.count);
  const legacyBytes=read(cdir,'legacy-additions.csv');
  assert.equal(sha(legacyBytes),'7f76f20e4110400959219c0d79da440a55745a9a29571e2650613643c60c84e2','Historical additions');
  assert.equal(audit.provenance.historicalAdditionsArchiveSha256,sha(legacyBytes));
  const [header,...rows]=legacyBytes.toString().trimEnd().split(/\r?\n/);
  assert.equal(header,'id,e,n,h');
  const history=baseline.map(r=>{
    const lat=+r.lat,lon=+r.lon,[e,n]=localUTM(lon,lat,manifest.originUTM);
    return {id:`region-${r.site_id.padStart(4,'0')}`,e,n,lat,lon,h:[25,30,35,40][+r.class-1],
      A:r.A==='1',B:r.B==='1',C:r.C==='1',added:false};
  }).concat(rows.map(row=>{
    const [id,e,n,h]=row.split(',');
    return {id,e:+e,n:+n,h:+h,A:true,B:false,C:false,added:true};
  }));
  const coordinates=['e','n','lat','lon'];
  const compareOriginal=(historic,actual)=>{
    for(const key of coordinates.filter(key=>Object.hasOwn(historic,key))){
      near(actual[key],historic[key],key==='lat'||key==='lon'?1e-8:.01);
    }
  };
  for(const [i,historic] of history.entries()){
    const site=plan.sites[i];
    for(const k of ['id','h','A','B','C','added'])assert.equal(site?.[k],historic[k],`${historic.id} historic ${k}`);
    const old=waterSiteCheck(manifest.boundary,hydro,historic.e,historic.n,minShoreM);
    const move=moves.get(site.id);
    if(!move){
      assert(!old.reason,`${site.id} needs a declared relocation: ${old.reason}`);
      compareOriginal(historic,site);
      continue;
    }
    assert.equal(move.cohort,site.added?'legacy-added':'base',site.id);
    compareOriginal(historic,move.from);
    for(const key of coordinates)assert.equal(move.to[key],site[key],`${site.id} audit target ${key}`);
    const shifted=Math.hypot(move.from.e-move.to.e,move.from.n-move.to.n);
    assert(shifted>.01,`${site.id} audit reports a snap without moving the site`);
    near(move.displacementM,shifted,.001);
    const [rawBefore,publishedBefore,axisBefore]=move.originalWaterClearanceM;
    const [rawAfter,publishedAfter,axisAfter]=move.designWaterClearanceM;
    assert([rawBefore,publishedBefore,axisBefore,rawAfter,publishedAfter,axisAfter]
      .every(v=>Number.isFinite(v)&&v>=0),`${site.id} invalid audit distances`);
    assert.equal(move.from.shoreM,Math.min(rawBefore,publishedBefore),`${site.id} original recorded setback`);
    assert.equal(move.from.wet,move.from.shoreM===0,`${site.id} original recorded water classification`);
    assert.equal(move.from.centerlineM,axisBefore,`${site.id} original recorded river axis setback`);
    assert.equal(move.to.shoreM,site.shoreM,`${site.id} moved recorded setback`);
    assert.equal(move.to.wet,false,`${site.id} moved audit record is wet`);
    assert.equal(move.to.centerlineM,axisAfter,`${site.id} moved recorded river axis setback`);
    assert(site.shoreM<=Math.min(rawAfter,publishedAfter)+.001
      && Math.min(rawAfter,publishedAfter)-site.shoreM<=.101,`${site.id} moved setback rounding`);
    near(publishedBefore,old.wet?0:old.shoreDistanceM,.025);
    const final=waterSiteCheck(manifest.boundary,hydro,site.e,site.n,minShoreM);
    near(publishedAfter,final.shoreDistanceM,.025);
    assert(Math.min(rawAfter,publishedAfter)>=minShoreM&&axisAfter>=minCenterlineM,`${site.id} audit target violates setbacks`);
    const reasons=[];
    if(Math.min(rawBefore,publishedBefore)===0)reasons.push('in-water-or-on-shore');
    else if(Math.min(rawBefore,publishedBefore)<minShoreM)reasons.push('inside-shore-clearance');
    if(axisBefore<=minCenterlineM)reasons.push('inside-river-axis-clearance');
    if(!old.inCity)reasons.push('outside-municipality');
    assert(reasons.length>0,`${site.id} allowed position was moved without evidence`);
    assert.deepEqual(move.reason.split(', ').sort(),reasons.sort(),`${site.id} move reasons`);
    moves.delete(site.id);
  }
  assert.equal(moves.size,0,'Snap log contains sites outside the historical cohorts');
  assert(audit.moved.some(move=>move.id==='region-0170'&&move.reason.includes('in-water-or-on-shore')),
    'Historically wet Don site region-0170 was not documented as relocated');
  const additions=plan.sites.slice(history.length);
  assert.equal(audit.added.length,audit.newAdditions);
  assert.equal(additions.length,audit.newAdditions);
  for(const [i,t] of additions.entries()){
    const recorded=audit.added[i];
    assert.equal(t.id,`region-${String(history.length+i+1).padStart(4,'0')}`);
    for(const key of ['id',...coordinates,'shoreM'])assert.equal(recorded[key],t[key],`${t.id} new addition audit ${key}`);
    assert(typeof recorded.reason==='string'&&recorded.reason.length,`${t.id} missing addition evidence`);
  }
  return audit;
}

function checkUnresolved(p,audit,raw){
  const {grid:g,evidence,scenarios:{base,complete}}=p;
  const summary=evidence.unresolvedTwoWay;
  assert.deepEqual(summary,audit.unresolvedTwoWay,'Coverage plan / siting audit unresolved totals');
  for(const key of ['raster','cellRepresentatives','beyondOptimisticDryLandRadius',
    'beyondOptimisticDryLandRadiusRaster','beyondOptimisticDryLandRadiusCellRepresentatives']){
    assert(Number.isInteger(summary[key])&&summary[key]>=0,`Invalid unresolved count: ${key}`);
  }
  assert.equal(summary.raster,complete.twoWay.rasterUncovered);
  assert.equal(summary.cellRepresentatives,complete.twoWay.cellRepresentativeUncovered);
  assert.equal(summary.beyondOptimisticDryLandRadius,
    summary.beyondOptimisticDryLandRadiusRaster+summary.beyondOptimisticDryLandRadiusCellRepresentatives);
  assert(summary.beyondOptimisticDryLandRadiusRaster<=summary.raster
    && summary.beyondOptimisticDryLandRadiusCellRepresentatives<=summary.cellRepresentatives);
  assert.equal(evidence.allDeclaredSamplesTwoWay,summary.raster+summary.cellRepresentatives===0);
  near(evidence.exactAnalyticUncoveredM2,complete.twoWay.analyticUncoveredM2,1e-6);
  assert.equal(evidence.sampleMarginsUrl,'margins.csv');
  assert.equal(evidence.analyticZonesUrl,'uncovered.geojson');
  const [header,...rows]=read(cdir,evidence.sampleMarginsUrl).toString('utf8').trimEnd().split(/\r?\n/);
  assert.equal(header,'kind,e,n,class,base_bits,complete_bits,base_dl_db,base_ul_db,base_same_site_db,complete_dl_db,complete_ul_db,complete_same_site_db');
  const seen=new Set(), reps=new Set(), missedReps=[0,0];
  for(const row of rows){
    const [kind,x,y,cls,old,next,...margin]=row.split(',');
    assert([1,2,3,4].includes(+cls)&&Number.isFinite(+x)&&Number.isFinite(+y));
    assert.equal(margin.length,6);
    for(const [j,bits] of [+old,+next].entries()){
      assert(Number.isInteger(bits)&&bits>=0&&bits<8);
      assert((bits&4)===0||(bits&3)===3);
      for(let k=0;k<3;k++){
        const reported=margin[j*3+k], value=reported==='-inf'?-Infinity:Number(reported);
        assert(reported!==''&&!Number.isNaN(value));
        assert.equal((bits&(1<<k))!==0,value>=0,`${kind} (${x}, ${y}) reported margin vs bit ${j*3+k}`);
      }
    }
    if(kind==='cell-representative'){
      const key=`${x},${y}`;assert(!reps.has(key));reps.add(key);
      if(!(old&4))missedReps[0]++;
      if(!(next&4))missedReps[1]++;
    }else{
      assert.equal(kind,'uncovered-raster');assert(!(next&4));
      const col=(+x-g.west)/g.step-.5,r=(+y-g.south)/g.step-.5;
      assert(Number.isInteger(col)&&Number.isInteger(r)&&col>=0&&col<g.cols&&r>=0&&r<g.rows);
      const ix=r*g.cols+col;
      assert(!seen.has(ix));seen.add(ix);
      assert.equal(raw[ix],(+old)|(+next<<3),`Uncovered margin row vs raster at (${x}, ${y})`);
    }
  }
  assert.equal(reps.size,evidence.cellRepresentativeSamples);
  assert.deepEqual(missedReps,[base.twoWay.cellRepresentativeUncovered,summary.cellRepresentatives]);
  assert.equal(seen.size,summary.raster,'All failed raster cells must have a unique margin row');
  const areas=new Map();
  const zones=json(cdir,evidence.analyticZonesUrl);
  assert.equal(zones.type,'FeatureCollection');
  for(const feature of zones.features){
    const {scenario,direction,classId,uncoveredM2}=feature.properties;
    assert(['base','complete'].includes(scenario)&&['DL','UL','twoWay'].includes(direction)
      &&[1,2,3,4].includes(classId)&&Number.isFinite(uncoveredM2)&&uncoveredM2>0);
    assert(['Polygon','MultiPolygon'].includes(feature.geometry.type));
    const key=`${scenario}/${direction}`;
    areas.set(key,(areas.get(key)??0)+uncoveredM2);
  }
  for(const [name,scenario] of Object.entries({base,complete}))for(const dir of ['DL','UL','twoWay']){
    near(areas.get(`${name}/${dir}`)??0,scenario[dir].analyticUncoveredM2,1e-6);
  }
}

function checkHydro(manifest){
  const bytes=read(root,'region/hydro.json'),h=JSON.parse(bytes);
  assert.equal(sha(bytes),'6d5b482b7578e386c0602fc502d19efacaacef644fc35d25aa2c1b334b5cbce3');
  assert.equal(h.version,1);assert.equal(h.crs,manifest.crs);
  assert.deepEqual(h.originUTM,manifest.originUTM);assert.deepEqual(h.extent,manifest.extent);
  assert.equal(h.source.license,'ODbL-1.0');
  let net=0,holes=0;const [w,s,e,n]=h.extent;
  for(const [outer,...inner] of h.polygons){
    for(const ring of [outer,...inner]){
      assert(ring.length>=4);assert.deepEqual(ring[0],ring.at(-1));
      assert(ring.every(([x,y])=>x>=w&&x<=e&&y>=s&&y<=n));
    }
    net+=area(outer)-inner.reduce((sum,r)=>sum+area(r),0);holes+=inner.length;
  }
  assert.deepEqual([h.polygons.length,holes],[213,26]);near(net,h.validation.publishedWaterM2,1);
  // Independent coordinates: three points on the Don centerline, then the
  // theatre square, stadium and a real island within the river's outer ring.
  const wet=(x,y)=>inBounds({coordinates:h.polygons},x,y);
  assert([[4720,-5751],[389,-8207],[15012,-2880]].every(([x,y])=>wet(x,y)));
  assert([[8395,-3212],[7866,-5272],[11809,-5618]].every(([x,y])=>!wet(x,y)));
  console.log(`✓ Берега OSM: ${h.polygons.length} водных полигонов, ${holes} внутренних колец; русло Дона, суша и остров проверены`);
}

export function checkBase(){
  const m=json(bdir,'manifest.json'), receipt=json(bdir,'receipt.json');
  assert.equal(m.version,1);assert.equal(m.crs,'EPSG:32637');assert.deepEqual(m.originUTM,[548000,5234000]);
  assert.equal(m.boundaryRelation,964255);assert.equal(m.boundary.type,'MultiPolygon');
  near(m.boundary.coordinates.reduce((n,p)=>n+area(p[0])-p.slice(1).reduce((s,r)=>s+area(r),0),0)/1e6,m.boundaryAreaKm2,.00002);
  assert.equal(receipt.status,'PASS');assert.equal(Object.keys(receipt.assets).length,310);
  for(const [path,f] of Object.entries(receipt.assets)){
    assert(!path.includes('..')&&!path.startsWith('/'));
    const bytes=read(bdir,path);assert.equal(bytes.length,f.bytes,path);assert.equal(sha(bytes),f.sha256,path);
  }
  const ids=new Set(), sources={height:0,levels:0,assumed:0};let holes=0,multipart=0,encodedArea=0;
  assert.equal(m.tiles.length,306);
  for(const t of m.tiles){
    const tile=json(bdir,t.url);assert.equal(tile.scale,0.1);assert.equal(t.count,tile.buildings.length);
    for(const [id,h,source,polys] of tile.buildings){
      assert(Number.isInteger(id)&&id>0&&!ids.has(id));ids.add(id);assert(Object.hasOwn(sources,source));sources[source]++;
      assert(Number.isFinite(h)&&h>0);assert(polys.length>0);if(polys.length>1)multipart++;
      for(const poly of polys){
        holes+=poly.length-1;
        poly.forEach((r,idx)=>{
          assert(r.length>=6&&r.length%2===0&&r.every(Number.isInteger));
          // Use original integer vertices. Ring closure is implicit; holes subtract.
          let s=0;for(let i=0,j=r.length-2;i<r.length;j=i,i+=2)s+=r[j]*r[i+1]-r[i]*r[j+1];
          assert(s!==0);encodedArea+=(idx?-1:1)*Math.abs(s)*.5*tile.scale**2;
        });
      }
    }
  }
  assert.equal(ids.size,130653);assert.deepEqual(sources,m.counts.heightSources);
  assert.equal(holes,161);assert.equal(multipart,94);near(encodedArea,m.counts.encodedFootprintSumM2,2);
  assert(m.counts.clippedFootprintUnionM2<=m.counts.clippedFootprintSumM2);
  const overview=json(bdir,m.overview.url);assert(overview.buildings.every(b=>ids.has(b[0])));
  assert.equal(overview.buildings.length,1163);
  const t=m.terrain,d=read(bdir,t.url);assert.equal(d.length,2*t.rows*t.cols);
  let lo=Infinity,hi=-Infinity;for(let i=0;i<d.length;i+=2){const z=d.readInt16LE(i);assert(z!==-32768);lo=Math.min(lo,z);hi=Math.max(hi,z);}
  assert.deepEqual([lo,hi],[t.minM,t.maxM]);assert.deepEqual([t.cols,t.rows,t.step],[426,305,80]);
  for(const s of receipt.terrainChecks.samples){
    const i=(s.xy[1]-t.south)/t.step*t.cols+(s.xy[0]-t.west)/t.step;
    assert(Number.isInteger(i));near(d.readInt16LE(2*i),s.hgtBilinearM,.50001);
  }
  checkHydro(m);
  console.log(`✓ 3D-основа: уникальных контуров — ${ids.size}, внутренних колец — ${holes}, тайлов — ${m.tiles.length}; проверены площади, высоты и контрольные точки SRTM (${lo}…${hi} м)`);
  return m;
}

export function checkPlan(m){
  const p=json(cdir,'plan.json'), {grid:g,evidence:e,scenarios:s}=p, a=s.base, b=s.complete;
  assert.deepEqual(p.originUTM,m.originUTM);assert.equal(p.epsg,32637);
  assert.deepEqual([p.parameters.band,...p.parameters.ratesMbps],['LTE B20',2,.256]);
  assert.deepEqual(g.legend,{baseDL:1,baseUL:2,baseTwoWay:4,completeDL:8,completeUL:16,completeTwoWay:32,outside:255});
  assert.equal(g.step,20);assert.equal(g.encoding,'row-south-to-north-u8');
  assert.equal(a.count,525);assert.equal(a.addedCount,0);assert.deepEqual(a.layerCounts,{A:525,B:486,C:117});
  assert.equal(p.sites.length,b.count);assert.equal(b.addedCount,b.count-a.count);
  assert.equal(new Set(p.sites.map(s=>s.id)).size,b.count);assert.equal(e.cellRepresentativeSamples,1593);
  checkSiteExports(p.sites);
  const hydro=json(root,'region/hydro.json').polygons;
  const clearanceM=p.siting?.minShoreM??60;
  const violations=[];
  for(const t of p.sites){
    const [x,y]=localUTM(t.lon,t.lat,m.originUTM);
    near(t.e,x,.01);near(t.n,y,.01);
    for(const [name,east,north] of [['local',t.e,t.n],['WGS84',x,y]]){
      const {reason,shoreDistanceM}=waterSiteCheck(m.boundary,hydro,east,north,clearanceM);
      if(reason)violations.push(`${t.id} (${t.added?'added':'baseline'}, ${name}: ${reason}, ${shoreDistanceM.toFixed(2)} m)`);
    }
  }
  assert(!violations.length,`Undry or insufficiently inland sites (${clearanceM} m from all OSM shores):\n${violations.join('\n')}`);
  assert(p.siting,'Missing declared siting policy and historical relocation audit');
  const audit=checkRelocations(p,m,hydro);
  for(const [i,t] of p.sites.entries()){
    assert([25,30,35,40].includes(t.h)&&t.A);assert.deepEqual(t.azimuths,[30,150,270]);
    const {shoreDistanceM}=waterSiteCheck(m.boundary,hydro,t.e,t.n,clearanceM);
    assert(Number.isFinite(t.shoreM)&&t.shoreM>=clearanceM&&t.shoreM<=shoreDistanceM+.01,
      `${t.id} reported shore setback disagrees with public water geometry`);
    if(i<a.count)assert.equal(t.added,false);
    else {assert(t.added&&!t.B&&!t.C);}
  }
  const raw=read(cdir,g.url), count=[0,0,0,0,0,0];assert.equal(raw.length,g.cols*g.rows);
  let inside=0,samples=0;
  for(let i=0;i<raw.length;i++){
    const v=raw[i];
    // Independent ray crossing on a deterministic, geographically distributed subset.
    if(i%4093===0){const x=g.west+(i%g.cols+.5)*g.step,y=g.south+(Math.floor(i/g.cols)+.5)*g.step;
      assert.equal(v!==255,inBounds(m.boundary,x,y),`coverage registration at ${x},${y}`);samples++;}
    if(v===255)continue;inside++;assert(v>=0&&v<64);
    const old=v&7,next=(v>>3)&7;assert.equal(old&next,old);
    for(const bits of [old,next])assert(!(bits&4)||((bits&3)===3));
    for(let k=0;k<6;k++)if(v&(1<<k))count[k]++;
  }
  assert(samples>400);assert.equal(inside,e.rasterMunicipalSamples);
  assert.equal(inside,889481,'Siting restrictions must not shrink the historical municipal receiver raster');
  for(const [x,y] of [[4720,-5751],[389,-8207],[15012,-2880]]){
    const col=Math.floor((x-g.west)/g.step),row=Math.floor((y-g.south)/g.step);
    const eCell=g.west+(col+.5)*g.step,nCell=g.south+(row+.5)*g.step;
    assert(inBounds({coordinates:hydro},eCell,nCell),'Don coverage control must be a wet receiver');
    const cell=raw[row*g.cols+col];
    assert(cell!==255&&(cell&g.legend.completeTwoWay),`Water receiver (${eCell}, ${nCell}) was masked or failed`);
  }
  near(inside*g.step**2/1e6,m.boundaryAreaKm2,.15);
  assert(a.twoWay.rasterUncovered>b.twoWay.rasterUncovered,'The complete plan must improve the repaired baseline');
  for(const [j,obj] of [a,b].entries())for(const [k,dir] of ['DL','UL','twoWay'].entries()){
    const v=obj[dir];assert.equal(count[3*j+k],v.rasterCovered);assert.equal(inside-count[3*j+k],v.rasterUncovered);
    near(v.analyticCoveredKm2+v.analyticUncoveredM2/1e6,e.areaKm2,1e-6);
  }
  assert.equal(b.twoWay.cellRepresentativeUncovered,0);
  checkUnresolved(p,audit,raw);
  assert(b.twoWay.minimumPassingMarginDb>=0);
  const plates=join(root,'region/plates'), meta=json(plates,'provenance.json');
  for(const name of ['plan.webp','street.webp']){
    const r=meta[name];assert.equal(sha(read(plates,name)),r.sha256);
    for(const [rel,digest] of Object.entries(r.sourceSHA)){
      assert(rel.startsWith('public/data/region/')&&!rel.includes('..'));
      assert.equal(sha(read(root,rel.slice('public/data/'.length))),digest,rel);
    }
  }
  assert.deepEqual([meta.orientationChecks.baseTwoWayCells,meta.orientationChecks.completeTwoWayCells],[count[2],count[5]]);
  assert.equal(meta['street.webp'].heightExaggeration,3);assert.equal(meta['street.webp'].sites,8);
  console.log(`✓ Отдельный опыт покрытия B20 (не пятилетний план): ${a.count} → ${b.count} площадок, ${inside} внутригородских точек 20 м и ${e.cellRepresentativeSamples} контрольных точек; непокрытых DL+UL: ${a.twoWay.rasterUncovered} → ${b.twoWay.rasterUncovered}`);
  const demand=checkDemand(m,p);
  checkDemandCoverage(m,demand,p,raw);
}

if (process.argv[1] && basename(process.argv[1])==='check-region.mjs'){
  const m=checkBase();if(!process.argv.includes('--base-only'))checkPlan(m);
}
