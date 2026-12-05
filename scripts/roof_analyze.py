#!/usr/bin/env python3
"""Published common-grid measurements from native Radio Mobile binary exports."""
from collections import deque
import csv
import hashlib
import json
import math
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image

SITE=Path(__file__).resolve().parents[1]
P=SITE/"public/data/research"
N={"k":"http://www.opengis.net/kml/2.2"}
R=6371000
SHAPE=(50,50)
SAFE=200
LINKS=("DL","UL","twoWay")
SCENARIOS=("baseline","roofs")
STYLE={0:("Ни один сценарий","#ebedf0"),1:("Покрытие потеряно при переносе","#b34b13"),
       2:("Покрытие появилось при переносе","#176aab"),3:("Покрытие в обоих","#498d65"),
       255:("Исключённая ближняя зона","#c0c3c6")}
LIMITS=[
    "Рассчитан эффект переноса трёх координат при равной высоте AGL: это не эксперимент по увеличению высоты антенн.",
    "OSM содержит 14 этажей, но не измеренные высоты. Оценка 42 м (3 м/этаж) плюс условное крепление 2 м; доступ, несущая способность и наличие прав не проверялись.",
    "Это бинарные пороги принятой мощности, не абсолютный SINR и не прогноз трафика. Нет моделирования новых межсотовых помех и совместной нагрузки.",
    "Только SRTM и одинаковые секторные огибающие, без фасадов и локальной застройки. Высота DEM меняется при переносе; это часть исследуемого эффекта.",
    "Участок выбран заранее по границам B; результат относится только к этой конфигурации, не ко всем кровлям Ростова.",
    "Общая область сравнения исключает 200 м вокруг каждой из шести позиций. Радиальные оценки начинаются с 200 м и цензурируются границей участка.",
    "Бинарный результат близок к порогу с дискретностью нативного растра; новые карты не интерполируют и не восстанавливают значения дБм.",
]


def load(name):
    return json.loads((P/name).read_text())


def dump(name,d):
    (P/name).write_text(json.dumps(d,ensure_ascii=False,indent=2)+"\n")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rect(kml):
    root=ET.parse(kml)
    return [float(root.find(".//k:"+k,N).text) for k in ("west","south","east","north")]


def read_native(j, site):
    f=P/j["nativeMask"]
    assert j["exitCode"]==0 and sha(f)==j["maskSha256"]
    a=np.asarray(Image.open(f).convert("RGBA"))
    green=np.all(a==[0,255,0,255],axis=2)
    white=np.all(a==[255,255,255,0],axis=2)
    assert np.all(green|white), (f.name,np.unique(a.reshape(-1,4),axis=0).tolist()[:20])
    assert 0<np.sum(green)<green.size, f.name
    bounds=rect(f.with_suffix(".kml"))
    w,s,e,n=bounds
    assert abs((n+s)/2-site["lat"])<=1e-5 and abs((e+w)/2-site["lon"])<=1e-5
    log=f.with_suffix(".log").read_text()
    assert all(x in log for x in ("ELEVATION","COMPUTE_COV","SAVE_PIC","END"))
    el=float(re.search(r"SRTM=\s*(-?[\d.]+)",log).group(1))
    return green,bounds,el


def sample(native, bounds, lon, lat):
    w,s,e,n=bounds
    h,ww=native.shape
    x=np.floor((np.asarray(lon)-w)/(e-w)*ww).astype(int)
    y=np.floor((n-np.asarray(lat))/(n-s)*h).astype(int)
    assert np.all((0<=x)&(x<ww)&(0<=y)&(y<h)), "Outside source-mask intersection"
    return native[y,x]


def connected(mask, seed):
    reached=mask&seed
    q=deque(map(tuple,np.argwhere(reached)))
    h,w=mask.shape
    while q:
        y,x=q.popleft()
        for a,b in ((y-1,x),(y+1,x),(y,x-1),(y,x+1)):
            if 0<=a<h and 0<=b<w and mask[a,b] and not reached[a,b]:
                reached[a,b]=True;q.append((a,b))
    return reached


def color(hexcode):
    return [int(hexcode[i:i+2],16) for i in (1,3,5)]


def write_map(name,codes,palette):
    out=np.zeros((*codes.shape,4),np.uint8)
    for k,v in palette.items():out[codes==k]=color(v)+[255]
    Image.fromarray(out).save(P/name)


def main():
    d=load("inputs.json")
    verified=load("osm_sites.json")["selectionEvidence"]
    jobs=load("jobs.json")
    sites=[dict(s,**verified.get(s["id"],{})) for s in d["sites"]]
    ns={s["id"]:s for s in sites}
    assert len(jobs)==12 and len(ns)==6
    w,s,e,n=d["bounds"]
    H,W=SHAPE
    xedge=np.linspace(w,e,W+1);yedge=np.linspace(n,s,H+1)
    xx,yy=np.meshgrid((xedge[:-1]+xedge[1:])/2,(yedge[:-1]+yedge[1:])/2)
    areas=(R*R*math.radians((e-w)/W)*(np.sin(np.radians(yedge[:-1]))-
           np.sin(np.radians(yedge[1:])))/1e6)
    def area(mask):return float(np.sum(areas[:,None]*mask))
    ky=math.pi*R/180
    kx=ky*math.cos(math.radians((n+s)/2))
    def dist(site):return np.hypot((xx-site["lon"])*kx,(yy-site["lat"])*ky)
    distances={site["id"]:dist(site) for site in sites}
    safe=np.logical_and.reduce([v>=SAFE for v in distances.values()])
    assert safe.any()
    raw={}
    resampled={}
    native_dimensions=[]
    all_bounds=[]
    for job in jobs:
        site=ns[job["site"]]
        a,b,el=read_native(job,site)
        all_bounds.append(b)
        assert b[0]<=w and b[1]<=s and b[2]>=e and b[3]>=n
        raw[site["id"],job["link"]]=(a,b)
        resampled[site["id"],job["link"]]=sample(a,b,xx,yy)
        site["demGroundM"]=el
        site["antennaAmslM"]=el+site["heightAglM"]
        native_dimensions.append({"source":job["nativeMask"],"shape":list(a.shape),"bounds":b,
                                  "srtmGroundM":el,"nativeCoveredPixels":int(a.sum())})
    for site in sites:
        id=site["id"]
        resampled[id,"twoWay"]=resampled[id,"DL"]&resampled[id,"UL"]
    radial=[]
    for site in sites:
        id=site["id"]
        for angle in range(0,360,5):
            step=np.arange(SAFE,1601,20)
            a=math.radians(angle)
            lon=site["lon"]+step*math.sin(a)/kx
            lat=site["lat"]+step*math.cos(a)/ky
            valid=(lon>=w)&(lon<e)&(lat>=s)&(lat<n)
            # Convex district: once outside, all later points are outside.
            if not valid[0]: continue
            step,lon,lat=step[valid],lon[valid],lat[valid]
            cover={l:sample(*raw[id,l],lon,lat) for l in ("DL","UL")}
            cover["twoWay"]=cover["DL"]&cover["UL"]
            for l,c in cover.items():
                fail=np.flatnonzero(~c)
                if len(fail):
                    i=int(fail[0])
                    radius=int(step[i-1]) if i else None
                    status="observed_outage" if i else "initial_outage"
                else:
                    radius=int(step[-1]);status="right_censored"
                radial.append(dict(site=id,scenario=site["scenario"],link=l,bearingDeg=angle,
                                   firstOutageRadiusLowerM=radius,status=status,
                                   lastInDistrictSampleM=int(step[-1])))
    with (P/"radials.csv").open("w",newline="") as f:
        wr=csv.DictWriter(f,fieldnames=list(radial[0]));wr.writeheader();wr.writerows(radial)
    maps=[];results=[];changes=[];grid={};redundancy={};paired=[]
    for link in LINKS:
        network={}; counts={}
        for scenario in SCENARIOS:
            ids=[site["id"] for site in sites if site["scenario"]==scenario]
            counts[scenario]=np.sum([resampled[id,link] for id in ids],axis=0).astype(np.int8)
            network[scenario]=np.logical_or.reduce([resampled[id,link] for id in ids])&safe
            seeds=np.logical_or.reduce([resampled[id,link]&(distances[id]>=SAFE)&(distances[id]<=300) for id in ids])&safe
            conn=connected(network[scenario],seeds)
            assert not (conn & ~network[scenario]).any()
            name=f"{link}_{scenario}.png"
            mask=np.where(safe,network[scenario],255).astype(np.uint8)
            write_map(name,mask,{0:"#ebedf0",1:"#498d65",255:"#c0c3c6"})
            maps.append(dict(id=f"{link}-{scenario}",label=f"{link}: {'сетка' if scenario=='baseline' else 'крыши'}",
                             scenario=scenario,link=link,path=name,bounds=d["bounds"],kind="coverage",
                             legend=[dict(value=i,label=l,color=c) for i,l,c in
                                     [(0,"Не покрыто","#ebedf0"),(1,"Покрыто","#498d65"),(255,"Ближняя зона","#c0c3c6")]]))
            r=[r for r in radial if r["scenario"]==scenario and r["link"]==link]
            observed=sorted([x for x in r if x["status"]!="right_censored"],
                            key=lambda x:x["firstOutageRadiusLowerM"] or 0)
            results.append(dict(scenario=scenario,link=link,coveredKm2=area(network[scenario]),
                                coveredPct=area(network[scenario])/area(safe)*100,
                                coveredCells=int(network[scenario].sum()),effectiveCellCount=int(safe.sum()),
                                connectedKm2=area(conn),connectedPct=area(conn)/area(safe)*100,
                                connectedCells=int(conn.sum()),
                                passingSiteCountHistogram={num:int(((counts[scenario]==num)&safe).sum()) for num in range(4)},
                                observedDirections=len(r),censoredDirections=sum(x["status"]=="right_censored" for x in r),
                                initialOutageDirections=sum(x["status"]=="initial_outage" for x in r),
                                outsideAtStartDirections=216-len(r),worstDirections=observed[:3]))
        b,rr=network["baseline"],network["roofs"]
        code=np.where(safe,b.astype("uint8")+2*rr,255).astype("uint8")
        name=f"{link}_change.png"
        write_map(name,code,{k:c for k,(_,c) in STYLE.items()})
        legend=[dict(value=k,label=l,color=c) for k,(l,c) in STYLE.items()]
        maps.append(dict(id=f"{link}-change",label=f"{link}: появление / потеря",link=link,
                         scenario="comparison",path=name,bounds=d["bounds"],kind="change",legend=legend))
        grid[link]=code.ravel().tolist()
        g,l=area(code==2),area(code==1)
        delta=area(rr)-area(b)
        assert abs(delta-(g-l))<1e-9
        changes.append(dict(link=link,gainKm2=g,lossKm2=l,netKm2=delta,netPercentagePoints=delta/area(safe)*100,
                            bothKm2=area(code==3),neitherKm2=area(code==0),excludedKm2=area(~safe),
                            gainCells=int((code==2).sum()),lossCells=int((code==1).sum()),
                            bothCells=int((code==3).sum()),neitherCells=int((code==0).sum()),
                            effectiveCellCount=int(safe.sum())))
        difference=counts["roofs"]-counts["baseline"]
        rc=np.where(safe,difference+3,255).astype(np.uint8)
        red_style=["#781d0b","#a53c15","#cb7954","#ebedf0","#74a5c5","#3279a9","#124367"]
        name=f"{link}_redundancy.png"
        write_map(name,rc,{**dict(enumerate(red_style)),255:"#c0c3c6"})
        maps.append(dict(id=f"{link}-redundancy",label=f"{link}: изменение числа доступных БС",
                         scenario="comparison",link=link,path=name,bounds=d["bounds"],kind="redundancy",
                         legend=[dict(value=i,label=f"{i-3:+d} БС",color=c) for i,c in enumerate(red_style)]
                               +[dict(value=255,label=STYLE[255][0],color=STYLE[255][1])]))
        redundancy[link]={"baseline":np.where(safe,counts["baseline"],-1).ravel().tolist(),
                          "roofs":np.where(safe,counts["roofs"],-1).ravel().tolist(),
                          "differenceCode":rc.ravel().tolist()}
        changes[-1].update(redundancyGainKm2=area(safe&(difference>0)),redundancyLossKm2=area(safe&(difference<0)),
                           averagePassingSiteDelta=float(np.sum(areas[:,None]*difference*safe)/area(safe)))
        for i in range(1,4):
            g1=resampled[f"G{i}",link]&safe; r1=resampled[f"R{i}",link]&safe
            paired.append({"pairId":i,"link":link,"baselineKm2":area(g1),"roofKm2":area(r1),
                           "gainKm2":area(r1&~g1),"lossKm2":area(g1&~r1)})
    common=[max(b[0] for b in all_bounds),max(b[1] for b in all_bounds),
            min(b[2] for b in all_bounds),min(b[3] for b in all_bounds)]
    grid_meta={"width":W,"height":H,"bounds":d["bounds"],"boundsOrder":["west","south","east","north"],
               "order":"row-major north to south, west to east", "origin":"northwest",
               "spacingDeg":{"longitude":(e-w)/W,"latitude":(n-s)/H},
               "nominalSpacingM":{"eastWest":(e-w)*kx/W,"northSouth":(n-s)*ky/H},
               "encoding":"0=neither,1=baseline,2=roofs,3=both,255=excluded",
               "bitOrder":{"bit0":"baseline","bit1":"roofs","255":"excluded, not a bitmask"},
               "valueMeaning":{"0":"neither","1":"baseline only (loss on relocation)","2":"roofs only (gain on relocation)",
                               "3":"both","255":"excluded common nearfield"},
               "effectiveCellCount":int(safe.sum()),"cellCount":W*H}
    dump("grid.json",{**grid_meta,"bands":grid,"redundancy":redundancy,
                      "redundancyEncoding":"baseline/roofs: counts 0–3 passing sites, -1 excluded; differenceCode: roofs-baseline+3 on valid cells, 255 excluded.",
                      "operational":"Cell idx=row*width+col; col=floor((lon-west)/dLon); row=floor((north-lat)/dLat). Sample centres at col/row+0.5."})
    dump("measurement.json",{"nativeRasters":native_dimensions,"sourceBoundsIntersection":common,
                             "analysisKm2":area(np.ones(SHAPE,bool)),"commonValidKm2":area(safe),
                             "nearfieldExcludedKm2":area(~safe),"commonValidCells":int(safe.sum()),"changes":changes,
                             "pairedSiteChanges":paired})
    index={"schemaVersion":1,"title":"Размещение БС на высоких крышах: B3, район B",
           "status":"complete-native","band":"LTE B3 FDD","frequency":{"dlMHz":d["links"]["DL"]["frequencyMHz"],
                       "ulMHz":d["links"]["UL"]["frequencyMHz"]},
           "source":{"engine":"Radio Mobile","version":"11.6.8","provenance":"provenance.json"},
           "limitations":LIMITS,"bounds":d["bounds"],
           "scenarios":[{"id":"baseline","label":"Геометрическая схема","description":"Три фиксированные вершины треугольника, 44 м AGL."},
                        {"id":"roofs","label":"Кандидатные крыши","description":"Три отдельные крыши OSM с 14 этажами, те же 44 м AGL."}],
           "sites":sites,"results":results,"changes":changes,"maps":maps,
           "grid":{"path":"grid.json",**grid_meta},
           "assets":{"methods":"methods.json","provenance":"provenance.json","radials":"radials.csv",
                     "measurements":"measurement.json","jobs":"jobs.json","osm":"osm_sites.json"}}
    dump("index.json",index)
    dump("methods.json",{"scanArea":"Fixed district B WGS84 bounds; intersection-subset of all twelve native extents.",
                         "coordinates":"Cell centres sampled in each native GroundOverlay using floor; no dBm reconstruction.",
                         "thresholds":d["links"],"twoWay":"At least one same site passes DL AND UL; never combine different serving sites.",
                         "safeRadiusM":SAFE,"connected":"4-neighbour flood from covered common-domain cells 200–300m of a passing site.",
                         "radial":"Each own-site mask every 5°, every 20m from 200m until district edge. No sample at 0m.",
                         "worstDirections":"Initial outages first, then smallest observed lower bound; exclude right-censored.",
                         "model":"Native Radio Mobile batch polar0..360, LOS2, 50% situation, no land cover, 4km/40m.",
                         "sourceMasks":"Opaque pure green=covered, fully transparent white=not covered.",
                         "area":"Spherical per-row cell area integrated over common mask; percentage denominator=common valid area."})
    print(json.dumps({"validKm2":area(safe),"changes":changes,"results":[{k:r[k] for k in ("scenario","link","coveredPct","connectedPct","initialOutageDirections","censoredDirections")} for r in results]},indent=2))


if __name__=="__main__":
    main()
