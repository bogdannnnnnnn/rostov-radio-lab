#!/usr/bin/env python3
"""Prepare and run fresh official Radio Mobile paired rooftop jobs in an owned isolate."""
import argparse
import csv
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import shutil
import subprocess

SITE = Path(__file__).resolve().parents[1]
DATA = SITE / "public/data/research"
OFFSETS = [(-520, -360), (520, -360), (0, 600)]
HEAD = ["Picture file","System Gain","Antenna file","Antenna azimuth","Antenna tilt",
        "Antenna height","Elevation ASL","Mobile antenna height","Frequency","Latitude",
        "Longitude","Map resolution","Maximum range","Colour","SRTM path","Landcover path",
        "Tx Power for SIG file","Landheight.dat","Percentage Variability","Rainbow colour file",
        "Rainbow range dB","Azimuth from","Azimuth to","Line Of Sight Mode (LOS)"]


def existing(path):
    with path.open() as f:
        return list(csv.DictReader(f))


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(f.read()).hexdigest()


def inside(x, y, ring):
    return sum((p[1] > y) != (q[1] > y) and
               x < (q[0]-p[0])*(y-p[1])/(q[1]-p[1])+p[0]
               for p, q in zip(ring, ring[1:])) % 2 == 1


def centre(ring):
    # Work in translated coordinates to avoid cancellation in tiny polygons.
    x0, y0 = ring[0]
    r = [(x-x0,y-y0) for x,y in ring]
    a = cx = cy = 0
    for (x,y),(u,v) in zip(r,r[1:]):
        z=x*v-y*u
        a+=z; cx+=(x+u)*z; cy+=(y+v)*z
    return x0+cx/(3*a), y0+cy/(3*a)


def prepare(lab):
    DATA.mkdir(parents=True, exist_ok=True)
    d = next(r for r in existing(lab/"geo/districts/selection.csv") if r["role"]=="B")
    bounds = [float(d[k]) for k in ("minlon","minlat","maxlon","maxlat")]
    w,s,e,n = bounds
    lat,lon = float(d["latitude"]),float(d["longitude"])
    m = 111194.92664
    k = m * math.cos(math.radians(lat))
    baseline = [(lon+x/k,lat+y/m) for x,y in OFFSETS]
    buildings = lab/"geo/buildings.geojson"
    cand=[]
    allf=json.loads(buildings.read_text())["features"]
    for index,f in enumerate(allf):
        p,g=f["properties"],f["geometry"]
        if str(p.get("building:levels")) not in ("14","14.0"): continue
        polys = [g["coordinates"]] if g["type"]=="Polygon" else g["coordinates"]
        for polygon in polys:
            ring=polygon[0]
            if not any(w<=x<=e and s<=y<=n for x,y in ring): continue
            x,y=centre(ring)
            if not (w<x<e and s<y<n and inside(x,y,ring) and not any(inside(x,y,h) for h in polygon[1:])): continue
            if p.get("height") and not (41 <= float(str(p["height"]).split()[0]) <= 44): continue
            cand.append((x,y,index,p,polygon))
    assert len(cand)>=3
    def dist(a,b):return math.hypot((a[0]-b[0])*k,(a[1]-b[1])*m)
    selected=min(itertools.permutations(cand,3),key=lambda trio:sum(dist(a,b) for a,b in zip(baseline,trio)))
    assert len({c[2] for c in selected})==3
    sites=[]
    for i,(base,c) in enumerate(zip(baseline,selected),1):
        x,y,index,p,polygon=c
        sites += [dict(id=f"G{i}",pairId=i,scenario="baseline",lon=base[0],lat=base[1],heightAglM=44,movementM=0,
                       geometricOffsetM=list(OFFSETS[i-1])),
                  dict(id=f"R{i}",pairId=i,scenario="roofs",lon=x,lat=y,heightAglM=44,movementM=dist(base,c),
                       levels=14,osmHeightTag=p.get("height"),roofEstimatedM=42,mastAssumedM=2,
                       sourceFeatureIndex=index,osmRelationId=p.get("relation_id"),footprint=polygon)]
    profile=next(r for r in existing(lab/"results/layers/B/coverage.csv") if r["class"]=="urban")
    budget={r["item"]:r for r in existing(lab/"results/layers/B/budget_TR37910.csv")}
    passport=existing(lab/"results/layers/B/passport.csv")[0]
    links={}
    for link in ("DL","UL"):
        margin=float(profile[f"margin{link}_dB"])
        threshold=float(budget["22"][link])+margin
        net=float(budget["3"][link])+float(budget["4+5"][link])-float(budget["8"][link])+float(budget["11"][link])-float(budget["12"][link])
        mapl=float(profile[f"MAPL_{link}_dB"])
        assert abs(net-threshold-mapl)<1e-8
        links[link]={"frequencyMHz":float(passport[f"f{link}"])*1000,"thresholdTotalDbm":threshold,
                     "systemGainDb":mapl,"marginDb":margin,"occupiedBandwidthHz":float(budget["17"][link])}
    out={"districtRole":"B","bounds":bounds,"sites":sites,"links":links,
         "osmBuildingSource":{"file":"geo/buildings.geojson","sha256":sha(buildings)},
         "districtSource":{"file":"geo/districts/selection.csv","sha256":sha(lab/"geo/districts/selection.csv")},
         "dem":{"file":"results/maps/terrain/N47E039.hgt","sha256":sha(lab/"results/maps/terrain/N47E039.hgt")},
         "configuredResolutionM":40,"rangeKm":4,"sectorAzimuths":[30,150,270],
         "mobileHeightM":1.5,"variabilityPercent":50,"losMode":2}
    (DATA/"inputs.json").write_text(json.dumps(out,indent=2)+"\n")
    return out


def run(inp, lab, bottles, bottle, wine):
    assert "rostov-site-" in str(bottles.resolve()), "Use a dedicated research isolate, never other bottles"
    work=bottles/bottle/"drive_c/RoofLab"
    assert (work/"rmweng.exe").is_file() and (work/"msvbvm60.dll").is_file()
    native=DATA/"native"; native.mkdir(exist_ok=True)
    for n in ("srtm","out","antenna"): (work/n).mkdir(exist_ok=True)
    shutil.copy2(lab/"results/maps/terrain/N47E039.hgt", work/"srtm/N47E039.hgt")
    assert not any((work/"out"/f"{site['id']}_{link}.png").exists()
                   for site in inp["sites"] for link in inp["links"]), \
        "Use an empty dedicated native output directory; Radio Mobile skips existing images"
    # Max of three identical sector lobes; vertical separable identical for all.
    def offset(a,b):return abs((a-b+180)%360-180)
    az=[-min(25,12*(min(offset(a,b) for b in inp["sectorAzimuths"])/70)**2) for a in range(360)]
    el=[-min(20,12*(a/10)**2) for a in range(-90,91)]
    antenna="\r\n".join(f"{v:.6f}" for v in az+el)+"\r\n"
    (work/"antenna/roof_sector.ant").write_bytes(antenna.encode("ascii"))
    (native/"roof_sector.ant").write_bytes(antenna.encode("ascii"))
    assert len((native/"roof_sector.ant").read_text().splitlines())==541
    jobs=[]
    for site in inp["sites"]:
        batch=f"job_{site['id']}.txt"
        rows=[]
        for link,t in inp["links"].items():
            path=f"{site['id']}_{link}"
            # RM prepends its own antenna subfolder; absolute paths are invalid.
            rows.append([fr"C:\RoofLab\out\{path}.png",t["systemGainDb"],"roof_sector.ant",
                         0,0,site["heightAglM"],0,inp["mobileHeightM"],t["frequencyMHz"],site["lat"],site["lon"],
                         inp["configuredResolutionM"],inp["rangeKm"],"00FF00",r"C:\RoofLab\srtm","",0,
                         r"C:\RoofLab\landheight.dat",inp["variabilityPercent"],"",0,0,360,inp["losMode"]])
        with (work/batch).open("w",newline="") as f:
            w=csv.writer(f,delimiter="\t",lineterminator="\r\n");w.writerow(HEAD);w.writerows(rows)
        shutil.copy2(work/batch,native/batch)
        env=dict(os.environ,CX_BOTTLE_PATH=str(bottles))
        cmd=[wine,"--bottle",bottle,"--no-update","--no-gui","--workdir",r"C:\RoofLab",
             r"C:\RoofLab\rmweng.exe",fr"C:\RoofLab\{batch}"]
        portable=cmd.copy();portable[0]="$RADIOMOBILE_WINE"
        log=(native/f"command_{site['id']}.txt").open("w")
        log.write(json.dumps(portable)+"\nCX_BOTTLE_PATH=$ROOF_BOTTLES\n");log.flush()
        jobs.append((site,subprocess.Popen(cmd,env=env,stdout=log,stderr=log),log))
    metadata=[]
    for site,proc,log in jobs:
        rc=proc.wait(timeout=480); log.write(f"\nexit={rc}\n");log.close();assert rc==0
        for link in inp["links"]:
            name=f"{site['id']}_{link}"
            for ext in (".png",".dat",".geo",".inf",".kml",".log"):
                f=work/"out"/(name+ext); assert f.is_file() and f.stat().st_size>0,f.name
                shutil.copy2(f,native/f.name)
            text=(native/(name+".log")).read_text()
            assert all(x in text for x in ("ELEVATION","COMPUTE_COV","SAVE_PIC","END"))
            metadata.append({"site":site["id"],"link":link,"batch":f"native/job_{site['id']}.txt",
                             "exitCode":rc,"nativeLog":f"native/{name}.log",
                             "nativeMask":f"native/{name}.png","maskSha256":sha(native/(name+".png"))})
    (DATA/"jobs.json").write_text(json.dumps(metadata,indent=2)+"\n")


if __name__=="__main__":
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument("--lab-root",type=Path,required=True,help="Read-only historical lab inputs")
    a.add_argument("--bottles",type=Path)
    a.add_argument("--bottle",default="Lab3RadioMobile")
    a.add_argument("--wine",default="/Applications/CrossOver.app/Contents/SharedSupport/CrossOver/bin/wine")
    args=a.parse_args()
    data=prepare(args.lab_root)
    print([(s["id"],round(s["movementM"],1),s.get("sourceFeatureIndex")) for s in data["sites"]],flush=True)
    if args.bottles: run(data,args.lab_root,args.bottles,args.bottle,args.wine)
