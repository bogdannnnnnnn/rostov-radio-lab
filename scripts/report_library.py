#!/usr/bin/env python3
"""Export an attributed, web-safe edition from the authors' edit-ready V4 report.

Run with the original project: python scripts/report_library.py --lab /path/to/lab.
Generated JSON/WebP are checked in: running the static site does not require the
private working directory, Word, MATLAB, external tile providers, or a token.
"""
import argparse
import csv
import hashlib
import json
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

from lxml import etree as ET
from PIL import Image

REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {"w": W, "r": R, "m": "http://schemas.openxmlformats.org/officeDocument/2006/math"}
OSM = "© OpenStreetMap contributors · ODbL 1.0; обработка и расчёт — авторы лаборатории."
EOX = "EOxCloudless by EOX IT Services GmbH; contains modified Copernicus Sentinel data 2025. CC BY-NC-SA 4.0. Добавлены контур и подписи; веб-копия WebP."
EQ = [
    "νD,U = (14·ND,U + NS·nD,U) / (14·N)",
    "GБС = 8 + 10·lg(Nэлем / 2), дБи",
    "SE = 0 при γдБ < −10; иначе min(SEmax, κ·log₂(1 + γ))",
    "γтреб,дБ = max(−10; 10·lg(2^(SE/κ) − 1))",
    "Rпик = 10⁻⁶ · v·Qm·f · (948/1024) · (12·NRB / Tсимв) · (1 − OH) · ν",
    "SEтреб = Rкрай / (12·Δf·nRB·ν·(1 − OH))",
    "IM = −10·lg(1 − η)",
    "Lстена,L = 5 − 10·lg(0,3·t(Lg) + 0,7·t(Lc))",
    "Lстена,H = 5 − 10·lg(0,7·t(Li) + 0,3·t(Lc))",
    "(1 − pH)·Φ((M − μL)/sL) + pH·Φ((M − μH)/sH) = pкрай",
    "LH = A + B·lg f − 13,82·lg hБС − a(hUE) + bh·lg d + C",
    "ISD = 1,5·R; Sплощадки = 9·√3·R² / 8",
    "Cсектора = SEср · NRB · 12·Δf · ν·(1 − OH) · KМU",
    "rаб,DL = Vмес·8·10⁹·kЧНН·kDL / (D·3600)",
    "Nёмк = ⌈ρ·S·rаб / (u·3·Cсектора)⌉",
    "Nаб = u·3·Cсектора·Nплощадок / rаб",
    "ΔUL,TDD ≈ 10·lg(1 / νUL)",
]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n")


def csvrows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def document(path):
    with ZipFile(path) as z:
        body = ET.fromstring(z.read("word/document.xml")).find("w:body", NS)
        rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("word/_rels/document.xml.rels"))
                if r.get("TargetMode") == "External" and r.get("Target", "").startswith(("https://", "http://"))}
    return body, rels


def text(el):
    return "".join(t.text or "" for t in el.iter(f"{{{W}}}t"))


def style(el):
    s = el.find("w:pPr/w:pStyle", NS)
    return s.get(f"{{{W}}}val") if s is not None else ""


def links(el, rels):
    out = []
    for link in el.iter(f"{{{W}}}hyperlink"):
        url = rels.get(link.get(f"{{{R}}}id"))
        if url:
            out.append({"label": text(link), "url": url})
    return out


def tbl(el):
    return [["\n".join(filter(None, (text(p) for p in tc.findall("w:p", NS)))) for tc in tr.findall("w:tc", NS)]
            for tr in el.findall("w:tr", NS)]


def safe_figure(lab, rec, imagelic, require_native):
    orig = rec["source"]
    src = lab / orig
    credit = "Авторский расчёт и визуализация, ЛР № 3, вариант 1."
    license_url, source_url, note = "", "", ""
    native = re.fullmatch(r"results/rev4/calibrated/([ABC])/(coverage-ci|sinr-ci|coverage-lr|sinr-lr)\.png", orig)
    external = None
    if native:
        role, action = native.groups()
        external = f"data/native/{role}/{action}.webp"
        if require_native and not (PUBLIC/external).is_file():
            raise RuntimeError(f"Нет публичного результата MATLAB: {external}")
        if (PUBLIC/external).is_file():
            credit = "Штатные функции coverage/sinr MATLAB R2024a; SRTM и авторская координатная сетка. Не снимок интерфейса."
            note = "Отдельный прогон с исходными 57 секторами и параметрами Resolution=200 м, MaxRange=1000 м. Показаны все фактически возвращённые точки; их количество и координаты зависят от функции. Тайл спутниковой подложки не используется."
            source_url = "https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/NATIVE.md"
            src = PUBLIC/external
        else:
            external = None
            name = {"coverage-ci":"power_ci","sinr-ci":"sinr_ci","coverage-lr":"power_itm","sinr-lr":"sinr_itm"}[action]
            src = lab / f"results/rev4/cartography/{role}_fig7_{name}.png"
            note = "Сопутствующее численное поле 50 м; не оригинальный кадр Site Viewer 200 м."
            credit = OSM
    elif re.fullmatch(r"geo/imagery/publish/cell_\d+\.png", orig):
        src = src.with_name(src.stem+"_eox.png")
        note = "В печатном отчёте — Esri. Здесь открытый композит EOX той же самой клетки; 10 м, без претензии на метровую детализацию."
    elif re.fullmatch(r"results/rev4/geoaxes/[ABC]/(rsl|sinr)\.png", orig):
        role, field = orig.split("/")[-2:]
        src = lab / f"results/rev4/cartography/{role}_fig6_{field}"
        note = "Та же исходная расчётная сетка 40 м на векторной географии OSM вместо исходного спутникового фона MATLAB geoaxes."
        credit = OSM
    elif orig == "results/maps/C/native_ray_trajectories.png":
        # The source screenshot includes commercial satellite tiles. Never
        # copy/re-encode its pixels, even in a draft. The replacement is
        # reconstructed entirely from the native comm.Ray vertices and OSM.
        external = "data/quarter/ray-plate.webp"
        src = PUBLIC / external
        if not src.is_file():
            raise RuntimeError("Нужна публичная схема лучей: сначала запустите scripts/quarter_plate.py")
        note = ("На месте исходного снимка Site Viewer — отдельная схема по действительным вершинам лучей MATLAB "
                "к первому приёмнику и контурам OSM. Подложка и пиксели исходного снимка не используются.")
    if src.name in imagelic and (orig.startswith("geo/imagery/") or src.name.endswith("_eox.png")):
        lic = imagelic[src.name]
        credit = f"{lic['author']} · {lic['license']}. {lic.get('acquisition','')}. Рамка, подписи и перекодирование в WebP."
        license_url, source_url = lic["license_url"], lic["source_page"]
        if "eox" in src.name:
            credit = EOX
    if "panorama_cell_" in orig or "satellite_only_" in orig:
        credit, license_url, source_url = EOX, "https://creativecommons.org/licenses/by-nc-sa/4.0/", "https://cloudless.eox.at/"
    elif orig.startswith(("results/rev4/cartography/", "results/rev4/special_maps/", "results/rev4/evidence_plates/",
                          "results/rev4/stadium_native/", "results/special/fig9", "geo/imagery/report_safe_")):
        credit, license_url, source_url = OSM, "https://opendatacommons.org/licenses/odbl/1-0/", "https://www.openstreetmap.org/copyright"
    elif orig.startswith("results/radiomobile/brand/"):
        credit = "Radio Mobile 11.6.8, расчёт авторов на SRTM. Цветной экспорт и двоичная пороговая маска — разные расчётные сетки."
        if "/viewer/" in orig or "overlay_comparison" in orig:
            credit += " Муниципальная граница: © OpenStreetMap contributors, ODbL."
    elif orig.endswith("/native_ray_trajectories.png"):
        credit = "Нативные траектории MATLAB R2024a; авторское построение. Здания © OpenStreetMap contributors, ODbL 1.0."
        license_url, source_url = "https://opendatacommons.org/licenses/odbl/1-0/", "https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/RAYS.md"
    if sha(lab/orig) != rec["sha256"]:
        raise RuntimeError(f"Исходная иллюстрация не совпадает с аудитом V4: {orig}")
    url = external or f"data/library/fig/{rec['formal'].replace('Б','app-b')}.webp"
    target = PUBLIC/url
    if not external:
        target.parent.mkdir(parents=True,exist_ok=True)
        # Colour-managed PNG/window original is retained locally; these are reading copies.
        with Image.open(src) as img:
            img.thumbnail((1900,1900), Image.Resampling.LANCZOS)
            img.save(target,"WEBP",quality=88,method=4)
    title = rec["title"]
    if native:
        role, action = native.groups()
        title = f"Роль {role}: {'уровень сигнала, дБм' if action.startswith('coverage') else 'SINR, дБ'} · {'close-in' if action.endswith('ci') else 'Longley–Rice'} (публичное поле MATLAB)"
    elif re.fullmatch(r"results/rev4/geoaxes/[ABC]/(rsl|sinr)\.png", orig):
        title = f"Роль {role}: {'уровень сигнала' if field == 'rsl.png' else 'SINR'} на географической сетке 40 м (веб-версия)"
    elif orig == "results/maps/C/native_ray_trajectories.png":
        title = "Роль C: пространственные траектории SBR к первому приёмнику в модели квартала"
    return {"id":rec["formal"],"method":rec["method_id"],"title":title,"originalTitle":rec["title"],"url":url,"credit":credit,
            "note":note, "criterion":rec["criterion"],"page":rec["v4_page"],"licenseUrl":license_url,
            "sourceUrl":source_url,"reportSha256":rec["sha256"],"sha256":sha(target)}


def defense(path):
    body, _ = document(path)
    ret, card = [], None
    for e in body:
        k = ET.QName(e).localname
        t = text(e).strip()
        if k == "p" and style(e) == "Heading1":
            card = {"title":t, "paragraphs":[]}
            ret.append(card)
        elif card is not None and k == "tbl":
            for row in tbl(e)[1:]:
                card["paragraphs"].append(" — ".join(row))
        elif card is not None and t and not t.startswith("ЛАБОРАТОРНАЯ РАБОТА №"):
            card["paragraphs"].append(t)
    if len(ret) != 13:
        raise ValueError("Неполная памятка")
    return ret


def export(lab, require_native):
    out = PUBLIC/"data/library"
    doc = lab/"delivery/rev4/Kollektivny_otchet_LR3.docx"
    records = json.loads((lab/"results/rev4/audit/figure_checks.json").read_text())["rows"]
    assets = {r["file"]:r for r in csvrows(lab/"geo/imagery/publish/manifest.csv")}
    figures = [safe_figure(lab, r, assets, require_native) for r in records]
    fig_ids = [r["id"] for r in figures]
    tex = [x.strip("$ \n") for x in (lab/"reports/bmstu_equations.md").read_text().split("\n\n") if x.strip()]
    # Offline, standards-based MathML; also provide accessible plain notation.
    math = subprocess.run(["pandoc","-f","markdown","-t","html5","--mathml"],input="\n\n".join("$$"+x+"$$" for x in tex),
                          capture_output=True,text=True,check=True)
    mathml = re.findall(r"<math\b.*?</math>",math.stdout,flags=re.S)
    assert len(mathml)==len(EQ)==len(tex)==17
    body, rels = document(doc)
    chapters, current, pics, tables, eqs, heads = [], None, 0, 0, 0, 0
    for e in body:
        kind, t = ET.QName(e).localname, text(e)
        s = style(e) if kind == "p" else ""
        if s in ("Heading1","Heading2","Heading3"): heads += 1
        if s=="Heading1" or (s=="Heading2" and re.match(r"[456]\.\d+\s", t)):
            current = {"id":f"s{len(chapters)+1:02d}", "title":t, "blocks":[]}
            chapters.append(current)
        if current is None: continue   # no crest, signature cells, cover or duplicate TOC
        items = current["blocks"]
        if s.startswith("Heading"):
            items.append({"kind":"heading","text":t,"level":int(s[-1])})
        elif kind=="tbl":
            rows = tbl(e); title=" ".join(rows[0])
            assert title.startswith("Таблица "), title
            items.append({"kind":"table","title":title,"rows":rows[1:]})
            tables += 1
        elif e.find(".//w:drawing", NS) is not None:
            items.append({"kind":"fig","id":fig_ids[pics]})
            pics += 1
        elif e.find(".//m:oMath",NS) is not None:
            items.append({"kind":"eq","id":f"2.{eqs+1}","text":f"({t.strip('()')})  {EQ[eqs]}","tex":tex[eqs],"mathml":mathml[eqs]})
            eqs += 1
        elif re.match(r"Рисунок\s+\S+\s+[–—]",t):   # figure caption already kept in ledger
            if not t.startswith(f"Рисунок {fig_ids[pics-1]} "): raise ValueError(t)
        elif t.strip():
            item={"kind":"p","text":t}
            if current["title"].startswith("ПРИЛОЖЕНИЕ В") and not s.startswith("Heading"): item["kind"]="code"
            actual_links=links(e,rels)
            if actual_links: item["links"]=actual_links
            if item["kind"]=="code" and items and items[-1]["kind"]=="code":
                items[-1]["text"]+="\n"+t
            else: items.append(item)
    assert (pics,tables,eqs,heads)==(122,62,17,64),(pics,tables,eqs,heads)
    nav=[]
    for c in chapters:
        url=f"data/library/{c['id']}.json"
        dump(PUBLIC/url,c)
        nav.append({k:c[k] for k in ("id","title")}|{"blocks":len(c["blocks"]),"url":url})
    sources = [
        ("OpenStreetMap","https://www.openstreetmap.org/copyright","Граница, застройка, транспорт, стадион и геометрия районов. ODbL 1.0, снимок 18.11.2026."),
        ("Geofabrik","https://download.geofabrik.de/russia/south-fed-district.html","Источник региональной выгрузки OSM."),
        ("EOxCloudless / Copernicus","https://cloudless.eox.at/license-non-commercial","Спутниковый композит 2025; указаны ограничения разрешения и CC BY-NC-SA 4.0."),
        ("Radio Mobile · VE2DBE","https://www.ve2dbe.com/english1.html","Независимые расчёты на реальном рельефе. Точки приёма — не полевые измерения."),
        ("NASA SRTM","https://www.earthdata.nasa.gov/data/instruments/srtm","Числовая модель рельефа; здания и потери стен — другие входные данные."),
        ("3GPP","https://www.3gpp.org/specifications-technologies/specifications-by-series","Спецификации 36, 37 и 38 серий. Редакции и разделы указаны в библиографии отчёта."),
        ("ITU-R M.2410","https://www.itu.int/pub/R-REP-M.2410-2017","Требования IMT-2020 — не локальный результат измерения."),
        ("Ookla Open Data","https://github.com/teamookla/ookla-open-data","Mobile Q4 2025, 307 плиток, 779 тестов. CC BY-NC-SA 4.0."),
        ("Hallmark · Furrow","https://github.com/Nutlope/hallmark/blob/04977e15f3dfd6ee4b74c887dac3eb52665d6c92/skills/hallmark/references/themes/furrow.md","Оформление географического журнала; картографические данные — настоящие."),
    ]
    index={"title":"Радиочастотное планирование LTE и 5G NR","edition":"Веб-издание коллективного отчёта V4",
           "origin":{"pages":199,"headings":heads,"figures":pics,"tables":tables,"equations":eqs,"sha256":sha(doc)},
           "chapters":nav,"figures":figures,"defense":defense(lab/"delivery/rev4/Zashchita_LR3_Bogdan_podrobno.docx"),
           "sources":[{"label":x,"url":y,"note":z} for x,y,z in sources],
            "downloads":[{"label":"Полный отчёт · веб-издание для печати","url":"downloads/report.html","note":"Все расчётные главы, 62 таблицы, 17 формул, 122 иллюстрации и приложения. Можно сохранить в PDF через печать."},
                         {"label":"Полный отчёт · PDF","url":"https://github.com/bogdannnnnnnn/rostov-radio-lab/releases/download/web-v1.0/Rostov-radio-report.pdf","note":"Архивная версия 1.0. Для плана с исправленными береговыми координатами откройте 3D-карту или веб-издание для печати."},
                         {"label":"Полный отчёт · Word","url":"https://github.com/bogdannnnnnnn/rostov-radio-lab/releases/download/web-v1.0/Rostov-radio-report.docx","note":"Редактируемая архивная версия 1.0. Исправленные планы по спросу и по площади доступны в текущем веб-издании."},
                         {"label":"Рабочая таблица радиобюджета · XLSX","url":"downloads/radio-budget.xlsx","note":"Расчётная книга для A/B/C со сверочными значениями и формулами."},
                          {"label":"Пошаговое руководство · Markdown","url":"downloads/lab-guide.md","note":"Маршрут по частям 0–9 и рынку: что менять, какие величины сравнивать и где посмотреть исходные данные."},
                        {"label":"Реестр иллюстраций и источников","url":"data/library/figures.csv","note":"Номера страниц V4, метод, тип веб-версии, контрольные суммы и кредиты."},
                        {"label":"Источники и условия использования","url":"https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/docs/PUBLICATION.md","note":"Права на геоданные и отдельные иллюстрации различаются."}]}
    dump(out/"index.json",index)
    with (out/"figures.csv").open("w",encoding="utf-8-sig",newline="") as stream:
        writer=csv.DictWriter(stream,fieldnames=list(figures[0]))
        writer.writeheader();writer.writerows(figures)
    print(f"{len(chapters)} chapters / {heads} headings / {tables} tables / {eqs} equations / {pics} figures / 13 defense sheets")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--lab",type=Path,default=REPO.parent)
    p.add_argument("--require-native",action="store_true")
    args=p.parse_args();export(args.lab.resolve(),args.require_native)
