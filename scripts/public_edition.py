#!/usr/bin/env python3
"""Rebuild the public print edition from the same structured blocks as the reader.

Publishing does not require the private DOCX: all source text, public images and
licences used by this exporter are already in public/data/library and data/native.
The Markdown site guide is authored in public/downloads/. The separate
public_workbook.py rebuilds the spreadsheet from public numerical fixtures.
This exporter has no path to a private PDF, workbook, guide or basemap.
"""
import argparse
import hashlib
import html
import json
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile
from urllib.parse import urlparse

from lxml import etree as ET
from PIL import Image, ImageChops, ImageStat
from report_region import region_section

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "public"
OUT = PUB / "downloads"
LIB = PUB / "data/library"
GITHUB = "https://github.com/bogdannnnnnnn/rostov-radio-lab"
LIVE = "https://bogdannnnnnnn.github.io/rostov-radio-lab/"
esc = html.escape


def href(url, label):
    if not url:
        return ""
    if urlparse(url).scheme not in {"https", "http"}:
        raise ValueError(f"Unexpected external URL {url}")
    return f'<a href="{esc(url,quote=True)}">{esc(label)}</a>'


def markup(idx, image_source):
    figs = {x["id"]: x for x in idx["figures"]}
    chunks = [json.loads((PUB / c["url"]).read_text()) for c in idx["chapters"]]
    toc = "".join(f'<li><a href="#{c["id"]}">{esc(c["title"])}</a></li>' for c in chunks)
    parts = [
        '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
        '<title>Радиоплан Ростова-на-Дону · Полный отчёт</title><link rel="icon" type="image/svg+xml" href="../brand/favicon.svg">',
        '<style>body{max-width:60rem;margin:2rem auto;padding:0 1rem;color:#24271e;font:1rem/1.48 Georgia,serif}h1,h2,h3{line-height:1.18}table{border-collapse:collapse;max-width:100%;margin:1rem 0}td,th{border:1px solid #aaa;padding:.28rem .4rem;vertical-align:top;overflow-wrap:anywhere}caption,figcaption{text-align:left;font-size:.92em}figure{margin:1.2rem 0}img{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.8rem}a{color:#734319}math{max-width:100%}.eq{overflow:auto}section{margin:2.4rem 0}@page{size:A4;margin:16mm 13mm 18mm 18mm}@media print{body{margin:0;padding:0;font:10.4pt/1.35 Georgia,serif}section{break-before:page}h1,h2,h3,caption{break-after:avoid}figure,.eq,tr{break-inside:avoid}figure img{display:block;max-height:168mm;max-width:172mm;margin:auto}td,th{font-size:9pt}thead{display:table-header-group}pre{font-size:8pt}a{color:inherit}}</style></head><body>',
        '<header><h1>Радиоплан Ростова-на-Дону</h1><p>Лабораторная работа № 3 · вариант 1 · LTE и 5G NR.</p>',
        '<p>Артур — B20, Богдан — B3, Даня — n78. Публичное издание коллективного отчёта V4. Включены все 64 заголовка, 62 расчётные таблицы, 17 формул, 122 иллюстрации и приложения с листингами. В подписях указаны страницы исходного отчёта из 199 страниц, а не страницы этой вёрстки.</p>',
        '<p>Поля рассчитаны, а не измерены на местности. На местах несвободных спутниковых подложек использованы открытые материалы того же участка или численные результаты MATLAB без чужих тайлов. Оригинальные программы MATLAB, Radio Mobile и тексты стандартов сюда не входят.</p>',
        '<p>' + href(LIVE, "Открыть интерактивную лабораторию") + " · " + href(GITHUB, "Данные и методика") + '</p></header>',
        '<nav id="toc"><h2>Содержание</h2><ol>' + toc + '<li><a href="#roof">Веб-дополнение: крыши и геометрическая сетка</a></li><li><a href="#region">Веб-дополнение: пятилетний план и отдельный опыт покрытия B20</a></li></ol></nav>'
    ]
    for c in chunks:
        parts.append(f'<section id="{c["id"]}">')
        for b in c["blocks"]:
            k, t = b["kind"], b.get("text", "")
            if k == "heading":
                lv = min(5, max(2, 1 + b["level"]))
                parts.append(f"<h{lv}>{esc(t)}</h{lv}>")
            elif k == "p":
                links = " · ".join(href(l["url"], l["label"] or "Источник") for l in b.get("links", []))
                parts.append("<p>" + esc(t) + ("<br>" + links if links else "") + "</p>")
            elif k == "eq":
                # Pandoc-generated input only; no scripts, embedded HTML or foreign hrefs.
                el = ET.fromstring(b["mathml"].encode())
                allowed = {"math", "semantics", "annotation", "mrow", "mi", "mn", "mo", "mfrac", "msqrt", "msup", "msub", "msubsup", "mover", "munder", "munderover", "mtext", "mtable", "mtr", "mtd", "mspace", "mstyle", "mpadded", "mfenced"}
                assert all(ET.QName(x).localname in allowed for x in el.iter())
                parts.append(f'<div class="eq">{b["mathml"]} <strong>({esc(b["id"])})</strong></div>')
            elif k == "code":
                parts.append("<pre><code>" + esc(t) + "</code></pre>")
            elif k == "table":
                rows = b["rows"]
                def row(r, tag):
                    return "<tr>" + "".join(f"<{tag}>{esc(v).replace(chr(10),'<br>')}</{tag}>" for v in r) + "</tr>"
                parts.append("<table><caption>" + esc(b["title"]) + "</caption><thead>" + row(rows[0], "th") + "</thead><tbody>" + "".join(row(r, "td") for r in rows[1:]) + "</tbody></table>")
            elif k == "fig":
                f = figs[b["id"]]
                cap = f'Рисунок {f["id"]} – {f["title"]}. График {f["method"]}; с. {f["page"]} исходного отчёта.'
                credit = " ".join((f["credit"], f["note"])).strip()
                urls = " · ".join(filter(None, (href(f["sourceUrl"], "Источник"), href(f["licenseUrl"], "Лицензия"))))
                parts.append(f'<figure><img alt="{esc(cap,quote=True)}" src="{esc(image_source(f),quote=True)}"><figcaption><strong>{esc(cap)}</strong><br>{esc(credit)} {urls}</figcaption></figure>')
            else:
                raise ValueError(b)
        parts.append("</section>")
    # This supplement is never presented as an original chapter of V4.
    study = json.loads((PUB / "data/research/index.json").read_text())
    dl = next(x for x in study["changes"] if x["link"] == "DL")
    ul = next(x for x in study["changes"] if x["link"] == "UL")
    pct = lambda x: f"{x:.3f}".replace(".", ",")
    parts += ['<section id="roof"><h2>Веб-дополнение. Вопрос № 7: три геометрические площадки или три крыши?</h2>',
              '<p>На одном участке района B сопоставлены три геометрические площадки и три отдельных здания OSM в 14 этажей. Частоты B3 — 1842,5/1747,5 МГц. Во всех 12 заданиях Radio Mobile 11.6.8 использованы одни и те же антенны, пороги и высота 44 м над землёй. Это опыт о переносе координат, а не о выигрыше от увеличения высоты.</p>',
              f'<p>Из 2500 клеток 2133 лежат в общей области вне исключённых ближних зон. Размер этой области — {pct(dl["bothKm2"])} км². В ней объединённое двустороннее пороговое покрытие равно 100% для обеих схем. Для UL число проходящих порог площадок выросло на {pct(ul["redundancyGainKm2"])} км² и сократилось на {pct(ul["redundancyLossKm2"])} км². Это изменение резервирования по уровню, не изменение SINR, ёмкости или качества связи в здании.</p>',
              '<p>' + href(LIVE + '#/research', "Осмотреть клетки, сравнить площадки и скачать результаты") + '</p></section>',
              region_section(PUB,LIVE,GITHUB,href,image_source), '</body></html>']
    return "\n".join(parts)


def portable_assets(idx, directory):
    # Word and Chromium get the same full-dimension public pixels. Keep exact
    # PNG for alpha and line art; only use 4:4:4 JPEG when it is markedly
    # smaller and independently checked to have low maximum channel RMS error.
    d=Path(directory);d.mkdir(parents=True,exist_ok=True)
    def image(f):
        key=hashlib.sha256(f["url"].encode()).hexdigest()[:18]
        png,jpg=d/(key+".png"),d/(key+".jpg")
        with Image.open(PUB / f["url"]) as im:
            im.load()
            opaque=im.mode not in ("RGBA","LA") or im.getchannel("A").getextrema()==(255,255)
            rgb=im.convert("RGB")
            (rgb if opaque else im).save(png,"PNG")
            if opaque:
                rgb.save(jpg,"JPEG",quality=92,subsampling=0,optimize=True)
                if jpg.stat().st_size < .74*png.stat().st_size:
                    with Image.open(jpg) as check:
                        if max(ImageStat.Stat(ImageChops.difference(check.convert("RGB"),rgb)).rms)<3.1:
                            png.unlink();return jpg.name
                jpg.unlink()
        return png.name
    book=d/"book.html";book.write_text(markup(idx,image).replace('href="../brand/favicon.svg"','href="data:,"'))
    return book


def export_docx(book, output):
    d=book.parent
    subprocess.run(["pandoc","-f","html","-t","docx","--toc","--toc-depth=2","--resource-path",str(d),str(book),"-o",str(output)], cwd=d, check=True)
    with ZipFile(output) as z:
        doc = ET.fromstring(z.read("word/document.xml"))
        ns = {"w":"http://schemas.openxmlformats.org/wordprocessingml/2006/main","m":"http://schemas.openxmlformats.org/officeDocument/2006/math"}
        assert len(doc.findall(".//w:drawing",ns)) == 124
        assert len(doc.findall(".//m:oMath",ns)) == 17
        assert len(doc.findall(".//w:tbl",ns)) == 63


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--word",type=Path,help="optional .docx Release asset (outside public/)")
    p.add_argument("--print-assets",type=Path,help="separate empty output folder for browser PDF generation")
    args = p.parse_args()
    OUT.mkdir(parents=True,exist_ok=True)
    idx = json.loads((LIB/"index.json").read_text())
    (OUT/"report.html").write_text(markup(idx,lambda f:"../"+f["url"]))
    if args.word or args.print_assets:
        with tempfile.TemporaryDirectory(prefix="radio-public-") as tmp:
            directory=(args.print_assets or Path(tmp)).resolve()
            if args.print_assets and directory.exists() and any(directory.iterdir()):
                raise ValueError("Choose an empty --print-assets directory")
            book=portable_assets(idx,directory)
            if args.word:
                args.word.parent.mkdir(parents=True,exist_ok=True)
                export_docx(book,args.word.resolve())
    print("Public print edition: 22 original chapters, 62 tables, 17 formulae, 122 original figure slots; roof trial and municipal 3D supplement (+1 table, +2 figures).")
