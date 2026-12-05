# Проверка и публикация на GitHub Pages

Сайт собирается для проектного адреса
<https://bogdannnnnnnn.github.io/rostov-radio-lab/>. Vite и Playwright
по умолчанию используют базовый путь `/rostov-radio-lab/`.

## Локальная проверка

Используйте Node.js 24 LTS и npm. Из корня репозитория выполните:

```sh
npm ci
npm run check:data
node --test tests/rf-engine.test.mjs tests/region-siting.mjs
npm run build
node tests/region-water.mjs
npm run test:browser
```

На macOS Playwright использует установленный Google Chrome, если находит его
в `/Applications` или `~/Applications`. Если Chrome отсутствует, перед
браузерными тестами установите Chromium:
`npx --no-install playwright install chromium`.
На Linux при необходимости установите также системные зависимости:
`npx --no-install playwright install --with-deps chromium`.

Тесты берутся только из `tests/e2e/`. Playwright самостоятельно запускает Vite
Preview на `127.0.0.1:4173` и проверяет результат из `dist/`; порт должен быть
свободен; для другого порта используйте `E2E_PORT=47861 npm run test:browser`.
Сборку нужно обновить после изменения исходников. В тестах
используйте относительные URL, например `page.goto('./#/lab/1')`, чтобы
сохранять базовый путь проекта.

## Настройка публикации

1. Владелец репозитория выбирает **Settings → Pages → Build and deployment →
   Source → GitHub Actions**. Workflow не включает Pages автоматически.
2. Push в `main` или ручной запуск **GitHub Pages** для `main` выполняет
   проверки и только после их успеха публикует сайт. Pull request в `main`
   выполняет те же проверки, но не публикует сайт и не загружает артефакт Pages.
3. CI запускает Chromium из Playwright с системными зависимостями.
   `configure-pages` сверяет путь Pages с проверенной сборкой, затем
   `upload-pages-artifact` загружает только `dist/`. Отдельное задание
   `deploy-pages` публикует этот артефакт в окружении `github-pages`; только
   оно получает `pages: write` и `id-token: write`. Ссылка появляется в
   записи о развёртывании.

Если меняется путь публикации (например, на `/` для собственного домена),
обновите `SITE_BASE` в workflow. Чтобы локально проверить изменённый путь,
передайте тот же `SITE_BASE` и в сборку, и в `npm run test:browser`.

## Автономные PDF и Word для Releases

Артефакты готовятся только из публикуемой библиотеки в `public/`. Оригинальный
закрытый файл отчёта, снимки коммерческой подложки и личные метаданные не нужны.
Для экспорта требуются Python с Pillow и lxml, Pandoc и Chromium из Playwright
(или путь `CHROME_BIN` к совместимому браузеру).

```sh
out="$(mktemp -d)"
python3 scripts/public_edition.py --word "$out/Rostov-radio-report.docx" --print-assets "$out/print"
node scripts/print-pdf.mjs "$out/print/book.html" "$out/Rostov-radio-report.pdf"
```

Числа исходного отчёта (122 рисунка, 62 таблицы, 17 формул) не включают
два новых рисунка и таблицу Д.1 из дополнения о 3D-городе. Также включён
отдельный опыт Radio Mobile про перенос на крыши. В GitHub Releases загружаются
только два финальных документа; `dist/` и начальная страница их не содержат.
