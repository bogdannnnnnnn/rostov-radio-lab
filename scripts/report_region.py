"""Municipal supplement for the stand-alone, public edition, not a V4 chapter."""
import json
from html import escape


def ru(value, digits=0):
    return f"{value:,.{digits}f}".replace(",", " ").replace(".", ",")


def region_section(public, live, github, href, image_source):
    root = public / "data/region"
    base = json.loads((root / "base/manifest.json").read_text())
    demand = json.loads((root / "demand/plan.json").read_text())
    now, future = (demand["scenarios"][key] for key in ("base", "forecast"))
    fixed = demand["fixedNetworkYear5"]
    plan = json.loads((root / "coverage/plan.json").read_text())
    old, new = (plan["scenarios"][key] for key in ("base", "complete"))
    n = plan["evidence"]["rasterMunicipalSamples"]
    cv = base["counts"]
    street = json.loads((root / "plates/provenance.json").read_text())["street.webp"]
    x0, y0, x1, y1 = street["extentLocalM"]
    figures = [
        ("plan", "Д.1", "Отдельный опыт LTE B20: покрытие территории до и после добавления площадок",
         "Шаг контрольной сетки 20 м. Обе линии должны пройти порог на одной площадке. Площадь вне границы города не участвует в доле покрытия."),
        ("street", "Д.2", "Здания, рельеф и проектные антенны на увеличенном участке",
         f'Участок {ru((x1-x0)/1000)} × {ru((y1-y0)/1000)} км; частей контуров OSM — {ru(street["buildingParts"])}, проектных площадок опыта B20 — {ru(street["sites"])}. Основания привязаны к SRTM. Вертикальный масштаб этой печатной схемы увеличен в {ru(street["heightExaggeration"])} раза. Маркеры не обозначают действующие базовые станции.'),
    ]
    part = ['<section id="region"><h2>Веб-дополнение. Трёхмерная карта всего городского округа</h2>',
             f'<p><strong>Граница задачи.</strong> Показан Ростов-на-Дону в муниципальной границе OSM, отношение 964255: {ru(base["boundaryAreaKm2"],3)} км². Это весь исследуемый город, не вся Ростовская область. Застройка представлена {ru(cv["publishedClippedRecords"])} геометриями; в подробном масштабе отображаются их действительные контуры, включая внутренние дворы. Обзорные объёмы упрощены. Город разделён на {len(base["tiles"])} подгружаемых участков.</p>',
             '<p>'+href(live+'#/region',"Интерактивная карта")+' · '+href(live+'data/region/demand/sites.csv',"Площадки пятилетнего плана (CSV)")+' · '+href(github+'/blob/main/docs/REGION-COVERAGE.md',"Метод и ограничения")+'</p>',
             f'<p><strong>План по спросу: {ru(now["count"])} → {ru(future["count"])} площадки.</strong> В вопросе 9.2 № 11 удваивается трафик за пять лет, не количество вышек. В {ru(future["addedCount"])} разных ячейках с расчётным спросом размещено по одной новой площадке. В открытой местности новых площадок нет. На {len(demand["cUpgradeSourceSiteIds"])} уже учтённых площадках добавлен диапазон n78 без новой опоры.</p>',
             f'<p>Расчёт частей 6 и 8 повторён для координат на суше. Через пять лет спрос в час пик составляет {ru(future["DL"]["offeredMbps"]/1000,3)} Гбит/с вниз и {ru(future["UL"]["offeredMbps"]/1000,3)} Гбит/с вверх. На неизменной сети недостаёт {ru(fixed["DL"]["unservedMbps"]/1000,3)} Гбит/с вниз. После расширения остаются необслуженными {ru(future["DL"]["unservedMbps"],2)} Мбит/с вниз и {ru(future["UL"]["unservedMbps"],2)} Мбит/с вверх. Это проверка достижимости и ёмкости в центрах ячеек, не гарантия покрытия домов и не доказательство минимальности числа площадок.</p>',
             f'<p><strong>Берега и высоты.</strong> Все проектные площадки отстоят минимум на {demand["siting"]["minShoreM"]} м от водоёмов по исходным и отображаемым полигонам OSM. Уровень поверхности водоёма для 3D-вида оценён по SRTM, а не измерен. Шаг решётки для просмотра — {base["terrain"]["step"]} м. Высота {ru(cv["heightSources"]["height"])} геометрий задана тегом OSM; у {ru(cv["heightSources"]["levels"])} она получена как этажность × 3 м; для {ru(cv["heightSources"]["assumed"])} принята оценка по типу здания.</p>',
             '<p><strong>Отдельный опыт: покрытие территории B20.</strong> В таблице и на рисунках далее показан не пятилетний план, а поиск географических пробелов, в том числе на незаселённых участках и воде. Передатчики ставятся на суше, но водные приёмники не исключены. Обе линии должны пройти порог на одной БС: 2 Мбит/с вниз и 0,256 Мбит/с вверх. Азимуты секторов 30°/150°/270°. Оценивается достижимость порога, не передача трафика всех абонентов.</p>',
             '<p>Для каждого класса местности и высоты передатчика решена модель 3GPP UMa/RMa с поправкой на неблагоприятный угол сектора. По профилям SRTM с шагом до 20 м выбрана большая из оценок потерь: NLOS или свободное пространство с дифракцией на худшей преграде. Сетка 20 м участвовала в подборе позиций и не является независимой контрольной выборкой.</p>',
             '<table class="supplement-metrics"><caption>Таблица Д.1 – Дополнительный опыт B20: варианты на одном наборе приёмных точек</caption><thead><tr><th>Показатель</th><th>Исходный B20</th><th>С дополнительными B20</th></tr></thead><tbody>']
    for label, fn in [
        ("Уникальные площадки", lambda s: ru(s["count"])),
        ("Из них добавленные площадки B20", lambda s: ru(s["addedCount"])),
        ("Растровые точки, не прошедшие DL", lambda s: ru(s["DL"]["rasterUncovered"])),
        ("Растровые точки, не прошедшие UL", lambda s: ru(s["UL"]["rasterUncovered"])),
        ("Точки с DL и UL одной площадки, %", lambda s: ru(100*s["twoWay"]["rasterCovered"]/n,3)),
        ("Точки без обеих линий одной площадки", lambda s: ru(s["twoWay"]["rasterUncovered"])),
        ("Непокрытая площадь аналитической модели, км²", lambda s: ru(s["twoWay"]["analyticUncoveredM2"]/1e6,6)),
    ]:
        part.append(f"<tr><th>{escape(label)}</th><td>{fn(old)}</td><td>{fn(new)}</td></tr>")
    part.extend(['</tbody></table>',
                 f'<p>Из {ru(n)} центров сетки в муниципальной границе на {ru(new["twoWay"]["rasterUncovered"])} не выполняется двусторонний порог. Отдельно проверены {ru(plan["evidence"]["cellRepresentativeSamples"])} внутренних точек обрезанных полигонов. Минимальный запас <em>среди прошедших</em> — +{ru(new["twoWay"]["minimumPassingMarginDb"],4)} дБ. Доступ к земле и крышам, разрешения, прохождение внутри зданий и помехи действующих сетей не проверялись.</p>'])
    for name,num,title,description in figures:
        src=image_source({"url":f"data/region/plates/{name}.webp"})
        part.append(f'<figure><img alt="{escape(title,quote=True)}" src="{escape(src,quote=True)}"><figcaption><strong>Рисунок {num} – {escape(title)}.</strong> {escape(description)} © OpenStreetMap contributors, ODbL 1.0; SRTM, авторский расчёт.</figcaption></figure>')
    part.append('</section>')
    return "\n".join(part)
