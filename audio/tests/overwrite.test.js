/*
 * Loading must never silently destroy work in progress.
 *   cd audio/tests && node overwrite.test.js
 */
const puppeteer=require('puppeteer-core'); const path=require('path'); const fs=require('fs'); const os=require('os');
const CHROME=process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HTML='file://'+path.resolve(__dirname,'..','stamper.html');
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'stamper-ov-'));
let pass=0,fail=0; const ck=(n,o)=>{console.log((o?'  PASS ':'  FAIL ')+n);o?pass++:fail++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const A={app:'word-stamper',v:1,lyrics:'aaa bbb\nccc ddd',
  words:[{t:'aaa',l:0,s:0.3},{t:'bbb',l:0,s:0.6},{t:'ccc',l:1,s:1.2},{t:'ddd',l:1,s:1.5}]};
const B={app:'word-stamper',v:1,lyrics:'zzz yyy',words:[{t:'zzz',l:0,s:2.5},{t:'yyy',l:0,s:2.8}]};
const words=page=>page.evaluate(()=>{
  const d=JSON.parse(localStorage.getItem('word-stamper-autosave')||'{}');
  return (d.words||[]).map(w=>w.t);});
async function paste(page,proj){
  await page.evaluate(()=>document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(()=>document.getElementById('menuBtn').click());
  await page.evaluate(()=>document.getElementById('pasteDataBtn').click());
  await page.evaluate(p=>{document.getElementById('dataText').value=JSON.stringify(p);},proj);
  await page.evaluate(()=>{[...document.querySelectorAll('#dataBtns button')].find(x=>x.textContent.includes('Load now')).click();});
  await sleep(400);
}
(async()=>{
  const b=await puppeteer.launch({executablePath:CHROME,
    headless:'new',args:['--autoplay-policy=no-user-gesture-required'],defaultViewport:{width:1400,height:900}});
  const page=await b.newPage(); const errs=[]; page.on('pageerror',e=>errs.push(e.message));
  let asked=null, answer=true;
  page.on('dialog',async d=>{ asked=d.message(); answer?await d.accept():await d.dismiss(); });
  await page.goto(HTML); await page.evaluate(()=>localStorage.clear());
  await page.evaluate(()=>new Promise(r=>{const q=indexedDB.deleteDatabase('stamper-db');q.onsuccess=q.onerror=q.onblocked=()=>r();}));
  await page.goto(HTML); await sleep(500);

  // an empty project should not nag
  asked=null; await paste(page,A);
  ck('loading into an empty project does not ask', asked===null);
  ck('it loaded', (await words(page)).join(',')==='aaa,bbb,ccc,ddd');

  // loading over real work must warn, and cancelling must keep the work
  asked=null; answer=false; await paste(page,B);
  ck('loading over stamps asks first'+(asked?' ('+asked.split('\n')[0]+')':''), !!asked && /replace the 4 stamps/.test(asked));
  ck('cancelling keeps the existing work', (await words(page)).join(',')==='aaa,bbb,ccc,ddd');

  // accepting replaces
  asked=null; answer=true; await paste(page,B);
  ck('accepting replaces it', (await words(page)).join(',')==='zzz,yyy');

  // an SRT dropped over work asks too
  const srt='1\n00:00:01,000 --> 00:00:02,000\nqqq\n\n';
  const f=path.join(TMP,'g.srt'); fs.writeFileSync(f,srt);
  asked=null; answer=false;
  await page.evaluate(()=>document.getElementById('menuPanel').classList.remove('open'));
  await page.evaluate(()=>document.getElementById('menuBtn').click());
  await (await page.$('#loadProjectFile')).uploadFile(f);
  await sleep(600);
  ck('an SRT over existing stamps asks too', !!asked);
  ck('cancelling leaves the stamps alone', (await words(page)).join(',')==='zzz,yyy');
  // Auto stamping hands back a project built from the Gujarati alone, with no
  // "english" key in it at all. That used to wipe the translation — work the
  // aligner never saw and cannot give back.
  console.log('\na project that carries no English at all');
  answer=true;
  await paste(page,{...A, english:'one two\nthree four'});
  await sleep(400);
  const typed=()=>page.evaluate(()=>document.getElementById('lyricsEn').value);
  ck('the English loads with the project', (await typed())==='one two\nthree four');
  // the shape align_lyrics.py returns: lyrics + words + ends, no english
  await paste(page,{app:'word-stamper',v:1,lyrics:'aaa bbb\nccc ddd',mode:'line',offset:0,
    ends:{'0':1.1},words:[{t:'aaa',l:0,s:0.4},{t:'bbb',l:0,s:0.7},
                          {t:'ccc',l:1,s:1.3},{t:'ddd',l:1,s:1.6}]});
  await sleep(400);
  ck('an auto-stamped project keeps the English already typed',
     (await typed())==='one two\nthree four');
  ck('and it really did restamp (0.4s, not 0.3s)',
     await page.evaluate(()=>{const d=JSON.parse(localStorage.getItem('word-stamper-autosave')||'{}');
       return d.words[0].s===0.4;}));
  ck('the English box is still open, so the text is visible',
     await page.evaluate(()=>document.getElementById('enDetails').open));
  // but a project that says english:'' still clears it — that is a real value
  await paste(page,{...A, english:''});
  await sleep(400);
  ck('a project saved with an empty English box still clears it', (await typed())==='');

  // Word by word is the default everywhere. The aligner used to write
  // mode:"line" into files where it had stamped every single word, which
  // silently put the whole project into line mode on open.
  console.log('\nword by word is the default');
  const mode=()=>page.evaluate(()=>({stamp:document.getElementById('stampMode').value,
    vid:document.getElementById('vidMode').value}));
  await paste(page,{app:'word-stamper',v:1,lyrics:'aaa bbb\nccc ddd',
    words:[{t:'aaa',l:0,s:0.3},{t:'bbb',l:0,s:0.6},{t:'ccc',l:1,s:1.2},{t:'ddd',l:1,s:1.5}]});
  await sleep(300);
  ck('a project with no mode opens word by word', (await mode()).stamp==='word');
  await paste(page,{app:'word-stamper',v:1,mode:'line',lyrics:'aaa bbb\nccc ddd',
    words:[{t:'aaa',l:0,s:0.3},{t:'bbb',l:0,s:0.6},{t:'ccc',l:1,s:1.2},{t:'ddd',l:1,s:1.5}]});
  await sleep(300);
  let m=await mode();
  ck('a file that says "line" but stamped every word opens word by word', m.stamp==='word');
  ck('and the video panel agrees with it', m.vid==='word');
  // a genuine line-mode project — only the line starts stamped — is respected
  await paste(page,{app:'word-stamper',v:1,mode:'line',lyrics:'aaa bbb\nccc ddd',
    words:[{t:'aaa',l:0,s:0.3},{t:'bbb',l:0,s:null},{t:'ccc',l:1,s:1.2},{t:'ddd',l:1,s:null}]});
  await sleep(300);
  m=await mode();
  ck('a real line-by-line project still opens in line mode', m.stamp==='line' && m.vid==='line');

  ck('no page errors'+(errs.length?': '+errs[0]:''), errs.length===0);
  console.log(`\n${pass} passed, ${fail} failed\n`);
  await Promise.race([b.close().catch(()=>{}),sleep(5000)]);
  try{const pr=b.process(); if(pr)pr.kill('SIGKILL');}catch(e){}
  fs.rmSync(TMP,{recursive:true,force:true});
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode=fail?1:0;
})();
