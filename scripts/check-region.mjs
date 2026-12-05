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
  const original=json(root,'city/city.json').sites[0];
  for(const [i,t] of p.sites.entries()){
    assert([25,30,35,40].includes(t.h)&&t.A);assert.deepEqual(t.azimuths,[30,150,270]);
    if(i<a.count){assert.equal(t.added,false);near(t.lat,+original[i].lat,1e-8);near(t.lon,+original[i].lon,1e-8);}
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
  near(inside*g.step**2/1e6,m.boundaryAreaKm2,.15);
  assert.deepEqual([a,b].map(x=>x.twoWay.rasterUncovered>0),[true,false]);
  for(const [j,obj] of [a,b].entries())for(const [k,dir] of ['DL','UL','twoWay'].entries()){
    const v=obj[dir];assert.equal(count[3*j+k],v.rasterCovered);assert.equal(inside-count[3*j+k],v.rasterUncovered);
    near(v.analyticCoveredKm2+v.analyticUncoveredM2/1e6,e.areaKm2,1e-6);
  }
  assert(e.allDeclaredSamplesTwoWay);assert.equal(b.twoWay.cellRepresentativeUncovered,0);
  assert(b.twoWay.analyticUncoveredM2<1,`Unreported analytic gap of ${b.twoWay.analyticUncoveredM2} m²`);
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
  console.log(`✓ 3D-план: ${a.count} → ${b.count} площадок, ${inside} внутригородских точек 20 м и ${e.cellRepresentativeSamples} контрольных точек; непокрытых DL+UL: ${a.twoWay.rasterUncovered} → ${b.twoWay.rasterUncovered}`);
}

if (process.argv[1] && basename(process.argv[1])==='check-region.mjs'){
  const m=checkBase();if(!process.argv.includes('--base-only'))checkPlan(m);
}
