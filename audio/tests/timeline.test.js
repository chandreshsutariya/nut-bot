/*
 * Timeline regression for stamper.html — drag, trim, zoom, seek, waveform.
 *   cd audio/tests && node timeline.test.js
 */
// the timeline: blocks, drag to move, drag to trim, zoom, seek, waveform
const puppeteer=require('puppeteer-core'); const path=require('path'); const fs=require('fs');
const HTML='file://'+path.resolve(__dirname,'..','stamper.html');
const CHROME=process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TMP=fs.mkdtempSync(require('path').join(require('os').tmpdir(),'stamper-tl-'));
const WAV=path.join(TMP,'tone.wav');
(function(){const sr=8000,secs=3,n=sr*secs,d=Buffer.alloc(n*2);
  for(let i=0;i<n;i++)d.writeInt16LE(Math.round(Math.sin(2*Math.PI*440*i/sr)*8000),i*2);
  const h=Buffer.alloc(44);h.write('RIFF',0);h.writeUInt32LE(36+d.length,4);h.write('WAVE',8);h.write('fmt ',12);
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(sr,24);
  h.writeUInt32LE(sr*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(d.length,40);
  fs.writeFileSync(WAV,Buffer.concat([h,d]));})();
let pass=0,fail=0; const ck=(n,o)=>{console.log((o?'PASS':'FAIL')+' '+n);o?pass++:fail++;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const L=['aaa bbb','ccc ddd','eee fff'];
const P={app:'word-stamper',v:1,lyrics:L.join('\n'),
  words:L.flatMap((t,l)=>t.split(' ').map((w,k)=>({t:w,l,s:0.3+l*0.8+k*0.3})))};
const blocks=page=>page.evaluate(()=>[...document.querySelectorAll('#tlBlocks .tl-block')].map(e=>({
  line:+e.dataset.line, left:parseFloat(e.style.left), width:parseFloat(e.style.width), text:e.textContent.trim()})));
const stamps=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('word-stamper-autosave')));
const scale=page=>page.evaluate(()=>parseFloat(document.getElementById('tlInner').style.width)/
  (document.getElementById('player').duration||1));
// grab coordinates only after the panel has settled, then drag straight away
async function dragBy(page, pick, dx){
  await page.evaluate(()=>document.getElementById('timelinePanel').scrollIntoView({block:'center'}));
  await sleep(400);
  const box=await page.evaluate(pick);
  await page.mouse.move(box.x,box.y); await page.mouse.down();
  await page.mouse.move(box.x+dx,box.y,{steps:8}); await page.mouse.up();
  await sleep(600);
}

// the timeline is open by default, so ensure rather than toggle
const ensureTimeline = async page => {
  const open = await page.evaluate(() =>
    document.getElementById('timelinePanel').classList.contains('show'));
  if (!open) await page.evaluate(() => document.getElementById('timelineBtn').click());
  await new Promise(r => setTimeout(r, 900));
};

(async()=>{
  const b=await puppeteer.launch({executablePath:CHROME,
    headless:'new',args:['--autoplay-policy=no-user-gesture-required'],defaultViewport:{width:1400,height:900}});
  const page=await b.newPage(); const errs=[];
  page.on('pageerror',e=>errs.push(e.message)); page.on('dialog',d=>d.accept());
  await page.goto(HTML); await page.evaluate(()=>localStorage.clear());
  await page.evaluate(()=>new Promise(r=>{const q=indexedDB.deleteDatabase('stamper-db');q.onsuccess=q.onerror=q.onblocked=()=>r();}));
  await page.goto(HTML);
  await page.click('#menuBtn'); await page.click('#pasteDataBtn');
  await page.evaluate(p=>{document.getElementById('dataText').value=JSON.stringify(p);},P);
  await page.evaluate(()=>{[...document.querySelectorAll('#dataBtns button')].find(x=>x.textContent.includes('Load now')).click();});
  await sleep(250);
  await (await page.$('#audioFile')).uploadFile(WAV);
  await sleep(700);

  await ensureTimeline(page);
  ck('the timeline opens', await page.evaluate(()=>document.getElementById('timelinePanel').classList.contains('show')));
  const bs=await blocks(page);
  ck('one block per stamped line ('+bs.length+')', bs.length===3);
  ck('blocks carry their line text', bs[0].text.includes('aaa'));
  ck('blocks are ordered along the track', bs[0].left < bs[1].left && bs[1].left < bs[2].left);

  // the waveform actually drew something
  const wave=await page.evaluate(()=>{const c=document.getElementById('tlWave');
    const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0;
    for(let i=0;i<d.length;i+=16) if(d[i+2]>90&&d[i+2]>d[i]+20) n++; return n;});
  ck('the waveform is drawn ('+wave+' samples)', wave>50);
  const ruler=await page.evaluate(()=>{const c=document.getElementById('tlRuler');
    const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0;
    for(let i=0;i<d.length;i+=16) if(d[i]>60) n++; return n;});
  ck('the ruler is drawn ('+ruler+')', ruler>20);

  // --- drag a block sideways: the line's stamps move with it ---
  const before=await stamps(page);
  const startBefore=before.words.filter(w=>w.l===1).map(w=>w.s);
  await dragBy(page, ()=>{const e=document.querySelectorAll('#tlBlocks .tl-block')[1];
    const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};}, 80);
  const after=await stamps(page);
  const startAfter=after.words.filter(w=>w.l===1).map(w=>w.s);
  const moved=startAfter[0]-startBefore[0];
  // 80px at the current scale is the movement we should see, whatever the zoom
  const pps = await scale(page);
  const want = 80 / pps;
  ck('dragging a block moves the line by the distance dragged ('+startBefore[0]+'s -> '+
     startAfter[0].toFixed(3)+'s, expected ~'+want.toFixed(3)+'s)',
     Math.abs(moved - want) < Math.max(0.05, want * 0.25));
  ck('the whole line moves together, keeping word spacing',
     Math.abs((startAfter[1]-startAfter[0])-(startBefore[1]-startBefore[0]))<0.02);
  ck('an explicit end was written for it', after.ends && after.ends['1']!=null);

  // --- undo puts it back ---
  await page.evaluate(()=>document.getElementById('undoBtn').click()); await sleep(500);
  const undone=await stamps(page);
  ck('undo restores the original timing',
     Math.abs(undone.words.filter(w=>w.l===1)[0].s-startBefore[0])<0.02);

  // --- trim the right edge ---
  await dragBy(page, ()=>{const e=document.querySelectorAll('#tlBlocks .tl-block')[0];
    const g=e.querySelector('.tl-grip.r'); const r=g.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};}, 60);
  const trimmed=await stamps(page);
  ck('dragging the right edge sets the line end', trimmed.ends && trimmed.ends['0']!=null);
  const startsKept=trimmed.words.filter(w=>w.l===0).map(w=>w.s);
  ck('trimming the end leaves the starts alone',
     Math.abs(startsKept[0]-before.words.filter(w=>w.l===0)[0].s)<0.02);

  // --- zoom + seek ---
  const z0=await scale(page);
  await page.click('#tlZoomIn'); await sleep(400);
  const z1=await scale(page);
  ck('zoom in increases the scale ('+z0.toFixed(0)+' -> '+z1.toFixed(0)+' px/s)', z1>z0*1.3);
  await page.click('#tlFit'); await sleep(400);
  const z2=await scale(page);
  ck('Fit brings the whole song back into view', Math.abs(z2-z0)<z0*0.2);
  await page.evaluate(()=>document.getElementById('timelinePanel').scrollIntoView({block:'center'}));
  await sleep(400);
  const rulerBox=await page.evaluate(()=>{const r=document.getElementById('tlRuler').getBoundingClientRect();
    return {x:r.x,y:r.y+r.height/2,w:r.width};});
  await page.mouse.click(rulerBox.x+rulerBox.w*0.5,rulerBox.y); await sleep(400);
  const t=await page.evaluate(()=>document.getElementById('player').currentTime);
  ck('clicking the ruler seeks there ('+t.toFixed(2)+'s of 3s)', t>0.8&&t<2.4);


  console.log('\nword row');
  {
  const count=()=>page.evaluate(()=>({lines:document.querySelectorAll('.tl-block').length,
    words:document.querySelectorAll('.tl-word').length,
    checked:document.getElementById('tlWords').checked}));
  let c=await count();
  ck('word row shows by default ('+c.lines+' lines, '+c.words+' words)', c.checked&&c.lines===3&&c.words===6);
  // words sit under their line
  const under=await page.evaluate(()=>{const w=document.querySelector('.tl-word').getBoundingClientRect();
    const l=document.querySelector('.tl-block').getBoundingClientRect(); return w.top>=l.bottom-2;});
  ck('the word row sits under the line row', under);
  // drag one word
  await page.evaluate(()=>document.getElementById('timelinePanel').scrollIntoView({block:'center'}));
  await sleep(400);
  const before=await stamps(page);
  const box=await page.evaluate(()=>{const e=document.querySelectorAll('.tl-word')[1];
    const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};});
  await page.mouse.move(box.x,box.y); await page.mouse.down();
  await page.mouse.move(box.x+50,box.y,{steps:8}); await page.mouse.up();
  await sleep(600);
  const after=await stamps(page);
  const d0=after.words[0].s-before.words[0].s, d1=after.words[1].s-before.words[1].s, d2=after.words[2].s-before.words[2].s;
  ck('dragging a word moves only that word ('+d1.toFixed(2)+'s)', d1>0.1&&Math.abs(d0)<0.01&&Math.abs(d2)<0.01);
  await page.evaluate(()=>document.getElementById('undoBtn').click()); await sleep(500);
  const un=await stamps(page);
  ck('undo restores it', Math.abs(un.words[1].s-before.words[1].s)<0.01);
  // auto mode: words drop away once they get too narrow to read, and come back
  // when there is room again. This clip is short, so Fit is already well past
  // the threshold — zoom out to cross it.
  await page.evaluate(()=>{const e=document.getElementById('tlAutoWords');e.checked=true;
    e.dispatchEvent(new Event('change',{bubbles:true}));});
  await sleep(300);
  let zoomedOut=await count();
  for(let i=0;i<12&&zoomedOut.words>0;i++){
    await page.evaluate(()=>document.getElementById('tlZoomOut').click());
    await sleep(200); zoomedOut=await count();
  }
  ck('auto mode hides words once they are too narrow ('+zoomedOut.words+')', zoomedOut.words===0);
  let zoomedIn=null;
  for(let i=0;i<12;i++){
    await page.evaluate(()=>document.getElementById('tlZoomIn').click());
    await sleep(200); zoomedIn=await count(); if(zoomedIn.words>0) break;
  }
  ck('auto mode shows them again when there is room ('+zoomedIn.words+')', zoomedIn.words===6);
  // turning words off hides the sub-option and the row
  await page.evaluate(()=>{const e=document.getElementById('tlWords');e.checked=false;
    e.dispatchEvent(new Event('change',{bubbles:true}));});
  await sleep(400);
  const off=await count();
  const subHidden=await page.evaluate(()=>document.getElementById('tlAutoRow').style.display==='none');
  ck('unticking Words hides the row and the sub-option', off.words===0&&subHidden);
  // prefs persist
  await page.reload(); await sleep(900);
  const kept=await page.evaluate(()=>({w:document.getElementById('tlWords').checked,
    a:document.getElementById('tlAutoWords').checked}));
  ck('the choice survives a reload', kept.w===false&&kept.a===true);

  }


  console.log('\nplayer width and undo shortcut');
  {
  // player width
  const g=await page.evaluate(()=>{const pl=document.getElementById('player').getBoundingClientRect();
    const bar=document.getElementById('tlBar').getBoundingClientRect();
    const over=[...document.getElementById('tlBar').children].some(c=>{
      if(c.id==='player')return false; const a=c.getBoundingClientRect();
      return a.right>pl.left+1&&a.left<pl.right-1&&a.bottom>pl.top+1&&a.top<pl.bottom-1;});
    return {w:Math.round(pl.width),bar:Math.round(bar.width),h:Math.round(bar.height),over};});
  ck('the player fills the slack in the bar ('+g.w+'px of '+g.bar+', '+Math.round(g.w/g.bar*100)+'%)', g.w>500);
  ck('nothing overlaps it', !g.over);
  ck('the bar is still a single row ('+g.h+'px)', g.h<70);

  // cmd/ctrl + Z
  const before=await stamps(page);
  await page.evaluate(()=>{ document.querySelectorAll('#wordsArea .word')[0].click();
    document.getElementById('restampMode').checked=true;
    document.getElementById('restampMode').dispatchEvent(new Event('change',{bubbles:true}));
    document.getElementById('player').currentTime=2.4; document.body.focus(); });
  await sleep(250);
  await page.keyboard.press('KeyM'); await sleep(250);
  const stamped=await stamps(page);
  ck('a stamp was made', stamped.words[0].s!==before.words[0].s);
  await page.keyboard.down('Meta'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Meta');
  await sleep(300);
  const undoneMac=await stamps(page);
  ck('⌘Z undoes it', Math.abs(undoneMac.words[0].s-before.words[0].s)<0.001);
  await page.evaluate(()=>{ document.querySelectorAll('#wordsArea .word')[0].click();
    document.getElementById('player').currentTime=2.4; document.body.focus(); });
  await sleep(250);
  await page.keyboard.press('KeyM'); await sleep(250);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Control');
  await sleep(300);
  const undoneWin=await stamps(page);
  ck('Ctrl+Z undoes it too', Math.abs(undoneWin.words[0].s-before.words[0].s)<0.001);

  // and a timeline drag is undone the same way
  await page.evaluate(()=>document.getElementById('timelinePanel').scrollIntoView({block:'center'}));
  await sleep(400);
  const box=await page.evaluate(()=>{const e=document.querySelectorAll('.tl-block')[1];
    const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};});
  await page.mouse.move(box.x,box.y); await page.mouse.down();
  await page.mouse.move(box.x+70,box.y,{steps:8}); await page.mouse.up();
  await sleep(600);
  const dragged=await stamps(page);
  ck('a timeline drag moved the line', dragged.words[2].s>before.words[2].s+0.05);
  await page.evaluate(()=>document.body.focus());
  await page.keyboard.down('Meta'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Meta');
  await sleep(400);
  const back=await stamps(page);
  ck('⌘Z undoes a timeline drag', Math.abs(back.words[2].s-before.words[2].s)<0.001);

  // ⌘Z inside a text box belongs to the text box: our handler must keep its
  // hands off, leaving the stamps alone (native undo itself is the browser's)
  const stampsBefore=await stamps(page);
  await page.click('#lyrics');
  await page.keyboard.down('Meta'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Meta');
  await sleep(300);
  const stampsAfter=await stamps(page);
  ck('⌘Z while typing does not undo a stamp',
     JSON.stringify(stampsBefore.words)===JSON.stringify(stampsAfter.words));

  // --- the seam between two words ---
  // Dragging a word used to translate the whole block: it slid over its
  // neighbour and a gap opened behind it, then everything snapped somewhere
  // else on release. Only the shared edge should move.
  {
    // an earlier check left the word row switched off, and auto on
    await page.evaluate(()=>{
      const a=document.getElementById('tlAutoWords'); a.checked=false;
      a.dispatchEvent(new Event('change',{bubbles:true}));
      const w=document.getElementById('tlWords'); w.checked=true;
      w.dispatchEvent(new Event('change',{bubbles:true}));
      document.getElementById('tlFit').click();
    });
    await sleep(500);
    await page.evaluate(()=>document.getElementById('timelinePanel').scrollIntoView({block:'center'}));
    await sleep(400);
    const geom=()=>page.evaluate(()=>[...document.querySelectorAll('.tl-word')].map(e=>({
      i:+e.dataset.word, left:parseFloat(e.style.left), width:parseFloat(e.style.width)})));
    const g0=await geom();
    const grip=await page.evaluate(()=>{const e=document.querySelectorAll('.tl-word')[3];
      const r=e.getBoundingClientRect(); return {x:r.x+3,y:r.y+r.height/2};});
    await page.mouse.move(grip.x,grip.y); await page.mouse.down();
    await page.mouse.move(grip.x+40,grip.y,{steps:8});
    const mid=await geom();                        // read it mid-drag
    await page.mouse.up(); await sleep(500);

    const rightEdge=b=>b.left+b.width;
    ck('the dragged word keeps its right edge while its start moves',
       mid[3].left>g0[3].left+20 && Math.abs(rightEdge(mid[3])-rightEdge(g0[3]))<2);
    ck('the word before it grows to meet the seam — no gap opens',
       Math.abs(rightEdge(mid[2])-mid[3].left)<2 && mid[2].width>g0[2].width+20);
    ck('no other block moved during the drag',
       Math.abs(mid[1].left-g0[1].left)<0.5 && Math.abs(mid[4].left-g0[4].left)<0.5);

    // and a word can no longer be dragged through its neighbour
    const st=await stamps(page);
    ck('the seam drag wrote the new start', st.words[3].s>0 && st.words[3].s<st.words[4].s);
    const far=await page.evaluate(()=>{const e=document.querySelectorAll('.tl-word')[3];
      const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};});
    await page.mouse.move(far.x,far.y); await page.mouse.down();
    await page.mouse.move(far.x+900,far.y,{steps:10}); await page.mouse.up(); await sleep(500);
    const past=await stamps(page);
    ck('a word cannot be dragged past the next one',
       past.words[3].s<past.words[4].s && past.words[3].s>past.words[2].s);
    await page.evaluate(()=>document.getElementById('undoBtn').click()); await sleep(300);
    await page.evaluate(()=>document.getElementById('undoBtn').click()); await sleep(300);
  }

  // the seam is grabbable from the left word's right edge too, and moves the
  // same stamp — the one belonging to the word on the right
  {
    const has=await page.evaluate(()=>!!document.querySelectorAll('.tl-word')[2].querySelector('.tl-grip.r'));
    ck('a word with a neighbour has a right grip', has);
    const before=await stamps(page);
    const grip=await page.evaluate(()=>{const e=document.querySelectorAll('.tl-word')[2];
      const r=e.getBoundingClientRect(); return {x:r.right-3,y:r.y+r.height/2};});
    await page.mouse.move(grip.x,grip.y); await page.mouse.down();
    await page.mouse.move(grip.x+30,grip.y,{steps:6}); await page.mouse.up(); await sleep(500);
    const after=await stamps(page);
    ck('dragging a word\'s right edge moves the NEXT word\'s start',
       after.words[3].s>before.words[3].s+0.02 && Math.abs(after.words[2].s-before.words[2].s)<0.001);
    await page.evaluate(()=>document.getElementById('undoBtn').click()); await sleep(300);
  }

  }

  console.log('\nthe transport stays when the tracks fold away');
  {
    await ensureTimeline(page);
    const vis=id=>page.evaluate(i=>{const e=document.getElementById(i);
      if(!e) return false; const r=e.getBoundingClientRect(); return r.width>0&&r.height>0;},id);
    const geom=()=>page.evaluate(()=>({
      tlh:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tl-h'))||0,
      panel:Math.round(document.getElementById('timelinePanel').getBoundingClientRect().height),
      panelTop:Math.round(document.getElementById('timelinePanel').getBoundingClientRect().top),
      mainBottom:Math.round(document.getElementById('main').getBoundingClientRect().bottom),
      // the chevron is an icon now: which one, and what it tells a screen reader
      chev:(b=>b.dataset.icon+' '+b.getAttribute('aria-expanded'))(document.getElementById('tlClose')),
      onBtn:document.getElementById('timelineBtn').classList.contains('on')}));
    const openG=await geom();
    await page.evaluate(()=>document.getElementById('tlClose').click()); await sleep(600);
    const shutG=await geom();

    ck('closing folds the tracks away ('+openG.panel+'px -> '+shutG.panel+'px)',
       !(await vis('tlScroll')) && shutG.panel < openG.panel - 60);
    ck('but the player, clock and speed stay on screen',
       (await vis('tlPlay')) && (await vis('tlClock')) &&
       (await vis('player')) && (await vis('tlSpeed')));
    ck('the timeline-only controls go with the tracks',
       !(await vis('tlFit')) && !(await vis('tlWordsRow')) && !(await vis('tlZoomIn')));
    ck('the bar is still docked, and nothing hides under it ('+shutG.tlh+'px)',
       shutG.tlh > 20 && shutG.mainBottom <= shutG.panelTop + 1);
    ck('the toggle says which way it goes ('+JSON.stringify(shutG.chev)+')',
       shutG.chev==='chevron-up false' && openG.chev==='chevron-down true' && openG.onBtn && !shutG.onBtn);

    // and it actually plays from there
    await page.evaluate(()=>{document.getElementById('player').currentTime=0;
      document.getElementById('player').pause();});
    await sleep(200);
    await page.evaluate(()=>document.getElementById('tlPlay').click());
    await sleep(700);
    const rolling=await page.evaluate(()=>({t:document.getElementById('player').currentTime,
      clock:document.getElementById('tlClock').textContent.trim(),
      icon:document.getElementById('tlPlay').getAttribute('aria-label')}));
    ck('▶ plays with the tracks folded ('+rolling.clock+')',
       rolling.t>0.2 && rolling.icon==='Pause' && /^0:0/.test(rolling.clock));
    await page.evaluate(()=>document.getElementById('player').pause());

    // folded stays folded across a reload — and the bar is still there
    await page.reload(); await sleep(1200);
    const afterG=await geom();
    ck('it stays folded after a reload', afterG.panel < openG.panel - 60 &&
       (await vis('player')) && !(await vis('tlScroll')));
    await page.evaluate(()=>document.getElementById('tlClose').click()); await sleep(800);
    const backG=await geom();
    ck('and the chevron brings the tracks back ('+backG.panel+'px)',
       (await vis('tlScroll')) && backG.panel > shutG.panel + 60 &&
       (await page.evaluate(()=>document.querySelectorAll('.tl-block').length))===3);
  }

  ck('no page errors'+(errs.length?': '+errs[0]:''), errs.length===0);
  fs.rmSync(TMP,{recursive:true,force:true});
  console.log(`\n${pass} passed, ${fail} failed`);
  await Promise.race([b.close().catch(()=>{}), sleep(5000)]);
  try{const pr=b.process(); if(pr) pr.kill('SIGKILL');}catch(e){}
  // exitCode, not exit(): console.log to a pipe is async, and exiting
  // outright can drop the summary line run-all.js reads
  process.exitCode=fail?1:0;
})();
