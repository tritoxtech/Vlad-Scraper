// ==UserScript==
// @name         Tritox - AgencyZoom Quote Sender
// @namespace    tritox.agencyzoom.quote
// @version      2.2.0
// @description  Bulk verified lead quote email, automatic existing PDF attachment, test send, stage 3 and enrollment.
// @match        https://app.agencyzoom.com/referral/pipeline*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  if (window.top !== window.self || document.getElementById('tx-az-quote-sender')) return;
  const N = v => String(v ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const low = v => N(v).toLowerCase();
  const same = (a,b) => low(a) === low(b);
  const txt = e => N(e?.innerText ?? e?.textContent ?? '');
  const uniq = a => [...new Set(a.filter(Boolean))];
  const q = (r,s) => [...r.querySelectorAll(s)];
  const V = e => !!e && e.isConnected && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none' && !e.closest('[aria-hidden="true"],[inert]');
  const anc = (e, max=12) => { const a=[]; for(let i=0;e && e!==document.body && i<max;i++,e=e.parentElement)a.push(e); return a; };
  const descriptions = e => uniq(['aria-label','title','data-original-title','data-bs-original-title','data-tooltip','data-title'].map(k=>N(e.getAttribute(k))).filter(Boolean));
  const desc = e => descriptions(e).join(' ');
  function leaves(r, predicate) {
    const found=q(r,'button,a,label,span,div,li,h1,h2,h3,h4,h5,h6,td,p,strong,b,small,em,header,section,[role="option"],[role="button"],[role="tab"],[role="menuitem"]')
      .filter(e=>V(e)&&predicate(txt(e),e));
    return found.filter(e=>!found.some(x=>x!==e&&e.contains(x)));
  }
  const exact = (r,s) => leaves(r,t=>same(t,s));
  const isEnabled = e => e && !e.disabled && e.getAttribute('aria-disabled')!=='true' && !e.classList.contains('disabled') && getComputedStyle(e).pointerEvents!=='none';
  function actionTargets(r,s, allowText=true) {
    const re = typeof s==='string' ? new RegExp('^'+s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i') : s;
    const hits=q(r,'button,a,[role="button"],[role="tab"],[role="menuitem"],[title],[aria-label],[data-original-title],[data-bs-original-title],[data-tooltip],[data-title]').filter(e=>V(e)&&(descriptions(e).some(x=>re.test(x))||(allowText&&re.test(txt(e)))));
    return uniq(hits.map(e=>e.closest('button,a,[role="button"],[role="tab"],[role="menuitem"]')||e)).filter(e=>V(e)&&isEnabled(e));
  }
  function click(el) { if(!el||!V(el)||!isEnabled(el))throw new Error('Control is missing or disabled.'); el.scrollIntoView({block:'nearest',inline:'nearest'}); if(typeof el.click==='function')el.click();else el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); }
  function only(a,msg) { a=uniq(a); if(a.length!==1)throw new Error(msg+(a.length>1?' (multiple matches)':'')); return a[0]; }
  const sleep = ms=>new Promise(r=>setTimeout(r,ms));
  let stopped=false, busy=false, stopRequested=false, proof=null, prepared=null, attempted=null, pendingStage=false, clickedStage=false, doneStage=false, lastTemplate=null;
  let queue=[], current=null, tested=false, batchConfig=null, batchAuthorized=false, testReturnVerified=false;
  const logLines=[];
  async function waitFor(fn,ms=6500) { const until=Date.now()+ms; while(Date.now()<until){ if(stopped)throw new Error('Stopped.'); let x; try{x=fn();}catch{} if(x)return x; await sleep(180); } return null; }
  function setInput(e,v) { const p=Object.getPrototypeOf(e), setter=Object.getOwnPropertyDescriptor(p,'value')?.set; if(setter)setter.call(e,v);else e.value=v; e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true})); }
  const emails = s=>uniq((String(s).match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)||[]).map(x=>x.toLowerCase()));
  const dollarValues = s=>[...String(s).matchAll(/\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d]|[.,]\d)/g)].map(m=>Number(m[1].replace(/,/g,'')));
  function checkAmounts(subject,body,expected) {
    if(/\[\[|\]\]|\{\{|\}\}|\$\s*(?:\/|\[|\{|N\/?A\b|undefined\b|null\b)|\b(?:undefined|NaN)\b/i.test(subject+'\n'+body))return {ok:false,why:'Unresolved template field or missing amount.'};
    const s=dollarValues(subject), b=dollarValues(body);
    if(!s.length||!b.length||[...s,...b].some(x=>!Number.isFinite(x)||x<=0))return {ok:false,why:'A positive dollar amount must appear in both subject and body; zero amounts are blocked.'};
    const matched=uniq(s.filter(x=>b.includes(x)));
    if(!matched.length||s.some(x=>!b.includes(x)))return {ok:false,why:'Subject and body premiums do not match.'};
    if(expected!=null&&(!Number.isFinite(expected)||expected<=0||!matched.includes(expected)))return {ok:false,why:'Expected premium does not match the email.'};
    return {ok:true,amounts:matched};
  }
  const KEY='tx.az.quote.attempts.v1';
  function readAttempts(){ try{const obj=JSON.parse(sessionStorage.getItem(KEY)||'{}'); return obj&&typeof obj==='object'?obj:{};}catch{return {};}}
  function mark(id,state){const o=readAttempts();o[id]={state,time:new Date().toISOString()};sessionStorage.setItem(KEY,JSON.stringify(o));if(readAttempts()[id]?.state!==state)throw new Error('Unable to save duplicate-send protection.');}
  function oldAttempt(id){return readAttempts()[id];}
  // Panel is isolated from the website CSS and from all control searches.
  const host=document.createElement('div');host.id='tx-az-quote-sender';document.body.append(host);
  Object.assign(host.style,{position:'fixed',left:'60px',top:'84px',zIndex:'2147483000',width:'365px',maxWidth:'calc(100vw - 24px)',fontFamily:'Arial,sans-serif'});
  const sh=host.attachShadow({mode:'open'});
  const style=document.createElement('style');style.textContent=`:host{all:initial}*{box-sizing:border-box} .panel{background:#fff;color:#172b40;border:1px solid #cbd9e6;border-radius:12px;box-shadow:0 10px 30px #0003;font:13px/1.45 Arial,sans-serif;overflow:hidden} .head{padding:12px 14px;background:#173e58;color:white;display:flex;align-items:center;justify-content:space-between;cursor:move;touch-action:none;gap:8px} .head strong{font-size:15px} .main{padding:13px;max-height:calc(100vh - 170px);overflow:auto} label{display:block;font-weight:bold;margin-top:9px} textarea,input:not([type=checkbox]){width:100%;margin:4px 0 0;padding:8px;border:1px solid #aabaca;border-radius:6px;font:inherit;color:inherit} textarea{font:12px/1.4 monospace;resize:vertical;min-height:103px} .stats{background:#eff4f8;padding:8px;border-radius:6px;margin-top:9px;font-weight:bold;font-size:12px} select{width:100%;margin:4px 0 0;padding:8px;border:1px solid #aabaca;border-radius:6px;font:inherit}  button{font:inherit;cursor:pointer;border:1px solid #aabaca;border-radius:6px;padding:9px 10px;background:white;color:#173e58;font-weight:bold} button:disabled{opacity:.45;cursor:not-allowed} .primary{background:#126b78;border-color:#126b78;color:white} .send{background:#184c88;border-color:#184c88;color:white} .row{display:flex;gap:7px;margin-top:9px}.row button{flex:1} .full{width:100%;margin-top:8px} .status{margin-top:9px;background:#edf5f7;border-radius:6px;padding:9px;white-space:pre-wrap;overflow-wrap:anywhere} .status.err{background:#fff0ed;color:#8c2b1e} .muted{color:#5c6c79;font-size:12px;margin:4px 0} .preview{margin-top:8px;background:#f6f8fb;border:1px solid #dbe5ed;border-radius:6px;padding:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px} .check{display:flex;align-items:flex-start;gap:7px;font-size:12px;font-weight:normal}.check input{margin-top:3px} details{margin-top:8px} pre{font:11px/1.4 monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:110px;overflow:auto} .head button{padding:3px 9px;color:#fff;border-color:#ffffff55;background:transparent}`;sh.append(style);
  const make=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
  const panel=make('div','','panel'), header=make('div','','head'), title=make('strong','Tritox · Bulk Quote Sender 2.2'), mini=make('button','−'), main=make('div','','main');header.append(title,mini);panel.append(header,main);sh.append(panel);
  const p=make('p','Paste two columns from Google Sheets. The script finds each lead by name, verifies its ID, and uses the PDF already uploaded to that lead.','muted');main.append(p);
  function field(label,placeholder,value='',type='text') {const l=make('label',label),e=make('input');e.type=type;e.placeholder=placeholder;e.value=value;l.append(e);main.append(l);return e;}
  const labelQueue=make('label','Lead name and lead ID'), queueI=make('textarea');queueI.placeholder='John Smith\t99044182\nMary Jones\t99044183';queueI.rows=5;labelQueue.append(queueI);main.append(labelQueue);
  const hint=make('p','Accepts Name + ID or ID + Name (tab, comma, or | separated). Duplicate names with different IDs remain separate.','muted');main.append(hint);
  const templateI=field('Email template (exact name)','Template name','Day 1 - New Lead Emailed'), stageI=field('Stage 3 (exact name)','Stage label','Quote Emailed');
  const loadB=make('button','Load queue','full primary');main.append(loadB);
  const diagnoseB=make('button','Check opened lead ID','full');main.append(diagnoseB);const clearB=make('button','Clear queue / change template','full');main.append(clearB);
  const stats=make('div','Queue: 0','stats');main.append(stats);
  const queuePreview=make('pre','');const queueDetails=make('details');queueDetails.append(make('summary','Queue and results'),queuePreview);main.append(queueDetails);
  const prepareB=make('button','1. Prepare 1 test email','full primary');main.append(prepareB);
  const preview=make('div','No quote prepared.','preview');main.append(preview);
  const approval=make('label','','check'), approveI=make('input');approveI.type='checkbox';approval.append(approveI,document.createTextNode('I verified the test recipient, premium, template and PDF and approve sending and stage enrollment.'));main.append(approval);
  const sendB=make('button','2. Send 1 test email','full send');main.append(sendB);
  const checkTest=make('label','','check'), testI=make('input');testI.type='checkbox';checkTest.append(testI,document.createTextNode('I verified the first test was sent and moved to stage 3. Approve the remaining queue, including the same successful return-to-lead behavior when no sent message is shown.'));main.append(checkTest);
  const batchB=make('button','3. Send remaining automatically','full send');main.append(batchB);
  const row2=make('div','','row'), stopB=make('button','Stop after current'), skipB=make('button','Skip current (unsent)');row2.append(stopB,skipB);main.append(row2);
  const recoverB=make('button','Confirm sent & continue stage (exceptions only)','full');main.append(recoverB);
  const enrollB=make('button','Finish stage / enrollment','full');main.append(enrollB);
  const copyB=make('button','Copy results','full');main.append(copyB);
  const statusEl=make('div','Paste the queue, then click Load queue.','status');main.append(statusEl);
  const details=make('details'), summary=make('summary','Activity log'), out=make('pre');details.append(summary,out);main.append(details);
  function log(s,kind=''){const line=`${new Date().toLocaleTimeString()} — ${s}`;logLines.push(line);out.textContent=logLines.slice(-40).join('\n');statusEl.textContent=s;statusEl.className='status'+(kind==='error'?' err':'');updateQueue();}
  function updateQueue(){const cnt=k=>queue.filter(j=>j.state===k).length;stats.textContent=`Total: ${queue.length} · Pending: ${cnt('pending')} · Completed: ${cnt('completed')} · Skipped: ${cnt('skipped')} · Review: ${cnt('review')}`;queuePreview.textContent=queue.map(j=>`[${j.state.toUpperCase()}] ${j.name} | ${j.id}${j.reason?' — '+j.reason:''}`).join('\n');}
  function refresh(){const pending=queue.some(j=>j.state==='pending');loadB.disabled=busy||!!attempted&&!doneStage||!!prepared&&!doneStage;prepareB.disabled=busy||tested||!queue.length||!!attempted||(!pending&&!current);sendB.disabled=busy||tested||!prepared||!approveI.checked||!!attempted;testI.disabled=busy||!tested;batchB.disabled=busy||!tested||!testI.checked||!pending||!!attempted&&!doneStage;recoverB.disabled=busy||!attempted||pendingStage||doneStage;enrollB.disabled=busy||!pendingStage||doneStage;skipB.disabled=busy||!current||!!attempted;stopB.disabled=!busy;copyB.disabled=!queue.length;diagnoseB.disabled=busy;clearB.disabled=busy||!!attempted&&!doneStage||!!prepared&&!doneStage;queueI.disabled=busy||!!current&&!doneStage;templateI.disabled=stageI.disabled=busy||queue.length>0;updateQueue();}
  approveI.addEventListener('change',refresh);testI.addEventListener('change',()=>{if(!testI.checked)batchAuthorized=false;refresh();});
  mini.onclick=()=>{main.hidden=!main.hidden;mini.textContent=main.hidden?'+':'−';};
  header.addEventListener('pointerdown',e=>{if(e.target===mini)return;header.setPointerCapture(e.pointerId);const r=host.getBoundingClientRect();const dx=e.clientX-r.left,dy=e.clientY-r.top;const move=x=>{host.style.left=Math.max(0,Math.min(innerWidth-host.offsetWidth,x.clientX-dx))+'px';host.style.top=Math.max(0,Math.min(innerHeight-45,x.clientY-dy))+'px';};header.addEventListener('pointermove',move);header.addEventListener('pointerup',()=>header.removeEventListener('pointermove',move),{once:true});});
  async function run(fn){if(busy)return;busy=true;stopped=false;stopRequested=false;refresh();try{await fn();}catch(e){log(e.message||String(e),'error');}finally{busy=false;refresh();}}
  function checkStop(){if(stopped)throw new Error('Stopped. Inspect the current lead before continuing.');}
  function parseQueue(raw){const result=[],seen=new Map(),invalid=[];let duplicates=0;
    for(const [i,line] of String(raw).split(/\r?\n/).entries()){
      if(!N(line))continue;let parts=line.includes('\t')?line.split('\t'):line.includes('|')?line.split('|'):line.includes(',')?line.split(','):(line.trim().match(/^(.+?)\s+(\d+)$/)?.slice(1)||line.trim().match(/^(\d+)\s+(.+)$/)?.slice(1)||[line]);
      parts=parts.map(x=>N(x).replace(/^"|"$/g,''));
      if(parts.length===2&&/^(?:lead\s*)?name$/i.test(parts[0])&&/^(?:lead\s*)?id$/i.test(parts[1]))continue;
      if(parts.length===2&&/^(?:lead\s*)?id$/i.test(parts[0])&&/^(?:lead\s*)?name$/i.test(parts[1]))continue;
      if(parts.length===2&&/^\d+$/.test(parts[0])&&!/^\d+$/.test(parts[1]))parts.reverse();
      if(parts.length!==2||!parts[0]||!/^\d+$/.test(parts[1])||!/[A-Za-z\p{L}]/u.test(parts[0])){invalid.push(i+1);continue;}
      const [name,id]=parts;if(seen.has(id)){if(!same(seen.get(id),name))throw new Error('Lead ID '+id+' is assigned to different names. Correct the list.');duplicates++;continue;}
      seen.set(id,name);result.push({name,id,state:'pending',reason:''});
    }
    if(invalid.length)throw new Error('Invalid row(s): '+invalid.join(', ')+'. Paste two columns: lead name and numeric ID.');
    if(!result.length)throw new Error('No valid lead rows were found.');return {result,duplicates};
  }
  function settingsFor(job){if(!batchConfig)throw new Error('Load the queue first.');return {...job,...batchConfig,expected:null,to:'',filename:'',file:null};}
  function clearCurrent(){proof=null;prepared=null;attempted=null;pendingStage=false;clickedStage=false;doneStage=false;lastTemplate=null;current=null;approveI.checked=false;}
  function setJob(job,state,reason=''){job.state=state;job.reason=reason;updateQueue();}
  function nextJob(){return queue.find(j=>j.state==='pending');}
  function loadQueue(){if(composer()||modal())throw new Error('Close any open composer or Automation popup before loading a new queue.');const template=N(templateI.value),stage=N(stageI.value);if(!template||!stage)throw new Error('Enter the exact template and stage labels.');const parsed=parseQueue(queueI.value);clearCurrent();queue=parsed.result;batchConfig={template,stage};tested=false;batchAuthorized=false;testReturnVerified=false;testI.checked=false;for(const j of queue){const prev=oldAttempt(j.id);if(prev){setJob(j,'review','Previous send attempt in this tab: '+prev.state+'; not repeated.');}}preview.textContent='No quote prepared.';log('Loaded '+queue.length+' lead(s).'+(parsed.duplicates?' '+parsed.duplicates+' exact duplicate(s) removed.':'')+' Prepare one test email.');}
  // The actual AgencyZoom drawer header displays the name above "Zip Quote | ID: 123…".
  // Only the header is authoritative: don't count repeated names in notes, history or cards.
  function headerId(value){return N(value).match(/\bID\s*[:#]?\s*(\d+)\b/i)?.[1]||'';}
  function findLeadDrawer(){
    const ids=leaves(document,(t,e)=>{
      if(!headerId(t)||t.length>220)return false;
      const r=e.getBoundingClientRect();return r.top<Math.min(innerHeight*.32,250)&&r.right>innerWidth*.50&&r.height<100;
    });
    // A split label/number or bold name may live inside a header container, not a single span.
    const results=[];
    for(const n of ids){
      const id=headerId(txt(n));if(!id)continue;
      for(const scope of anc(n,21)){
        const r=scope.getBoundingClientRect(),ir=n.getBoundingClientRect();
        if(!V(scope)||r.width<220||r.width>innerWidth*.87||r.height<200||r.right<innerWidth*.74||r.top>190||ir.top>r.top+135)continue;
        if(!exact(scope,'Main').length||!exact(scope,'Activities').length)continue;
        if(!exact(scope,'Files').length&&!exact(scope,'Contacts').length&&!exact(scope,'Automation').length)continue;
        // Require a single header ID. Other visible IDs farther down the drawer are irrelevant.
        const related=ids.filter(x=>scope.contains(x)&&x.getBoundingClientRect().top<r.top+135);
        const headerIds=uniq(related.map(x=>headerId(txt(x))));if(headerIds.length!==1||headerIds[0]!==id)continue;
        if(!results.some(x=>x.scope===scope&&x.id===id))results.push({scope,id,node:n,top:r.top,idTop:ir.top});
        break;
      }
    }
    if(!results.length)return null;
    const rightmost=Math.max(...results.map(x=>x.scope.getBoundingClientRect().right));
    const plausible=results.filter(x=>x.scope.getBoundingClientRect().right>=rightmost-12);
    if(uniq(plausible.map(x=>x.id)).length!==1)return null;
    return plausible.sort((a,b)=>b.scope.getBoundingClientRect().height-a.scope.getBoundingClientRect().height)[0];
  }
  function nameInHeader(record,name){
    if(!record||!name)return false;
    const {scope,node}=record, r=scope.getBoundingClientRect(),ir=node.getBoundingClientRect();
    const headerArea=e=>{const x=e.getBoundingClientRect();return V(e)&&x.top>=r.top-5&&x.top<=Math.min(r.top+105,ir.bottom+8)&&x.bottom>=ir.top-85&&x.height<=83&&x.left>=r.left-5&&x.left<r.left+r.width*.82;};
    // A name is often rendered in a span/strong/heading, and may occur elsewhere in Activities.
    if(exact(scope,name).some(headerArea))return true;
    if(q(scope,'[title],[aria-label]').some(e=>headerArea(e)&&descriptions(e).some(x=>same(x,name))))return true;
    // Header containers can combine the name and the ID line. Accept only an exact name
    // prefix followed by the known source/ID label or a line break, never a substring match.
    for(const a of anc(node,7)){
      if(!scope.contains(a))break;
      const ar=a.getBoundingClientRect(),t=txt(a);
      if(ar.top<r.top-5||ar.top>r.top+105||ar.height>135||t.length>220||headerId(t)!==record.id)continue;
      const raw=String(a.innerText||a.textContent||'').split(/\r?\n/).map(N).filter(Boolean);
      if(raw.some(x=>same(x,name)))return true;
      const tail=low(t).startsWith(low(name))?N(t.slice(N(name).length)):'';
      if(tail&&/^(?:Zip Quote\b|ID\s*[:#]?\s*\d+\b|[|·]\s*(?:Zip Quote\b|ID\s*[:#]?\s*\d+\b))/i.test(tail))return true;
    }
    return false;
  }
  function leadScope(s){
    const record=findLeadDrawer();
    return record&&record.id===String(s.id)&&nameInHeader(record,s.name)?record.scope:null;
  }
  function editorNodes(r){return q(r,'[contenteditable="true"],textarea,iframe').filter(e=>V(e)&&!e.closest('[role="listbox"]')&&(e.tagName!=='TEXTAREA'||!(/subject/i.test(e.name+' '+e.placeholder))));}
  function bodyText(e){if(e.tagName==='IFRAME'){try{return N(e.contentDocument.body.innerText);}catch{return '';}}return N(e.value??e.innerText??e.textContent);}
  function subjectNodes(r){
    const a=q(r,'input,textarea').filter(e=>V(e)&&/subject/i.test([e.name,e.id,e.placeholder,e.getAttribute('aria-label')].join(' ')));
    for(const l of leaves(r,t=>/^Subject\s*\*?$/i.test(t))){for(const el of anc(l,5)){const x=q(el,'input:not([type=hidden]),textarea').filter(V);if(x.length===1){a.push(x[0]);break;}}}return uniq(a);
  }
  function composer(){
    for(const send of actionTargets(document,/^Send$/i)){
      for(const a of anc(send,18)){
        if(!exact(a,'Email').length||!subjectNodes(a).length||!editorNodes(a).length)continue;
        const rect=a.getBoundingClientRect();if(rect.width<innerWidth*.85&&rect.right>innerWidth*.6)return a;
      }
    }return null;
  }
  function currentMail(c){
    const subject=only(subjectNodes(c),'Cannot identify the email subject field');
    const eds=editorNodes(c).filter(e=>e.getBoundingClientRect().height>45);const ed=only(eds,'Cannot identify the email body');
    const toLabels=exact(c,'To');let rc=[];
    for(const l of toLabels){for(const a of anc(l,5)){
      if(a===c||a.contains(subject)||a.contains(ed))break;
      const addr=emails(txt(a)+' '+q(a,'input').map(e=>e.value).join(' '));if(addr.length){rc.push(...addr);break;}
    }}
    rc=uniq(rc);if(rc.length!==1)throw new Error('Cannot verify exactly one To recipient. Inspect the composer.');
    return {subject:N(subject.value),body:bodyText(ed),to:rc[0]};
  }
  function anyLeadScope(){return findLeadDrawer()?.scope||null;}
  function closeButton(scope){
    const b=scope.getBoundingClientRect();
    const near=e=>{const r=e.getBoundingClientRect();return V(e)&&r.top>=b.top-5&&r.top<b.top+96&&r.right>b.right-85&&r.width>0&&r.height>0&&r.width<88&&r.height<88;};
    const control=e=>{const x=e.closest('button,[role=button],a,[tabindex]');return x&&scope.contains(x)&&near(x)?x:e;};
    const matchUnique=els=>{const a=uniq(els.map(control)).filter(e=>V(e)&&isEnabled(e));return a.length===1?a[0]:null;};
    let found=matchUnique(actionTargets(scope,/^(?:Close|Close Lead|Close Email|Close Drawer|Dismiss|Cancel)$/i).filter(near));if(found)return found;
    found=matchUnique(leaves(scope,t=>/^(?:×|✕|✖|X|close)$/i.test(t)).filter(near));if(found)return found;
    const candidates=q(scope,'button,[role=button],a,[tabindex],svg,i,span,[class*="close" i],[class*="times" i],[data-dismiss],[data-bs-dismiss],[data-icon]');
    const descIcon=e=>N([String(e.getAttribute('class')||''),...descriptions(e),e.getAttribute('data-icon'),e.getAttribute('data-dismiss'),e.getAttribute('data-bs-dismiss'),e.getAttribute('aria-label'),...q(e,'svg,use').map(x=>N([x.getAttribute('class'),x.getAttribute('data-icon'),x.getAttribute('href'),x.getAttribute('xlink:href')].filter(Boolean).join(' ')))].filter(Boolean).join(' '));
    found=matchUnique(candidates.filter(e=>near(e)&&/\b(?:close|times|dismiss|xmark|x-mark|remove)\b/i.test(descIcon(e))));if(found)return found;
    // Screenshot: share, Previous, Next, and a bare X at the extreme right of the
    // lead header. Some builds omit accessibility labels for that X. Only use the
    // small rightmost header icon, and verify closure after clicking it.
    const rightIcons=candidates.filter(e=>{
      if(!near(e))return false;const r=e.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
      if(cx<b.right-52||cx>b.right-2||cy<b.top+11||cy>b.top+72||r.width<8||r.height<8||r.width>58||r.height>58)return false;
      if(/\b(?:previous|next|share|forward|back|send|edit|delete|trash|enroll|Automation|menu|more)\b/i.test(descIcon(e)))return false;
      return e.matches('button,a,[role=button],svg,i,[tabindex]')||!!e.querySelector('svg,i,[data-icon]');
    });
    const mapped=uniq(rightIcons.map(control)).filter(e=>V(e)&&isEnabled(e));
    const outer=mapped.filter(e=>!mapped.some(x=>x!==e&&x.contains(e)));
    if(outer.length===1)return outer[0];
    // Nested icon wrappers can have almost identical coordinates; group by visual center.
    if(outer.length>1){const sorted=outer.sort((x,y)=>y.getBoundingClientRect().right-x.getBoundingClientRect().right);const first=sorted[0].getBoundingClientRect();if(sorted.slice(1).every(x=>{const r=x.getBoundingClientRect();return Math.abs(r.left+r.width/2-(first.left+first.width/2))<8&&Math.abs(r.top+r.height/2-(first.top+first.height/2))<8;}))return sorted[0];}
    return null;
  }
  async function closeLead(scope){
    if(!scope||!V(scope))return;
    const record=findLeadDrawer(),b=closeButton(scope);
    if(!b)throw new Error('Unable to identify the top-right X on the lead drawer'+(record?' (opened ID '+record.id+')':'')+'. Close it manually before continuing.');
    click(b);if(!await waitFor(()=>!anyLeadScope(),5000))throw new Error('Close control was clicked, but the lead drawer remained open. Close it manually before continuing.');
  }
  function pipelineSearch(){
    const exactFilter=q(document,'input:not([type=hidden])').filter(e=>V(e)&&/filter by name,? email,? dba,? or phone number/i.test([e.placeholder,e.getAttribute('aria-label')].join(' ')));
    if(exactFilter.length===1)return exactFilter[0];
    const candidates=q(document,'input:not([type=hidden])').filter(e=>V(e)&&/search/i.test([e.type,e.placeholder,e.name,e.getAttribute('aria-label'),e.id].join(' '))&&e.getBoundingClientRect().top<250&&e.getBoundingClientRect().left>45);
    const leads=candidates.filter(e=>/lead/i.test([e.placeholder,e.name,e.getAttribute('aria-label'),e.id].join(' ')));
    if(leads.length===1)return leads[0];if(candidates.length===1)return candidates[0];
    const central=candidates.filter(e=>e.getBoundingClientRect().left<innerWidth*.68&&e.getBoundingClientRect().width>130);
    if(central.length===1)return central[0];
    // Some pipeline versions render a plain unlabeled search field. Do not choose a different global input.
    const plain=q(document,'input[type=text],input:not([type])').filter(e=>{const b=e.getBoundingClientRect();return V(e)&&b.top>65&&b.top<210&&b.left>innerWidth*.17&&b.right<innerWidth*.8&&b.width>150&&!e.readOnly;});
    return plain.length===1?plain[0]:null;
  }
  function nameCards(name){return exact(document,name).filter(e=>{const r=e.getBoundingClientRect();return r.left>45&&r.right<innerWidth*.92&&anc(e,6).some(x=>/Entered on\s*:/i.test(txt(x))&&txt(x).length<800);});}
  async function openLead(s){
    let l=leadScope(s);if(l)return l;
    if(composer())throw new Error('Email composer is already open. Close it before locating another lead.');
    const old=findLeadDrawer();if(old){if(old.id===String(s.id))throw new Error('Opened lead ID '+old.id+' matches the queue, but its header name could not be confirmed as '+s.name+'. Check the exact full name and retry. No close or send attempted.');log('Opened lead ID '+old.id+' differs from requested '+s.id+'. Closing that drawer before searching.');await closeLead(old.scope);}
    const search=pipelineSearch();if(!search)throw new Error('Pipeline search field could not be identified. Find the lead manually and press Prepare again.');
    setInput(search,s.name);search.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',bubbles:true}));await sleep(1350);
    let cards=await waitFor(()=>{const cs=nameCards(s.name);return cs.length?cs:null;},6500);if(!cards)throw new Error('No exact name result found in the current pipeline/filter.');
    const total=cards.length;
    for(let i=0;i<total;i++){
      checkStop();cards=nameCards(s.name);if(cards.length!==total)throw new Error('Search results changed while checking duplicate names.');
      // Opening a lead is read-only; never compose/send until its full name and numeric ID match.
      click(cards[i]);const drawer=await waitFor(()=>leadScope(s)||anyLeadScope(),6500);
      if(!drawer)throw new Error('Search result did not open a recognizable lead drawer.');
      l=leadScope(s);if(l)return l;
      const opened=findLeadDrawer();if(opened?.id===String(s.id))throw new Error('Opened ID '+opened.id+' is correct, but the header name could not be confirmed as '+s.name+'. Check the full name; nothing sent.');
      log('Same-name result '+(i+1)+' of '+total+' has ID '+(opened?.id||'not detected')+'; expected '+s.id+'. Checking the next result.');
      await closeLead(drawer);await sleep(350);
    }
    throw new Error('Exact lead ID was not found among '+total+' same-name result(s). No email opened.');
  }
  async function openEmail(s,l){
    // The paper-plane button lies immediately to the left of the drawer in the recording.
    const scoped=e=>{const r=e.getBoundingClientRect(),b=l.getBoundingClientRect();return V(e)&&(l.contains(e)||Math.abs(r.right-b.left)<100)&&r.width<120&&r.height<100;};
    const a=uniq([...actionTargets(document,/^(?:Email|Send Email|Send an Email|Compose Email)$/i).filter(scoped),...q(document,'[data-icon=paper-plane],i[class*=paper-plane],i[class*=fa-send],svg[class*=paper-plane],[class*=glyphicon-send]').filter(scoped).map(e=>e.closest('button,a,[role=button]')||e)]);
    if(a.length===1){click(a[0]);const c=await waitFor(composer);if(c)return c;}
    throw new Error('Lead verified. Click its paper-plane Email icon manually, then press Prepare again.');
  }
  function templateButtons(c,name){return uniq([...actionTargets(c,/^Select a template$/i),...exact(c,'Select a template').map(e=>e.closest('button,[role=button],a')||e),...q(c,'button,a,[role="button"],[aria-haspopup],select,[title]').filter(e=>V(e)&&(same(txt(e),name)||same(desc(e),name)||/^Day 1\s*-\s*New Lead Em/i.test(txt(e))))]);}
  async function chooseTemplate(c,s){
    if(lastTemplate?.composer===c&&same(lastTemplate.name,s.template))return;
    // If a user already opened the dropdown, select the exact option, never a fuzzy match.
    const openOptions=exact(document,s.template).filter(e=>!!e.closest('[role=listbox],[role=menu],.dropdown-menu,.ant-select-dropdown,.select2-results'));
    if(openOptions.length===1){click(openOptions[0]);lastTemplate={composer:c,name:s.template};await sleep(650);return;}
    const native=q(c,'select').filter(e=>V(e)&&q(e,'option').some(o=>same(o.text,s.template)));
    if(native.length===1){const opt=only(q(native[0],'option').filter(o=>same(o.text,s.template)),'Multiple template options');setInput(native[0],opt.value);lastTemplate={composer:c,name:s.template};await sleep(600);return;}
    let buttons=templateButtons(c,s.template);
    if(buttons.length>1){const clean=buttons.filter(e=>!buttons.some(x=>x!==e&&e.contains(x)));if(clean.length===1)buttons=clean;}
    if(buttons.length!==1)throw new Error('Cannot identify the template dropdown. Select "'+s.template+'" manually, then use Prepare again with the template dropdown open, or use the exact visible template name.');
    const b=buttons[0];click(b);
    await sleep(350);
    let choices=exact(document,s.template).filter(e=>e!==b&&!b.contains(e));
    if(choices.length!==1){const br=b.getBoundingClientRect();const search=q(document,'input:not([type=hidden])').filter(e=>V(e)&&/search/i.test(e.placeholder+' '+e.getAttribute('aria-label')+' '+e.type)&&Math.abs(e.getBoundingClientRect().left-br.left)<400&&Math.abs(e.getBoundingClientRect().top-br.top)<650);if(search.length===1){setInput(search[0],s.template);await sleep(450);choices=exact(document,s.template).filter(e=>e!==b&&!b.contains(e));}}
    if(choices.length!==1)throw new Error('Exact template not found. Search the open template list for "'+s.template+'". Do not select a different template.');
    click(choices[0]);lastTemplate={composer:c,name:s.template};await sleep(650);
  }
  function pdfLabel(value){
    const t=N(value);const m=t.match(/^(.{1,210}?\.pdf)(?:\s*(?:[×✕]|\(?\s*[\d.,]+\s*(?:[KMGT]?B|bytes)\s*\)?))?$/i);
    return m?N(m[1]):'';
  }
  function pdfEntries(root,dedupe=true){
    const entries=[];
    for(const e of q(root,'a,button,span,div,td,[role=button]')){
      if(!V(e)||e.closest('[contenteditable=true]'))continue;
      const d=N(e.getAttribute('download')||'');const label=pdfLabel(d)||pdfLabel(txt(e))||pdfLabel(e.getAttribute('title')||'');
      if(!label||/^uploaded |^file attachment /i.test(label))continue;
      if(q(e,'a,button,span,div,td').some(ch=>V(ch)&&same(pdfLabel(txt(ch)),label)))continue;
      const anchor=e.closest('a[href]')||q(e,'a[href]').find(a=>V(a)&&same(pdfLabel(txt(a)),label));
      let url='';if(anchor){try{const u=new URL(anchor.getAttribute('href'),location.href);if((u.protocol==='https:'||u.protocol==='blob:')&&u.href!==location.href&&u.hash!=='#')url=u.href;}catch{}}
      entries.push({name:label,url,element:e});
    }
    // Same filename exposed by nested label/anchor represents one entry; separate file rows with that name are ambiguous.
    if(!dedupe)return entries;
    const groups=new Map();for(const f of entries){const key=low(f.name);const old=groups.get(key);if(!old)groups.set(key,f);else if(!old.url&&f.url)groups.set(key,f);else if(old.url&&f.url&&old.url!==f.url||!old.url&&!f.url&&old.element!==f.element)groups.set(key,{...old,ambiguous:true});}
    return [...groups.values()];
  }
  function quoteChoice(files,subject,body){
    const text=subject+' '+body, home=/\b(?:homeowners|home insurance|homeowner|dwelling)\b/i.test(text), auto=/\b(?:auto insurance|automobile|car insurance|auto quote)\b/i.test(text);
    const isHome=n=>/\b(?:home|homeowners|homeowner|dwelling)\b/i.test(n),isAuto=n=>/\b(?:auto|automobile|car)\b/i.test(n);
    const candidates=files.filter(f=>/\b(?:quote|quotation|proposal|estimate)\b/i.test(f.name)&&!f.ambiguous);
    const compatible=candidates.filter(f=>!(home&&!auto&&isAuto(f.name))&&!(auto&&!home&&isHome(f.name))&&!(home&&auto&&(isHome(f.name)!==isAuto(f.name))&&!/bundle/i.test(f.name)));
    if(compatible.length===1)return compatible[0];
    if(home!==auto){const filtered=compatible.filter(f=>home?isHome(f.name)&&!isAuto(f.name):isAuto(f.name)&&!isHome(f.name));if(filtered.length===1)return filtered[0];}
    return null;
  }
  async function discoverFiles(l,s){
    // Files and Activities are restricted to the positively verified lead drawer.
    const fileTab=exact(l,'Files');let files=pdfEntries(l);
    if(fileTab.length===1){click(fileTab[0]);await sleep(650);const fresh=leadScope(s);if(!fresh)throw new Error('Lead ID was no longer visible while opening Files.');const loaded=await waitFor(()=>{const f=pdfEntries(fresh);return f.length?f:null;},3500);if(loaded)files=loaded;}
    if(!files.some(f=>/\b(?:quote|quotation|proposal|estimate)\b/i.test(f.name))){
      const live=leadScope(s);if(!live)throw new Error('Lead changed during document lookup.');
      const act=exact(live,'Activities');if(act.length===1){click(act[0]);await sleep(550);const current=leadScope(s);if(current){const loaded=await waitFor(()=>{const f=pdfEntries(current);return f.length?f:null;},3500);if(loaded)files=loaded;}}
    }
    return files.map(({name,url,ambiguous})=>({name,url,ambiguous:!!ambiguous}));
  }
  function attachmentMenu(){
    // Recorded UI: Attach opens a small menu containing the lead's uploaded PDF(s),
    // followed by Browse from Documents and Browse from Computer.
    const docs=exact(document,'Browse from Documents'),pc=exact(document,'Browse from Computer');
    for(const d of docs)for(const a of anc(d,9)){
      const r=a.getBoundingClientRect();if(r.width<=650&&r.height<=650&&pc.some(x=>a.contains(x)))return a;
    }
    return null;
  }
  function visiblePdfNames(c){const menu=attachmentMenu();return pdfEntries(c,false).filter(f=>!(menu&&menu.contains(f.element))&&!f.element.closest('[role=listbox],[role=menu],.dropdown-menu,.ant-select-dropdown,.select2-results,select,[role=option]')).map(f=>f.name);}
  function hasPdf(c,filename){const matches=visiblePdfNames(c);return matches.length===1&&same(matches[0],filename)&&!/uploading|upload in progress|upload failed|upload error/i.test(txt(c));}
  async function fetchLeadFile(entry){
    if(!entry.url)return null;
    const url=new URL(entry.url);if(!['https:','blob:'].includes(url.protocol))return null;
    const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),18000);
    try{
      const r=await fetch(url.href,{credentials:url.origin===location.origin?'same-origin':'omit',referrerPolicy:'no-referrer',signal:ctl.signal});
      if(!r.ok)return null;const len=Number(r.headers.get('content-length'));if(len>40*1024*1024)return null;
      const blob=await r.blob();if(blob.size<5||blob.size>40*1024*1024)return null;
      if(!(await blob.slice(0,1024).text()).includes('%PDF-'))return null;
      return new File([blob],entry.name,{type:'application/pdf'});
    }catch{return null;}finally{clearTimeout(timer);}
  }
  function attachmentMenuOptions(filename){const menu=attachmentMenu();return exact(document,filename).filter(e=>(menu&&menu.contains(e))||!!e.closest('[role=listbox],[role=menu],.dropdown-menu,.ant-select-dropdown,.select2-results,[role=option]'));}
  function attachButton(c){const a=actionTargets(c,/^(?:Attach|Attach File|Attachment|Add Attachment)$/i);if(a.length===1)return a[0];const t=exact(c,'Attach');return t.length===1?(t[0].closest('button,a,[role=button]')||t[0]):null;}
  async function openAttachMenu(c){let menu=attachmentMenu();if(menu)return menu;const b=attachButton(c);if(!b)return null;click(b);return await waitFor(attachmentMenu,3500);}
  function clickFileOption(entry,menu){
    const e=entry.element;if(!e||!V(e)||!menu.contains(e))throw new Error('Existing PDF option is no longer visible.');
    for(const row of anc(e,4)){if(row===menu||!menu.contains(row))break;
      const checks=q(row,'input[type=checkbox],[role=checkbox]').filter(x=>V(x));if(checks.length===1){const x=checks[0];if(x.checked||x.getAttribute('aria-checked')==='true')throw new Error('The file checkbox is already checked but the attachment is not confirmed.');click(x);return;}
    }
    const target=e.closest('label,button,a,[role=menuitem],[role=option]');click(target&&menu.contains(target)?target:e);
  }
  async function attachPdf(c,s){
    if(proof?.selectedFilename&&proof.composer===c&&hasPdf(c,proof.selectedFilename)){s.filename=proof.selectedFilename;return;}
    if(s.filename&&hasPdf(c,s.filename))return;
    const attached=visiblePdfNames(c);if(attached.length){const known=quoteChoice(s.files||[],s.subject,s.body);if(known&&attached.length===1&&same(known.name,attached[0])&&hasPdf(c,known.name)){s.filename=known.name;return;}throw new Error('An unexpected PDF is already attached.');}
    let menu=await openAttachMenu(c);
    const entries=menu?pdfEntries(menu):[];
    // Prefer the directly offered existing files, verified by the lead-specific composer.
    const match=quoteChoice(entries,s.subject,s.body);
    if(match){
      if(s.filename&&!same(s.filename,match.name))throw new Error('The attachment menu PDF differs from the previously identified quote file.');
      s.filename=match.name;if(proof)proof.selectedFilename=s.filename;clickFileOption(match,menu);await sleep(450);
      if(!await waitFor(()=>hasPdf(c,s.filename),11000)){
        // If the menu remains open, close only that dropdown and check the attachment list again.
        if(attachmentMenu()){const b=attachButton(c);if(b)click(b);}
        if(!await waitFor(()=>hasPdf(c,s.filename),3500))throw new Error('Existing quote PDF was selected but the upload/attachment could not be confirmed: '+s.filename+'.');
      }
      return;
    }
    if(entries.length)throw new Error('No unique compatible quote PDF in the Attach menu. Manual review needed.');
    // Fallback: a PDF identified in the same lead's Files/Activities and an ordinary visible download link.
    const fallback=quoteChoice(s.files||[],s.subject,s.body);
    if(!fallback)throw new Error('No unique quote PDF could be identified in the verified lead.');
    s.filename=fallback.name;if(proof)proof.selectedFilename=s.filename;
    const opts=attachmentMenuOptions(s.filename);if(opts.length===1){click(opts[0]);if(await waitFor(()=>hasPdf(c,s.filename),11000))return;}
    if(attachmentMenu()){const b=attachButton(c);if(b)click(b);}
    const file=await fetchLeadFile(fallback);const inputs=()=>q(c,'input[type=file]').filter(e=>!e.disabled);
    let f=inputs();
    if(file&&!f.length){menu=await openAttachMenu(c);f=inputs();}
    if(file&&f.length===1){try{const dt=new DataTransfer();dt.items.add(file);f[0].files=dt.files;f[0].dispatchEvent(new Event('input',{bubbles:true}));f[0].dispatchEvent(new Event('change',{bubbles:true}));}catch{}}
    if(!await waitFor(()=>hasPdf(c,s.filename),11000))throw new Error('Could not attach the existing quote PDF: '+s.filename+'. Nothing sent.');
  }
  function validate(c,s){const m=currentMail(c);if(s.to&&m.to!==s.to)throw new Error('The To recipient does not match the expected email.');const a=checkAmounts(m.subject,m.body,s.expected);if(!a.ok)throw new Error(a.why);return {...m,amounts:a.amounts};}
  function readActivityCards(l){
    if(!l)return [];
    const labels=leaves(l,t=>/^(?:(?:outbound|sent|automated)\s+email|email\s+sent|email|sent email|email message)$/i.test(t));
    const cards=[];
    for(const label of labels){if(exact(l,'Activities').length&&anc(label,3).some(e=>exact(e,'Main').length&&exact(e,'Activities').length))continue;
      for(const a of anc(label,6)){
        if(a===l||txt(a).length>2500)break;
        const t=txt(a);
        if(t.length>25&&(/\bsent\b|\bemail\b/i.test(t))&&(/\bSubject\b|\bTo\s*:|\bAM\b|\bPM\b|\bDec\b|\bJan\b|\bFeb\b|\bMar\b|\bApr\b|\bMay\b|\bJun\b|\bJul\b|\bAug\b|\bSep\b|\bOct\b|\bNov\b/i.test(t))){cards.push(t);if(/\bSubject\s*:|\bTo\s*:/i.test(t)&&emails(t).length)break;}
      }
    }return uniq(cards);
  }
  function leadEmail(l){
    const primary=[];
    for(const label of leaves(l,t=>/^(?:Email|Email Address|Primary Email)\s*\*?:?$/i.test(t))){
      for(const a of anc(label,5)){
        if(a===l||txt(a).length>500)break;
        const addr=emails(txt(a)+' '+q(a,'input').map(e=>e.value).join(' '));if(addr.length===1){primary.push(addr[0]);break;}if(addr.length>1)break;
      }
    }
    const addresses=uniq(primary);return addresses.length===1?addresses[0]:'';
  }
  async function prepareJob(job){
    const s=settingsFor(job);
    if(oldAttempt(s.id))throw new Error('This lead already has a send attempt in this tab.');
    prepared=null;approveI.checked=false;let c=composer();let files=[],before=[];
    if(c){
      if(!proof||proof.id!==s.id||!same(proof.name,s.name))throw new Error('Close the existing email composer; its lead ID has not been verified by this job.');
      files=proof.files||[];before=proof.before||[];s.to=proof.to||'';
    }else{
      let l=await openLead(s);proof={id:s.id,name:s.name,files:[],before:[],to:''};
      if(cardInStage(s)||stageConfirmed(l,s))throw new Error('This lead is already in '+s.stage+'. Review before sending another quote.');
      log('Lead name and ID verified: '+s.name+' · '+s.id+'. Checking lead details…');
      const mainTab=exact(l,'Main');if(mainTab.length===1){click(mainTab[0]);await sleep(350);l=leadScope(s)||l;}
      s.to=leadEmail(l);proof.to=s.to;
      const act=exact(l,'Activities');if(act.length===1){click(act[0]);await sleep(600);}
      const activityLead=leadScope(s);if(!activityLead)throw new Error('Lead ID no longer matches after opening Activities.');
      before=readActivityCards(activityLead);files=pdfEntries(activityLead).map(({name,url,ambiguous})=>({name,url,ambiguous:!!ambiguous}));
      // When the Activities view has no quote file, inspect the verified lead's Files tab.
      if(!files.some(f=>/\b(?:quote|quotation|proposal|estimate)\b/i.test(f.name)))files=await discoverFiles(activityLead,s);
      proof.files=files;proof.before=before;
      const live=leadScope(s);if(!live)throw new Error('Lead ID no longer matches before opening Email.');
      c=await openEmail(s,live);proof.composer=c;
    }
    await chooseTemplate(c,s);c=composer()||c;proof.composer=c;
    const m=validate(c,s);s.subject=m.subject;s.body=m.body;s.files=files;
    log('Premium verified. Selecting the uploaded quote from Attach…');await attachPdf(c,s);checkStop();
    if(!s.filename||!hasPdf(c,s.filename))throw new Error('Quote attachment is not confirmed.');const m2=validate(c,s);
    if(m.subject!==m2.subject||m.body!==m2.body||m.to!==m2.to)throw new Error('Email changed while attaching. Do not send.');
    prepared={s,c,m:m2,before};setJob(job,'prepared');
    preview.textContent=`Lead: ${s.name} · ${s.id}\nTo: ${m2.to}\nTemplate: ${s.template}\nSubject: ${m2.subject}\nPremium: ${m2.amounts.map(x=>'$'+x.toLocaleString('en-US')).join(', ')}\nPDF: ${s.filename}\nStage 3: ${s.stage}`;
    log('Quote is prepared and checked: '+s.name+'.');
  }
  // Detect both transient notifications and the actual composer disappearing.
  // A temporarily disabled Send button is not the same as a closed composer.
  function composerStillOpen(previous){
    if(previous&&V(previous)&&subjectNodes(previous).length&&editorNodes(previous).length)return true;
    return !!composer();
  }
  function sendSignalText(){
    const elements=uniq([...q(document,'[role=alert],[role=status],.toast,.toasts,.toast-message,.alert-danger,.alert-success,.ant-message-notice,.ant-notification-notice,.snackbar,[class*="toast" i],[class*="notification" i]'),...leaves(document,t=>t.length<180&&/\b(?:sent|sending|send|failed|error|went wrong|successfully)\b/i.test(t))]);
    return elements.filter(e=>V(e)&&!e.closest('[contenteditable=true],textarea,input')&&txt(e).length>0&&txt(e).length<250);
  }
  function signalKind(t){
    t=N(t);
    if(/^(?:(?:your |the )?(?:email|message) (?:has been |was )?(?:successfully )?sent(?: successfully)?(?:[.!]|\s+to\s+[^\n]+)?|successfully sent (?:the )?(?:email|message)[.!]?|sent successfully[.!]?)$/i.test(t))return 'success';
    if(/^(?:(?:failed|unable|could not|cannot) to send(?: the)?(?: email| message)?(?:[.!:]|$)|(?:email|message) (?:sending failed|could not be sent|not sent|failed to send)(?:[.!:]|$)|error(?: occurred)? (?:while )?sending|something went wrong[.!]?|an error occurred[.!]?|network error[.!]?|send failed[.!]?)/i.test(t))return 'error';
    return '';
  }
  function watchSendSignals(){
    const baseline=new Map(sendSignalText().map(e=>[e,txt(e)]));let success=false,error='',timer=0,observing=true;
    const scan=()=>{for(const e of sendSignalText()){const t=txt(e);if(baseline.get(e)===t)continue;const k=signalKind(t);if(k==='success')success=true;if(k==='error')error=t;}};
    const observer=new MutationObserver(()=>{if(!observing||timer)return;timer=setTimeout(()=>{timer=0;try{scan();}catch{}},55);});
    observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','aria-hidden']});
    return {scan,success:()=>success,error:()=>error,stop:()=>{observing=false;observer.disconnect();if(timer)clearTimeout(timer);}};
  }
  function newHistoryEvidence(cards,before,mail){
    const sub=low(mail.subject);
    return cards.some(t=>{
      if(before.includes(t)||!low(t).includes(sub)||!/\bsent\b|\boutbound\b/i.test(t))return false;
      const addresses=emails(t);
      // When a recipient is shown, it must match the prepared message. A subject
      // alone in an email body or a note is not considered send evidence.
      return addresses.includes(mail.to);
    });
  }
  function chooseSendEvidence({error,composerOpen,returned,toast,history,test,approved,learned}){
    if(error||composerOpen)return '';
    if(toast)return 'toast';
    if(history)return 'history';
    // We may infer UI acceptance only after a user-verified first test (same
    // close-and-return pattern). This is not an independent delivery receipt.
    if(!test&&approved&&learned&&returned)return 'ui-return';
    return '';
  }
  async function observeSend(s,c,m,before,watch,test){
    let sameSince=0,returned=false,history=false,open=true;
    await waitFor(()=>{
      watch.scan();if(watch.error())return true;
      open=composerStillOpen(c);
      if(open||!leadScope(s)){sameSince=0;returned=false;}
      else{if(!sameSince)sameSince=Date.now();if(Date.now()-sameSince>=1200)returned=true;}
      return !open&&(returned||watch.success());
    },12000);
    // Wait briefly for a delayed success or failure; require stability of the
    // exact same verified lead, not just a disappearance of the email button.
    if(!watch.error()){
      await sleep(500);watch.scan();open=composerStillOpen(c);
      if(open||!leadScope(s))returned=false;
      // A very fast success toast can arrive before the drawer has stabilized.
      // Record the return pattern too so the first test can authorize it later.
      if(!open&&!returned&&leadScope(s)&&!watch.error()){
        let stableSince=Date.now();
        await waitFor(()=>{watch.scan();if(watch.error())return true;
          if(composerStillOpen(c)||!leadScope(s)){stableSince=0;return false;}
          if(!stableSince)stableSince=Date.now();
          returned=Date.now()-stableSince>=1200;return returned;},2400);
      }
      if(!open&&!watch.success()){
        const l=leadScope(s);
        if(l&&!modal()){
          const a=exact(l,'Activities');if(a.length===1){try{click(a[0]);}catch{}}
          await waitFor(()=>{
            watch.scan();if(watch.error()||watch.success())return true;
            const live=leadScope(s);if(!live||composerStillOpen(c))return false;
            history=newHistoryEvidence(readActivityCards(live),before,m);return history;
          },test?6500:2300);
        }
      }
      watch.scan();open=composerStillOpen(c);if(open||!leadScope(s))returned=false;
    }
    const evidence=chooseSendEvidence({error:watch.error(),composerOpen:open,returned,toast:watch.success(),history,test,approved:batchAuthorized&&testI.checked,learned:testReturnVerified});
    return {evidence,returned,error:watch.error(),composerOpen:open};
  }
  async function sendPrepared(test){
    if(!prepared||test&&!approveI.checked)throw new Error('Prepare the quote and approve the test first.');
    if(!test&&(!batchAuthorized||!tested||!testI.checked))throw new Error('Approve the test and remaining queue first.');
    const {s,c,m,before}=prepared;
    if(composer()!==c||!proof||proof.id!==s.id||proof.composer!==c)throw new Error('The verified lead or composer changed.');
    const now=validate(c,s);if(now.subject!==m.subject||now.body!==m.body||now.to!==m.to||!hasPdf(c,s.filename))throw new Error('Email or attachment changed before send.');
    if(oldAttempt(s.id))throw new Error('A send was already attempted for this lead. No repeat send.');
    const button=only(actionTargets(c,/^Send$/i),'Cannot locate one enabled Send button');
    if(modal())throw new Error('An unexpected Automation popup is already open. Inspect it before sending.');
    if(test&&!window.confirm(`Send ONE real test email?\n\n${s.name} (ID ${s.id})\nTo: ${m.to}\nSubject: ${m.subject}\nPDF: ${s.filename}\nThen move to ${s.stage} and enroll in its automation.`))return false;
    mark(s.id,'attempted');attempted={s,m,test,returnObserved:false,evidence:'',sendError:''};pendingStage=false;clickedStage=false;setJob(current,'review','Send attempted; awaiting confirmation.');checkStop();
    const watch=watchSendSignals();let outcome;
    try{click(button);log('Sending '+s.name+' — waiting for AgencyZoom…');outcome=await observeSend(s,c,m,before,watch,test);}
    finally{watch.stop();}
    attempted.returnObserved=outcome.returned;attempted.sendError=outcome.error;attempted.evidence=outcome.evidence;
    if(!outcome.evidence){
      const why=outcome.error?'AgencyZoom reported: '+outcome.error:outcome.composerOpen?'The composer remains open.':'No reliable sent or approved return-to-lead signal.';
      setJob(current,'review','Send attempted; '+why+' Do not resend automatically.');
      throw new Error('Queue paused: '+why+' Check the sent email in Activities, then use Confirm sent & continue stage (exceptions only).');
    }
    const inferred=outcome.evidence==='ui-return';
    mark(s.id,inferred?'ui-accepted':'sent');pendingStage=true;
    setJob(current,'review',inferred?'Send UI accepted (same verified test pattern); stage move pending.':'Email sent; stage move pending.');
    log(inferred?'Send action accepted by AgencyZoom UI. Moving automatically to stage 3…':'Email confirmation detected. Moving to stage 3…');
    await finishStage();
    if(!doneStage)throw new Error('Queue paused: stage/enrollment confirmation is incomplete. Do not resend.');
    finalizeCurrent();return true;
  }
  function modal(){for(const h of exact(document,'Automation'))for(const a of anc(h,12)){if(a.getBoundingClientRect().width<innerWidth*.95&&exact(a,'Enrolled').length&&actionTargets(a,/^Done$/i).length===1)return a;}return null;}
  function toggleState(el){if(el.matches('input[type=checkbox]'))return el.checked;const t=el.getAttribute('aria-checked');if(t==='true'||t==='false')return t==='true';return null;}
  function enrollControl(m){const h=only(exact(m,'Enrolled'),'Cannot locate the Enrolled label');const hr=h.getBoundingClientRect();
    const possible=q(m,'input[type=checkbox],[role=switch],[role=checkbox],button,[class*="switch" i],[class*="toggle" i]').filter(e=>{const r=e.getBoundingClientRect();return V(e)&&e!==h&&Math.abs(r.top+r.height/2-(hr.top+hr.height/2))<38&&r.left>=hr.right-15&&r.left-hr.right<140&&r.width<150&&r.height<75;});
    const semantic=possible.filter(e=>e.matches('input[type=checkbox],[role=switch],[role=checkbox]'));const target=semantic.length?semantic:possible.filter(e=>!possible.some(x=>x!==e&&x.contains(e)));return only(target,'Cannot identify the top Enrolled toggle');}
  async function handleModal(m){
    const notEnrolled=()=>/Automation Not Enrolled\.?/i.test(txt(m));
    let toggle=null;try{toggle=enrollControl(m);}catch{}
    if(notEnrolled()||toggleState(toggle||document.createElement('div'))===false){if(!toggle)throw new Error('Automation is off. Enable the top Enrolled switch manually, then click Finish stage / enrollment.');click(toggle);log('Enabling stage automation…');if(!await waitFor(()=>V(m)&&!notEnrolled()&&(toggleState(toggle)!==false)&&(/Automated (?:Text|Email|Message)/i.test(txt(m))||toggleState(toggle)===true),8000))throw new Error('Enrollment could not be verified. Inspect the top Enrolled switch.');}
    else if(toggleState(toggle||document.createElement('div'))!==true&&!/Automated (?:Text|Email|Message)/i.test(txt(m)))throw new Error('Cannot determine enrollment state. Inspect the popup before continuing.');
    checkStop();click(only(actionTargets(m,/^Done$/i),'Cannot identify Done'));if(!await waitFor(()=>!modal(),6500))throw new Error('Done did not close the automation popup. Inspect it before continuing.');
    log('Automation popup closed after enrollment.');
  }
  function stageInLead(l,s){const a=exact(l,s.stage);const titled=q(l,'[title],[aria-label],[data-original-title]').filter(e=>V(e)&&same(desc(e),s.stage));return uniq([...a,...titled]).filter(e=>{const r=e.getBoundingClientRect();return r.height<90&&r.width<250;});}
  function stageConfirmed(l,s){if(!l)return false;const nodes=stageInLead(l,s);return nodes.some(e=>anc(e,3).some(a=>a.getAttribute('aria-current')==='step'||a.getAttribute('aria-current')==='true'||a.getAttribute('aria-selected')==='true'||/\b(?:current|active|selected)\b/i.test(String(a.className))&&/\b3\b/.test(txt(a))));}
  function cardInStage(s){const stageTitles=exact(document,s.stage).filter(e=>e.getBoundingClientRect().left<innerWidth*.72);const cards=exact(document,s.name).filter(e=>anc(e,6).some(x=>/Entered on\s*:/i.test(txt(x))&&txt(x).length<650));if(cards.length!==1||!leadScope(s))return false;return stageTitles.some(t=>anc(t,5).some(a=>a.contains(cards[0])&&a.getBoundingClientRect().width<innerWidth*.45&&/Stage Entry Date/i.test(txt(a))));}
  async function finishStage(){
    if(!attempted||!pendingStage||doneStage)throw new Error('No confirmed sent quote is waiting for stage change.');const s=attempted.s;
    let m=modal();if(m){if(!clickedStage){const live=leadScope(s);if(live&&(cardInStage(s)||stageConfirmed(live,s)))clickedStage=true;else if(attempted.test||attempted.manualStageApproval){if(!window.confirm('Confirm this Automation popup belongs to '+s.name+' (ID '+s.id+') and stage 3: '+s.stage+'. Enable enrollment and click Done?'))throw new Error('Stage popup not approved.');clickedStage=true;}else throw new Error('An unexpected Automation popup appeared before the stage action could be verified. Inspect it and use Finish stage / enrollment if it is correct.');}await handleModal(m);}
    else if(!clickedStage){
      if(composer())throw new Error('Close the email composer after verifying it was sent.');
      let l=leadScope(s);if(!l)l=await openLead(s);if(!l)throw new Error('Re-open the same verified lead.');
      if(cardInStage(s)||stageConfirmed(l,s)){doneStage=true;pendingStage=false;mark(s.id,attempted.evidence==='ui-return'?'completed-ui-accepted':'completed');log('The verified lead is already in '+s.stage+'. No duplicate move performed.');return;}
      const mainTab=exact(l,'Main');if(mainTab.length===1){click(mainTab[0]);await sleep(450);l=leadScope(s)||l;}
      checkStop();
      const hits=stageInLead(l,s);const dots=exact(l,'3').filter(dot=>anc(dot,5).some(a=>a!==l&&a.getBoundingClientRect().width<300&&hits.some(h=>a.contains(h))));
      const combined=leaves(l,t=>same(t,'3 '+s.stage)||same(t,'3'+s.stage));
      const target=dots.length===1?dots[0]:combined.length===1?combined[0]:null;if(!target)throw new Error('Cannot positively identify stage 3 ('+s.stage+'). Move the verified lead to that stage manually, then use Finish stage / enrollment.');
      click(target);clickedStage=true;log('Stage 3 clicked. Waiting for Automation popup…');m=await waitFor(modal,7500);if(m)await handleModal(m);
    }
    const ok=await waitFor(()=>cardInStage(s)||stageConfirmed(leadScope(s),s),5500);
    if(!ok){log('Stage action was attempted, but the new stage could not be confirmed automatically. Inspect the lead in '+s.stage+' and the enrollment popup. Do not resend.','error');return;}
    doneStage=true;pendingStage=false;mark(s.id,attempted.evidence==='ui-return'?'completed-ui-accepted':'completed');log('Completed: '+(attempted.evidence==='ui-return'?'send UI accepted':'send confirmed')+' and moved to '+s.stage+'.'+(m?' Automation popup handled.':' No Automation popup detected.'));
  }
  function finalizeCurrent(){if(!current||!doneStage)return;const inferred=attempted?.evidence==='ui-return';setJob(current,'completed',inferred?'Send UI accepted using verified test pattern; stage 3 confirmed. Check sent history if needed.':'Send confirmed, stage 3 confirmed.');if(attempted?.test){tested=true;testReturnVerified=!!attempted.returnObserved&&!attempted.sendError;testI.checked=false;batchAuthorized=false;log('Test completed. Check the sent email, stage and enrollment, then approve the remaining queue.'+(testReturnVerified?' Same-lead return pattern recorded.':' Only direct send confirmations will be used.'));}else log('Completed '+current.name+' · '+current.id+' ('+(inferred?'UI accepted':'send confirmed')+').');}
  async function closeUnsentComposer(){
    const c=composer();if(!c)return;
    if(!proof||proof.id!==current?.id||proof.composer!==c)throw new Error('Close the open unsent composer manually. It is not safely identified as this job.');
    const b=closeButton(c);if(!b)throw new Error('Close this unsent email manually, then continue.');
    click(b);if(!await waitFor(()=>!composer(),5000))throw new Error('Unsent composer did not close. Close it manually before continuing.');
  }
  async function releaseCurrent(){if(composer())await closeUnsentComposer();const l=anyLeadScope();if(l)await closeLead(l);clearCurrent();}
  async function prepareTest(){
    if(tested)throw new Error('Test is already completed.');
    if(!current){current=nextJob();if(!current)throw new Error('No pending leads.');}
    setJob(current,'pending');try{await prepareJob(current);}catch(e){setJob(current,'review',e.message);throw e;}log('Review this prepared test email and approve it before clicking Send 1 test email.');
  }
  async function runRemaining(){
    if(!tested||!testI.checked)throw new Error('Complete and approve the test first.');
    const n=queue.filter(j=>j.state==='pending').length;if(!n)throw new Error('No pending leads.');
    if(!batchAuthorized){if(!window.confirm('Approve this batch of '+n+' real quote emails and move them to stage 3 with enrollment? '+(testReturnVerified?'If no sent notification is shown, the script will use the same error-free return to the verified lead as your successfully checked first test. ':'Only direct send confirmations will be used. ')+'Missing premiums or ambiguous PDFs are skipped. Actual send errors or different UI behavior pause the queue.'))return;batchAuthorized=true;}
    if(current){if(attempted&&!doneStage)throw new Error('Resolve the current send/stage before continuing.');if(!attempted&&current.state==='review'){setJob(current,'skipped',current.reason||'Skipped after review.');}await releaseCurrent();}
    while((current=nextJob())){
      if(stopRequested){current=null;log('Paused. Click Send remaining automatically to resume.');return;}
      try{await prepareJob(current);}
      catch(e){setJob(current,'skipped',e.message);log('Skipped '+current.name+': '+e.message,'error');try{await releaseCurrent();}catch(closeError){throw new Error('Queue paused. '+closeError.message);}if(stopRequested){log('Paused. Click Send remaining automatically to resume.');return;}await sleep(1000);continue;}
      try{if(!await sendPrepared(false))throw new Error('Send was not started.');}
      catch(e){if(!attempted){setJob(current,'review',e.message);}throw e;}
      await releaseCurrent();
      if(stopRequested){log('Paused after current lead. Click Send remaining automatically to resume.');return;}
      await sleep(1000);
    }
    log('Queue finished. Review the completed and skipped leads in Queue and results.');
  }
  clearB.onclick=()=>run(async()=>{if(!confirm('Clear the displayed queue and results? Previously attempted sends remain protected in this tab.'))return;if(composer()||modal())throw new Error('Close the open composer or Automation popup first.');clearCurrent();queue=[];batchConfig=null;tested=false;batchAuthorized=false;testReturnVerified=false;testI.checked=false;preview.textContent='No quote prepared.';log('Queue cleared. Edit the template and paste another list.');});
  diagnoseB.onclick=()=>run(async()=>{const r=findLeadDrawer();if(!r)throw new Error('No recognizable lead drawer is open. Open a lead first.');const j=current||nextJob();log('Detected opened lead ID: '+r.id+(j?'; queued ID: '+j.id+'; header name '+(nameInHeader(r,j.name)?'matches':'does not match')+'.':'.')+'; close control '+(closeButton(r.scope)?'detected':'not detected')+'.');});
  loadB.onclick=()=>run(loadQueue);prepareB.onclick=()=>run(prepareTest);sendB.onclick=()=>run(()=>sendPrepared(true));batchB.onclick=()=>run(runRemaining);
  stopB.onclick=()=>{stopRequested=true;log('Stop requested. Will pause after this lead finishes or stops safely.');};
  skipB.onclick=()=>run(async()=>{if(!current||attempted)throw new Error('An attempted send cannot be skipped blindly.');setJob(current,'skipped',current.reason||'Skipped by operator.');await releaseCurrent();log('Current unsent lead skipped.');});
  recoverB.onclick=()=>run(async()=>{if(!attempted||!window.confirm('Have you verified that this exact email was sent to this lead? Continue its stage move without resending?'))return;const isTest=attempted.test;attempted.evidence='manual';attempted.manualStageApproval=true;mark(attempted.s.id,'sent');pendingStage=true;await finishStage();if(doneStage){finalizeCurrent();if(!isTest&&batchAuthorized&&testI.checked&&nextJob()&&!stopRequested)await runRemaining();}});
  enrollB.onclick=()=>run(async()=>{if(attempted)attempted.manualStageApproval=true;const isTest=attempted?.test;await finishStage();if(doneStage){finalizeCurrent();if(!isTest&&batchAuthorized&&testI.checked&&nextJob()&&!stopRequested)await runRemaining();}});
  copyB.onclick=async()=>{const t=['Lead name\tLead ID\tResult\tReason',...queue.map(j=>[j.name,j.id,j.state,N(j.reason)].join('\t'))].join('\n');try{await navigator.clipboard.writeText(t);log('Queue results copied.');}catch{queueDetails.open=true;log('Clipboard blocked. Select and copy the Queue and results text.','error');}};
  refresh();
})();
