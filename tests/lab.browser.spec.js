import { test, expect } from '@playwright/test';

test.use({ launchOptions: { executablePath: process.env.LAB_CHROME || undefined } });
const root = process.env.LAB_URL || 'http://127.0.0.1:4173/';
test('NR32 и LTE SSF7 считают доли правильно', async ({ page }) => {
  await page.goto(root + '#/lab/1');
  await page.getByRole('combobox', { name: 'Вариант', exact: true }).selectOption('C');
  await expect(page.getByText('DL 74,286%', { exact: false })).toBeVisible();
  await page.getByLabel('Технология и дуплекс').selectOption('LTE TDD');
  await expect(page.getByText('DL 54,286%', { exact: false })).toBeVisible();
  await page.getByLabel('Конфигурация LTE').selectOption('2');
  await expect(page.getByText('DL 74,286%', { exact: false })).toBeVisible();
});
test('трафик, прогноз и ориентиры используют реальные значения', async ({ page }) => {
  await page.goto(root + '#/lab/6');
  await expect(page.getByText(/0,133333/)).toBeVisible();
  await expect(page.getByText(/0,014815/)).toBeVisible();
  await page.goto(root + '#/lab/8');
  await page.getByRole('button', { name: 'Через 5 лет' }).click();
  await expect(page.getByText('396', { exact: true })).toBeVisible();
  await page.goto(root + '#/lab/market');
  await expect(page.getByText('57,10 Мбит/с')).toBeVisible();
  await page.getByLabel('Сообщение оператора').selectOption('2');
  await expect(page.getByText(/не координата антенны/)).toBeVisible();
});
test('BCR/FAR и навигация', async ({ page }) => {
  await page.goto(root + '#/lab/3');
  await expect(page.getByText(/FAR 1.*городская/)).toBeVisible();
  await page.getByLabel('BCR · доля площади под зданиями').fill('0.3');
  await expect(page.getByText(/плотная городская/).first()).toBeVisible();
  await page.getByRole('link', { name: '5 Помехи' }).click();
  await expect(page).toHaveURL(/#\/lab\/5/);
});
test('браузерные проверки отделены от журнала MATLAB', async ({ page }) => {
  await page.goto(root + '#/lab/0');
  await expect(page.getByText('23 контрольных примера MATLAB')).toBeVisible();
  await page.getByRole('button', { name: 'Запустить доступные проверки в браузере' }).click();
  await expect(page.getByText('Пройдено: 22; не совпало: 0; только MATLAB: 1.')).toBeVisible();
});
test('открываются специализированные маршруты', async ({ page }) => {
  for (const hash of ['atlas', 'city', 'arena', 'research', 'report']) {
    await page.goto(root + '#/' + hash);
    await expect(page.getByRole('heading').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /страница не найдена|раздел не загрузился/i })).toHaveCount(0);
  }
});
test('радиочастотные разделы встроены в лабораторию', async ({ page }) => {
  for (const [section, heading] of [['2', 'Бюджет линии'], ['4', 'От бюджета к радиусу'], ['5', /Монте-Карло|SINR/i]]) {
    await page.goto(root + '#/lab/' + section);
    await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /раздел не загрузился/i })).toHaveCount(0);
  }
});
test('на узком экране элементы не выходят за край', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(root + '#/lab/6');
  await expect(page.getByText(/0,133333/)).toBeVisible();
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflows).toBe(false);
});
test('реальная ячейка и независимое наблюдение не смешиваются', async ({ page }) => {
  await page.goto(root + '#/lab/3');
  await page.getByRole('combobox', { name: 'Ячейка', exact: true }).selectOption('406');
  await expect(page.getByText(/Кандидат семантической ошибки/)).toBeVisible();
  await page.getByRole('button', { name: 'Что видно на местности' }).click();
  await expect(page.getByText(/Подтверждённой наружной сферической панорамы/)).toBeVisible();
  await page.getByRole('combobox', { name: 'Ячейка', exact: true }).selectOption('964');
  await expect(page.getByRole('link', { name: /Открыть панораму Google/ })).toHaveAttribute('href', /google\.com\/maps/);
});
test('карта измерений переключает метрику и места услуг', async ({ page }) => {
  await page.goto(root + '#/lab/market');
  await expect(page.getByLabel('Выбранный тайл')).toBeVisible();
  await page.getByRole('combobox', { name: 'Показатель', exact: true }).selectOption('latency');
  await expect(page.getByLabel(/Тайл .*Задержка/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Места услуг операторов' }).click();
  await page.locator('.lab-evidence').getByLabel('Сообщение оператора').selectOption('1');
  await expect(page.locator('.lab-evidence strong').getByText('МегаФон')).toBeVisible();
  await expect(page.getByText(/не положение реальной антенны/)).toBeVisible();
});
