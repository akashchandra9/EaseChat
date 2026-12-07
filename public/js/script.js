const $=q=>document.querySelector(q);
const log=$('#log'), input=$('#msg'), socket=io();
const params=Object.fromEntries(new URLSearchParams(location.search));
$('#room').textContent=params.room;
const messages=new Map(), typing=new Map(), files=new Map(), urls=new Set();
let reply=null, unread=0, epoch=0, sending=false, timer, lastTyped=0, audio;
function el(tag,text,cls){
   const node=document.createElement(tag);
   if(text!=null) node.textContent=text;
   if(cls) node.className=cls;
   return node;
}
function button(text,click,label){
   const b=el('button',text);
   b.onclick=click;
   if(label)b.setAttribute('aria-label',label);
   return b;
}
for(const b of document.querySelectorAll('.close')) b.onclick=()=>b.closest('dialog').close();
$('#members').onclick=()=>$('#people').showModal();
$('#settings').onclick=()=>$('#prefs').showModal();
function enableAudio(){
   if(!$('#sound').checked || !window.AudioContext)return;
   audio ||= new AudioContext();
   if(audio.state==='suspended')audio.resume().catch(()=>{});
}
document.addEventListener('click',enableAudio);
for(const key of ['dark','sound','buzz']){
   const box=$('#'+key);
   const saved=localStorage.getItem(key);
   box.checked=saved===null ? key==='dark' && matchMedia('(prefers-color-scheme:dark)').matches : saved==='true';
   box.onchange=()=>{
      localStorage.setItem(key,String(box.checked));
      document.documentElement.classList.toggle('dark',$('#dark').checked);
      enableAudio();
   };
}
document.documentElement.classList.toggle('dark',$('#dark').checked);
if(!navigator.vibrate){
   $('#buzz').disabled=true;
   $('#buzz').parentElement.append(' (unavailable here)');
}
function alertUser(){
   if($('#buzz').checked)navigator.vibrate?.(80);
   if(!$('#sound').checked || !audio)return;
   const tone=audio.createOscillator(), gain=audio.createGain(), t=audio.currentTime;
   tone.frequency.value=740;
   gain.gain.setValueAtTime(.09,t);
   gain.gain.exponentialRampToValueAtTime(.001,t+.18);
   tone.connect(gain).connect(audio.destination);
   tone.start();tone.stop(t+.2);
}
const near=()=>log.scrollHeight-log.scrollTop-log.clientHeight<45;
function badge(){
   if(near()&&!document.hidden&&!document.querySelector('dialog[open]'))unread=0;
   document.title=(unread?'('+unread+') ':'')+'EaseChat';
   $('#latest').hidden=near()&&!unread;
   $('#latest').textContent=unread?'↓ '+unread+' unread':'↓ Latest';
}
function bottom(){log.scrollTop=log.scrollHeight;badge();}
$('#latest').onclick=bottom;
log.onscroll=badge;
document.addEventListener('close',badge,true);
new ResizeObserver(badge).observe(log);
document.addEventListener('visibilitychange',badge);
function choose(id){
   reply=id;
   $('#reply').hidden=!id;
   $('#reply span').textContent=messages.get(id)?.summary||'';
   if(id)input.focus();
}
$('#reply button').onclick=()=>choose(null);
function showTyping(){
   const names=[...typing.values()].map(v=>v.name);
   $('#typing').textContent=names.length?names.join(', ')+(names.length===1?' is':' are')+' typing…':'';
}
function forget(id){clearTimeout(typing.get(id)?.timer);typing.delete(id);showTyping();}
let users=new Map();
socket.on('typing',(id,on)=>{
   forget(id);
   if(on && users.has(id))typing.set(id,{name:users.get(id),timer:setTimeout(()=>forget(id),3500)});
   showTyping();
});
function stop(){
   clearTimeout(timer);
   if(lastTyped && socket.connected)socket.emit('typing',false);
   lastTyped=0;
}
function grow(){
   const follow=near();
   input.style.height='auto';
   input.style.height=input.scrollHeight+2+'px';
   if(follow)bottom();
}
input.oninput=()=>{
   grow();
   if(!input.value.trim())return stop();
   if(Date.now()-lastTyped>900){socket.emit('typing',true);lastTyped=Date.now();}
   clearTimeout(timer);timer=setTimeout(stop,1800);
};
input.onblur=stop;
input.onkeydown=e=>{
   if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&matchMedia('(pointer:fine)').matches){
      e.preventDefault();$('#compose').requestSubmit();
   }
};
$('#compose').onsubmit=e=>{
   e.preventDefault();
   if(input.disabled||!input.value.trim())return;
   socket.emit('chatMessage',input.value,reply);
   input.value='';stop();choose(null);grow();input.focus();
};
// One floating toolbar keeps actions out of the message layout.
const actions=el('div',null,'actions');
actions.hidden=true;
actions.setAttribute('role','group');
actions.setAttribute('aria-label','Message actions');
document.body.append(actions);
let activeMessage=null, dismissTimer;
function hideActions(){
   clearTimeout(dismissTimer);
   actions.hidden=true;
   activeMessage=null;
}
function dismissSoon(){
   dismissTimer=setTimeout(hideActions,220);
}
function markReaction(mine){
   for(const b of actions.querySelectorAll('[data-emoji]'))
      b.setAttribute('aria-pressed',String(b.dataset.emoji===mine));
}
actions.append(button('↩ Reply',()=>{
   const id=activeMessage;
   hideActions();
   if(id)choose(id);
}));
for(const emoji of ['❤️','👍','😂','😮','😢','🔥']){
   const b=button(emoji,()=>{
      if(activeMessage)socket.emit('react',activeMessage,emoji);
      hideActions();
   });
   b.dataset.emoji=emoji;
   actions.append(b);
}
function showActions(id){
   const item=messages.get(id);
   if(!item)return;
   clearTimeout(dismissTimer);
   activeMessage=id;
   markReaction(item.reaction);
   actions.hidden=false;
   const rect=item.node.getBoundingClientRect();
   const width=actions.offsetWidth,height=actions.offsetHeight;
   const view=window.visualViewport;
   const top=view?.offsetTop||0;
   const bottom=top+(view?.height||innerHeight);
   const left=item.node.classList.contains('mine')?rect.right-width:rect.left;
   actions.style.left=Math.max(6,Math.min(left,innerWidth-width-6))+'px';
   const y=rect.top-height-4>=top?rect.top-height-4:rect.bottom+4;
   actions.style.top=Math.max(top+4,Math.min(y,bottom-height-4))+'px';
}
actions.onpointerenter=()=>clearTimeout(dismissTimer);
actions.onpointerleave=e=>{if(e.pointerType==='mouse')dismissSoon();};
document.addEventListener('pointerdown',e=>{
   if(!actions.contains(e.target))hideActions();
});
document.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&activeMessage){
      messages.get(activeMessage)?.node.focus({preventScroll:true});
      hideActions();
   }
});
actions.onfocusout=e=>{if(!actions.contains(e.relatedTarget))hideActions();};
log.addEventListener('scroll',hideActions);
window.addEventListener('resize',hideActions);

function bindActions(node,id){
   node.tabIndex=0;
   node.setAttribute('aria-label','Message. Press Enter for reply and reactions.');
   node.onkeydown=e=>{
      if(e.target===node && ['Enter',' '].includes(e.key)){
         e.preventDefault();
         showActions(id);
         actions.firstElementChild.focus();
      }
   };
   node.onpointerenter=e=>{if(e.pointerType==='mouse')showActions(id);};
   node.onpointerleave=e=>{if(e.pointerType==='mouse')dismissSoon();};
   node.oncontextmenu=e=>{
      if(e.target.closest('a,video,audio'))return;
      e.preventDefault();
      showActions(id);
   };
   let gesture, suppressUntil=0;
   function reset(){
      clearTimeout(gesture?.timer);
      gesture=null;
      node.style.translate='';
      node.classList.remove('ready');
   }
   node.onpointerdown=e=>{
      if(e.pointerType==='mouse'||!e.isPrimary||e.target.closest('a,video,audio'))return;
      reset();
      suppressUntil=0;
      const g=gesture={x:e.clientX,y:e.clientY,pointer:e.pointerId};
      g.timer=setTimeout(()=>{
         g.held=true;
         showActions(id);
      },450);
   };
   node.onpointermove=e=>{
      const g=gesture;
      if(!g||g.pointer!==e.pointerId||g.held)return;
      const dx=e.clientX-g.x,dy=Math.abs(e.clientY-g.y);
      if(Math.max(Math.abs(dx),dy)<10&&!g.horizontal)return;
      clearTimeout(g.timer);
      if(!g.horizontal&&(dx<=0||dy>dx))return reset();
      g.horizontal=true;
      node.setPointerCapture(e.pointerId);
      g.ready=dx>=60;
      node.classList.toggle('ready',g.ready);
      node.style.translate=Math.max(0,Math.min(dx,76))+'px';
   };
   node.onpointerup=e=>{
      const g=gesture;
      if(!g||g.pointer!==e.pointerId)return;
      reset();
      if(g.held||g.horizontal)suppressUntil=Date.now()+500;
      if(g.ready){hideActions();choose(id);}
   };
   node.onpointercancel=reset;
   node.addEventListener('click',e=>{
      if(Date.now()<suppressUntil){e.preventDefault();e.stopPropagation();}
   },true);
}

function displayReceipt(tick,status){
   const labels={sent:'Sent',delivered:'Delivered to everyone',read:'Read by everyone'};
   tick.className='receipt '+status;
   tick.title=labels[status];
   tick.setAttribute('role','img');
   tick.setAttribute('aria-label',labels[status]);
   tick.textContent=status==='sent'?'✓':'✓✓';
}
socket.on('receipt',(id,status)=>{
   const tick=messages.get(id)?.tick;
   if(tick)displayReceipt(tick,status);
});

// Keep visible messages pending while the tab is hidden or a dialog covers the chat.
const visibleUnread=new Set();
function acknowledgeVisible(){
   if(!socket.connected || document.hidden || document.querySelector('dialog[open]'))return;
   const bounds=log.getBoundingClientRect();
   for(const node of visibleUnread){
      const rect=node.getBoundingClientRect();
      if(rect.bottom<=bounds.top || rect.top>=bounds.bottom)continue;
      socket.emit('receipt',node.dataset.messageId,'read');
      reader.unobserve(node);
      visibleUnread.delete(node);
   }
}
const reader=new IntersectionObserver(entries=>{
   for(const entry of entries){
      if(entry.isIntersecting)visibleUnread.add(entry.target);
      else visibleUnread.delete(entry.target);
   }
   acknowledgeVisible();
},{root:log});
document.addEventListener('visibilitychange',acknowledgeVisible);
document.addEventListener('close',acknowledgeVisible,true);
log.addEventListener('scroll',acknowledgeVisible);

function inactive(status){
   reader.disconnect();
   visibleUnread.clear();
   hideActions();
   epoch++;sending=false;stop();choose(null);
   document.querySelectorAll('dialog[open]').forEach(d=>d.close());
   $('#viewer img').removeAttribute('src');
   urls.forEach(url=>URL.revokeObjectURL(url));urls.clear();
   messages.clear();files.clear();users.clear();
   for(const id of typing.keys())forget(id);
   for(const q of ['#log','#requests','ul','#progress'])$(q).replaceChildren();
   input.value=$('#file').value='';unread=0;grow();badge();
   $('#status').textContent=status;$('#count').textContent='EaseChat';
   $('#lock').hidden=true;
   input.disabled=$('#attach').disabled=$('.primary').disabled=$('#members').disabled=true;
}
inactive('Connecting…');
socket.on('connect',()=>socket.emit('joinRoom',params));
socket.on('disconnect',()=>inactive('Reconnecting…'));
socket.on('waiting',()=>inactive('Locked · Waiting for a member to admit you'));
socket.on('state',state=>{
   users=new Map(state.users.map(u=>[u.id,u.name]));
   for(const id of typing.keys())if(!users.has(id))forget(id);
   for(const id of files.keys())if(!users.has(id))files.delete(id);
   input.disabled=$('.primary').disabled=$('#members').disabled=false;
   $('#attach').disabled=sending;
   $('#count').textContent=users.size+' online · Members';
   $('ul').replaceChildren(...state.users.map(u=>el('li',u.name)));
   const lock=$('#lock');
   lock.hidden=false;lock.disabled=!state.locked&&users.size<2;
   lock.textContent=state.locked?'Unlock':'Lock room';
   lock.onclick=()=>socket.emit('lock',!state.locked);
   $('#status').textContent=state.locked?'Locked · Approval required':lock.disabled?'Open · Two members needed to lock':'Open to everyone';
   $('#requests').replaceChildren(...state.waiting.map(u=>{
      const row=el('div');row.append(el('span',u.name+' wants to join'),button('Admit',()=>socket.emit('admit',u.id)));return row;
   }));
});
socket.on('notice',text=>{
   const follow=near();log.append(el('div',text,'notice'));if(follow)bottom();
});
socket.on('message',m=>{
   const mine=m.sender===socket.id, follow=mine||near();
   forget(m.sender);
   const node=el('article',null,mine?'mine':'incoming');
   node.tabIndex=-1;
   if(!mine)node.append(el('strong',m.username));
   const parent=messages.get(m.reply);
   if(parent){
      const quote=button(parent.summary,()=>{parent.node.focus();parent.node.scrollIntoView({block:'center'});});
      quote.className='quote';node.append(quote);
   }else if(m.reply)node.append(el('small','Earlier message unavailable'));
   const body=el('div',null,'body');
   const time=el('time',m.time);
   const tick=mine?el('span'):null;
   if(tick){
      displayReceipt(tick,'sent');
      time.append(tick);
   }
   body.append(document.createTextNode(m.text),time);
   node.append(body);
   const received=!m.attachment || renderFile(node,m)===true;
   const votes=el('div',null,'votes');
   node.append(votes);
   messages.set(m.id,{node,votes,tick,summary:m.username+' · '+m.text.slice(0,90)});
   bindActions(node,m.id);
   log.append(node);
   if(!mine && received){
      socket.emit('receipt',m.id,'delivered');
      node.dataset.messageId=m.id;
      reader.observe(node);
   }
   if(!mine){unread++;alertUser();}
   if(follow)bottom();else badge();
});
socket.on('votes',(id,list,mine)=>{
   const item=messages.get(id);if(!item)return;
   const follow=near();
   item.votes.replaceChildren(...[...new Set(list)].map(emoji=>{
      const b=button(emoji+' '+list.filter(v=>v===emoji).length,()=>socket.emit('react',id,emoji));
      b.setAttribute('aria-pressed',String(mine===emoji));return b;
   }));
   item.reaction=mine;
   if(activeMessage===id)markReaction(mine);
   if(follow)bottom();
});
socket.on('start',(id,type,size)=>files.set(id,{type,size,parts:[]}));
socket.on('chunk',(id,data)=>files.get(id)?.parts.push(data));
socket.on('cancel',id=>files.delete(id));
function renderFile(node,m){
   const file=files.get(m.sender);files.delete(m.sender);
   if(!file)return node.append('Transfer began before you joined.');
   const safe=/^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|wav|ogg|webm)|application\/pdf)$/;
   const type=safe.test(file.type)?file.type:'application/octet-stream';
   const blob=new Blob(file.parts,{type});
   if(blob.size!==file.size)return node.append('Incomplete file');
   const url=URL.createObjectURL(blob);urls.add(url);
   const kind=type.split('/')[0];
   if(kind==='image'){
      const image=el('img');image.alt=m.text;image.src=url;
      const expand=button('',()=>{
         $('#viewer img').src=url;$('#viewer').showModal();
      },'View full image');
      expand.append(image);node.append(expand);
      image.onload=()=>{if(node===log.lastElementChild&&!unread)bottom();};
   }else if(kind==='audio'||kind==='video'){
      const media=el(kind);media.controls=true;media.playsInline=true;media.preload='metadata';media.src=url;node.append(media);
   }
   if(type!=='application/octet-stream'){
      const open=el('a','Open');Object.assign(open,{href:url,target:'_blank',rel:'noopener noreferrer'});node.append(open);
   }
   const save=el('a','Download');save.href=url;save.download=m.text;node.append(save);
   return true;
}
$('#attach').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{
   const file=e.target.files[0],active=epoch,status=$('#progress'),target=reply;
   e.target.value='';
   if(!file||sending)return;
   if(!file.size||file.size>52428800){status.textContent='Choose a nonempty file up to 50 MB.';return;}
   const send=(event,data)=>new Promise((resolve,reject)=>{
      if(epoch!==active||!socket.connected)return reject();
      const timeout=setTimeout(reject,30000);
      socket.emit(event,data,ok=>{clearTimeout(timeout);ok?resolve():reject();});
   });
   sending=$('#attach').disabled=true;status.textContent='Sending…';
   try{
      await send('start',{name:file.name,type:file.type,size:file.size,reply:target});
      for(let i=0;i<file.size;i+=262144){
         const end=Math.min(file.size,i+262144);
         await send('chunk',await file.slice(i,end).arrayBuffer());
         if(epoch!==active)return;
         status.textContent='Sending '+Math.round(end/file.size*100)+'%';
      }
      if(reply===target)choose(null);
      status.textContent='';
   }catch{
      if(epoch===active){socket.emit('cancel');status.textContent='Transfer failed. Try again.';}
   }finally{
      if(epoch===active)sending=$('#attach').disabled=false;
   }
};
window.addEventListener('pagehide',()=>{socket.disconnect();inactive('Disconnected');});
window.addEventListener('pageshow',e=>{if(e.persisted)socket.connect();});
const viewport=window.visualViewport;
function resize(){
   if(viewport.scale!==1)return;
   const follow=near();
   document.body.style.height=viewport.height+'px';
   document.body.style.top=viewport.offsetTop+'px';
   if(follow)bottom();else badge();
}
if(viewport){
   viewport.addEventListener('resize',resize);
   viewport.addEventListener('scroll',resize);resize();
}
