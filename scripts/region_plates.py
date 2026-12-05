#!/usr/bin/env python3
"""Reproducible, public-data-only municipal plates (requires geo/.venv).

Run from any directory: geo/.venv/bin/python rostov-radio-lab/scripts/region_plates.py
Use --check-base while coverage/plan.json is still being generated.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection, PolyCollection
from matplotlib.colors import ListedColormap, LightSource
from matplotlib.patches import Patch
import numpy as np
from PIL import Image
from shapely.geometry import Polygon, LineString, box

WEB = Path(__file__).resolve().parents[1]
REGION = WEB / "public/data/region"
BASE, COVERAGE, OUT = REGION / "base", REGION / "coverage", REGION / "plates"
INK, MUTED, PAPER = "#183c30", "#617568", "#f5f5ec"
GREEN, RUST, WATER = "#72aa86", "#d05b32", "#79aeba"


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def image(fig, name):
    OUT.mkdir(parents=True, exist_ok=True)
    import io
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=100, facecolor=fig.get_facecolor())
    plt.close(fig)
    buf.seek(0)
    with Image.open(buf) as im:
        im.convert("RGB").save(OUT / name, "WEBP", quality=91, method=6)


def check_base():
    m = load(BASE / "manifest.json")
    assert m["crs"] == "EPSG:32637" and m["originUTM"] == [548000, 5234000]
    t = m["terrain"]
    z = np.fromfile(BASE / t["url"], dtype="<i2").reshape(t["rows"], t["cols"])
    assert t["order"] == "rows-south-to-north" and z.shape == (t["rows"], t["cols"])
    assert int(z.min()) == t["minM"] and int(z.max()) == t["maxM"]
    assert sum(tile["count"] for tile in m["tiles"]) == m["counts"]["publishedClippedRecords"]
    assert all((BASE / tile["url"]).is_file() for tile in m["tiles"])
    context = load(BASE / "context.json")
    assert any(line[0] == "water" for line in context["lines"])
    return m, t, z, context


def height_at(t, z, x, y):
    u = np.clip((np.asarray(x) - t["west"]) / t["step"], 0, t["cols"] - 1.00001)
    v = np.clip((np.asarray(y) - t["south"]) / t["step"], 0, t["rows"] - 1.00001)
    ix, iy = np.floor(u).astype(int), np.floor(v).astype(int)
    dx, dy = u-ix, v-iy
    return ((1-dx)*(1-dy)*z[iy,ix] + dx*(1-dy)*z[iy,ix+1]
            + (1-dx)*dy*z[iy+1,ix] + dx*dy*z[iy+1,ix+1])


def grid_data(plan):
    g = plan["grid"]
    assert g["encoding"] == "row-south-to-north-u8"
    assert g["registration"] == "lower-left-edge; pixel center +step/2"
    assert g["legend"]["baseTwoWay"] == 4 and g["legend"]["completeTwoWay"] == 32 and g["legend"]["outside"] == 255
    raw = np.fromfile(COVERAGE / g["url"], dtype=np.uint8).reshape(g["rows"], g["cols"])
    inside = raw != 255
    assert int(inside.sum()) == plan["evidence"]["rasterMunicipalSamples"]
    for name, mask in (("base", 4), ("complete", 32)):
        count = np.count_nonzero(inside & ((raw & mask) != 0))
        st = plan["scenarios"][name]["twoWay"]
        assert count == st["rasterCovered"] and int(inside.sum()) - count == st["rasterUncovered"]
    assert not np.any(inside & ((raw & 4) != 0) & ((raw & 32) == 0))
    return raw, inside


def decorate_map(ax, m, t, z, context, grid, g, bit, sites, added):
    extent = m["extent"]
    pad = 650
    ax.set_xlim(extent[0]-pad, extent[2]+pad)
    ax.set_ylim(extent[1]-pad, extent[3]+pad)
    ax.set_aspect("equal")
    ax.axis("off")
    terrain_extent = [t["west"]-40, t["west"]+(t["cols"]-.5)*t["step"],
                      t["south"]-40, t["south"]+(t["rows"]-.5)*t["step"]]
    shade = LightSource(azdeg=315, altdeg=45).hillshade(z.astype(float), vert_exag=3, dx=t["step"], dy=t["step"])
    ax.imshow(shade, origin="lower", extent=terrain_extent, cmap="Greys", vmin=0, vmax=1, alpha=.28, zorder=0)
    # 255 remains transparent; failed samples are distinct from covered samples.
    classes = np.where(grid == 255, 0, np.where((grid & bit) != 0, 2, 1))
    rgba = ListedColormap([(1,1,1,0), (.82,.46,.32,.50), (.31,.61,.43,.48)])
    ax.imshow(classes, origin="lower", interpolation="nearest", cmap=rgba, vmin=0, vmax=2,
              extent=[g["west"],g["west"]+g["cols"]*g["step"],g["south"],g["south"]+g["rows"]*g["step"]], zorder=1)
    for polygon in m["boundary"]["coordinates"]:
        for ring in polygon:
            p = np.asarray(ring)
            ax.plot(p[:,0],p[:,1],color=INK,lw=.8,zorder=3)
    water = [line[1] for line in context["lines"] if line[0] == "water" and len(line[1]) > 1]
    ax.add_collection(LineCollection(water, colors=WATER, linewidths=1.6, alpha=.85, zorder=4))
    don = [line[1] for line in context["lines"] if line[0] == "water" and line[2] == "Дон" and len(line[1]) > 1]
    if don:
        line = max(don, key=lambda p: sum(math.dist(a,b) for a,b in zip(p,p[1:])))
        p = line[len(line)//2]
        ax.text(p[0],p[1]+250,"Дон",color="#397482",fontsize=9,weight="bold",zorder=8)
    existing = [s for s in sites if not s["added"]]
    ax.scatter([s["e"] for s in existing],[s["n"] for s in existing],s=7,c=INK,edgecolors="white",linewidths=.2,zorder=5)
    if added:
        additions = [s for s in sites if s["added"]]
        ax.scatter([s["e"] for s in additions],[s["n"] for s in additions],s=13,c=RUST,edgecolors="white",linewidths=.25,zorder=6)
    x0, y0 = extent[0]+500, extent[1]+900
    ax.plot([x0,x0+5000],[y0,y0],color=INK,lw=2.5,zorder=9)
    ax.text(x0,y0+350,"5 км",fontsize=9,color=INK,weight="bold")
    ax.text(extent[2]-600,extent[3]-350,"С ↑",fontsize=11,color=INK,weight="bold",ha="right")


def plan_plate(m,t,z,context,plan,grid,inside):
    fig = plt.figure(figsize=(18,11.8),dpi=100,facecolor=PAPER)
    fig.text(.045,.94,"ГОРОДСКОЙ ОКРУГ / УЧЕБНЫЙ СЦЕНАРИЙ",fontsize=10,color=MUTED,weight="bold")
    fig.text(.045,.89,"Связь в масштабе города",fontsize=29,color=INK,weight="bold")
    fig.text(.045,.855,"Один и тот же охват территории · двусторонняя связь DL + UL с одной площадкой",fontsize=12,color=MUTED)
    sites=plan["sites"]
    for idx, (name,title,bit,show_added) in enumerate((("base","01  Исходный план",4,False),("complete","02  С дополнениями",32,True))):
        ax=fig.add_axes([.045+idx*.47,.255,.44,.55],facecolor="#e8ece3")
        decorate_map(ax,m,t,z,context,grid,plan["grid"],bit,sites,show_added)
        st=plan["scenarios"][name]; tw=st["twoWay"]; total=int(inside.sum())
        x=.045+idx*.47
        fig.text(x,.816,title,fontsize=17,color=INK,weight="bold")
        fig.text(x,.787,f'{st["count"]:,} площадок  ·  из них добавленных {st["addedCount"]:,}'.replace(",", " "),fontsize=11,color=MUTED)
        fig.text(x,.217,f'{tw["rasterCovered"]:,} / {total:,} точек'.replace(",", " "),fontsize=16,color=INK,weight="bold")
        summary = (f'по выборке: {100*tw["rasterCovered"]/total:.4f}% · не проходят {tw["rasterUncovered"]:,}'.replace(",", " ")
                   if tw["rasterUncovered"] else "Все центры выборки проходят · не гарантия связи между ними")
        fig.text(x,.190,summary,fontsize=10,color=MUTED)
    handles=[Patch(facecolor=GREEN,label="DL + UL проходят"),Patch(facecolor="#d58a70",label="Не проходят"),Patch(facecolor="#e8ece3",label="Вне анализа (255)"),
             plt.Line2D([0],[0],marker="o",color="w",markerfacecolor=INK,markersize=7,label="Исходная площадка"),
             plt.Line2D([0],[0],marker="o",color="w",markerfacecolor=RUST,markersize=7,label="Добавленная площадка")]
    fig.legend(handles=handles,loc="lower left",bbox_to_anchor=(.045,.105),ncol=5,frameon=False,fontsize=10,columnspacing=1.3)
    fig.text(.045,.067,f'Ячейки {plan["grid"]["step"]} × {plan["grid"]["step"]} м; доля — только по центрам внутри муниципалитета, не непрерывное или гарантированное покрытие.',fontsize=10,color=MUTED)
    fig.text(.045,.042,"Граница, Дон и здания: © OpenStreetMap contributors, ODbL · рельеф: SRTM N47E039 · расчёт: учебная модель, не сеть оператора",fontsize=9,color=MUTED)
    image(fig,"plan.webp")


def select_view(plan):
    existing=[s for s in plan["sites"] if not s["added"]]
    extra=[s for s in plan["sites"] if s["added"]]
    if not existing or not extra:
        raise ValueError("Для уличной иллюстрации нужны исходная и добавленная площадки")
    # Choose the closest cross-category pair; this is reproducible and includes both actual sites.
    best=min(((math.hypot(a["e"]-b["e"],a["n"]-b["n"]),a,b)
              for a in extra for b in existing),key=lambda q:q[0])
    d,a,b=best
    half=max(500,math.ceil((d/2+180)/100)*100)
    if half > 1400:
        raise ValueError(f"Исходная и добавленная площадки слишком далеко друг от друга: {d:.1f} м")
    cx,cy=(a["e"]+b["e"])/2,(a["n"]+b["n"])/2
    return (cx-half,cy-half,cx+half,cy+half),a,b


def collect_buildings(m,bounds):
    area=box(*bounds)
    chosen=[]
    sources=[]
    for tile in m["tiles"]:
        if not box(*tile["footprintBounds"]).intersects(area): continue
        path=BASE/tile["url"]; raw=load(path);sources.append(path)
        ox,oy=raw["origin"]; scale=raw["scale"]
        for ident,h,code,parts in raw["buildings"]:
            for rings in parts:
                def unpack(r):
                    q=np.asarray(r).reshape(-1,2)*scale+[ox,oy]
                    return q
                p=Polygon(unpack(rings[0]),[unpack(r) for r in rings[1:]])
                if not p.is_valid: p=p.buffer(0)
                if p.is_empty or not p.intersects(area):continue
                clipped=p.intersection(area)
                polys=[clipped] if clipped.geom_type=="Polygon" else list(getattr(clipped,"geoms",[]))
                for poly in polys:
                    if poly.geom_type=="Polygon" and poly.area>1:chosen.append((ident,float(h),code,poly))
    return chosen,sources


def street_plate(m,t,z,context,plan):
    bounds,a,b=select_view(plan)
    buildings,tile_sources=collect_buildings(m,bounds)
    assert buildings
    x0,y0,x1,y1=bounds; cx=(x0+x1)/2;cy=(y0+y1)/2
    # Horizontal camera axes and vertical scale in local metres. Depth = x+y.
    exaggeration=3
    def proj(x,y,h):
        x=np.asarray(x)-cx;y=np.asarray(y)-cy
        return .72*x-.72*y,.32*x+.32*y+exaggeration*np.asarray(h)
    fig=plt.figure(figsize=(18,11),dpi=100,facecolor=PAPER)
    fig.text(.045,.94,"ГОРОДСКОЙ ОКРУГ / ТРЁХМЕРНЫЙ ФРАГМЕНТ",fontsize=10,color=MUTED,weight="bold")
    fig.text(.045,.89,"Улицы, рельеф и площадки",fontsize=29,color=INK,weight="bold")
    fig.text(.045,.855,"Косая проекция реальных контуров OSM и учебного плана размещения",fontsize=12,color=MUTED)
    ax=fig.add_axes([.045,.17,.70,.65],facecolor="#e7eee5");ax.set_aspect("equal");ax.axis("off")
    gx=np.arange(math.floor(x0/80)*80,x1+80,80);gy=np.arange(math.floor(y0/80)*80,y1+80,80)
    gx=np.clip(gx,x0,x1);gy=np.clip(gy,y0,y1)
    xx,yy=np.meshgrid(gx,gy);zz=height_at(t,z,xx,yy)
    cells=[];colors=[]
    for j in range(len(gy)-1):
        for i in range(len(gx)-1):
            xs=[xx[j,i],xx[j,i+1],xx[j+1,i+1],xx[j+1,i]]
            ys=[yy[j,i],yy[j,i+1],yy[j+1,i+1],yy[j+1,i]]
            hs=[zz[j,i],zz[j,i+1],zz[j+1,i+1],zz[j+1,i]]
            px,py=proj(xs,ys,hs);cells.append(np.column_stack((px,py)))
            k=np.clip((np.mean(hs)+20)/150,0,1);colors.append((.78-.13*k,.85-.11*k,.76-.14*k,1))
    ax.add_collection(PolyCollection(cells,facecolors=colors,edgecolors="none",zorder=0))
    # Project actual context roads and waterways on the same sampled terrain.
    road_names = []
    for kind,coords,name in context["lines"]:
        if kind not in ("road","water") or len(coords)<2:
            continue
        line=LineString(coords)
        if not line.intersects(box(*bounds)):
            continue
        clipped=line.intersection(box(*bounds))
        parts=[clipped] if clipped.geom_type=="LineString" else getattr(clipped,"geoms",[])
        for part in parts:
            if part.geom_type!="LineString" or part.is_empty:
                continue
            q=np.asarray(part.coords)
            px,py=proj(q[:,0],q[:,1],height_at(t,z,q[:,0],q[:,1])+.8)
            ax.plot(px,py,color="#f8f8ee" if kind=="road" else WATER,lw=1 if kind=="road" else 1.8,zorder=1)
            if kind=="road" and name:road_names.append((part.length,name))
    # Buildings are actual clipped polygon outlines and holes, not rectangular proxies.
    for ident,h,code,p in sorted(buildings,key=lambda q:q[3].centroid.x+q[3].centroid.y,reverse=True):
        ground=float(height_at(t,z,p.centroid.x,p.centroid.y))
        walls=[]
        for ring in (p.exterior,*p.interiors):
            q=np.asarray(ring.coords)
            for k in range(len(q)-1):
                xs=[q[k,0],q[k+1,0],q[k+1,0],q[k,0]]
                ys=[q[k,1],q[k+1,1],q[k+1,1],q[k,1]]
                px,py=proj(xs,ys,[ground,ground,ground+h,ground+h]);walls.append(np.column_stack((px,py)))
        ax.add_collection(PolyCollection(walls,facecolors="#a9beac",edgecolors="#698c79",linewidths=.25,zorder=2))
        # Triangulation preserves courtyards and multipart outlines in the roofs.
        from shapely.ops import triangulate
        roofs=[]
        for tri in triangulate(p):
            if not p.covers(tri.representative_point()):continue
            cut=tri.intersection(p)
            for piece in ([cut] if cut.geom_type=="Polygon" else getattr(cut,"geoms",[])):
                if piece.geom_type!="Polygon" or piece.is_empty:continue
                q=np.asarray(piece.exterior.coords);px,py=proj(q[:,0],q[:,1],ground+h);roofs.append(np.column_stack((px,py)))
        ax.add_collection(PolyCollection(roofs,facecolors="#f4f4e9",edgecolors="#789583",linewidths=.18,zorder=2))
    view_sites=[s for s in plan["sites"] if x0<=s["e"]<=x1 and y0<=s["n"]<=y1]
    for s in view_sites:
        ground=float(height_at(t,z,s["e"],s["n"])); px,py=proj([s["e"],s["e"]],[s["n"],s["n"]],[ground,ground+s["h"]])
        color=RUST if s["added"] else INK
        ax.plot(px,py,color=color,lw=2.2,zorder=8);ax.scatter(px[1],py[1],s=32,color=color,edgecolor="white",linewidth=.7,zorder=9)
    corners=np.array([[x0,y0],[x0,y1],[x1,y0],[x1,y1]])
    px,py=proj(corners[:,0],corners[:,1],height_at(t,z,corners[:,0],corners[:,1]))
    roofmax=max(float(proj(p.centroid.x,p.centroid.y,float(height_at(t,z,p.centroid.x,p.centroid.y))+h)[1]) for _,h,_,p in buildings)
    ax.set_xlim(px.min()-100,px.max()+100);ax.set_ylim(py.min()-100,max(py.max()+300,roofmax+100))
    ax.text(.02,.97,"С ↖",transform=ax.transAxes,va="top",color=INK,weight="bold")
    sx=[ax.get_xlim()[0]+40,ax.get_xlim()[0]+40+200*.72]
    sy=[ax.get_ylim()[0]+45,ax.get_ylim()[0]+45+200*.32]
    ax.plot(sx,sy,color=INK,lw=2.5,zorder=12)
    ax.text(float(sx[0]),float(sy[0])+30,"200 м на восток",color=INK,fontsize=9,weight="bold",zorder=12)
    fig.text(.77,.77,"ФРАГМЕНТ",fontsize=10,weight="bold",color=MUTED)
    fig.text(.77,.725,f"{(x1-x0)/1000:.1f} × {(y1-y0)/1000:.1f} км",fontsize=19,weight="bold",color=INK)
    fig.text(.77,.66,f"{len(buildings)} контуров зданий\n{len(view_sites)} площадок в окне",fontsize=11,color=INK,linespacing=1.7)
    if road_names:
        names=list(dict.fromkeys(name for _,name in sorted(road_names,reverse=True)))[:2]
        fig.text(.77,.59,"Улицы OSM:\n"+"\n".join(names),fontsize=9,color=MUTED,linespacing=1.5)
    fig.text(.77,.54,"●  Исходная площадка",fontsize=11,color=INK)
    fig.text(.77,.50,"●  Добавленная площадка",fontsize=11,color=RUST)
    fig.text(.77,.39,"Высоты увеличены ×3\nпо вертикали для чтения.\nЧасть высот зданий —\nоценка по этажности\nили типу здания.",fontsize=10,color=MUTED,linespacing=1.6)
    fig.text(.045,.10,"Рельеф: SRTM N47E039, узлы 80 м · контуры: © OpenStreetMap contributors, ODbL · антенны: учебный сценарий",fontsize=10,color=MUTED)
    fig.text(.045,.07,"Проекция авторская, не снимок сайта и не фотография. Не отражает фактическую сеть оператора.",fontsize=10,color=MUTED)
    image(fig,"street.webp")
    return bounds,buildings,tile_sources,view_sites,exaggeration,a,b


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--check-base",action="store_true")
    args=parser.parse_args()
    m,t,z,context=check_base()
    print(f'BASE OK: {m["counts"]["publishedClippedRecords"]} зданий, {len(m["tiles"])} тайлов, рельеф {t["cols"]}×{t["rows"]}')
    if args.check_base:return
    plan_path=COVERAGE/"plan.json"
    if not plan_path.is_file() or not (COVERAGE/"grid.bin").is_file():
        raise SystemExit("Ожидаются coverage/plan.json и grid.bin; файлы иллюстраций не созданы.")
    plan=load(plan_path)
    assert plan["originUTM"] == m["originUTM"] and plan["epsg"] == 32637
    grid,inside=grid_data(plan)
    plan_plate(m,t,z,context,plan,grid,inside)
    bounds,buildings,tiles,sites,vertical,a,b=street_plate(m,t,z,context,plan)
    source_paths=[BASE/"manifest.json",BASE/"terrain.bin",BASE/"context.json",plan_path,COVERAGE/"grid.bin",*tiles]
    sources={str(p.relative_to(WEB)):sha(p) for p in source_paths}
    coords=np.argwhere(inside)
    samples=[]
    for r,c in (coords[0],coords[len(coords)//3],coords[-1]):
        samples.append({"rowFromSouth":int(r),"colFromWest":int(c),
                        "eastM":float(plan["grid"]["west"]+(c+.5)*plan["grid"]["step"]),
                        "northM":float(plan["grid"]["south"]+(r+.5)*plan["grid"]["step"]),
                        "byte":int(grid[r,c])})
    checks={"southWestM":int(z[0,0]),"northWestM":int(z[-1,0]),"southEastM":int(z[0,-1]),
            "terrainRows":"юг → север", "gridRows":"юг → север",
            "gridSamples":samples,"streetNorthScreenVector":[-0.72,0.32],"streetEastScreenVector":[0.72,0.32],
            "baseTwoWayCells":int(np.count_nonzero(inside & ((grid&4)!=0))),
            "completeTwoWayCells":int(np.count_nonzero(inside & ((grid&32)!=0))),
            "excluded255":int(np.count_nonzero(~inside)),"municipalCells":int(inside.sum())}
    meta={"version":1,"crs":"EPSG:32637","originUTM":m["originUTM"],
          "plan.webp":{"title":"Связь в масштабе города","caption":"Исходный и дополненный планы в одной области; DL и UL с одной площадкой.",
          "method":"Исходные биты 4 и 32 grid.bin, 255 исключены; шаг и доли по центрам ячеек из plan.json. Рельеф SRTM, граница и водотоки OSM.",
          "extentLocalM":m["extent"],"rasterStepM":plan["grid"]["step"],"scaleBarM":5000,
          "sourceSHA":{k:v for k,v in sources.items() if "/tiles/" not in k},"sha256":sha(OUT/"plan.webp")},
          "street.webp":{"title":"Улицы, рельеф и площадки","caption":"Косая авторская проекция реальных контуров, рельефа и исходных и добавленных площадок.",
          "method":"Ортографическая косая проекция EPSG:32637; полигональные контуры и отверстия OSM, высоты из base tiles, основание SRTM, вертикальное преувеличение ×3; не снимок сайта.",
          "extentLocalM":[round(v,3) for v in bounds],"heightExaggeration":vertical,"terrainStepM":t["step"],"scaleBarM":200,
          "buildingParts":len(buildings),"sites":len(sites),"selectedSiteIds":[a["id"],b["id"]],"sourceSHA":sources,"sha256":sha(OUT/"street.webp")},
          "orientationChecks":checks,"sourceAttribution":"© OpenStreetMap contributors, ODbL; SRTM N47E039; учебная модель LTE B20.",
          "underlyingSourceSHA":m["sources"],"coverageSourceSHA":plan["sourceSha256"]}
    (OUT/"provenance.json").write_text(json.dumps(meta,ensure_ascii=False,indent=2),encoding="utf-8")
    print("PLATES OK", json.dumps({"checks":checks,"planSHA":meta["plan.webp"]["sha256"],"streetSHA":meta["street.webp"]["sha256"],"provenanceSHA":sha(OUT/"provenance.json")},ensure_ascii=False))

if __name__=="__main__":
    main()
