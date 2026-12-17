/*
 * Every shortcut the dialog promises must actually do something.
 *   cd audio/tests && node shortcuts.test.js
 */
const puppeteer=require('puppeteer-core'); const path=require('path'); const fs=require('fs'); const os=require('os');
const CHROME=process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML='file://'+path.resolve(__dirname,'..','stamper.html');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'stamper-sc-'));
const WAV=path.join(TMP,'tone.wav');
(function(){const sr=8000,n=sr*3,d=Buffer.alloc(n*2);
  for(let i=0;i<n;i++)d.writeInt16LE(Math.round(Math.sin(2*Math.PI*440*i/sr)*8000),i*2);
  const h=Buffer.alloc(44);h.write('RIFF',0);h.writeUInt32LE(36+d.length,4);h.write('WAVE',8);h.write('fmt ',12);
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(sr,24);
  h.writeUInt32LE(sr*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(d.length,40);
  fs.writeFileSync(WAV,Buffer.concat([h,d]));})();
let pass=0,fail=0; const ck=(n,o)=>{console.log((o?'  PASS ':'  FAIL ')+n);o?pass++:fail++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const P={app:'word-stamper',v:1,lyrics:'aaa bbb\nccc ddd',
  words:[{t:'aaa',l:0,s:0.3},{t:'bbb',l:0,s:0.6},{t:'ccc',l:1,s:1.2},{t:'ddd',l:1,s:1.5}]};
(async()=>{
  const b=await puppeteer.launch({executablePath:CHROME,
    headless:'new',args:['--autoplay-policy=no-user-gesture-required'],defaultViewport:{width:1400,height:900}});
  const page=await b.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(e.message)); page.on('dialog',d=>d.accept());
  await page.goto(HTML); await page.evaluate(()=>localStorage.clear());
  await page.evaluate(()=>new Promise(r=>{const q=indexedDB.deleteDatabase('stamper-db');q.onsuccess=q.onerror=q.onblocked=()=>r();}));
  await page.goto(HTML);
  await page.click('#menuBtn'); await page.click('#pasteDataBtn');
  await page.evaluate(p=>{document.getElementById('dataText').value=JSON.stringify(p);},P);
  await page.evaluate(()=>{[...document.querySelectorAll('#dataBtns button')].find(x=>x.textContent.includes('Load now')).click();});
  await sleep(250);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(1200);
  const focus=()=>page.evaluate(()=>document.body.focus());

  // ? opens and closes
  await focus(); await page.keyboard.press('Slash',{}); // '?' needs shift
  await page.keyboard.down('Shift'); await page.keyboard.press('Slash'); await page.keyboard.up('Shift');
  await sleep(300);
  ck('? opens the shortcuts list', await page.evaluate(()=>document.getElementById('shortcutsModal').classList.contains('show')));
  await page.keyboard.down('Shift'); await page.keyboard.press('Slash'); await page.keyboard.up('Shift');
  await sleep(300);
  ck('? closes it again', await page.evaluate(()=>!document.getElementById('shortcutsModal').classList.contains('show')));

  // every kbd in the table is a key we handle
  const listed=await page.evaluate(()=>{
    const t=document.querySelector('#shortcutsModal .sc-table');
    return [...t.querySelectorAll('kbd')].map(k=>k.textContent.trim());});
  const known=new Set(['Space','M','⌘Z','Ctrl+Z','⌫','E','T','W','R','↵ Enter','↵','←','→','−','=','0','?','Esc','I','O','⇧←','⇧→','⇧↑','⇧↓','↑','↓',
  // v6.9: a key for every button
  '⇧Space','D','J','A','⇧A','⇧⌫','⇧H','⇧R','Home','fn ←','P','L','⇧L','[',']','\\','⌘↵','Ctrl+Enter','F','⇧F',
  'B','G','S','K','X','V','⌘S','Ctrl+S','C','⇧V','H','N','⇧N','⇧Q','⌥','Alt','1','4','Z',
  // v7.2: every line's widths
  '⇧W',
  // v7.5: save as
  '⇧↵',
  // v7.6: download the offline app
  'U']);
  const unknown=listed.filter(k=>!known.has(k));
  ck('the table lists only real keys'+(unknown.length?': '+unknown.join(','):''), unknown.length===0);

  // Enter plays, arrows seek, E edits, speed keys work
  await focus(); await page.keyboard.press('Enter'); await sleep(400);
  ck('Enter plays', await page.evaluate(()=>!document.getElementById('player').paused));
  await page.keyboard.press('Enter'); await sleep(300);
  ck('Enter pauses', await page.evaluate(()=>document.getElementById('player').paused));
  await page.evaluate(()=>{document.getElementById('player').currentTime=2;});
  await focus(); await page.keyboard.press('ArrowLeft'); await sleep(250);
  ck('← seeks back', await page.evaluate(()=>document.getElementById('player').currentTime)<1.9);
  await focus(); await page.keyboard.press('KeyE'); await sleep(400);
  ck('E opens the line editor', await page.evaluate(()=>document.getElementById('editModal').classList.contains('show')));
  await page.keyboard.press('Escape'); await sleep(300);
  ck('Esc closes it', await page.evaluate(()=>!document.getElementById('editModal').classList.contains('show')));

  // Esc closes each surface it claims to
  const surfaces=[['menuBtn','menuPanel','open'],['helpBtn','helpModal','show'],['previewBtn','previewOverlay','show'],['videoBtn','videoModal','show']];
  for (const [btn,panel,cls] of surfaces) {
    if (btn==='helpBtn'||btn==='previewBtn'||btn==='videoBtn') { await page.evaluate(()=>document.getElementById('menuPanel').classList.remove('open')); }
    await page.evaluate(i=>document.getElementById(i).click(), btn);
    await sleep(400);
    const opened=await page.evaluate((p,c)=>document.getElementById(p).classList.contains(c), panel, cls);
    await page.keyboard.press('Escape'); await sleep(350);
    const closed=await page.evaluate((p,c)=>!document.getElementById(p).classList.contains(c), panel, cls);
    ck('Esc closes '+panel+(opened?'':' (never opened!)'), opened&&closed);
  }
  ck('no page errors'+(errs.length?': '+errs[0]:''), errs.length===0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(()=>{}),sleep(5000)]);
  try{const pr=b.process(); if(pr)pr.kill('SIGKILL');}catch(e){}
  fs.rmSync(TMP,{recursive:true,force:true});
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode=fail?1:0;
})();
