/** No secrets in browser storage; only selection and form drafts live in this page. */
export const workspaceScript = `
const status=document.getElementById('status'),error=document.getElementById('error'),feedback=document.getElementById('feedback');
let errorSource='',token=null,busy=false,reading=false,selected='',section='services',scope='private',revision=0,extraReading=0;
const drafts=new Map();
const forms=()=>Array.from(document.querySelectorAll('form[data-command]'));
const say=(message,source='action')=>{errorSource=source;error.textContent=message||'';error.hidden=!message};
function remember(){for(const f of forms())drafts.set((f.dataset.command==='update'?'device':selected)+':'+f.dataset.command,Array.from(f.elements).filter(e=>e.name).map(e=>[e.name,e.value]));}
function restore(){for(const f of forms()){f.reset();for(const [name,value] of drafts.get((f.dataset.command==='update'?'device':selected)+':'+f.dataset.command)||[])f.elements.namedItem(name).value=value;}}
async function api(path,body){if(token===null){const r=await fetch('/webman/login.cgi',{credentials:'same-origin',signal:AbortSignal.timeout(15000)});token=(await r.json()).SynoToken||'';}
 const r=await fetch('api/'+path,{method:body?'POST':'GET',credentials:'same-origin',headers:{'X-SYNO-TOKEN':token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(75000)});
 const a=await r.json();if(r.status===401)token=null;if(!r.ok||a.error)throw new Error(a.error||TEXT.stale);return a;}
function apply(){const picker=document.getElementById('wave-select');if(picker){if(!Array.from(picker.options).some(o=>o.value===selected)){remember();selected=picker.value;restore();}picker.value=selected;picker.disabled=busy;}
 document.querySelectorAll('[data-nav]').forEach(n=>{if(n.dataset.nav===section)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current')});
 document.getElementById('title').textContent=TITLES[section];document.getElementById('search-wrap').hidden=!['services','devices'].includes(section);
 document.querySelectorAll('[data-wave]').forEach(n=>n.hidden=n.dataset.wave!==selected);
 document.querySelectorAll('[data-pane]').forEach(n=>n.hidden=n.dataset.pane!==section||(section==='shares'&&scope==='public'));
 document.querySelectorAll('[data-workspace]').forEach(n=>n.hidden=n.dataset.workspace!==section);
 document.querySelectorAll('[data-scope-panel]').forEach(n=>n.hidden=n.dataset.scopePanel!==scope);
 document.querySelectorAll('[data-scope]').forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.scope===scope)));
 document.querySelectorAll('[data-scope]').forEach(b=>b.disabled=busy);
 for(const f of forms()){const needsWave=f.dataset.command!=='update';for(const el of f.elements)el.disabled=busy||(needsWave&&!selected)||(f.dataset.command==='expose'&&f.dataset.allowed!=='true');}
 filter();}
function filter(){const q=document.getElementById('search').value.toLowerCase().trim();document.querySelectorAll('[data-pane]').forEach(p=>{const rows=Array.from(p.querySelectorAll('[data-search]'));for(const r of rows)r.hidden=!r.dataset.search.includes(q);const empty=p.querySelector('.search-empty');if(empty)empty.hidden=!rows.length||rows.some(r=>!r.hidden);});}
function show(a){if(a.html!==undefined){const active=document.activeElement;const action=active?.dataset?.action,id=active?.dataset?.id;const opened=Array.from(status.querySelectorAll('details')).map(d=>d.open);status.innerHTML=a.html;const currentUpdate=status.querySelector('[data-auto-update]');if(currentUpdate&&!drafts.has('device:update'))document.getElementById('auto-update').value=currentUpdate.dataset.autoUpdate;status.querySelectorAll('details').forEach((d,i)=>d.open=!!opened[i]);apply();if(action){Array.from(status.querySelectorAll('button[data-action]')).find(b=>b.dataset.action===action&&b.dataset.id===id)?.focus({preventScroll:true});}}}
async function refresh(){if(busy||reading)return;reading=true;const rev=revision;try{const a=await api('view');if(rev===revision){show(a);if(errorSource==='refresh')say('');}}catch(e){if(rev===revision)say(e.message||TEXT.stale,'refresh')}finally{reading=false}}
async function extra(){const kind=section==='certificates'?'certs':section==='shares'&&scope==='public'?'exposed':null;if(!kind||!selected)return;const id=selected,seq=++extraReading,target=document.getElementById(kind==='certs'?'cert-list':'pier-list');target.textContent=TEXT.loading;const f=document.querySelector('form[data-command="expose"]');if(kind==='exposed'){f.dataset.allowed='false';apply();}try{const a=await api('manage',{command:kind,id});if(id!==selected||seq!==extraReading)return;target.innerHTML=a.result||'';if(kind==='exposed')f.dataset.allowed=String(a.allowed===true);apply();}catch(e){if(id===selected&&seq===extraReading){target.textContent='';say(e.message||TEXT.stale)}}}
function navigate(){const next=location.hash.slice(1);section=TITLES[next]?next:'services';extraReading++;say('');feedback.textContent='';apply();extra();}
window.addEventListener('hashchange',navigate);document.getElementById('search').addEventListener('input',filter);
status.addEventListener('change',e=>{if(e.target.id==='wave-select'){remember();selected=e.target.value;revision++;extraReading++;restore();say('');feedback.textContent='';apply();extra();}});
document.querySelectorAll('[data-scope]').forEach(b=>b.addEventListener('click',()=>{scope=b.dataset.scope;extraReading++;say('');apply();extra();}));
document.getElementById('refresh').addEventListener('click',async()=>{await refresh();await extra();});
async function run(path,body){if(busy)return;busy=true;revision++;say('');feedback.textContent=TEXT.busy;apply();document.querySelectorAll('button[data-action]').forEach(b=>b.disabled=true);try{const a=await api(path,body);show(a);feedback.textContent=a.message||TEXT.saved;return a;}catch(e){say(e.message||TEXT.stale);feedback.textContent='';return null}finally{busy=false;document.querySelectorAll('button[data-action]').forEach(b=>b.disabled=false);apply();}}
document.addEventListener('click',async e=>{if(busy&&e.target.closest('[data-nav],.brand')){e.preventDefault();return;}const copy=e.target.closest('[data-copy]');if(copy){try{await navigator.clipboard.writeText(copy.dataset.copy);feedback.textContent=TEXT.copied}catch{say(TEXT.invalid)}return;}
 const b=e.target.closest('button[data-action]');if(!b||busy)return;const action=b.dataset.action,id=b.dataset.id,name=b.dataset.name;
 if(action==='logout'&&!confirm(TEXT.confirmRemove.replace('{name}',b.dataset.name||'')))return;
 if(['unserve','unexpose'].includes(action)&&!confirm(TEXT.confirmStop))return;
 if(action==='install'&&!confirm(TEXT.confirmInstall))return;
 const classic=['up','down','logout'].includes(action);
 const body=classic?{id}:action==='install'?{command:'update',install:true}:action.startsWith('probe-')?{command:'probe-service',id,name,scope:action==='probe-private'?'private':'public'}:{command:action,id,name};
 if(await run(classic?action:'manage',body)){await refresh();if(['unexpose','unserve'].includes(action))await extra();}});
for(const f of forms())f.addEventListener('input',remember);
for(const f of forms())f.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const command=f.dataset.command,values=Object.fromEntries(new FormData(f));let body={command,id:selected,...values};if(command==='cert')body={command,id:selected,name:values.name||''};if(command==='update')body={command,autoUpdate:values.autoUpdate==='true'};
 if(command==='expose'){if(!confirm(TEXT.confirmPublish.replace('{name}',values.name).replace('{target}',values.localUrl)))return;body.confirmed=true;}
 const a=await run('manage',body);if(a){if(command==='cert'&&a.result)document.getElementById('cert-list').innerHTML=a.result;else{if(command!=='update')f.reset();remember();await extra();}await refresh();}});
document.getElementById('login').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const f=e.target,b=f.querySelector('button');b.disabled=true;const a=await run('login',{controlUrl:f.elements.controlUrl.value});b.disabled=false;if(a){f.reset();location.hash='identity';await refresh();}});
// One snapshot at a time; no hidden-tab processes and no polling during mutations.
setInterval(()=>{if(!document.hidden)refresh()},5000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
(async()=>{navigate();await refresh();await extra();})();
`;
