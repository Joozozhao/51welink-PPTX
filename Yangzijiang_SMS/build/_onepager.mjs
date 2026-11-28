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
  const candidate=path.join(cache,name,'chrome-headless-shell-mac-arm64/chrome-headless-shell');
  if(fs.existsSync(candidate)){executablePath=candidate;break;}
 }
}
const browser=await chromium.launch(executablePath?{executablePath}:{});
const page=await browser.newPage({viewport:{width:794,height:1123}});
await page.goto(pathToFileURL(path.join(root,'onepager.html')).href,{waitUntil:'networkidle'});
await page.pdf({path:path.join(dir,'generated','一页纸能力速览.pdf'),format:'A4',printBackground:true,preferCSSPageSize:true,margin:{top:0,bottom:0,left:0,right:0}});
await page.screenshot({path:path.join(dir,'checkshots','onepager.png'),fullPage:true});
await browser.close();
console.log('onepager ok');
