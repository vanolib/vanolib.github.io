/* The three layouts: A Paper, B Nocturne, C Studio */
let OV={total:0,to_read:0,in_progress:0,settings:{pinned:[],reader_theme:{}}};
const PAL=['#7c85f0','#35d08f','#e0b354','#ff6a68','#9b8cf2','#4fb8d6','#ec6fae','#8fa876','#d97757','#6a9bcc'];
const FIX={'math.SG':0,'math.AG':1,'math.DG':2,'math-ph':3,'math.QA':4,'math.RT':5};
const catColor=c=>{if(c in FIX)return PAL[FIX[c]];let h=0;for(const ch of c||'')h=(h*31+ch.charCodeAt(0))>>>0;return PAL[h%PAL.length]};
const short=a=>a.names.length>2||a.more>0?a.names[0]+' et al.':a.names.join(', ');
/* formulas in titles and abstracts: KaTeX when it is loaded, plain text otherwise */
const TEX=s=>String(s??'').split(/(\$\$[^$]+\$\$|\$[^$]+\$)/).map((p,i)=>{if(i%2&&window.katex){const d=p.startsWith('$$');try{return katex.renderToString(p.slice(d?2:1,d?-2:-1),{displayMode:d,throwOnError:true,strict:false})}catch(e){}}return ESC(p.replace(/---/g,'—').replace(/--/g,'–'))}).join('');
const fmtN=n=>(n||0).toLocaleString('en-US').replace(/,/g,' ');
const fmtDate=s=>{if(!s)return'—';const d=new Date(s.length===10?s+'T12:00:00':s+'-15T12:00:00');if(s.length===7)return d.toLocaleDateString('en-GB',{month:'long',year:'numeric'});return isNaN(d)?s.slice(0,10):d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})};
function bucket(s){if(!s)return'Earlier';const d=new Date(s.length===10?s+'T12:00:00':s+'-15T12:00:00');if(s.length===7)return d.toLocaleDateString('en-GB',{month:'long',year:'numeric'});if(isNaN(d))return'Earlier';const t=new Date();t.setHours(0,0,0,0);const x=new Date(d);x.setHours(0,0,0,0);const n=Math.round((t-x)/864e5);
  if(n<=0)return'Today';if(n===1)return'Yesterday';if(n<7)return'This week';if(n<31)return'This month';return d.toLocaleDateString('en-GB',{month:'long',year:'numeric'})}
const docFor=a=>({key:a.uid,title:a.title,url:'https://arxiv.org/pdf/'+a.uid,alt:['https://export.arxiv.org/pdf/'+a.uid],native:'https://arxiv.org/pdf/'+a.uid});
const HOOKS={loadDoc:k=>api('get_reader',{uid:k}),persist:(k,s)=>api('save_state',{uid:k,...s}),saveHL:(k,l)=>api('save_highlights',{uid:k,highlights:l}),
  openUrl:u=>api('open_url',{url:u}),fullscreen:()=>api('fullscreen').then(r=>{if(!r.ok)try{document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()}catch(e){}})};
const rTheme=c=>(OV.settings.reader_theme||{})[c];
const saveTheme=(c,t)=>{OV.settings.reader_theme={...(OV.settings.reader_theme||{}),[c]:t};api('settings',{reader_theme:OV.settings.reader_theme})};
async function copyText(t){try{await navigator.clipboard.writeText(t)}catch(e){const x=document.createElement('textarea');x.value=t;document.body.appendChild(x);x.select();document.execCommand('copy');x.remove()}}
const syncLabel=()=>{if(!OV.generated)return'';const d=new Date(OV.generated).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});return(OV.progress<1?`arXiv history loading: ${Math.round(100*OV.progress)}% · `:'')+'Updated '+d};
const LISTENERS=[];const onOV=f=>LISTENERS.push(f);
async function refreshOV(){const o=await api('overview');if(!o.error){OV=o;LISTENERS.forEach(f=>f())}return o}
/* Infinite list helper */
function Pager(el,load,render,limit=40){let off=0,done=false,busy=false,gen=0;const P={all:[],total:null};
  const more=async()=>{if(busy||done)return;busy=true;const g=gen;const r=await load(off,limit);if(g!==gen)return;busy=false;if(r.error){done=true;el.innerHTML=`<div class="loadmore">Could not load the library (${ESC(r.error)}). Reload the page.</div>`;return}
    const items=r.items||[];if(off===0){P.total=r.total;el.innerHTML='';P.onTotal&&P.onTotal(r.total)}
    $('.loadmore',el)?.remove();el.insertAdjacentHTML('beforeend',render(items,P.all));P.all.push(...items);off+=items.length;done=items.length<limit;
    if(!done)el.insertAdjacentHTML('beforeend','<div class="loadmore">Loading…</div>');else if(!P.all.length)el.innerHTML=`<div class="loadmore">${P.emptyMsg||'Nothing here yet.'}</div>`;
    P.after&&P.after();if(!done&&el.scrollHeight<=el.clientHeight+100)more()};
  el.addEventListener('scroll',()=>{if(el.scrollTop+el.clientHeight>el.scrollHeight-700)more()},{passive:true});
  P.reset=()=>{gen++;off=0;done=false;busy=false;P.all=[];el.scrollTop=0;el.innerHTML='<div class="loadmore">Loading…</div>';more()};
  return P}

/* year filter */
const yearOpts=cur=>'<option value="">All years</option>'+(OV.years||[]).map(([y,c])=>`<option value="${y}" ${y===cur?'selected':''}>${y} · ${fmtN(c)}</option>`).join('');
/* category filter */
const catOpts=cur=>'<option value="">All of arXiv</option>'+(META?META.groups:[]).map(([g,gn,gc,ar])=>`<optgroup label="${ESC(gn)}"><option value="g-${g}" ${cur==='g-'+g?'selected':''}>All ${ESC(gn)} · ${fmtN(gc)}</option>`+ar.map(([a,an,ac,cs])=>(cs.length>1&&ar.length>1?`<option value="a-${a}" ${cur==='a-'+a?'selected':''}>${ESC(a)} · ${ESC(an)}, all</option>`:'')+cs.map(([c,cn,cc])=>`<option value="${c}" ${cur===c?'selected':''}>${c} · ${ESC(cn)}</option>`).join('')).join('')+'</optgroup>').join('');
const catChip=c=>`<span title="${ESC(catName(c))}">${ESC(c)}</span>`;
/* "Your fields" window */
function pickFields(){const pin=new Set(OV.settings.pinned||[]),box=document.createElement('div');box.className='modal';
  box.innerHTML=`<div class="mbox" role="dialog" aria-label="Your fields"><div class="mh"><b>Your fields</b><button data-x aria-label="Close">✕</button></div><input class="mq" placeholder="Find a field: topology, optics, cs.LG…" aria-label="Find a field"><div class="ml"></div><div class="mf"><button data-exp>Export my data</button><label>Import<input type="file" accept="application/json,.json" hidden></label><span class="mm">Your fields, reading list, highlights and notes stay in this browser.</span><button class="ok" data-ok>Done</button></div></div>`;
  const draw=()=>{const q=$('.mq',box).value.trim().toLowerCase();$('.ml',box).innerHTML=META.groups.map(([g,gn,,ar])=>{const L=ar.flatMap(a=>a[3]).filter(([c,cn])=>!q||c.toLowerCase().includes(q)||cn.toLowerCase().includes(q)||gn.toLowerCase().includes(q));
    return L.length?`<div class="mg">${ESC(gn)}</div>`+L.map(([c,cn,cc])=>`<label class="mi"><input type="checkbox" value="${c}" ${pin.has(c)?'checked':''}><span class="dot" style="background:${catColor(c)}"></span><b>${c}</b><span>${ESC(cn)}</span><small>${fmtN(cc)}</small></label>`).join(''):''}).join('')||'<div class="loadmore">No field matches.</div>'};
  const close=()=>{box.remove();document.removeEventListener('keydown',esc,true)},esc=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};
  $('.ml',box).onchange=e=>{const c=e.target.value;e.target.checked?pin.add(c):pin.delete(c);OV.settings.pinned=[...pin];api('settings',{pinned:[...pin]});LISTENERS.forEach(f=>f('pins'))};
  $('.mq',box).oninput=draw;box.onclick=e=>{if(e.target===box||e.target.closest('[data-x],[data-ok]'))close()};document.addEventListener('keydown',esc,true);
  $('[data-exp]',box).onclick=async()=>{const d=await api('export_data'),u=URL.createObjectURL(new Blob([JSON.stringify(d,null,1)],{type:'application/json'})),l=document.createElement('a');l.href=u;l.download='vanolib-backup-'+d.exported.slice(0,10)+'.json';l.click();setTimeout(()=>URL.revokeObjectURL(u),2000)};
  $('input[type=file]',box).onchange=async e=>{const f=e.target.files[0];if(!f)return;let r;try{r=await api('import_data',JSON.parse(await f.text()))}catch(x){r={error:'This file is not a VanoLib backup.'}}$('.mm',box).textContent=r.error||'Backup imported.';if(!r.error){await refreshOV();(OV.settings.pinned||[]).forEach(c=>pin.add(c));draw();LISTENERS.forEach(g=>g('pins'))}};
  document.body.appendChild(box);draw();$('.mq',box).focus()}
/* concept switching */
let CUR=null;const ENTER={};
function show(c){CUR=c;$$('#switch button').forEach(x=>x.classList.toggle('on',x.dataset.c===c));$$('.concept').forEach(s=>s.classList.toggle('on',s.id===c));ENTER[c]&&ENTER[c]();api('settings',{concept:c})}
$$('#switch button').forEach(b=>b.onclick=()=>show(b.dataset.c));
function debounce(f,ms){let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>f(...a),ms)}}

/* ════ A · Paper ════ */
(()=>{let f='all',cat='',sort='new',sel=null,started=false;
  const R=new Reader($('#A-rh'),{...HOOKS,back:'← Library',autohide:true,theme:'day',onBack:close,onTheme:t=>saveTheme('A',t)});
  let year='';
  const groupsOpen=new Set();
  const P=Pager($('#A-items'),(o,l)=>api('articles',{filter:f,cat,q:$('#A-q').value,sort,year,offset:o,limit:l}),items=>items.map(item).join(''));
  P.onTotal=t=>$('#A-count').textContent=fmtN(t)+' paper'+(t===1?'':'s');
  P.after=()=>{if(!sel&&P.all[0])select(P.all[0].uid)};
  function item(a){return `<div class="it ${a.uid===sel?'on':''}" data-u="${ESC(a.uid)}">${a.to_read?'<span class="star">★</span>':''}<div class="t">${TEX(a.title)}</div><div class="m"><span class="dot" style="background:${catColor(a.category)}"></span>${ESC(short(a))} · ${a.year} · ${ESC(a.category)}</div>${a.progress?`<div class="prog"><i style="width:${a.progress}%"></i></div>`:''}</div>`}
  $('#A-items').addEventListener('click',e=>{const it=e.target.closest('.it');if(it){select(it.dataset.u);$('#A').classList.add('showd')}});
  $('#A-items').addEventListener('dblclick',e=>{const it=e.target.closest('.it');if(it){select(it.dataset.u);open()}});
  const cur=()=>P.all.find(a=>a.uid===sel);
  function select(u){sel=u;$$('#A-items .it').forEach(e=>e.classList.toggle('on',e.dataset.u===u));detail()}
  function redrawItem(a){const e=$(`#A-items .it[data-u="${CSS.escape(a.uid)}"]`);if(e)e.outerHTML=item(a)}
  function detail(){const a=cur();if(!a){$('#A-detail').innerHTML='<div class="empty">Select a paper</div>';return}
    const res=a.progress&&a.progress<97;
    $('#A-detail').innerHTML=`<div class="inner"><button class="mback" id="A-mback">← Back to the list</button><div class="pills">${a.cats.map(c=>`<button class="pill" data-c="${ESC(c)}" title="Show all papers in ${ESC(catName(c))}"><span class="dot" style="background:${catColor(c)}"></span>${ESC(c)} · ${ESC(catName(c))}</button>`).join('')}</div>
    <h1>${TEX(a.title)}</h1><div class="who">${ESC(a.authors)} — ${fmtDate(a.published)}</div>
    <div class="actions"><button class="btn pri" id="A-open">${res?`Resume · p. ${a.page||1}`:'Read paper'}</button><button class="btn" id="A-star">${a.to_read?'★ In To Read':'☆ To Read'}</button><button class="btn" id="A-web">↗ arXiv</button><button class="btn" id="A-bib">⧉ BibTeX</button></div>
    <div class="lbl">Abstract</div><div class="ab">${TEX(a.abstract)}</div>
    <div class="lbl">Details</div><div class="grid"><div><small>arXiv id</small>${ESC(a.ext_id||'—')}</div><div><small>Progress</small>${a.progress||0}%${a.pages?` · ${a.pages} p.`:''}</div><div><small>Published</small>${fmtDate(a.published)}</div></div></div>`;
    if(!a.abstract){const ab=$('#A-detail .ab');ab.textContent='Loading the abstract…';api('abstract',{uid:a.uid}).then(r=>{a.abstract=r.abstract||'';if(cur()===a)ab.innerHTML=a.abstract?TEX(a.abstract):'The abstract is not stored here. Use the arXiv button to read it.'})}
    $('#A-open').onclick=open;$('#A-mback').onclick=()=>$('#A').classList.remove('showd');$$('#A-detail .pill').forEach(b=>b.onclick=()=>pickCat(b.dataset.c));$('#A-web').onclick=()=>api('open_url',{url:a.link});
    $('#A-bib').onclick=async()=>{const r=await api('bibtex',{uid:a.uid});await copyText(r.bibtex);$('#A-bib').textContent='✓ Copied'};
    $('#A-star').onclick=async()=>{const r=await api('toggle_read',{uid:a.uid});a.to_read=r.to_read;redrawItem(a);detail();refreshOV()}}
  function open(){const a=cur();if(!a)return;document.body.classList.add('reading-A');$('#A-reader').classList.add('on');R.open(docFor(a))}
  async function close(){R.saveState();document.body.classList.remove('reading-A');$('#A-reader').classList.remove('on');const a=cur();
    if(a){const n=await api('article',{uid:a.uid});if(n&&!n.error){Object.assign(a,n);redrawItem(a);detail()}}refreshOV()}
  function chips(){$('#A-chips').innerHTML=[['new','Newest'],['old','Oldest'],['az','A–Z']].map(([k,l])=>`<button class="chip ${k===sort?'on':''}" data-s="${k}">${l}</button>`).join('');
    $$('#A-chips .chip').forEach(b=>b.onclick=()=>{sort=b.dataset.s;chips();P.reset()})}
  const row=(c,name,n,cls='')=>`<div class="nav ${cls} ${cat===c?'on':''}" data-c="${c}" title="${ESC(catName(c))}">${name}<span class="n">${fmtN(n)}</span></div>`;
  function side(){$('#A-nall').textContent=fmtN(OV.total);$('#A-nread').textContent=OV.to_read;$('#A-ncont').textContent=OV.in_progress;
    $('#A-cats').innerHTML=(OV.settings.pinned||[]).filter(c=>CATS[c]).map(c=>row(c,`<span class="dot" style="background:${catColor(c)}"></span>${c}`,CATS[c].count)).join('');
    $('#A-tree').innerHTML=(META?META.groups:[]).map(([g,gn,gc,ar])=>{const o=groupsOpen.has(g);return `<div class="nav grp ${cat==='g-'+g?'on':''}" data-c="g-${g}"><button class="chev" data-g="${g}" aria-expanded="${o}" aria-label="${o?'Close':'Open'} ${ESC(gn)}">${o?'▾':'▸'}</button><span class="gn">${ESC(gn)}</span><span class="n">${fmtN(gc)}</span></div>`+
      (o?ar.map(([a,an,ac,cs])=>(ar.length>1&&cs.length>1?row('a-'+a,`<b>${ESC(an)}</b>`,ac,'sub arch'):'')+cs.map(([c,cn,cc])=>row(c,`<span class="cn">${ESC(cn)}</span>`,cc,'sub')).join('')).join(''):'')}).join('');
    $('#A-year').innerHTML=yearOpts(year);$('#A-sync').textContent=syncLabel()}
  function pickCat(c){cat=cat===c?'':c;f='all';if(cat&&CATS[cat])groupsOpen.add(CATS[cat].group);after(cat?catName(cat):'Library')}
  function after(t){$('#A-title').textContent=t;$('#A').classList.remove('showd','showm');side();$$('#A aside .nav[data-f]').forEach(x=>x.classList.toggle('on',x.dataset.f===f&&!cat));sel=null;P.reset()}
  $('#A-more').onclick=pickFields;
  $('#A-menu').onclick=e=>{e.stopPropagation();$('#A').classList.toggle('showm')};
  $('#A .list').addEventListener('click',()=>$('#A').classList.remove('showm'));
  $('#A aside').addEventListener('click',e=>{const g=e.target.closest('[data-g]');if(g){const k=g.dataset.g;groupsOpen.has(k)?groupsOpen.delete(k):groupsOpen.add(k);side();return}
    const n=e.target.closest('.nav');if(!n)return;if(n.dataset.c)pickCat(n.dataset.c);else if(n.dataset.f){f=n.dataset.f;cat='';after(n.dataset.l)}});
  $('#A-q').oninput=debounce(()=>{sel=null;P.reset()},120);
  $('#A-year').onchange=e=>{year=e.target.value;sel=null;P.reset()};
  const applyDark=d=>{$('#A').classList.toggle('dark',d);$('#A-tgl').textContent=d?'☀':'☾'};
  $('#A-tgl').onclick=()=>{const d=!$('#A').classList.contains('dark');applyDark(d);api('settings',{dark_a:d})};
  document.addEventListener('keydown',e=>{if(CUR!=='A')return;const rd=$('#A-reader').classList.contains('on');
    if(e.key==='Escape'&&rd)close();
    if(!rd&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){
      if(e.key==='/'){e.preventDefault();$('#A-q').focus()}}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!rd){e.preventDefault();$('#A-q').focus();$('#A-q').select()}
    if(!rd&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){
      if(e.key==='Enter'&&sel)open();
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const i=P.all.findIndex(a=>a.uid===sel),n=P.all[i+(e.key==='ArrowDown'?1:-1)];if(n){select(n.uid);$(`#A-items .it.on`)?.scrollIntoView({block:'nearest'})}}}});
  onOV(side);
  ENTER.A=()=>{if(!started){started=true;applyDark(!!OV.settings.dark_a);R.setTheme(rTheme('A')||'day',true);chips();P.reset()}};
})();

/* ════ B · Nocturne ════ */
(()=>{let f='all',q='',byear='',bcat='',tabs=[],act=null,pi=0,started=false;const DOCS={},ARTS={};
  const R=new Reader($('#B-rh'),{...HOOKS,theme:'night',onTheme:t=>saveTheme('B',t),onFile:doc=>{DOCS[doc.key]=doc;openTab(doc.key)}});
  let lastG='';
  const P=Pager($('#B-items'),(o,l)=>api('articles',{filter:f,q,cat:bcat,year:byear,offset:o,limit:l}),(items,all)=>{if(!all.length)lastG='';let h='';items.forEach(a=>{ARTS[a.uid]=a;const g=f==='all'&&!q&&!byear?bucket(a.published):'';if(g&&g!==lastG){lastG=g;h+=`<div class="grp">${g}</div>`}
    h+=`<div class="it ${a.uid===act?'on':''}" data-u="${ESC(a.uid)}"><span class="src" style="background:${catColor(a.category)};box-shadow:0 0 8px ${catColor(a.category)}"></span><div style="min-width:0"><div class="t">${TEX(a.title)}</div><div class="m">${ESC(short(a))}<span class="cat">${ESC(a.category)}</span>${a.to_read?'<span style="color:var(--ac)">★</span>':''}</div>${a.progress?`<div class="pb"><i style="width:${a.progress}%"></i></div>`:''}</div></div>`});return h});
  $('#B-items').addEventListener('click',e=>{const it=e.target.closest('.it');if(it)open(ARTS[it.dataset.u])});
  function open(a){if(!a)return;ARTS[a.uid]=a;DOCS[a.uid]=DOCS[a.uid]||docFor(a);openTab(a.uid)}
  function openTab(k){if(!tabs.includes(k))tabs.push(k);act=k;$$('#B-items .it').forEach(e=>e.classList.toggle('on',e.dataset.u===k));tabsUI();R.open(DOCS[k])}
  function tabsUI(){$('#B-tabs').innerHTML=tabs.map(k=>{const d=DOCS[k],a=ARTS[k];return `<div class="tab ${k===act?'on':''}" data-k="${ESC(k)}"><span style="width:6px;height:6px;border-radius:50%;background:${a?catColor(a.category):'#888'};flex:none"></span><span>${ESC(d.title)}</span><b class="x" data-x="${ESC(k)}">×</b></div>`}).join('');
    $$('#B-tabs .tab').forEach(t=>t.onclick=e=>{const x=e.target.dataset.x;if(x){tabs=tabs.filter(i=>i!==x);if(act===x){act=tabs[tabs.length-1]||null;if(act)R.open(DOCS[act]);else R.clear()}}else{act=t.dataset.k;R.open(DOCS[act])}
      $$('#B-items .it').forEach(e=>e.classList.toggle('on',e.dataset.u===act));tabsUI()})}
  function setF(v){f=v;$$('#B-seg button').forEach(x=>x.classList.toggle('on',x.dataset.f===f));$$('#B .rail [data-f]').forEach(x=>x.classList.toggle('on',x.dataset.f===f));P.reset()}
  $$('#B-seg button').forEach(b=>b.onclick=()=>setF(b.dataset.f));$$('#B .rail [data-f]').forEach(b=>b.onclick=()=>setF(b.dataset.f));
  function setQ(v){q=v;const c=$('#B-qchip');c.style.display=q?'flex':'none';c.innerHTML=q?`Results for <b>“${ESC(q)}”</b><button title="Clear">✕</button>`:'';if(q)$('button',c).onclick=()=>setQ('');P.reset()}
  const ACTS=[['★','Show To Read','Library',()=>setF('read')],['◐','Show In Progress','Library',()=>setF('cont')],['⌕','Find in current paper','Reader',()=>R.openSearch()],['⇪','Open a PDF from disk','Reader',()=>R.act('open')],['☀','Reader theme: day','View',()=>R.setTheme('day')],['☾','Reader theme: night','View',()=>R.setTheme('night')],['◈','Choose your fields','Library',pickFields],['A','Switch to Paper layout','Layout',()=>show('A')],['C','Switch to Studio layout','Layout',()=>show('C')]];
  let pal_items=[];const palSearch=debounce(async v=>{const r=v.trim()?await api('articles',{q:v,limit:8}):{items:[]};if($('#B-pq').value!==v)return;pal_items=r.items||[];drawPal()},180);
  function drawPal(){const v=$('#B-pq').value,ql=v.toLowerCase(),A=ACTS.filter(x=>x[1].toLowerCase().includes(ql));let h='';
    if(v.trim())h+=`<div class="g">Library</div><div class="r" data-all="1"><span>⌕</span>Show all results for “${ESC(v)}”<small>list</small></div>`;
    if(pal_items.length)h+='<div class="g">Papers</div>'+pal_items.map((a,i)=>`<div class="r" data-i="${i}"><span style="width:7px;height:7px;border-radius:50%;flex:none;background:${catColor(a.category)}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${TEX(a.title)}</span><small>${ESC(short(a))} · ${a.year}</small></div>`).join('');
    if(A.length)h+='<div class="g">Commands</div>'+A.map(x=>`<div class="r" data-c="${ACTS.indexOf(x)}"><span>${x[0]}</span>${x[1]}<small>${x[2]}</small></div>`).join('');
    $('#B-pres').innerHTML=h||`<div style="padding:24px;text-align:center;color:var(--fa)">Type to search ${fmtN(OV.total)} papers</div>`;pi=0;hl();$$('#B-pres .r').forEach(r=>r.onclick=()=>pick(r))}
  const hl=()=>$$('#B-pres .r').forEach((r,i)=>r.classList.toggle('on',i===pi));
  function pick(r){const v=$('#B-pq').value;closeP();if(!r)return;if(r.dataset.all)setQ(v.trim());else if(r.dataset.i)open(pal_items[+r.dataset.i]);else ACTS[+r.dataset.c][3]()}
  const openP=()=>{$('#B-pal').classList.add('on');$('#B-pq').value='';pal_items=[];drawPal();$('#B-pq').focus();setTimeout(()=>$('#B-pq').focus(),20)},closeP=()=>$('#B-pal').classList.remove('on');
  $('#B-cmd').onclick=openP;$('#B-pq').oninput=()=>{drawPal();palSearch($('#B-pq').value)};$('#B-pal').onclick=e=>{if(e.target.id==='B-pal')closeP()};
  $('#B-cat').onchange=e=>{bcat=e.target.value;P.reset()};$('#B-fields').onclick=pickFields;
  $('#B-year').onchange=e=>{byear=e.target.value;P.reset()};
  document.addEventListener('keydown',e=>{if(CUR!=='B')return;
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openP();return}
    if($('#B-pal').classList.contains('on')){const Rr=$$('#B-pres .r');if(e.key==='Escape')closeP();if(e.key==='ArrowDown'){pi=Math.min(Rr.length-1,pi+1);hl();e.preventDefault()}if(e.key==='ArrowUp'){pi=Math.max(0,pi-1);hl();e.preventDefault()}if(e.key==='Enter')pick(Rr[pi]);return}
    if(/INPUT|TEXTAREA/.test(document.activeElement.tagName)||e.metaKey||e.ctrlKey)return;const L=P.all,i=L.findIndex(a=>a.uid===act);
    if(e.key==='j'&&L[i+1])open(L[i+1]);if(e.key==='k'&&i>0)open(L[i-1])});
  onOV(()=>{$('#B-year').innerHTML=yearOpts(byear);$('#B-cat').innerHTML=catOpts(bcat);$('#B-nread').textContent=OV.to_read||'';$('#B-tot').textContent=fmtN(OV.total);$('#B-sync').textContent=syncLabel()});
  ENTER.B=async()=>{if(started)return;started=true;R.setTheme(rTheme('B')||'night',true);P.reset();
    const r=await api('articles',{filter:'cont',limit:1});if(r.items&&r.items[0]&&!act)open(r.items[0])};
})();

/* ════ C · Studio ════ */
(()=>{let cur=null,rt='notes',started=false,q='',cyear='',ccat='';const ARTS={};
  const R=new Reader($('#C-rh'),{...HOOKS,side:true,hlTab:false,theme:'day',onTheme:t=>saveTheme('C',t),onHL:()=>rpan(),
    onOpen:doc=>{if(doc.file){cur={uid:doc.key,title:doc.title,authors:'Local file',names:['Local file'],more:0,cats:[],category:'—',published:'',file:true};crumb();rpan()}}});
  const ring=(p)=>`<svg class="ring" viewBox="0 0 52 52"><circle cx="26" cy="26" r="22" fill="none" stroke="#e3f1ed" stroke-width="5"/><circle cx="26" cy="26" r="22" fill="none" stroke="#1f7a68" stroke-width="5" stroke-linecap="round" stroke-dasharray="${138.2*p/100} 200" transform="rotate(-90 26 26)"/><text x="26" y="30" text-anchor="middle" font-size="12" font-weight="600" fill="#14181f" font-family="Inter">${p}%</text></svg>`;
  const th=()=>`<div class="thumb">${'<i></i>'.repeat(7)}</div>`;
  const reg=L=>L.forEach(a=>ARTS[a.uid]=a);
  const fi=a=>`<div class="fi" data-u="${ESC(a.uid)}">${th()}<div style="min-width:0;flex:1"><div class="t">${TEX(a.title)}</div><div class="m"><span style="width:7px;height:7px;border-radius:50%;flex:none;background:${catColor(a.category)}"></span>${ESC(short(a))} · ${a.year}<span class="tag">${ESC(a.category)}</span></div>${q?`<div class="ab">${TEX(a.abstract)}</div>`:''}</div><button class="add ${a.to_read?'on':''}" data-r="${ESC(a.uid)}" title="To Read">${a.to_read?'✓':'+'}</button></div>`;
  async function home(){if(cur&&!cur.file)R.saveState();cur=null;$('#C-rd').classList.remove('on');$('#C-home').style.display='block';$('#C-crumb').innerHTML='<b>Desk</b>';
    if(q||ccat)return results();
    const D=await api('desk');if(D.error){$('#C-home').innerHTML=`<div class="empty-row">${ESC(D.error)}</div>`;return}
    reg(D.continue);reg(D.queue);reg(D.feed);const h=new Date().getHours(),hi=h<12?'Good morning':h<18?'Good afternoon':'Good evening';
    let g='',feed='';D.feed.forEach(a=>{const b=bucket(a.published);if(b!==g){g=b;feed+=`<div class="day">${b}</div>`}feed+=fi(a)});
    const mx=Math.max(1,...D.week.map(w=>w.pages));
    $('#C-home').innerHTML=`<div class="hi">${hi}.</div><div class="sub">${fmtN(D.new_week)} new papers this week · ${OV.to_read} in your queue · <span id="C-sync">${ESC(syncLabel())}</span></div>
    <h3>Continue reading</h3><div class="row">${D.continue.length?D.continue.map(a=>`<div class="cont" data-u="${ESC(a.uid)}">${ring(a.progress)}<div><div class="t">${TEX(a.title)}</div><div class="m">${ESC(short(a))} · p. ${a.page||1} / ${a.pages||'?'}</div></div></div>`).join(''):'<div class="empty-row">Papers you start reading will appear here.</div>'}</div>
    <h3>Browse arXiv</h3><div class="fields">${META.groups.map(([g,gn,gc])=>`<button data-cat="g-${g}"><b>${ESC(gn)}</b><small>${fmtN(gc)} papers</small></button>`).join('')}</div>
    <div class="cols"><div><h3>New in your fields <small>· ${(OV.settings.pinned||[]).join(', ')}</small><button class="lk" id="C-fields">Choose fields</button></h3><div class="feed">${feed||'<div class="empty-row">No papers yet.</div>'}</div></div>
    <div><h3>Your week</h3><div class="shelf"><div class="stat"><div><b>${fmtN(OV.total)}</b><small>papers indexed</small></div><div><b>${D.pages_week}</b><small>pages read this week</small></div></div>
    <div style="font-size:11px;color:var(--fa)">Pages read / day</div><div class="bars">${D.week.map((w,i)=>`<i class="${i===6?'h':''}" style="height:${Math.max(4,100*w.pages/mx)}%" title="${w.pages} pages"></i>`).join('')}</div>
    <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--fa);margin-bottom:16px">${D.week.map(w=>`<span>${w.d}</span>`).join('')}</div>
    <h3 style="margin-top:6px">To Read queue <small>${OV.to_read}</small></h3>${D.queue.map(a=>`<div class="sh-it" data-u="${ESC(a.uid)}">${th()}<div class="t">${TEX(a.title)}</div></div>`).join('')||'<div class="empty-row">Add papers with +</div>'}</div></div></div>`;
    $('#C-fields').onclick=pickFields}
  let RP=null;
  function results(){$('#C-home').innerHTML=`<div class="results"><h3>${q?`Results for “${ESC(q)}”`:ESC(catName(ccat))} <small id="C-rc"></small><select class="ysel" id="C-cat" aria-label="Filter by field">${catOpts(ccat)}</select><select class="ysel" id="C-year" aria-label="Filter by year">${yearOpts(cyear)}</select></h3><div class="feed" id="C-res" style="max-height:calc(100vh - 150px);overflow:auto"></div></div>`;
    $('#C-year').onchange=e=>{cyear=e.target.value;RP.reset()};$('#C-cat').onchange=e=>{ccat=e.target.value;home()};
    RP=Pager($('#C-res'),(o,l)=>api('articles',{q,cat:ccat,year:cyear,offset:o,limit:l}),items=>{reg(items);return items.map(fi).join('')});RP.onTotal=t=>$('#C-rc').textContent='· '+fmtN(t);RP.emptyMsg='No paper matches.';RP.reset()}
  $('#C-home').addEventListener('click',async e=>{const k=e.target.closest('[data-cat]');if(k){ccat=k.dataset.cat;home();return}const r=e.target.closest('[data-r]');if(r){const x=await api('toggle_read',{uid:r.dataset.r});const a=ARTS[r.dataset.r];if(a)a.to_read=x.to_read;r.classList.toggle('on',x.to_read);r.textContent=x.to_read?'✓':'+';refreshOV();return}
    const u=e.target.closest('[data-u]');if(u)open(ARTS[u.dataset.u])});
  $('#C-q').oninput=debounce(()=>{q=$('#C-q').value.trim();if(cur)home();else if(q||ccat)results();else home()},150);
  $('#C-q').onkeydown=e=>{if(e.key==='Escape'){$('#C-q').value='';q='';ccat='';home()}};
  function crumb(){$('#C-crumb').innerHTML=`<a id="C-back">Desk</a> › <b>${TEX(cur.title)}</b>`;$('#C-back').onclick=home}
  function open(a){if(!a)return;cur=a;$('#C-home').style.display='none';$('#C-rd').classList.add('on');crumb();rpan();R.open(docFor(a))}
  function rpan(){if(!cur)return;$$('#C-rt button').forEach(b=>b.classList.toggle('on',b.dataset.t===rt));const a=cur,B=$('#C-rbody');
    if(rt==='notes'){const L=R.hls[R.key]||[];
      B.innerHTML=(L.map(h=>`<div class="note" data-id="${h.id}"><q style="border-color:${HLB[h.color]}">${ESC(h.text.slice(0,240))}${h.text.length>240?'…':''}</q><textarea placeholder="Add a note…">${ESC(h.note)}</textarea><small><span>p. ${h.page} · ${new Date(h.at).toLocaleDateString('en-GB',{day:'numeric',month:'short'})}</span><button data-del="${h.id}">Delete</button></small></div>`).join(''))+
      `<div class="hint"><b>Highlight &amp; annotate</b><br>Select text in the PDF, pick a colour, then write your note here. Click a quote to jump back to it. Notes are saved automatically.</div>`;
      $$('.note',B).forEach(n=>{const h=L.find(x=>x.id==n.dataset.id);$('textarea',n).oninput=e=>{h.note=e.target.value;R.noteChanged()};$('q',n).onclick=()=>R.gotoHL(h.id);$('[data-del]',n).onclick=()=>R.delHL(h.id)})}
    else{B.innerHTML=`<div class="kv"><span>Authors</span><b>${ESC(a.authors)}</b><span>Published</span><b>${fmtDate(a.published)}</b><span>Categories</span><b>${a.cats.map(c=>ESC(c+' · '+catName(c))).join('<br>')||'—'}</b><span>arXiv id</span><b>${ESC(a.ext_id||'—')}</b><span>Pages</span><b>${R.n||'—'}</b></div>
      ${a.file?'':`<button class="btnc" id="C-tr">${a.to_read?'✓ In To Read':'＋ Add to To Read'}</button><button class="btnc sec" id="C-web">↗ Open on arXiv</button><button class="btnc sec" id="C-bib">⧉ Copy BibTeX</button>`}
      <div class="abs">${TEX(a.abstract||'')}</div>`;
      if(!a.abstract&&!a.file)api('abstract',{uid:a.uid}).then(r=>{a.abstract=r.abstract||'';const e=$('#C-rbody .abs');if(e&&cur===a)e.innerHTML=TEX(a.abstract)});
      if(!a.file){$('#C-tr').onclick=async()=>{const r=await api('toggle_read',{uid:a.uid});a.to_read=r.to_read;rpan();refreshOV()};$('#C-web').onclick=()=>api('open_url',{url:a.link});
        $('#C-bib').onclick=async()=>{const r=await api('bibtex',{uid:a.uid});await copyText(r.bibtex);$('#C-bib').textContent='✓ Copied'}}}
    $$('#C-rt button').forEach(b=>b.onclick=()=>{rt=b.dataset.t;rpan()})}
  document.addEventListener('keydown',e=>{if(CUR==='C'&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('#C-q').focus();$('#C-q').select()}});
  $('#C-logo').onclick=()=>{$('#C-q').value='';q='';ccat='';home()};
  onOV(w=>{const s=$('#C-sync');if(s)s.textContent=syncLabel();if(w==='pins'&&CUR==='C'&&!cur)home()});
  ENTER.C=()=>{if(!started){started=true;R.setTheme(rTheme('C')||'day',true)}if(!cur)home()};
})();

/* boot */
(async()=>{const o=await refreshOV();
  if(o.error){document.body.insertAdjacentHTML('beforeend',`<div class="fatal"><div><b>The library could not be loaded</b>${ESC(o.error)}. Reload the page in a few minutes.</div></div>`);return}
  if(!window.katex)await Promise.race([new Promise(r=>addEventListener('load',r,{once:true})),new Promise(r=>setTimeout(r,2500))]);
  const small=matchMedia('(max-width:900px)').matches,c=OV.settings.concept;show(!small&&['A','B','C'].includes(c)?c:'A')})();
