"""Municipal supplement for the stand-alone, public edition, not a V4 chapter."""
import json
from html import escape


def ru(value, digits=0):
    return f"{value:,.{digits}f}".replace(",", " ").replace(".", ",")


def region_section(public, live, github, href, image_source):
    root = public / "data/region"
    base = json.loads((root / "base/manifest.json").read_text())
    plan = json.loads((root / "coverage/plan.json").read_text())
    old, new = (plan["scenarios"][key] for key in ("base", "complete"))
    n = plan["evidence"]["rasterMunicipalSamples"]
    cv = base["counts"]
    figures = [
        ("plan", "Д.1", "Двустороннее покрытие LTE B20: исходные площадки и план с дополнениями",
         "Шаг контрольной сетки 20 м. Обе линии должны пройти порог на одной площадке. Площадь вне границы города не участвует в доле покрытия."),
        ("street", "Д.2", "Здания, рельеф и проектные антенны на увеличенном участке",
         "На участке 1×1 км показаны 948 частей контуров OSM и восемь проектных площадок. Основания привязаны к SRTM. Только на этой печатной схеме вертикальный масштаб увеличен в три раза; интерактивная карта показывает высоты без увеличения. Маркеры не обозначают действующие базовые станции."),
    ]
    part = ['<section id="region"><h2>Веб-дополнение. Трёхмерная карта всего городского округа</h2>',
             f'<p><strong>Граница задачи.</strong> Показан Ростов-на-Дону в муниципальной границе OSM, отношение 964255: {ru(base["boundaryAreaKm2"],3)} км². Это весь исследуемый город, не вся Ростовская область. Застройка представлена {ru(cv["publishedClippedRecords"])} геометриями; в подробном масштабе отображаются их действительные контуры, включая внутренние дворы. Обзорные объёмы упрощены. Город разделён на {len(base["tiles"])} подгружаемых участков.</p>',
             '<p>'+href(live+'#/region',"Открыть, повернуть и приблизить карту")+' · '+href(live+'data/region/coverage/sites.geojson',"Проектные позиции (GeoJSON)")+' · '+href(github+'/blob/main/docs/REGION-COVERAGE.md',"Модель и ограничения")+'</p>',
            f'<p><strong>Высоты.</strong> Решётка для просмотра — SRTM с шагом {base["terrain"]["step"]} м. Высота {ru(cv["heightSources"]["height"])} геометрий задана тегом OSM; у {ru(cv["heightSources"]["levels"])} она получена как этажность × 3 м; для {ru(cv["heightSources"]["assumed"])} принята оценка по типу здания. Это не лазерная съёмка города. Контуры OSM и рельеф сами по себе не доказывают прохождение сигнала за каждой стеной.</p>',
            '<p><strong>Что меняется по сравнению с частями 6 и 8.</strong> В исходном плане обслуживается расчётный спрос в центроидах. Здесь все исходные места сохранены, но критерий другой: ищем геометрические пробелы, в том числе на незаселённых участках. Добавляем только B20. Рабочие цели — 2 Мбит/с DL и 0,256 Мбит/с UL, азимуты трёх секторов — 30°/150°/270°. Цель расчёта — покрытие, не увеличение ёмкости в часы пик.</p>',
             '<p>Для каждого класса застройки и высоты передатчика решена модель 3GPP UMa/RMa с поправкой на самый неблагоприятный горизонтальный угол между секторами. После подбора мест на сетке 45 м проверены пересечения полигонов классов с областями покрытия. Для профилей SRTM с шагом до 20 м выбрана большая из двух оценок потерь: NLOS или свободное пространство с дифракцией на худшей преграде. Проверка на сетке 20 м выявила остаточные пробелы: добавлено ещё 15 площадок. Таким образом, эта сетка использовалась и для доводки, а не как независимая контрольная выборка. Обе линии должны пройти порог на одной БС.</p>',
            '<table class="supplement-metrics"><caption>Таблица Д.1 – Сравнение двух вариантов по одной границе и одному набору приёмных точек</caption><thead><tr><th>Показатель</th><th>Исходный</th><th>С дополнениями</th></tr></thead><tbody>']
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
                 f'<p>Проверено {ru(n)} центров ячеек 20×20 м в границе и ещё {ru(plan["evidence"]["cellRepresentativeSamples"])} внутренних точек исходных обрезанных полигонов. Минимальный двусторонний запас дополненного решения — всего +{ru(new["twoWay"]["minimumPassingMarginDb"],3)} дБ. Поэтому даже небольшое изменение исходных условий может снова открыть пробел. Выражение «покрыть всю территорию» относится к указанной аналитической модели и этой дискретной проверке. Подбор конструктивный: минимальность числа площадок не доказана. Не проверялись доступ к крышам, разрешения, прохождение внутри конкретных зданий или помехи действующей сети.</p>'])
    for name,num,title,description in figures:
        src=image_source({"url":f"data/region/plates/{name}.webp"})
        part.append(f'<figure><img alt="{escape(title,quote=True)}" src="{escape(src,quote=True)}"><figcaption><strong>Рисунок {num} – {escape(title)}.</strong> {escape(description)} © OpenStreetMap contributors, ODbL 1.0; SRTM, авторский расчёт.</figcaption></figure>')
    part.append('</section>')
    return "\n".join(part)
