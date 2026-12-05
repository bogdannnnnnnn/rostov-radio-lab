// node scripts/print-pdf.mjs <generated print-assets/book.html> <release.pdf>
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [html,pdf]=process.argv.slice(2);
assert(html&&pdf,'Specify the self-contained print HTML and target PDF');
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{});
try{
  const page=await browser.newPage(),errors=[];
  await page.route(/^https?:/,route=>{errors.push(route.request().url());return route.abort();});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(resolve(html)).href,{waitUntil:'load',timeout:120_000});
  const stats=await page.evaluate(async()=>{
    await Promise.all([...document.images].map(im=>im.decode()));
    return {image:document.images.length,decoded:[...document.images].filter(im=>im.naturalWidth>0).length,
      core:document.querySelectorAll('section:not(#region) figcaption').length,
      formulas:document.querySelectorAll('math').length,tables:document.querySelectorAll('table').length,sections:document.querySelectorAll('section').length};
  });
  assert.deepEqual(stats,{image:124,decoded:124,core:122,formulas:17,tables:63,sections:24});assert.deepEqual(errors,[]);
  await page.emulateMedia({media:'print'});
  await page.pdf({path:resolve(pdf),printBackground:true,preferCSSPageSize:true,outline:true,tagged:true,timeout:180_000});
  console.log('Offline PDF generated:',stats);
}finally{await browser.close();}
