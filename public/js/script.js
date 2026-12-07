const $ = selector => document.querySelector(selector);
const log = $('.chat-messages');
const input = $('#msg');
const params = new URLSearchParams(location.search);
const room = params.get('room');
const username = params.get('username');
$('#room-name').textContent = room;
$('#members').onclick = () => $('dialog').showModal();

const socket = io();
socket.on('connect', () => socket.emit('joinRoom', { username, room }));
let sending = false;
const transfers = new Map();
const urls = new Set();
let session = 0;
function inactive(status) {
   session++;
   sending = false;
   transfers.clear();
   log.replaceChildren();
   urls.forEach(url => URL.revokeObjectURL(url));
   urls.clear();
   input.value = '';
   $('#file').value = '';
   $('#transfer').textContent = '';
   $('#attach').disabled = true;
   $('#status').textContent = status;
   $('#lock').hidden = true;
   $('#requests').replaceChildren();
   $('#users').replaceChildren();
   $('#members').disabled = true;
   $('#members').textContent = 'Members';
   $('dialog').close();
   input.disabled = $('#chat-form .btn').disabled = true;
}
inactive('Connecting...');
socket.on('disconnect', () => inactive('Reconnecting...'));
socket.on('waiting', () => inactive('Room locked. Request sent. Waiting for a member to admit you.'));
socket.on('roomUsers', ({ users, locked, requests }) => {
   input.disabled = $('#chat-form .btn').disabled = $('#members').disabled = false;
   for (const id of transfers.keys()) if (!users.some(user => user.id === id)) transfers.delete(id);
   if (!sending) $('#attach').disabled = false;
   const lock = $('#lock');
   lock.hidden = false;
   lock.disabled = !locked && users.length < 2;
   lock.textContent = locked ? 'Unlock' : 'Lock room';
   lock.onclick = () => socket.emit('setLocked', !locked);
   $('#status').textContent = locked ? 'Locked - entry needs approval' :
      lock.disabled ? 'Open - 2 members needed to lock' : 'Open to everyone';
   $('#requests').replaceChildren(...requests.map(({ id, username }) => {
      const row = document.createElement('div');
      const admit = element('button', 'Admit');
      admit.onclick = () => socket.emit('admit', id);
      row.append(element('span', username + ' wants to join'), admit);
      return row;
   }));
   $('#members').textContent = users.length + ' online · View members';
   $('#users').replaceChildren(...users.map(user => element('li', user.username)));
});

function element(tag, text) {
   const node = document.createElement(tag);
   node.textContent = text;
   return node;
}

socket.on('message', message => {
   const mine = message.sender && message.sender === socket.id;
   const follow = mine || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
   const bubble = document.createElement('article');
   bubble.className = !message.sender ? 'notice' : mine ? 'mine' : 'incoming';
   if (message.sender && !mine) bubble.append(element('strong', message.username));
   bubble.append(element('div', message.text));
   if (message.attachment) renderFile(bubble, message.sender);
   if (message.sender) bubble.append(element('small', message.time));
   log.append(bubble);
   if (follow) log.scrollTop = log.scrollHeight;
});

$('#chat-form').onsubmit = event => {
   event.preventDefault();
   if (!input.value.trim()) return;
   socket.emit('chatMessage', input.value);
   input.value = '';
   input.focus();
};

// Follow the visible viewport when the phone keyboard opens.
const viewport = window.visualViewport;
function resize() {
   if (viewport.scale !== 1) return;
   const bottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
   document.body.style.height = viewport.height + 'px';
   document.body.style.top = viewport.offsetTop + 'px';
   if (bottom) log.scrollTop = log.scrollHeight;
}
if (viewport) {
   viewport.addEventListener('resize', resize);
   viewport.addEventListener('scroll', resize);
   resize();
}

window.addEventListener('pagehide', () => {
   socket.disconnect();
   inactive('Disconnected');
});
window.addEventListener('pageshow', event => {
   if (event.persisted) socket.connect();
});

socket.on('fileStart', file => transfers.set(file.sender, { ...file, parts: [] }));
socket.on('fileChunk', (id, bytes) => transfers.get(id)?.parts.push(bytes));
socket.on('fileCancel', id => transfers.delete(id));

function renderFile(bubble, id) {
   const file = transfers.get(id);
   transfers.delete(id);
   if (!file) return bubble.append('Transfer started before you joined. Ask the sender to resend.');
   // Never open active web content under the chat origin.
   const media = /^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|wav|ogg|webm)|application\/pdf)$/;
   const type = media.test(file.type) ? file.type : 'application/octet-stream';
   const blob = new Blob(file.parts, { type });
   if (blob.size !== file.size) return bubble.append('Incomplete transfer');
   const url = URL.createObjectURL(blob);
   urls.add(url);
   const kind = type.split('/')[0];
   if (kind !== 'application') {
      const preview = document.createElement(kind === 'image' ? 'img' : kind);
      preview.src = url;
      if (kind === 'image') preview.alt = file.name;
      else {
         preview.controls = true;
         preview.playsInline = true;
         preview.preload = 'metadata';
      }
      bubble.append(preview);
   }
   if (type !== 'application/octet-stream') {
      const open = element('a', 'Open');
      Object.assign(open, { href: url, target: '_blank', rel: 'noopener noreferrer' });
      bubble.append(open);
   }
   const save = element('a', 'Download');
   Object.assign(save, { href: url, download: file.name });
   bubble.append(save);
}

$('#attach').onclick = () => $('#file').click();
$('#file').onchange = async event => {
   const file = event.target.files[0];
   event.target.value = '';
   if (!file || sending) return;
   const status = $('#transfer');
   if (!file.size || file.size > 50 * 1024 * 1024) {
      status.textContent = 'Choose a nonempty file up to 50 MB.';
      return;
   }
   const active = session;
   const send = (name, data) => new Promise((resolve, reject) => {
      if (active !== session || !socket.connected) return reject();
      const timer = setTimeout(reject, 30000);
      socket.emit(name, data, ok => {
         clearTimeout(timer);
         ok ? resolve() : reject();
      });
   });
   sending = true;
   $('#attach').disabled = true;
   status.textContent = 'Sending...';
   try {
      await send('fileStart', { name: file.name, type: file.type, size: file.size });
      const step = 262144;
      for (let offset = 0; offset < file.size; offset += step) {
         await send('fileChunk', await file.slice(offset, offset + step).arrayBuffer());
         if (session !== active) return;
         status.textContent = 'Sending ' + Math.min(100, Math.floor((offset + step) * 100 / file.size)) + '%';
      }
      status.textContent = '';
   } catch {
      if (session === active) {
         socket.emit('fileCancel');
         status.textContent = 'Transfer failed. Please try again.';
      }
   } finally {
      if (session === active) sending = $('#attach').disabled = false;
   }
};
