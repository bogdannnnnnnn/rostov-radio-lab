import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome, headless: true } : { headless: true });
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
try {
  await page.goto('http://127.0.0.1:5173/rostov-radio-lab/#/lab/2');
  await page.getByLabel('Выбрать роль').selectOption('B');
  const bench = page.locator('.rf-bench');
  await bench.getByRole('heading', { name: 'Бюджет линии' }).waitFor();
  assert.equal(await bench.getByRole('spinbutton', { name: /Скорость, Мбит\/с/ }).inputValue(), '0.512');
  assert.equal(await bench.getByLabel('Ресурсные блоки вручную, RB').inputValue(), '19');
  assert.equal(await bench.getByLabel('Ресурсные блоки вручную, RB').getAttribute('max'), '100');
  assert.match(await bench.innerText(), /3,42 МГц/);
  assert.match(await bench.innerText(), /Требуемый SINR UL/);
  await bench.getByLabel('Ресурсные блоки вручную, RB').fill('101');
  await bench.getByLabel('Автоматический выбор RB для UL').uncheck();
  assert.match(await bench.innerText(), /Проверьте диапазоны/);
  await bench.getByRole('button', { name: 'Вернуть паспорт' }).click();
  assert.equal(await bench.getByLabel('Ресурсные блоки вручную, RB').inputValue(), '19');
  await page.goto('http://127.0.0.1:5173/rostov-radio-lab/#/lab/4');
  await page.locator('.rf-bench').getByRole('heading', { name: 'От бюджета к радиусу' }).waitFor();
  const urban = page.locator('.rf-bench tbody tr').filter({ has: page.getByRole('rowheader', { name: 'Городская', exact: true }) });
  assert.match(await urban.innerText(), /333,31/);
  assert.match(await urban.innerText(), /0,1/);
  assert.equal(await page.getByLabel('Скорость UL, Мбит/с').inputValue(), '0.512');
  await page.getByLabel('Скорость UL, Мбит/с').fill('1');
  assert.match(await urban.innerText(), /333,31/); // baseline remains visible
  await page.getByLabel('Задать общую pHL для эксперимента').check();
  assert.match(await urban.innerText(), /0,3/);
  await page.getByRole('button', { name: 'Вернуть паспорт' }).click();
  assert.match(await urban.innerText(), /0,1/);
  assert.equal(await page.getByLabel('Скорость UL, Мбит/с').inputValue(), '0.512');
  console.log('PASS: role B live budget, bandwidth, validation, urban coverage, experiment and reset');
} finally {
  await browser.close();
}
