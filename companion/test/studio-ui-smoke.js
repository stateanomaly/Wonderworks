const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'..','..');
// Fixture scene data checks renderer behavior; use studio:verify for real geometry.
const screenshotArg=process.argv.indexOf('--screenshot-dir');
const out=screenshotArg>=0?path.resolve(process.argv[screenshotArg+1]):path.join(root,'output','engineering-lab','ui-qa');
const os=require('node:os');
const {mkdtempSync}=require('node:fs');
app.setPath('userData',mkdtempSync(path.join(os.tmpdir(),'wonderworks-ui-profile-')));
const state={connected:true,busy:false,snapshot:{revision:0,objects:[],selected_ids:[]},voice:{ready:true},model:{ready:true},activity:{id:'rolling-rover',steps:[{prompt:'What might happen if the wheels are closer together?'}]}};
state.chatgpt={session:{status:'disconnected',sharing:false},profiles:[],models:[],selectedModel:null,realtime:{available:false,detail:'Connect ChatGPT to enable voice.'}};
state.concepts={concept:null,busy:false,error:null};
const conceptFixture={version:2,title:'Moon rocket',description:'An editable rocket with a tapered hull and a custom nose.',parts:[{id:'body',name:'Body',shape:'loft',position:[0,0,36],dimensions:[24,24,60],rotation:[0,0,0],color:'#e3b957',geometry:{rings:[[0,0,-0.5,0.35,0.35],[0,0,-0.3,0.5,0.5],[0,0,0.5,0.35,0.35]],sides:24}},{id:'nose',name:'Nose',shape:'mesh',position:[0,0,76],dimensions:[24,24,20],rotation:[0,0,0],color:'#446aca',geometry:{vertices:[[-0.25,-0.25,-0.5],[0.25,-0.25,-0.5],[0.25,0.25,-0.5],[-0.25,0.25,-0.5],[0,0,0.5]],faces:[[0,2,1],[0,3,2],[0,1,4],[1,2,4],[2,3,4],[3,0,4]],smooth:false}}]};
const calls=[];
let w;
const send=()=>w.webContents.send('studio:state',state);
ipcMain.handle('studio:bootstrap',()=>state);
ipcMain.handle('studio:action',(_e,p)=>{
 calls.push(p);
 if(p.kind==='start_rover'){
  state.snapshot={revision:1,objects:['Deck','Front axle','Rear axle','Front left wheel','Front right wheel','Rear left wheel','Rear right wheel','Front mount','Rear mount'].map((name,i)=>({id:String(i),name,dimensions:[32,32,8],color:'mint'})),selected_ids:[],can_undo:true,can_redo:false,engineering:{project:'rolling-rover',configurable:true,parameters:{wheel_diameter_mm:32,wheelbase_mm:80,track_width_mm:64},metrics:{side_clearance_mm:4,ground_clearance_mm:23,axle_overhang_mm:0},checks:[{id:'side_clearance',ok:true},{id:'axle_on_deck',ok:true}]}};
 }
 if(p.kind==='configure_rover'){
  assert.equal(p.track_width_mm,54);state.snapshot.revision++;state.snapshot.engineering.parameters.track_width_mm=54;state.snapshot.engineering.metrics.side_clearance_mm=-1;state.snapshot.engineering.checks[0].ok=false;
 }
 if(p.kind==='select')state.snapshot.selected_ids=p.target_ids;
 send();return {ok:true,message:'Design updated.',snapshot:state.snapshot};
});
ipcMain.handle('studio:command',(_e,p)=>{calls.push(p);return {ok:true,message:'Your request reached the workshop.',snapshot:state.snapshot};});
ipcMain.handle('studio:narrate',()=>null);
ipcMain.handle('studio:narrate-cancel',()=>{});
ipcMain.handle('studio:rivet-flight',()=>false);
ipcMain.handle('studio:rivet-flight-stop',()=>{});
ipcMain.handle('studio:open-creations',()=>{calls.push({kind:'open_creations'});return '';});
ipcMain.handle('studio:open-lessons',()=>{state.lesson=state.lesson?null:{title:'Low-poly car',index:0,total:8};send();return {ok:true};});
ipcMain.handle('studio:cancel',()=>({ok:true}));
ipcMain.handle('studio:chatgpt-sign-in',()=>{state.chatgpt={session:{status:'connected',sharing:true,profileId:'fixture',identity:{name:'Test account'}},profiles:[{id:'fixture',label:'Test account'}],models:[{slug:'fixture-luna',displayName:'Fixture model'}],selectedModel:'fixture-luna',realtime:{available:true,detail:'ChatGPT voice is connected.'}};send();return state.chatgpt;});
ipcMain.handle('studio:chatgpt-cancel-sign-in',()=>({ok:true}));
ipcMain.handle('studio:chatgpt-manage-usage',()=>({ok:true}));
ipcMain.handle('studio:chatgpt-sign-out',()=>{state.chatgpt={session:{status:'disconnected',sharing:false},models:[],profiles:[],realtime:{available:false}};state.concepts={concept:null,busy:false,error:null};send();return state.chatgpt;});
ipcMain.handle('studio:concept-generate',(_e,p)=>{
 calls.push({kind:'generate_concept',brief:p.brief,target:p.target,hasReference:typeof p.reference==='string'&&p.reference.startsWith('data:image/jpeg;base64,')});
 const concept=structuredClone(conceptFixture);
 if(p.target){assert.deepEqual(p.target,{id:'fixture-concept',partId:'body'});concept.parts[0].dimensions[2]+=12;}
 state.concepts={concept:{id:p.target?'fixture-edit':'fixture-concept',concept},canUndo:Boolean(p.target),busy:false,error:null};send();return state.concepts.concept;
});
ipcMain.handle('studio:concept-cancel',()=>({ok:true}));
ipcMain.handle('studio:concept-undo',(_e,p)=>{assert.equal(p.id,'fixture-edit');calls.push({kind:'undo_concept'});state.concepts={concept:{id:'fixture-undo',concept:conceptFixture},canUndo:false,busy:false,error:null};send();return state.concepts.concept;});
ipcMain.handle('studio:concept-send',(_e,p)=>{assert.equal(p.id,state.concepts.concept.id);assert.equal(p.revision,state.snapshot.revision);calls.push({kind:'import_concept'});state.snapshot={revision:state.snapshot.revision+1,objects:state.concepts.concept.concept.parts.map(part=>({...part,selected:false})),selected_ids:[]};send();return {ok:true,snapshot:state.snapshot};});
ipcMain.handle('studio:realtime-cancel',()=>({ok:true}));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const js=s=>w.webContents.executeJavaScript(s);
async function shot(name){await delay(150);await fs.writeFile(out+'/'+name+'.png',(await w.webContents.capturePage()).toPNG());}
app.whenReady().then(async()=>{
 await fs.mkdir(out,{recursive:true});
 const errors=[];
 w=new BrowserWindow({width:460,height:930,useContentSize:true,show:false,webPreferences:{preload:root+'/companion/main/studio-preload.js',contextIsolation:true,sandbox:true}});
 w.webContents.on('console-message',(event)=>{if(event.level==='error')errors.push(event.message)});
 const browser = new BrowserWindow({show:false,webPreferences:{sandbox:true}});
 try {
  await browser.loadFile(root+'/companion/renderer/studio.html');
  const launch = await browser.webContents.executeJavaScript(`({
   bridge: typeof window.studio,
   studioHidden: document.querySelector('.app-shell').hidden,
   noticeVisible: !document.getElementById('studio-launch').hidden,
   help: document.getElementById('studio-launch-help').textContent
  })`);
  assert.equal(launch.bridge,'undefined');
  assert.equal(launch.studioHidden,true);
  assert.equal(launch.noticeVisible,true);
  assert.match(launch.help,/Launch Car Demo\.command/);
 } finally { browser.destroy(); }
 await w.loadFile(root+'/companion/renderer/studio.html');await delay(700);
 assert.equal(await js("document.querySelector('#studio-launch').hidden && !document.querySelector('.app-shell').hidden"),true,'desktop bridge opens Studio');
 assert.equal(await js("document.fonts.check('500 13px BlenderInter')"),true);
 assert.equal(await js("getComputedStyle(document.body).backgroundColor"),'rgb(48, 48, 48)');
 assert.equal(await js("document.querySelector('#tab-design').getAttribute('aria-selected')"),'true');
 assert.equal(await js("document.querySelector('#generate-sketch').disabled"),true);
 await js("document.querySelector('#tab-account').click();document.querySelector('#chatgpt-sign-in').click()");await delay(100);
 await js(`new Promise(resolve=>{const canvas=document.createElement('canvas');canvas.getContext('2d').fillRect(0,0,12,12);canvas.toBlob(blob=>{const transfer=new DataTransfer();transfer.items.add(new File([blob],'rocket.png',{type:'image/png'}));const input=document.querySelector('#reference-file');input.files=transfer.files;input.dispatchEvent(new Event('change'));resolve()},'image/png')})`);
 await delay(100);
 assert.equal(await js("document.querySelector('#reference-preview').hidden"),false,'reference decodes locally');
 assert.equal(calls.some(p=>p.kind==='generate_concept'),false,'selecting an image does not send it');
 await js("document.querySelector('#tab-design').click();document.querySelector('#design-brief').value='A moon rocket';document.querySelector('#design-brief').dispatchEvent(new Event('input'));document.querySelector('#generate-sketch').click()");await delay(200);
 assert.equal(await js("document.querySelector('#concept-title').textContent"),'Moon rocket');
 assert.equal(calls.find(p=>p.kind==='generate_concept').hasReference,true,'explicit sketch request includes reference');
 assert.equal(calls.some(p=>p.kind==='import_concept'),false,'generation never mutates Blender');
 assert.equal(await js("Boolean(document.querySelector('#sketch-preview canvas'))"),true);
 await shot('integrated-design');
 await js(`(() => {
   const c=document.querySelector('#sketch-preview canvas'),r=c.getBoundingClientRect();
   c.setPointerCapture=()=>{}; // Synthetic events have no native active pointer.
   const event=(type,dx=0)=>c.dispatchEvent(new PointerEvent(type,{button:0,pointerId:1,clientX:r.left+r.width/2+dx,clientY:r.top+r.height/2}));
   event('pointerdown');event('pointerup');
 })()`);
 assert.equal(await js("document.querySelector('#concept-part').value"),'body','viewport click picks the hull');
 assert.equal(await js("document.querySelector('#part-edit-label').textContent"),'Change Body');
 await js("document.querySelector('#part-edit-brief').value='Make this longer';document.querySelector('#part-edit-brief').dispatchEvent(new Event('input'));document.querySelector('#generate-sketch').click()");
 await delay(200);
 assert.equal(calls.at(-1).target?.partId,'body');
 assert.deepEqual(state.concepts.concept.concept.parts[1],conceptFixture.parts[1]);
 assert.equal(state.concepts.concept.concept.parts[0].dimensions[2],72);
 assert.equal(calls.some(p=>p.kind==='import_concept'),false,'scoped preview never mutates Blender');
 assert.equal(await js("document.querySelector('#concept-part').value"),'body','part remains selected after editing');
 await shot('integrated-point-edit');
 await js("document.querySelector('#undo-sketch').click()");await delay(100);
 assert.equal(calls.at(-1).kind,'undo_concept');
 assert.equal(state.concepts.concept.concept.parts[0].dimensions[2],60);
 assert.equal(await js("document.querySelector('#undo-sketch').disabled"),true);
 await js("document.querySelector('#send-to-blender').click()");await delay(100);
 assert.equal(calls.filter(p=>p.kind==='import_concept').length,1);
 assert.equal(await js("document.querySelector('#tab-workshop').getAttribute('aria-selected')"),'true');
 state.snapshot={revision:0,objects:[],selected_ids:[]};send();await delay(100);
 await shot('integrated-welcome');
 await js("document.querySelector('#make-creature').focus();document.querySelector('#make-creature').click()");await delay(100);
 assert.equal(await js("document.querySelector('#engineering-controls').hidden"),false);
 assert.equal(await js("document.activeElement.id"),'wheel-diameter','starter focus moves to live controls');
 await shot('integrated-workshop');
 await js("document.querySelector('#track-width').value='54';document.querySelector('#track-width').dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#rover-form').requestSubmit()");await delay(100);
 assert.equal(await js("document.querySelector('#design-checks').open"),true);
 assert.match(await js("document.querySelector('#rover-metrics').textContent"),/-1 mm/);
 await js("document.querySelector('#parts-browser').open=true;document.querySelector('.part-chip').click()");await delay(100);
 assert.equal(await js("document.querySelector('#selection-count').textContent"),'1 picked');
 await js("document.querySelector('#tab-learn').click()");
 assert.equal(await js("document.querySelector('#view-learn').hidden"),false);
 await shot('integrated-lessons');
 await js("document.querySelector('#open-lessons').focus();document.querySelector('#open-lessons').click()");await delay(100);
 assert.equal(await js("document.querySelector('#open-lessons').textContent"),'Back to workshop');
 assert.equal(await js("document.querySelector('#prompt').disabled"),true);
 await js("document.querySelector('#open-lessons').focus();document.querySelector('#open-lessons').click()");await delay(100);
 assert.equal(await js("document.querySelector('#tab-workshop').getAttribute('aria-selected')"),'true');
 assert.equal(await js("document.activeElement.id"),'tab-workshop','lesson return focus stays visible');
 await js("document.querySelector('#tab-keep').click();document.querySelector('#open-creations').click()");await delay(50);
 assert.equal(calls.at(-1).kind,'open_creations');
 await shot('integrated-creations');
 await js("document.querySelector('#tab-keep').focus();document.querySelector('#tab-keep').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
 assert.equal(await js("document.activeElement.id"),'tab-account');
 for(const [width,height] of [[380,720],[460,600]]){
  w.setContentSize(width,height);await delay(100);
  for(const view of ['design','workshop','learn','keep','account']){
   await js(`document.querySelector('#tab-${view}').click()`);await delay(30);
   assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"),true,`page overflow ${width} ${view}`);
   assert.equal(await js("document.querySelector('#workspace').scrollWidth<=document.querySelector('#workspace').clientWidth"),true,`workspace overflow ${width} ${view}`);
   if(view!=='account') assert.equal(await js("(()=>{let a=document.querySelector('#workspace').getBoundingClientRect(),b=document.querySelector('.talk-panel').getBoundingClientRect();return a.bottom<=b.top+1})()"),true,'dock overlap');
  }
  await js("document.querySelector('#tab-workshop').click();document.querySelector('#workspace').scrollTop=0");await shot(`integrated-${width}x${height}`);
 }
 await js("document.querySelector('#tab-account').click();document.querySelector('#chatgpt-sign-out').click()");await delay(100);
 assert.equal(await js("document.querySelector('#conversation-log').children.length"),0,'account changes clear conversation');
 assert.equal(await js("document.querySelector('#design-brief').value"),'','account changes clear brief');
 assert.equal(await js("document.querySelector('#sketch-empty').hidden"),false,'account changes clear preview');
 assert.equal(await js("document.querySelector('#reference-preview').hidden"),true,'account changes clear reference');
 assert.deepEqual(errors,[]);
 const report={fixture:true,checks:['browser launch instructions without a desktop bridge','desktop bridge opens Studio','Blender theme','ChatGPT sign-in UI','freeform preview rendering','viewport part picking','scoped part edit','preview undo','local image attachment','reference only on generate','generation does not import','explicit handoff','local font','starter transport','real form payload','measurement rendering','failed check disclosure','part selection','view navigation','lesson guard UI','return to workshop','creations action','keyboard tabs','starter focus recovery','lesson return focus recovery','no horizontal overflow at380/460','dock does not cover content','account data clears on sign-out','no renderer console errors'],actions:calls};
 await fs.writeFile(out+'/ui-qa.json',JSON.stringify(report,null,2));
 console.log('WONDERWORKS UI QA OK',JSON.stringify({checks:report.checks.length,screenshots:7}));app.quit();
}).catch(e=>{console.error(e);app.exit(1)});
