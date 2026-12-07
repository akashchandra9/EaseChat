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
socket.on('roomUsers', ({ users }) => {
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
