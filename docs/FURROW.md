# Furrow: визуальная система

Основа — [Hallmark Furrow](https://raw.githubusercontent.com/Nutlope/hallmark/main/skills/hallmark/references/themes/furrow.md): тёплая бумага, почти чёрные линейки, оранжевая сигнальная заливка, зелёный статус и графитовые цифры. Карта — рабочая схема, не спутниковая подложка. Кириллический системный шрифт используется без сетевой зависимости; Red Hat указан первым при наличии.

Граница в `public/brand/rostov-boundary.svg` преобразована из `geo/boundary.geojson` (OpenStreetMap relation 964255); водотоки в `rostov-water.svg` — из подготовленных OSM-данных `public/data/city/city.json`. Точки A, B и C — центры расчётных районов из `geo/districts/selection.csv`, а не реальные базовые станции. Всё отображается в одном SVG viewBox; схема не предназначена для навигации. Данные OpenStreetMap: © OpenStreetMap contributors, ODbL.

Маршруты используют hash, ресурсы библиотеки разрешаются относительно Vite `BASE_URL`. Разделы функций загружаются отдельно. Роль хранится в localStorage, по умолчанию B.
