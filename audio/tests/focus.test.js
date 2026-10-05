/*
 * Dialogs must be usable from the keyboard: focus goes in, Tab stays in,
 * and focus comes back out to whatever opened them.
 *   cd audio/tests && node focus.test.js
 */
const puppeteer=require('puppeteer-core'); const path=require('path');
const CHROME=process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML='file://'+path.resolve(__dirname,'..','stamper.html');
let pass=0,fail=0; const ck=(n,o)=>{console.log((o?'  PASS ':'  FAIL ')+n);o?pass++:fail++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const P={app:'word-stamper',v:1,lyrics:'aaa bbb',words:[{t:'aaa',l:0,s:0.3},{t:'bbb',l:0,s:0.6}]};
(async()=>{
  const b=await puppeteer.launch({executablePath:CHROME,headless:'new'});
  const page=await b.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(e.message)); page.on('dialog',d=>d.accept());
  await page.goto(HTML); await page.evaluate(()=>localStorage.clear()); await page.goto(HTML);
  await page.evaluate(()=>document.getElementById('menuBtn').click());
  await page.evaluate(()=>document.getElementById('pasteDataBtn').click());
  await page.evaluate(p=>{document.getElementById('dataText').value=JSON.stringify(p);},P);
  await page.evaluate(()=>{[...document.querySelectorAll('#dataBtns button')].find(x=>x.textContent.includes('Load now')).click();});
  await sleep(400);
  for (const [name,open,panel,expect] of [
      ['Help','helpBtn','helpModal','menuBtn'],
      ['Shortcuts','shortcutsBtn','shortcutsModal','shortcutsBtn'],
      ['Video export','videoBtn','videoModal','videoBtn'],
      ['Full preview','previewBtn','previewOverlay','previewBtn']]) {
    // open the ⋮ menu when the button lives inside it, as a user would
    await page.evaluate(i => {
      const btn = document.getElementById(i);
      const panel = document.getElementById('menuPanel');
      if (btn.closest('#menuPanel')) panel.classList.add('open');
      else panel.classList.remove('open');
    }, open);
    await sleep(150);
    await page.evaluate(i=>document.getElementById(i).focus(), open);
    await page.evaluate(i=>document.getElementById(i).click(), open);
    await sleep(400);
    ck(name+': focus moves into the dialog', await page.evaluate(p=>!!document.activeElement.closest('#'+p), panel));
    let stays=true;
    for(let i=0;i<14;i++){ await page.keyboard.press('Tab');
      if(!await page.evaluate(p=>!!document.activeElement.closest('#'+p), panel)){stays=false;break;} }
    ck(name+': Tab cycles inside it', stays);
    await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
    ck(name+': Shift+Tab too', await page.evaluate(p=>!!document.activeElement.closest('#'+p), panel));
    await page.keyboard.press('Escape'); await sleep(400);
    const got=await page.evaluate(()=>document.activeElement.id||document.activeElement.tagName);
    ck(name+': focus returns to '+expect+' (got '+got+')', got===expect);
  }
  ck('no page errors'+(errs.length?': '+errs[0]:''), errs.length===0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(()=>{}),sleep(5000)]);
  try{const pr=b.process(); if(pr)pr.kill('SIGKILL');}catch(e){}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode=fail?1:0;
})();
