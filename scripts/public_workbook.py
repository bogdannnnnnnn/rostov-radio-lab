#!/usr/bin/env python3
"""Build and validate the public workbook using only the public RF fixtures."""

import argparse
import csv
import hashlib
import math
import posixpath
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
from zipfile import ZipFile

import xlsxwriter
from openpyxl import load_workbook
from xlsxwriter.utility import xl_rowcol_to_cell

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures" / "rf"
OUTPUT = ROOT / "public" / "downloads" / "radio-budget.xlsx"
PUBLIC_TREE = "https://github.com/bogdannnnnnnn/rostov-radio-lab/blob/main/tests/fixtures/rf"
ROLES = ("A", "B", "C")
LINKS = ("DL", "UL")
CLASSES = {
    "dense": "Плотная городская",
    "urban": "Городская",
    "suburban": "Пригородная",
    "rural": "Сельская",
}
STANDARDS = {
    "3GPP TR 37.910 — структура бюджета, приложение C.2": "https://www.3gpp.org/DynaReport/37910.htm",
    "3GPP TR 38.901 — модели потерь и проникновения, § 7.4": "https://www.3gpp.org/DynaReport/38901.htm",
}
FILES = ("budget_TR37910.csv", "coverage.csv")
TOLERANCE = 1e-8

BUDGET = (
    ("3", "Мощность передатчика", "дБм"),
    ("4+5", "Усиление передающей антенны", "дБи"),
    ("8", "Потери на стороне передатчика", "дБ"),
    ("9", "ЭИИМ (EIRP)", "дБм"),
    ("11", "Усиление приёмной антенны", "дБи"),
    ("12", "Потери на стороне приёмника", "дБ"),
    ("13", "Коэффициент шума приёмника", "дБ"),
    ("17", "Ширина выделенной полосы", "Гц"),
    ("18", "Мощность шума в полосе", "дБм"),
    ("-", "Запас на помехи", "дБ"),
    ("19", "Требуемое отношение сигнал/(помехи + шум), SINR", "дБ"),
    ("22", "Чувствительность с учётом запаса на помехи", "дБм"),
    ("23", "Аппаратный бюджет линии (до запаса среды)", "дБ"),
)
BUDGET_START = 5
ROWS = {item: BUDGET_START + i for i, (item, _, _) in enumerate(BUDGET)}
LOAD_ROW, THERMAL_ROW = 20, 21
LOAD = 0.5
THERMAL = -174  # dBm/Hz at the model's nominal temperature

COVERAGE = (
    ("marginDL_dB", "Запас среды DL", "дБ"),
    ("marginUL_dB", "Запас среды UL", "дБ"),
    ("MAPL_DL_dB", "МДП DL", "дБ"),
    ("MAPL_UL_dB", "МДП UL", "дБ"),
    ("R_DL_m", "Радиус DL", "м"),
    ("R_UL_m", "Радиус UL", "м"),
    ("R_m", "Радиус соты", "м"),
    ("ISD_m", "Межсайтовое расстояние (ISD)", "м"),
    ("sites_km2", "Плотность сайтов", "сайт/км²"),
    ("limitingLink", "Ограничивает", ""),
)
COVERAGE_START = 6


def source_url(role, file):
    return f"{PUBLIC_TREE}/{role}/{file}"


def read_fixture(role, file):
    with (FIXTURES / role / file).open(encoding="utf-8", newline="") as src:
        return list(csv.DictReader(src))


def load_fixtures():
    budgets, coverage = {}, {}
    for role in ROLES:
        rows = read_fixture(role, FILES[0])
        if [row["item"] for row in rows] != [item for item, *_ in BUDGET]:
            raise ValueError(f"{role}: unexpected budget items")
        budgets[role] = {row["item"]: {link: float(row[link]) for link in LINKS} for row in rows}
        rows = read_fixture(role, FILES[1])
        if [row["class"] for row in rows] != list(CLASSES):
            raise ValueError(f"{role}: unexpected coverage classes")
        coverage[role] = [
            (row["class"], {key: float(row[key]) for key, *_ in COVERAGE}) for row in rows
        ]
    return budgets, coverage


def budget_calculation(source):
    """Evaluate every formula cache from independent source inputs, not CSV results."""
    eirp = source["3"] + source["4+5"] - source["8"]
    noise = THERMAL + source["13"] + 10 * math.log10(source["17"])
    im = -10 * math.log10(1 - LOAD)
    sensitivity = noise + im + source["19"]
    hw = eirp - sensitivity + source["11"] - source["12"]
    return {"9": eirp, "18": noise, "-": im, "22": sensitivity, "23": hw}


def budget_formulas(col):
    def cell(item):
        return xl_rowcol_to_cell(ROWS[item], col)

    load = xl_rowcol_to_cell(LOAD_ROW, col)
    thermal = xl_rowcol_to_cell(THERMAL_ROW, col)
    return {
        "9": f"={cell('3')}+{cell('4+5')}-{cell('8')}",
        "18": f"={thermal}+{cell('13')}+10*LOG10({cell('17')})",
        "-": f"=-10*LOG10(1-{load})",
        "22": f"={cell('18')}+{cell('-')}+{cell('19')}",
        "23": f"={cell('9')}-{cell('22')}+{cell('11')}-{cell('12')}",
    }


def write_workbook(path, budgets, coverage):
    options = {"strings_to_formulas": False, "strings_to_urls": False}
    with xlsxwriter.Workbook(path, options) as book:
        book.set_properties({
            "title": "Бюджет радиоканала — публичная лаборатория",
            "author": "Rostov Radio Lab",
            "subject": "Слои A, B и C: бюджет связи и опубликованные оценки покрытия",
            "created": datetime(2026, 12, 5),
        })
        book.set_calc_mode("auto")
        title = book.add_format({"bold": True, "font_size": 18, "font_color": "#13332B"})
        subtitle = book.add_format({"font_color": "#40584D", "text_wrap": True, "valign": "vcenter"})
        head = book.add_format({"bold": True, "font_color": "#FFFFFF", "bg_color": "#235347", "text_wrap": True,
                                "align": "center", "valign": "vcenter"})
        label = book.add_format({"text_wrap": True, "valign": "vcenter"})
        units = book.add_format({"align": "center", "font_color": "#40584D"})
        input_num = book.add_format({"bg_color": "#EEF5FC", "num_format": "0.000000"})
        input_int = book.add_format({"bg_color": "#EEF5FC", "num_format": "#,##0"})
        exported = book.add_format({"bg_color": "#F1F1F0", "num_format": "0.000000"})
        distance = book.add_format({"bg_color": "#F1F1F0", "num_format": "#,##0.00"})
        formula = book.add_format({"bg_color": "#E2F0E8", "num_format": "0.000000"})
        source_style = book.add_format({"font_color": "#14578A", "underline": 1})

        guide = book.add_worksheet("Описание")
        guide.hide_gridlines(2)
        guide.set_column("A:A", 45)
        guide.set_column("B:D", 22)
        guide.merge_range("A1:D1", "Бюджет радиоканала — слои A, B, C", title)
        guide.set_row(0, 29)
        sections = [
            "«Бюджет»: 13 строк для нисходящей (DL) и восходящей (UL) линий каждого слоя. "
            "Голубые ячейки — исходные параметры; зелёные — вычисляемые формулы Excel.",
            "Формулы: ЭИИМ = мощность + усиление передатчика − потери. Шум = −174 дБм/Гц + "
            "коэффициент шума + 10·lg(полосы в Гц). Запас на помехи = −10·lg(1 − η), где η — нагрузка, 0 ≤ η < 1.",
            "Чувствительность = шум + запас на помехи + требуемый SINR. Аппаратный бюджет = "
            "ЭИИМ − чувствительность + усиление приёмной антенны − потери приёмника.",
            "«Покрытие»: МДП — максимально допустимые потери на трассе, равные аппаратному бюджету "
            "за вычетом запаса среды. Запас среды учитывает проникновение и затенение; "
            "это не запас на помехи, уже учтённый в аппаратном бюджете.",
            "Радиусы, межсайтовые расстояния, плотность сайтов и ограничивающая линия — исходный снимок "
            "опубликованной модели, а не формулы распространения Excel. При изменении входов они "
            "не пересчитываются; для нового покрытия требуется заново решить модель.",
        ]
        for row, text in enumerate(sections, start=2):
            guide.merge_range(row, 0, row, 3, text, subtitle)
            guide.set_row(row, 39)
        guide.merge_range("A9:D9", "Численные источники — публичные CSV", head)
        for i, role in enumerate(ROLES, start=9):
            guide.write_url(i, 0, source_url(role, FILES[0]), source_style, f"Слой {role} — бюджет DL / UL (CSV)")
            guide.write_url(i, 1, source_url(role, FILES[1]), source_style, f"Покрытие {role} (CSV)")
        guide.merge_range("A14:D14", "Нормативные источники", head)
        for i, (text, url) in enumerate(STANDARDS.items(), start=14):
            guide.merge_range(i, 0, i, 3, "", source_style)
            guide.write_url(i, 0, url, source_style, text)

        sheet = book.add_worksheet("Бюджет")
        sheet.hide_gridlines(2)
        sheet.set_column("A:A", 10)
        sheet.set_column("B:B", 55)
        sheet.set_column("C:C", 12)
        sheet.set_column("D:I", 17)
        sheet.merge_range("A1:I1", "Аппаратный бюджет радиоканала", title)
        sheet.merge_range("A2:I2",
                          "Входы — голубые, формулы — зелёные. Изменяйте входы для сценария; опубликованные "
                          "радиусы на листе «Покрытие» при этом не меняются.", subtitle)
        sheet.set_row(1, 31)
        sheet.merge_range("A4:C4", "Показатели бюджета", head)
        sheet.write_row("A5", ["Пункт", "Величина", "Единица"], head)
        for item, text, unit in BUDGET:
            row = ROWS[item]
            sheet.write_row(row, 0, [item, text], label)
            sheet.write(row, 2, unit, units)
            sheet.set_row(row, 21)
        sheet.write_row(LOAD_ROW - 1, 0, ["", "Редактируемые параметры модели", ""], head)
        sheet.write(LOAD_ROW, 1, "Нагрузка η (верхняя граница не включается)", label)
        sheet.write(THERMAL_ROW, 1, "Спектральная плотность теплового шума", label)
        sheet.write(LOAD_ROW, 2, "доля", units)
        sheet.write(THERMAL_ROW, 2, "дБм/Гц", units)
        sheet.freeze_panes(BUDGET_START, 3)
        sheet.data_validation(LOAD_ROW, 3, LOAD_ROW, 8, {
            "validate": "custom", "value": "=AND(ISNUMBER(D21),D21>=0,D21<1)",
            "error_title": "Неверная нагрузка", "error_message": "Введите число от 0 включительно до 1 не включительно.",
        })
        sheet.data_validation(ROWS["17"], 3, ROWS["17"], 8, {"validate": "decimal", "criteria": ">", "value": 0})

        computed = {}
        for i, role in enumerate(ROLES):
            start_col = 3 + 2 * i
            sheet.merge_range(3, start_col, 3, start_col + 1, f"Слой {role}", head)
            for j, link in enumerate(LINKS):
                col = start_col + j
                sheet.write(4, col, link, head)
                source = {item: row[link] for item, row in budgets[role].items()}
                cache, formulas = budget_calculation(source), budget_formulas(col)
                computed[role, link] = cache["23"]
                for item, *_ in BUDGET:
                    row = ROWS[item]
                    if item in formulas:
                        sheet.write_formula(row, col, formulas[item], formula, cache[item])
                    else:
                        sheet.write_number(row, col, source[item], input_int if item == "17" else input_num)
                sheet.write_number(LOAD_ROW, col, LOAD, input_num)
                sheet.write_number(THERMAL_ROW, col, THERMAL, input_num)

        cover = book.add_worksheet("Покрытие")
        cover.hide_gridlines(2)
        cover.set_column("A:A", 9)
        cover.set_column("B:B", 25)
        cover.set_column("C:L", 16)
        cover.merge_range("A1:L1", "Запас среды, МДП и опубликованное покрытие", title)
        cover.merge_range("A2:L2",
                          "МДП = аппаратный бюджет − запас среды (дБ). Голубые запасы можно изменить. "
                          "Серые результаты покрытия скопированы из источника и не зависят от правок в Excel.", subtitle)
        cover.set_row(1, 30)
        cover.merge_range("A4:B4", "Морфология местности", head)
        cover.merge_range("C4:F4", "Запас и максимально допустимые потери", head)
        cover.merge_range("G4:L4", "Покрытие — опубликованный снимок модели", head)
        cover.write_row(4, 0, ["Слой", "Класс местности", *[name for _, name, _ in COVERAGE]], head)
        cover.set_row(4, 32)
        cover.write_row(5, 0, ["", "", *[unit for _, _, unit in COVERAGE]], units)
        cover.freeze_panes(COVERAGE_START, 2)
        for i, role in enumerate(ROLES):
            for j, (cls, values) in enumerate(coverage[role]):
                row = COVERAGE_START + i * len(CLASSES) + j
                cover.write_row(row, 0, [role, CLASSES[cls]], label)
                for k, (field, _, _) in enumerate(COVERAGE, start=2):
                    v = values[field]
                    if field.startswith("MAPL"):
                        link_offset = k - 4
                        hw = xl_rowcol_to_cell(ROWS["23"], 3 + 2 * i + link_offset, True, True)
                        reserve = xl_rowcol_to_cell(row, k - 2)
                        cover.write_formula(row, k, f"='Бюджет'!{hw}-{reserve}", formula,
                                            computed[role, LINKS[link_offset]] - values[f"margin{LINKS[link_offset]}_dB"])
                    elif field == "limitingLink":
                        cover.write_string(row, k, LINKS[int(v) - 1], exported)
                    else:
                        fmt = input_num if field.startswith("margin") else distance if field.endswith("_m") else exported
                        cover.write_number(row, k, v, fmt)


def validate(path, budgets, coverage):
    cached = load_workbook(path, data_only=True)
    formulas = load_workbook(path)
    errors = {"budget": [], "coverage": []}
    formula_count = 0

    def verify(sheet, row, col, expected, formula=None):
        nonlocal formula_count
        ws = "Бюджет" if sheet == "budget" else "Покрытие"
        cell = cached[ws].cell(row + 1, col + 1)
        expr = formulas[ws][cell.coordinate]
        if formula is not None:
            if expr.data_type != "f" or expr.value != formula:
                raise ValueError(f"{ws}!{cell.coordinate}: missing calculation {formula}")
            formula_count += 1
        elif expr.data_type == "f":
            raise ValueError(f"{ws}!{cell.coordinate}: an exported value must not be a formula")
        if isinstance(expected, str):
            if cell.value != expected:
                raise ValueError(f"{ws}!{cell.coordinate}: expected {expected}, got {cell.value}")
            return
        if not isinstance(cell.value, (int, float)):
            raise ValueError(f"{ws}!{cell.coordinate}: missing numeric value")
        delta = abs(cell.value - expected)
        if not delta < TOLERANCE:
            raise ValueError(f"{ws}!{cell.coordinate}: cached value {cell.value} vs {expected}; Δ={delta}")
        errors[sheet].append(delta)

    for i, role in enumerate(ROLES):
        for j, link in enumerate(LINKS):
            col = 3 + 2 * i + j
            equations = budget_formulas(col)
            for item, *_ in BUDGET:
                verify("budget", ROWS[item], col, budgets[role][item][link], equations.get(item))
        for j, (cls, values) in enumerate(coverage[role]):
            row = COVERAGE_START + i * len(CLASSES) + j
            verify("coverage", row, 0, role)
            verify("coverage", row, 1, CLASSES[cls])
            for k, (field, _, _) in enumerate(COVERAGE, start=2):
                expected, equation = values[field], None
                if field.startswith("MAPL"):
                    hw = xl_rowcol_to_cell(ROWS["23"], 3 + 2 * i + k - 4, True, True)
                    equation = f"='Бюджет'!{hw}-{xl_rowcol_to_cell(row, k - 2)}"
                if field == "limitingLink":
                    expected = LINKS[int(expected) - 1]
                verify("coverage", row, k, expected, equation)
    cached.close()
    formulas.close()

    permitted = {source_url(role, file) for role in ROLES for file in FILES} | set(STANDARDS.values())
    external = set()
    local_count = 0
    with ZipFile(path) as zip_file:
        members = set(zip_file.namelist())
        if any(name.startswith(("xl/embeddings/", "xl/externalLinks/", "customXml/")) for name in members):
            raise ValueError("Unexpected embedded content")
        for rel_path in sorted(name for name in members if name.endswith(".rels")):
            parent = posixpath.dirname(posixpath.dirname(rel_path))
            for relation in ElementTree.fromstring(zip_file.read(rel_path)):
                dest = relation.attrib["Target"]
                if relation.attrib.get("TargetMode") == "External":
                    if dest not in permitted or not relation.attrib["Type"].endswith("/hyperlink"):
                        raise ValueError(f"Unexpected external relationship: {dest}")
                    external.add(dest)
                else:
                    target = dest.lstrip("/") if dest.startswith("/") else posixpath.normpath(posixpath.join(parent, dest))
                    if target not in members:
                        raise ValueError(f"Broken local relationship: {rel_path} → {dest}")
                    local_count += 1
    if external != permitted:
        raise ValueError(f"Missing public HTTPS references: {permitted - external}")
    print(f"Budget: {len(errors['budget'])} numeric values, max |Δ|={max(errors['budget']):.3g}")
    print(f"Coverage: 12 rows, {len(errors['coverage'])} numeric values, max |Δ|={max(errors['coverage']):.3g}")
    print(f"Editable formulas: {formula_count}; HTTPS sources: {len(external)}; package targets verified: {local_count}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    path = args.output.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    budgets, coverage = load_fixtures()
    with TemporaryDirectory(dir=path.parent) as temp:
        draft = Path(temp) / path.name
        write_workbook(draft, budgets, coverage)
        validate(draft, budgets, coverage)
        draft.replace(path)
    print(f"SHA-256 {hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}")


if __name__ == "__main__":
    main()
