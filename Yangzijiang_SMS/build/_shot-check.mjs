import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
const dir=path.dirname(fileURLToPath(import.meta.url));
const root=path.dirname(dir);
const r=createRequire(path.join(dir,'_loader.cjs'));
const {chromium}=r('playwright');
let executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
if(!executablePath&&!fs.existsSync(chromium.executablePath())){
 const cache=path.join(os.homedir(),'Library/Caches/ms-playwright');
 if(fs.existsSync(cache))for(const name of fs.readdirSync(cache).filter(n=>n.startsWith('chromium_headless_shell-')).sort().reverse()){
  const c=path.join(name,'chrome-headless-shell-mac-arm64/chrome-headless-shell');
  const candidate=path.join(cache,c);if(fs.existsSync(candidate)){executablePath=candidate;break;}
 }
}
const browser=await chromium.launch(executablePath?{executablePath}:{});
const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
await page.goto(pathToFileURL(path.join(root,'index.html')).href,{waitUntil:'networkidle'});
await page.evaluate(()=>document.fonts.ready);
await page.addStyleTag({content:`*,*::before,*::after{animation:none!important;transition:none!important}.reveal,.floaty{opacity:1!important;transform:none!important}.deck-download,.deck-progress{display:none!important}`});
const out=path.join(dir,'checkshots');fs.mkdirSync(out,{recursive:true});
const n=await page.evaluate(()=>deck.slides.length);
for(let i=0;i<n;i++){
  await page.evaluate(i=>deck.showSlide(i),i);
  await page.waitForTimeout(120);
  await page.screenshot({path:path.join(out,`s${String(i+1).padStart(2,'0')}.png`)});
}
await browser.close();
console.log('shots',n);
