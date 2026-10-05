/*
 * Stamps must not be silently wrong: no inherited timings from the previous
 * song, no runaway key repeat, nothing piled past the end of the audio.
 *   cd audio/tests && node stamping.test.js
 */
const puppeteer=require('puppeteer-core'); const path=require('path'); const fs=require('fs'); const os=require('os');
const CHROME=process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML='file://'+path.resolve(__dirname,'..','stamper.html');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'stamper-st-'));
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
const saved=page=>page.evaluate(()=>{const d=JSON.parse(localStorage.getItem('word-stamper-autosave')||'{}');
  return (d.words||[]).map(w=>w.t+'@'+(w.s===null?'—':w.s));});
const setLyrics=(page,v)=>page.evaluate(t=>{const e=document.getElementById('lyrics');
  e.value=t; e.dispatchEvent(new Event('input',{bubbles:true}));},v).then(()=>sleep(900));
(async()=>{
  const b=await puppeteer.launch({executablePath:CHROME,
    headless:'new',args:['--autoplay-policy=no-user-gesture-required'],defaultViewport:{width:1400,height:900}});
  const page=await b.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(e.message)); page.on('dialog',d=>d.accept());
  const load=async()=>{ await page.goto(HTML); await page.evaluate(()=>localStorage.clear()); await page.goto(HTML);
    await page.evaluate(()=>document.getElementById('menuBtn').click());
    await page.evaluate(()=>document.getElementById('pasteDataBtn').click());
    await page.evaluate(p=>{document.getElementById('dataText').value=JSON.stringify(p);},P);
    await page.evaluate(()=>{[...document.querySelectorAll('#dataBtns button')].find(x=>x.textContent.includes('Load now')).click();});
    await sleep(400); };

  console.log('\nnew lyrics must not inherit the old song\'s timings');
  await load(); await setLyrics(page,'zzz yyy\nwww vvv');
  ck('a whole new song starts with no stamps', (await saved(page)).every(x=>x.endsWith('@—')));
  await load(); await setLyrics(page,'aaa bbX\nccc ddd');
  let r=await saved(page);
  ck('fixing a typo keeps the stamps', r[0]==='aaa@0.3'&&r[2]==='ccc@1.2'&&r[3]==='ddd@1.5');
  await load(); await setLyrics(page,'aaa bbb\nnew line\nccc ddd');
  r=await saved(page);
  ck('inserting a line keeps the rest', r[0]==='aaa@0.3'&&r.slice(-2).join(' ')==='ccc@1.2 ddd@1.5');
  await load(); await setLyrics(page,'aaa\nbbb\nccc ddd');
  r=await saved(page);
  ck('splitting a line keeps the stamps', r[0]==='aaa@0.3'&&r[1]==='bbb@0.6');

  console.log('\nkey repeat');
  await load();
  await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
  await setLyrics(page,'p q r s t u');
  const fire=(repeat,n)=>page.evaluate((rep,count)=>{for(let i=0;i<count;i++)
    document.dispatchEvent(new KeyboardEvent('keydown',{code:'Space',key:' ',repeat:rep,bubbles:true,cancelable:true}));},repeat,n);
  await page.evaluate(()=>{document.getElementById('player').currentTime=0.5;});
  await fire(false,1); await fire(true,25); await sleep(250);
  ck('holding Space stamps once, not the whole song',
     await page.evaluate(()=>document.querySelectorAll('#wordsArea .word.stamped').length)===1);
  await page.evaluate(()=>{document.getElementById('player').currentTime=1;});
  await fire(false,1); await sleep(200);
  ck('a second genuine press still stamps',
     await page.evaluate(()=>document.querySelectorAll('#wordsArea .word.stamped').length)===2);

  console.log('\npast the end of the audio');
  await page.evaluate(()=>{document.getElementById('player').currentTime=3;}); await sleep(300);
  await fire(false,1); await fire(false,1); await sleep(250);
  const st=await page.evaluate(()=>{const d=JSON.parse(localStorage.getItem('word-stamper-autosave')||'{}');
    return (d.words||[]).map(w=>w.s);});
  ck('nothing is stamped past the end', st.filter(s=>s!==null&&s>=2.9).length===0);
  const msg=await page.evaluate(()=>document.getElementById('toast').textContent);
  ck('and it says why (toast: '+JSON.stringify(msg)+')', /finished/.test(msg));

  console.log('\nthe cursor moves independently of the audio');
  await load();
  await (await page.$('#audioFile')).uploadFile(WAV); await sleep(900);
  const at=()=>page.evaluate(()=>({
    cursor:[...document.querySelectorAll('#wordsArea .word')].findIndex(e=>e.classList.contains('cursor')),
    t:+document.getElementById('player').currentTime.toFixed(2),
    playing:!document.getElementById('player').paused}));
  await page.evaluate(()=>{document.getElementById('player').currentTime=0.9;}); await sleep(300);
  const t0=await at();
  await page.evaluate(()=>document.querySelectorAll('#wordsArea .word')[3].click()); await sleep(300);
  const t1=await at();
  ck('clicking a stamped word moves the cursor', t1.cursor===3);
  ck('...and leaves the audio exactly where it was ('+t0.t+'s -> '+t1.t+'s)',
     Math.abs(t1.t-t0.t)<0.05 && !t1.playing);

  // ⇧arrows walk the cursor without touching playback either
  await page.evaluate(()=>document.body.focus());
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift');
  await sleep(200);
  const t2=await at();
  ck('⇧← steps the cursor back a word', t2.cursor===2 && Math.abs(t2.t-t1.t)<0.05);
  await page.keyboard.down('Shift'); await page.keyboard.press('ArrowUp'); await page.keyboard.up('Shift');
  await sleep(200);
  const t3=await at();
  ck('⇧↑ steps it to the line above', t3.cursor===0 && Math.abs(t3.t-t1.t)<0.05);
  // plain arrows still belong to the audio
  await page.keyboard.press('ArrowRight'); await sleep(250);
  const t4=await at();
  ck('a plain → still seeks', t4.t>t3.t+1 && t4.cursor===0);

  // double-click is how you play from a word now
  await page.evaluate(()=>{document.getElementById('player').currentTime=0;}); await sleep(200);
  await page.evaluate(()=>{const e=document.querySelectorAll('#wordsArea .word')[3];
    e.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));});
  await sleep(400);
  const t5=await at();
  ck('double-clicking a word plays from it ('+t5.t+'s)', t5.t>1.2 && t5.playing);
  await page.evaluate(()=>document.getElementById('player').pause());

  ck('no page errors'+(errs.length?': '+errs[0]:''), errs.length===0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(()=>{}),sleep(5000)]);
  try{const pr=b.process(); if(pr)pr.kill('SIGKILL');}catch(e){}
  fs.rmSync(TMP,{recursive:true,force:true});
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode=fail?1:0;
})();
