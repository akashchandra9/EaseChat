const express = require('express');
const app = express();
const server = require('http').createServer(app);
const io = require('socket.io')(server);
const format = require('./utils/messages');
const id = () => require('crypto').randomBytes(16).toString('hex');
app.use(express.static(__dirname + '/public'));
const rooms = new Map();
const emojis = ['❤️','👍','😂','😮','😢','🔥'];
function refresh(r) {
   const list = map => [...map.values()].map(s => ({id:s.id,name:s.nickname}));
   io.to(r.key).emit('state',{locked:r.locked,users:list(r.members),waiting:list(r.queue)});
}
function enter(r,s) {
   r.queue.delete(s.id);
   r.members.set(s.id,s);
   s.join(r.key);
   io.to(r.key).emit('notice',s.nickname+' joined');
}
function open(r) {
   r.locked=false;
   for(const s of r.queue.values()) enter(r,s);
}
io.on('connection',s=>{
   let r, file;
   const member=()=>r && r.members.has(s.id);
   s.on('joinRoom',data=>{
      if(r || !data || typeof data.room!=='string' || typeof data.username!=='string' || !data.username.trim()) return;
      const name=data.room;
      r=rooms.get(name);
      if(!r) {
         r={name,key:id(),members:new Map(),queue:new Map(),messages:new Map(),locked:false};
         rooms.set(name,r);
      }
      s.nickname=data.username.trim().slice(0,64);
      if(r.locked) { r.queue.set(s.id,s); s.emit('waiting'); }
      else enter(r,s);
      refresh(r);
   });
   s.on('lock',value=>{
      if(!member()) return;
      if(value===false) open(r);
      else if(value===true && r.members.size>=2) r.locked=true;
      refresh(r);
   });
   s.on('admit',key=>{
      if(member() && r.queue.has(key)){enter(r,r.queue.get(key));refresh(r);}
   });
   s.on('typing',active=>{
      if(member()) s.to(r.key).emit('typing',s.id,active===true);
   });
   // Freeze the audience at send time. Later arrivals cannot acknowledge old messages.
   function publish(text,reply,attachment=false){
      const key=id();
      const parent=r.messages.get(reply);
      const audience=new Set(r.members.keys());
      r.messages.set(key,{audience,votes:new Map(),sender:s.id,
         delivered:new Set(),read:new Set(),status:'sent'});
      io.to(r.key).emit('message',{...format(s.nickname,text),sender:s.id,id:key,
         reply:parent?.audience.has(s.id)?reply:null,attachment});
   }
   s.on('receipt',(key,status)=>{
      if(!member() || !['delivered','read'].includes(status))return;
      const m=r.messages.get(key);
      if(!m || m.sender===s.id || !m.audience.has(s.id))return;
      m.delivered.add(s.id);
      if(status==='read')m.read.add(s.id);
      const recipients=m.audience.size-1;
      const next=m.read.size===recipients?'read':
         m.delivered.size===recipients?'delivered':'sent';
      if(next!==m.status){
         m.status=next;
         r.members.get(m.sender)?.emit('receipt',key,next);
      }
   });
   s.on('chatMessage',(text,reply)=>{
      if(member() && typeof text==='string' && text.trim()) publish(text,reply);
   });
   s.on('react',(key,emoji)=>{
      if(!member() || !emojis.includes(emoji)) return;
      const m=r.messages.get(key);
      if(!m?.audience.has(s.id)) return;
      if(m.votes.get(s.id)===emoji) m.votes.delete(s.id);
      else m.votes.set(s.id,emoji);
      for(const peer of m.audience) if(r.members.has(peer))
         r.members.get(peer).emit('votes',key,[...m.votes.values()],m.votes.get(peer)||null);
   });
   s.on('start',(data,ack)=>{
      if(typeof ack!=='function') return;
      if(!member() || file || typeof data?.name!=='string' || !Number.isSafeInteger(data.size) ||
         data.size<1 || data.size>52428800) return ack(false);
      file={name:data.name.slice(0,255),left:data.size,reply:data.reply};
      io.to(r.key).emit('start',s.id,String(data.type).slice(0,100),data.size);
      ack(true);
   });
   s.on('chunk',(bytes,ack)=>{
      if(typeof ack!=='function') return;
      if(!member() || !file || !Buffer.isBuffer(bytes) || !bytes.length ||
         bytes.length>262144 || bytes.length>file.left) return ack(false);
      io.to(r.key).emit('chunk',s.id,bytes);
      file.left-=bytes.length;
      if(!file.left){publish(file.name,file.reply,true);file=null;}
      ack(true);
   });
   s.on('cancel',()=>{if(file){file=null;io.to(r.key).emit('cancel',s.id);}});
   s.on('disconnect',()=>{
      if(!r) return;
      r.queue.delete(s.id);
      if(r.members.delete(s.id)) io.to(r.key).emit('notice',s.nickname+' left');
      if(!r.members.size){r.messages.clear();open(r);}
      if(!r.members.size) rooms.delete(r.name);
      else refresh(r);
   });
});
server.listen(process.env.PORT || 3000);
