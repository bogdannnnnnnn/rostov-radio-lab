// Focused live-data smoke test. Run with a running Vite server:
// REGION_URL=http://127.0.0.1:5173/rostov-radio-lab/ node tests/region-view.mjs
import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  args: ["--enable-webgl", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const url = `${process.env.REGION_URL || "http://127.0.0.1:5173/rostov-radio-lab/"}#/region`;
try {
  for (const [width, forceFallback] of [[1440, false], [390, true]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    if (forceFallback) await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type === "webgl2" ? null : get.call(this, type, ...args);
      };
    });
    await page.goto(url);
    await page.locator(".region-canvas canvas").waitFor({ timeout: 60000 });
    assert.match(await page.locator(".region-map-meta").innerText(), forceFallback ? /2D/ : /3D/);
    if (!forceFallback) {
      // Observe the actual Three camera via the imported module, without app hooks.
      await page.evaluate(async () => {
        const url = performance.getEntriesByType("resource").map(e => e.name).find(name => /\/three\.js\?/.test(name));
        if (!url) throw new Error("Three module not found");
        const { PerspectiveCamera } = await import(url);
        const update = PerspectiveCamera.prototype.updateMatrixWorld;
        PerspectiveCamera.prototype.updateMatrixWorld = function(...args) {
          window.__regionTestCamera = this;
          return update.apply(this, args);
        };
      });
      const fit = page.getByRole("button", { name: "Весь город", exact: true });
      await fit.click();
      await page.waitForFunction(() => window.__regionTestCamera != null);
      const baseline = await page.evaluate(() => {
        const c = window.__regionTestCamera;
        return [...c.position.toArray(), ...c.quaternion.toArray()];
      });
      for (const button of ["left", "right"]) {
        const box = await page.locator(".region-canvas canvas").boundingBox();
        await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5);
        await page.mouse.down({ button });
        await page.mouse.move(box.x + box.width * .7, box.y + box.height * .58, { steps: 4 });
        await page.mouse.up({ button });
        await fit.click();
        const frames = await page.evaluate(() => new Promise(resolve => {
          const samples = [];
          function next() {
            const c = window.__regionTestCamera;
            samples.push([...c.position.toArray(), ...c.quaternion.toArray()]);
            if (samples.length < 24) requestAnimationFrame(next); else resolve(samples);
          }
          requestAnimationFrame(next);
        }));
        const error = Math.max(...frames.flatMap(frame => frame.map((v, i) => Math.abs(v - baseline[i]))));
        assert.ok(error < 1e-7, `Camera drift after ${button} drag and immediate fit: ${error}`);
        console.log(`Immediate fit after ${button} drag: ${frames.length} actual camera samples, max coordinate/quaternion error ${error}`);
      }
    }
    const select = page.getByLabel("Найти точку");
    const first = await select.locator("option").nth(1).getAttribute("value");
    assert.ok(first);
    await select.selectOption(first);
    assert.match(await page.locator(".region-site").innerText(), /Координаты/);
    assert.match(await page.locator(".region-site").innerText(), /Азимуты секторов/);
    await page.getByLabel("Показатель покрытия").selectOption("DL");
    await page.getByRole("button", { name: "С дополнениями" }).click();
    await page.getByLabel("Показатель покрытия").selectOption("twoWay");
    if (!forceFallback) {
      await page.getByRole("button", { name: "Крупный план улиц ↗" }).click();
      await page.getByRole("status").filter({ hasText: /Детальный вид: загружено [1-9]/ }).waitFor({ timeout: 60000 });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(errors, []);
    console.log(`${width}px ${forceFallback ? "2D" : "WebGL2"}: OK`);
    await page.close();
  }
} finally {
  await browser.close();
}
