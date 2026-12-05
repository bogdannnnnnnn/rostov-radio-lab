import { expect, test as base } from '@playwright/test';

const ROOT = '/rostov-radio-lab/';
const test = base.extend({
  // Every journey audits the real browser traffic, including lazily loaded routes.
  page: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL).origin;
    const problems = new Set();
    const isLocal = raw => new URL(raw).origin === origin;
    page.on('pageerror', error => problems.add(`Uncaught: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error') {
        problems.add(`Console: ${message.text()} (${message.location().url || 'unknown URL'})`);
      }
    });
    page.on('request', request => {
      if (/^https?:/.test(request.url()) && !isLocal(request.url())) {
        problems.add(`External request: ${request.url()}`);
      }
    });
    page.on('requestfailed', request => {
      // Route changes can legitimately cancel image loads and role fetches.
      if (isLocal(request.url()) && !/ABORTED|CANCELLED/i.test(request.failure()?.errorText || '')) {
        problems.add(`Failed request: ${request.url()} (${request.failure()?.errorText})`);
      }
    });
    page.on('response', response => {
      if (isLocal(response.url()) && response.status() >= 400) {
        problems.add(`${response.status()}: ${response.url()}`);
      }
    });
    await use(page);
    expect([...problems], 'No browser errors, broken local assets or external tile/CDN requests').toEqual([]);
  },
});

const nav = page => page.getByRole('navigation', { name: 'Основная навигация' });
const pin = (page, role) => page.locator('.survey-map').getByRole('link', { name: new RegExp(`^Район ${role}:`) });
const canvasImage = canvas => canvas.evaluate(el => el.toDataURL());
const numberWith = value => new RegExp(String(value).replace('.', '[.,]'));

test('atlas: географическая метка, роли, зонд, сравнение и сброс масштаба', async ({ page }) => {
  await page.goto(ROOT);
  await expect(page.getByRole('heading', { name: 'Ростов-на-Дону', exact: true })).toBeVisible();
  await expect(page.locator('.survey-map .survey-pin')).toHaveCount(4);
  await pin(page, 'A').locator('.pin-disc').click();
  await expect(page).toHaveURL(/\/rostov-radio-lab\/#\/atlas\/A$/);

  const atlas = page.locator('.atlas');
  const role = name => atlas.getByRole('button', { name, exact: true });
  const map = atlas.getByRole('application', { name: /^Карта расчёта/ });
  const inspector = atlas.locator('.atlas-detail');
  await expect(role('A')).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector).toContainText('47.24555°');
  await role('B').click();
  await expect(inspector).toContainText('47.29011°');
  await role('C').click();
  await expect(inspector).toContainText('47.23613°');
  await expect(atlas.getByRole('group', { name: 'Область карты варианта A' })).toHaveCount(0);
  await expect(page.getByLabel('Выбрать роль')).toHaveValue('C');

  await map.click();
  await map.press('ArrowRight');
  await expect(inspector.getByText('40 м', { exact: true })).toBeVisible();
  await atlas.locator('.atlas-controls').getByRole('combobox').selectOption('close');
  await map.press('ArrowRight');
  await expect(inspector.getByText('50 м', { exact: true })).toBeVisible();
  await expect(inspector).toContainText(numberWith(-32.9));

  await atlas.getByRole('checkbox', { name: /сравнить/i }).check();
  const swipe = atlas.getByRole('slider');
  await expect(swipe).toHaveValue('50');
  const split = await canvasImage(map);
  await swipe.press('End');
  await expect(swipe).toHaveValue('100');
  await expect.poll(() => canvasImage(map)).not.toBe(split);
  const beforeZoom = await canvasImage(map);
  await map.press('+');
  await expect.poll(() => canvasImage(map)).not.toBe(beforeZoom);
  const zoomed = await canvasImage(map);
  await atlas.locator('.atlas-controls').getByRole('button', { name: /показать всё/i }).click();
  await expect.poll(() => canvasImage(map)).not.toBe(zoomed);

  await atlas.getByText('Открыть интерактивные карты SiteViewer').click();
  const native = atlas.locator('.atlas-native');
  const nativeProbe = native.locator('.atlas-native-probe');
  await expect(nativeProbe).toContainText('Точек: 208. Частота 3500 МГц.');
  await expect(nativeProbe.getByRole('heading')).toHaveText(/^-66[.,]88 dBm$/);
  const initialCoordinate = nativeProbe.getByText('47.24203°, 39.68434°');
  await expect(initialCoordinate).toBeVisible();
  await native.getByRole('application').press('ArrowRight');
  await expect(initialCoordinate).toHaveCount(0);
  await native.getByRole('combobox', { name: 'Карта' }).selectOption('sinr-lr');
  await expect(nativeProbe).toContainText('Точек: 672. Частота 3500 МГц.');
  await expect(nativeProbe.getByRole('heading')).toHaveText(/^-4[.,]17 dB$/);
});

test('atlas A footprint: широкий расчёт по умолчанию, зонд вне участка и исходные слои', async ({ page }) => {
  const footprintPath = `${ROOT}data/atlas/A-footprint.json`;
  const footprintRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === footprintPath) footprintRequests.push(request);
  });
  const atlas = page.locator('.atlas');
  const inspector = atlas.locator('.atlas-detail');
  const mode = atlas.getByRole('group', { name: 'Область карты варианта A' });
  const full = mode.getByRole('button', { name: 'Вся зона сигнала', exact: true });
  const local = mode.getByRole('button', { name: 'Исходный участок 2 × 2 км', exact: true });
  const fields = atlas.locator('.atlas-controls').getByRole('combobox');

  await page.goto(`${ROOT}#/atlas/B`);
  await expect(inspector).toContainText('47.29011°');
  await expect(fields).toHaveValue('rsl');
  await expect(mode).toHaveCount(0);
  expect(footprintRequests).toHaveLength(0);

  await page.goto(`${ROOT}#/atlas/A`);
  await expect(full).toHaveAttribute('aria-pressed', 'true');
  await expect(local).toHaveAttribute('aria-pressed', 'false');
  const map = atlas.getByRole('application', { name: /^Карта расчётной мощности/ });
  await expect(map).toBeVisible();
  await expect(inspector).toContainText('47.24555°');
  await expect(inspector).toContainText('39.63286°');
  await expect(inspector.getByRole('heading')).toHaveText(/^-27[.,]17 дБм$/);
  await expect(atlas.locator('.atlas-footnote')).toContainText(/порог -72[.,]30 дБм.*не проверка восходящей линии \(UL\) или SINR/);
  expect(footprintRequests).toHaveLength(1);

  // MATLAB golden point: 2 km east. The fit centers the passing bounds (x = −200 m)
  // and gives the 7,960 m longest span (including cells) 10% breathing room.
  const { width, height } = await map.boundingBox();
  await map.click({ position: { x: width / 2 + 2200 * Math.min(width, height) / 8756, y: height / 2 } });
  await expect(inspector.getByText('2000 м', { exact: true })).toBeVisible();
  await expect(inspector).toContainText('39.65932°');
  await expect(inspector.getByRole('heading')).toHaveText(/^-51[.,]55 дБм$/);
  await expect(inspector).toContainText('На уровне порога или выше');

  const fitted = await canvasImage(map);
  await map.press('+');
  await expect.poll(() => canvasImage(map)).not.toBe(fitted);
  await atlas.getByRole('button', { name: /показать всю зону/i }).click();
  await expect.poll(() => canvasImage(map)).toBe(fitted);

  await local.click();
  await expect(local).toHaveAttribute('aria-pressed', 'true');
  await expect(full).toHaveAttribute('aria-pressed', 'false');
  await expect(map).toHaveCount(0);
  await expect(fields).toHaveValue('rsl');
  await expect(inspector).toContainText('47.24555°');
  await expect(inspector).toContainText('39.63286°');
  await expect(inspector.getByRole('heading')).toHaveText(/^-27[.,]2 дБм$/);
  await expect(inspector.getByText('Сектор', { exact: true })).toBeVisible();
  await fields.selectOption('loaded');
  await expect(inspector.getByRole('heading')).toHaveText(/^2[.,]8 дБ$/);
});

test('quarter: поворот и выбор приёмников с найденным и отсутствующим лучом', async ({ page }) => {
  await page.goto(`${ROOT}#/atlas/C`);
  const quarter = page.locator('.quarter');
  const receiver = quarter.locator('svg .quarter-point[role="button"]');
  // Missing paths are drawn with a slash; one of these must remain inspectable.
  const missing = receiver.filter({ has: page.locator('line') });
  const finite = receiver.filter({ hasNot: page.locator('line') });
  await expect(missing).toHaveCount(7);
  await expect(finite).toHaveCount(74);
  const outline = quarter.locator('svg > polygon').first();
  const initial = await outline.getAttribute('points');
  await quarter.getByRole('button', { name: /повернуть вправо|rotate right/i }).click();
  await expect(outline).not.toHaveAttribute('points', initial);
  const reading = quarter.locator('.quarter-panel h3');
  await missing.first().press('Enter');
  await expect(reading).toHaveText(/нет.*(?:SBR|луч|трасс)|(?:путь|луч|трасс).*(?:не найден|отсутств)|no SBR path/i);
  await finite.first().press('Enter');
  await expect(reading).toHaveText(/-\d+[.,]\d\s*(?:дБм|dBm)/i);

  const histogram = quarter.locator('.quarter-histogram');
  await expect(histogram.getByRole('button')).toHaveCount(5);
  const counts = await histogram.locator('button > span').allTextContents();
  expect(counts.reduce((sum, count) => sum + Number(count), 0)).toBe(74);
  await histogram.getByRole('button').first().click();
  await expect(histogram.getByRole('button').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(missing.first()).toHaveAttribute('opacity', '0.25');
  const chooseMissing = quarter.getByRole('button', { name: /Показать точку без пути/ });
  const seen = new Set();
  for (let i = 0; i < 7; i++) {
    await chooseMissing.click();
    await expect(reading).toHaveText('Нет пути SBR');
    seen.add(await quarter.locator('.quarter-panel .quarter-eyebrow span').textContent());
  }
  expect(seen.size).toBe(7);
  const csv = page.waitForEvent('download');
  await quarter.getByRole('link', { name: /Скачать CSV приёмников/ }).click();
  const download = await csv;
  expect(download.suggestedFilename()).toBe('raytracing_block.csv');
  expect(await download.failure()).toBeNull();
});

test('city/arena: полная сетка, остаточный спрос и переход от четырёх к семи узлам', async ({ page }) => {
  await page.goto(ROOT);
  await nav(page).getByRole('link', { name: 'Сценарии' }).click();
  const city = page.locator('.ca-svg');
  const polygons = city.locator('path').filter({ has: page.locator('title') });
  await expect(polygons).toHaveCount(1593);
  const splitPolygon = polygons.filter({ has: page.locator('title', { hasText: /^Ячейка 17 ·/ }) });
  await expect(splitPolygon).toHaveAttribute('d', /^M-?\d[^M]*ZM-?\d/);
  const initialFills = await polygons.evaluateAll(nodes => [...new Set(nodes.map(n => n.getAttribute('fill')))]);
  const cityControls = page.locator('.ca-control-row');
  await cityControls.getByRole('button', { name: /остат|необслуж|unserved/i }).click();
  const residualFills = await polygons.evaluateAll(nodes => [...new Set(nodes.map(n => n.getAttribute('fill')))]);
  // The published city optimum has no remaining DL demand in this horizon.
  expect(residualFills).toHaveLength(1);
  expect(residualFills).not.toEqual(initialFills);
  await expect(page.locator('.ca-legend')).toContainText('Без остатка');
  await cityControls.getByRole('button', { name: /5 лет|пят|year 5/i }).click();
  await expect(polygons).toHaveCount(1593);
  const actions = page.locator('.ca-map-actions');
  const fitView = await city.getAttribute('viewBox');
  await actions.getByRole('button', { name: 'Увеличить' }).click();
  await expect(city).not.toHaveAttribute('viewBox', fitView);
  await actions.getByRole('button', { name: 'Вписать' }).click();
  await expect(city).toHaveAttribute('viewBox', fitView);
  await actions.getByRole('button', { name: 'На полный экран' }).click();
  await expect(page.locator('.ca-map-frame')).toHaveClass(/ca-expanded/);
  await actions.getByRole('button', { name: 'Закрыть полный экран' }).click();
  await expect(page.locator('.ca-map-frame')).not.toHaveClass(/ca-expanded/);
  await polygons.nth(700).click();
  await expect(page.locator('.ca-inspector').getByRole('heading')).toHaveText('Ячейка 701');

  await page.getByRole('navigation', { name: 'Выбор карты' }).getByRole('button', { name: 'Стадион' }).click();
  await expect(page.locator('.ca-arena-svg rect')).toHaveCount(2054);
  const residual = page.locator('.ca-pills').getByRole('button');
  await expect(residual).toHaveCount(6);
  await residual.first().click();
  const detail = page.locator('.ca-inspector');
  await expect(detail.getByRole('heading')).toHaveText(/^(ячейка|точка) \d+$/i);
  const scenario = page.locator('.ca-control-row select').first();
  await expect(scenario).toHaveValue('2');
  const shortfall = detail.locator('dl > div').filter({ has: page.getByText('Не допущено', { exact: true }) }).locator('dd');
  await expect(shortfall).toHaveText(/^0[.,]889\s/);
  await scenario.selectOption('3');
  await expect(shortfall).toHaveText(/^0\s/);
});

test('mobile: 375px без горизонтальной прокрутки, данные C загружаются локально', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const noOverflow = () => expect.poll(() => page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ))).toBeLessThanOrEqual(1);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const requested = new Set();
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/\/data\/(?:atlas|quarter)\//.test(path)) requested.add(path);
  });
  // Delay only the real C response; no fixture stands in for production data.
  await page.route(`**${ROOT}data/atlas/C.json`, async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto(ROOT);
    await noOverflow();
    expect([...requested]).toEqual([]);
    await pin(page, 'A').locator('.pin-disc').click();
    await expect(page.locator('.atlas-detail')).toContainText('47.24555°');
    await expect(page.getByRole('button', { name: 'Вся зона сигнала', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect([...requested]).toContain(`${ROOT}data/atlas/A-footprint.json`);
    await noOverflow();
    await page.locator('.atlas').getByRole('button', { name: 'C', exact: true }).click();
    await expect(page.locator('.atlas').getByRole('status').filter({ hasText: /загружа.*C/i })).toBeVisible();
    await expect(page.locator('.atlas-detail')).toHaveCount(0);
    expect([...requested]).not.toContain(`${ROOT}data/atlas/B.json`);
    expect([...requested]).not.toContain(`${ROOT}data/quarter/quarter.json`);
  } finally {
    release();
  }
  await expect(page.locator('.atlas-detail')).toContainText('47.23613°');
  await expect(page.locator('.quarter-point')).toHaveCount(81);
  expect([...requested]).toContain(`${ROOT}data/quarter/quarter.json`);
  await noOverflow();
  await nav(page).getByRole('link', { name: 'Отчёт' }).click();
  await expect(page.getByRole('searchbox')).toBeVisible();
  await expect(page.locator('.reader-sheet h2').first()).toBeVisible();
  await noOverflow();
});

test('lab: проверка в браузере и рабочие разделы 1–9, включая рынок', async ({ page }) => {
  await page.goto(ROOT);
  await nav(page).getByRole('link', { name: 'Расчёты' }).click();
  const lab = page.locator('.lab');
  const links = lab.getByRole('navigation', { name: 'Разделы лабораторной работы' });
  const open = async (id, heading) => {
    const link = links.locator(`a[href="#/lab/${id}"]`);
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(lab.getByRole('heading', { name: heading })).toBeVisible();
  };
  await expect(lab.getByRole('heading', { name: /23 контрольных примера MATLAB/ })).toBeVisible();
  await expect(lab.locator('.lab-check-list')).toHaveCount(0);
  await lab.getByRole('button', { name: /запустить.*проверки в браузере/i }).click();
  await expect(lab.getByText('Пройдено: 22; не совпало: 0; только MATLAB: 1.')).toBeVisible();
  await lab.getByText('Посмотреть проверенные формулы и отклонения').click();
  const checks = lab.locator('.lab-check-list').getByRole('listitem');
  await expect(checks.filter({ hasText: /^Совпало/ })).toHaveCount(22);
  await expect(checks.filter({ hasText: /Только MATLAB.*sim_dl/ })).toBeVisible();
  await expect(checks.filter({ hasText: /link_budget DL.*максимальное отклонение/ })).toBeVisible();

  await open(1, /Паспорт радиосети/);
  await lab.getByRole('combobox', { name: 'Вариант', exact: true }).selectOption('C');
  await expect(lab.locator('.lab-answer')).toContainText('DL 74,286%');
  await lab.getByLabel('Технология и дуплекс').selectOption('LTE TDD');
  await expect(lab.locator('.lab-answer')).toContainText('DL 54,286%');
  await lab.getByLabel('Конфигурация LTE').selectOption('2');
  await expect(lab.locator('.lab-answer')).toContainText('DL 74,286%');

  await open(2, /Практический CSI/);
  const live = lab.locator('.rf-metric').filter({ hasText: 'Аппаратный бюджет' }).locator('strong');
  const published = lab.getByRole('img', { name: /Доля, % по SNR/ }).locator('polyline');
  await expect(published).not.toHaveCount(0);
  const liveBefore = await live.innerText();
  const publishedBefore = await published.evaluateAll(nodes => nodes.map(n => n.getAttribute('points')));
  await lab.getByRole('spinbutton', { name: /^Скорость, Мбит\/с/ }).fill('2');
  await expect(live).not.toHaveText(liveBefore);
  expect(await published.evaluateAll(nodes => nodes.map(n => n.getAttribute('points')))).toEqual(publishedBefore);
  await lab.getByRole('combobox', { name: 'Показатель' }).selectOption('goodput');
  const goodput = lab.getByRole('img', { name: /Goodput.*по SNR/ }).locator('polyline');
  await expect(goodput).not.toHaveCount(0);

  await open(3, /Определите класс квартала/);
  await expect(lab.locator('.lab-answer')).toHaveText('FAR 1 → городская');
  await lab.getByLabel(/BCR.*доля площади/).fill('0.3');
  await expect(lab.locator('.lab-answer')).toHaveText('FAR 1,5 → плотная городская');

  await open(4, /От бюджета к радиусу/);
  const radius = lab.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Плотная', exact: true }) }).getByRole('cell').nth(2);
  await expect(radius).toBeVisible();
  const radiusBefore = await radius.innerText();
  await lab.getByLabel(/Вероятность на границе/).fill('0.95');
  await expect(radius).not.toHaveText(radiusBefore);
  await expect(lab.getByRole('img', { name: /Потери, дБ по Расстояние/ }).first().locator('polyline')).toHaveCount(2);

  await open(5, /Распределение в соте/);
  await lab.getByRole('combobox', { name: 'Показатель' }).selectOption('SE (bit/s/Hz)');
  await expect(lab.getByRole('img', { name: /Доля абонентов по SE/ }).locator('polyline')).toHaveCount(2);

  await open(6, /От месячного трафика к числу площадок/);
  await expect(lab.locator('.lab-answer').first()).toContainText('DL 0,133333 / UL 0,014815');
  await lab.getByLabel(/объём на абонента/).fill('50');
  await expect(lab.locator('.lab-answer').first()).toContainText('DL 0,266667 / UL 0,02963');

  await open(7, /Сравните карты/);
  const atlasLink = lab.getByRole('link', { name: /открыть атлас/i });
  const variant = lab.getByRole('combobox', { name: 'Вариант', exact: true });
  await expect(atlasLink).toHaveAttribute('href', '#/atlas/C');
  await variant.selectOption('A');
  await expect(atlasLink).toHaveAttribute('href', '#/atlas/A');
  await atlasLink.click();
  await expect(page.locator('.atlas-footprint-layout .atlas-detail')).toContainText('47.24555°');
  await page.goBack();
  await variant.selectOption('C');
  await open(8, /Рост трафика за пять лет/);
  await lab.getByRole('button', { name: 'Через 5 лет' }).click();
  await expect(lab.getByText('396', { exact: true })).toBeVisible();
  await open(9, /C4 · сценарии TDD/);
  const savedTdd = lab.locator('.lab-snapshot').filter({ has: page.getByRole('heading', { name: /C4 · сценарии TDD/ }) });
  const savedValues = savedTdd.locator('dl');
  await expect(savedValues).toBeVisible();
  const before = await savedValues.innerText();
  await savedTdd.getByRole('combobox').selectOption({ index: 1 });
  await expect(savedValues).not.toHaveText(before);

  await open('market', /Рынок и источники/);
  await expect(lab.getByText('57,10 Мбит/с')).toBeVisible();
  const report = lab.getByLabel('Сообщение оператора');
  const place = lab.getByText(/^Место оказания услуги:/);
  const initialPlace = await place.innerText();
  await report.selectOption('2');
  await expect(place).not.toHaveText(initialPlace);
  await expect(lab.getByText(/не координата антенны/)).toBeVisible();
});

test('report: главы, 64 заголовка, 122 подписи, поиск и увеличение с клавиатуры', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(ROOT);
  await nav(page).getByRole('link', { name: 'Отчёт' }).click();
  const chapters = page.getByRole('navigation', { name: 'Главы отчёта' });
  const sheet = page.locator('.reader-sheet');
  const search = sheet.getByRole('searchbox');
  await expect(chapters.getByRole('link')).toHaveCount(22);
  // Read the browser-rendered blocks, not the library index's claimed totals.
  const links = await chapters.getByRole('link').all();
  const totals = { headings: 0, figures: 0 };
  const ids = new Set();
  for (const link of links) {
    const title = await link.evaluate(el => [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim());
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    const headings = sheet.locator(':scope > h2');
    await expect(headings.first()).toHaveText(title);
    totals.headings += await headings.count();
    const captions = await sheet.locator('figure > figcaption strong').allTextContents();
    for (const caption of captions) {
      const id = caption.match(/^Рисунок\s+([\dА-Я]+(?:\.\d+)*)\.\s+\S/);
      expect(id, `Номер и текст подписи: ${caption}`).not.toBeNull();
      ids.add(id[1]);
    }
    totals.figures += captions.length;
    if (captions.length && totals.figures === captions.length) {
      const figure = sheet.locator('figure').first();
      const trigger = figure.getByRole('button', { name: /(?:увеличить|свернуть) изображение/i });
      await trigger.scrollIntoViewIfNeeded();
      await expect.poll(() => trigger.getByRole('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      await trigger.press('Enter');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      const close = figure.getByRole('button', { name: 'Свернуть ×' });
      await expect(close).toBeFocused();
      await close.press('Escape');
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await search.fill(captions[0].replace(/^Рисунок\s+\S+\s+/, ''));
      await expect(sheet.locator('figure')).not.toHaveCount(0);
      await expect(sheet.locator('figure')).not.toHaveCount(captions.length);
      await search.fill('несуществующийфрагментдляпроверки');
      await expect(sheet.getByText(/совпадений не найдено/i)).toBeVisible();
      await expect(sheet.locator('figure')).toHaveCount(0);
      await search.clear();
      await expect(sheet.locator('figure')).toHaveCount(captions.length);
    }
  }
  expect(totals).toEqual({ headings: 64, figures: 122 });
  expect(ids.size).toBe(122);
});

test('materials: защита, полный отчёт для печати и реестр рисунков', async ({ page }) => {
  await page.goto(ROOT);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Защита' }).click();
  const reader = page.locator('.reader');
  await expect(reader.getByRole('heading', { name: 'Материалы к защите' })).toBeVisible();
  await expect(reader.getByRole('heading', { name: /Бюджет: почему в UL 19 RB/ })).toBeVisible();
  await expect(reader.getByRole('heading', { name: /План сети и мой вопрос № 11/ })).toBeVisible();
  await reader.getByRole('link', { name: 'Источники и файлы' }).click();
  const printable = reader.getByRole('link', { name: /^Полный отчёт · веб-издание для печати/i });
  const registry = reader.getByRole('link', { name: /реестр иллюстраций/i });
  const guide = reader.getByRole('link', { name: /пошаговое руководство/i });
  const workbook = reader.getByRole('link', { name: /рабочая таблица радиобюджета/i });
  const pdf = reader.getByRole('link', { name: /полный отчёт · PDF/i });
  const word = reader.getByRole('link', { name: /полный отчёт · Word/i });
  // The archival binaries are published separately after predeployment tests.
  const release = 'https://github.com/bogdannnnnnnn/rostov-radio-lab/releases/download/web-v1.0/Rostov-radio-report';
  await expect(pdf).toHaveAttribute('href', `${release}.pdf`);
  await expect(word).toHaveAttribute('href', `${release}.docx`);
  for (const archive of [pdf, word]) await expect(archive).toContainText(/архивная версия 1\.0/i);
  for (const [link, signature] of [
    [printable, /<html\b/i],
    [registry, /\b(?:sha256|credit)\b/i],
    [guide, /^#\s/m],
    [workbook, /^PK/],
  ]) {
    await expect(link).toBeVisible();
    const url = await link.evaluate(el => el.href);
    expect(new URL(url).origin).toBe(new URL(page.url()).origin);
    expect(new URL(url).pathname.startsWith(ROOT)).toBeTruthy();
    // Retrieve exactly the links offered to the user (opening a CSV may instead save it).
    const response = await page.request.get(url, { headers: { Range: 'bytes=0-4095' } });
    expect(response.ok(), url).toBeTruthy();
    expect((await response.body()).subarray(0, 4096).toString()).toMatch(signature);
  }
  await printable.click();
  await expect(page).toHaveURL(/\/rostov-radio-lab\/downloads\/report\.html$/);
  await expect(page.locator('section:not(#region) figcaption')).toHaveCount(122);
  await expect(page.locator('#region figcaption')).toHaveCount(2);
  await expect(page.locator('#region table.supplement-metrics')).toContainText('Уникальные площадки');
});

test('research: нативный B20 и отдельная сетка крыш B3, частоты и исключённая область', async ({ page }) => {
  await page.goto(ROOT);
  await nav(page).getByRole('link', { name: 'Исследование' }).click();
  const baseline = page.locator('.rr-workspace');
  await expect(baseline.locator('.rr-panel-title')).toContainText('DL · 806 МГц');
  const reading = baseline.locator('.rr-reading strong');
  await expect(reading).toHaveText(/3\s?525 м/);
  await baseline.getByRole('button', { name: 'Восходящая линия' }).click();
  await expect(baseline.locator('.rr-panel-title')).toContainText('UL · 847 МГц');
  await expect(reading).toHaveText(/2\s?625 м/);
  const azimuth = baseline.getByRole('slider');
  await azimuth.press('End');
  await expect(azimuth).toHaveValue('359');
  await expect(baseline.getByText('359°')).toBeVisible();
  await expect(baseline.getByText(/после потери: 76/)).toBeVisible();
  const mask = baseline.locator('.rr-map image');
  await expect(mask).toHaveAttribute('href', `${ROOT}data/radio/UL_mask.png`);
  await baseline.getByRole('checkbox', { name: 'Маска Radio Mobile' }).uncheck();
  await expect(mask).toHaveCount(0);

  const roofs = page.locator('.rr-comparison');
  await expect(roofs.getByRole('heading', { name: 'Геометрическая схема и крыши' })).toBeVisible();
  await expect(roofs.locator('.rr-intro')).toContainText(/LTE B3 FDD: DL 1\s?842,5 МГц, UL 1\s?747,5 МГц/);
  const maps = roofs.locator('.rr-grid-svg');
  await expect(maps).toHaveCount(2);
  const cells = map => map.locator('rect:not([pointer-events])');
  await expect(cells(maps.first())).toHaveCount(2500);
  await expect(cells(maps.nth(1))).toHaveCount(2500);

  const row = roofs.getByRole('spinbutton', { name: 'Строка' });
  const column = roofs.getByRole('spinbutton', { name: 'Столбец' });
  await cells(maps.nth(1)).last().click();
  await expect(row).toHaveValue('50');
  await expect(column).toHaveValue('50');
  await expect(roofs.getByText('Доступно БС: 1 → 2 (изменение +1).')).toBeVisible();
  await row.fill('6');
  await column.fill('24');
  await expect(roofs.getByText('Исключённая ближняя зона', { exact: true })).toBeVisible();
  await expect(roofs.getByText('Число БС не определяется в исключённой зоне.')).toBeVisible();
  await expect(roofs.getByText(/радиальные оценки.*цензурируются границей участка/i)).toBeVisible();

  await roofs.getByLabel('Направление').selectOption('UL');
  await expect(row).toHaveValue('6');
  await expect(column).toHaveValue('24');
  await expect(roofs.getByText('Исключённая ближняя зона', { exact: true })).toBeVisible();
  await roofs.getByLabel('Третья карта').selectOption('difference');
  await expect(maps).toHaveCount(3);
  await expect(cells(maps.nth(2))).toHaveCount(2500);
  await roofs.getByLabel('Пара позиций').selectOption('2');
  await expect(roofs.getByText(/R2:.*OSM 86533644/)).toBeVisible();
});
