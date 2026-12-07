// dependencies
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const formatMessage = require('./utils/messages');
const {
   userJoin,
   getCurrentUser,
   userLeave,
   getRoomUsers,
} = require('./utils/users');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// set static file
app.use(express.static(path.join(__dirname, 'public')));

const botName = 'EaseChat Bot';

const locked = new Set();
const waiting = new Map();
const channel = room => 'chat:' + room;

function requests(room) {
   return [...waiting.values()].filter(entry => entry.room === room);
}

function refresh(room) {
   io.to(channel(room)).emit('roomUsers', {
      room, users: getRoomUsers(room), locked: locked.has(room),
      requests: requests(room).map(({ socket, username }) => ({ id: socket.id, username })),
   });
}

function enter({ socket, username, room }) {
   waiting.delete(socket.id);
   userJoin(socket.id, username, room);
   socket.join(channel(room));
   socket.emit('message', formatMessage(botName, 'Welcome to EaseChat!'));
   socket.to(channel(room)).emit('message', formatMessage(botName, username + ' has joined the chat!'));
}

function unlock(room) {
   locked.delete(room);
   requests(room).forEach(enter);
}

io.on('connection', socket => {
   const current = () => getCurrentUser(socket.id);
   socket.on('joinRoom', data => {
      if (current() || waiting.has(socket.id) || !data ||
          typeof data.username !== 'string' || !data.username.trim() ||
          typeof data.room !== 'string' || !data.room.trim()) return;
      const entry = { socket, username: data.username.trim(), room: data.room };
      if (locked.has(entry.room)) {
         waiting.set(socket.id, entry);
         socket.emit('waiting');
      } else enter(entry);
      refresh(entry.room);
   });

   socket.on('setLocked', value => {
      const user = current();
      if (!user) return;
      const { room } = user;
      if (value === true && getRoomUsers(room).length >= 2) locked.add(room);
      if (value === false) unlock(room);
      refresh(room);
   });

   socket.on('admit', id => {
      const user = current();
      const entry = waiting.get(id);
      if (!user || !entry || user.room !== entry.room) return;
      enter(entry);
      refresh(user.room);
   });

   // Relay small binary chunks only to admitted members. No server file archive.
   let upload;
   socket.on('fileStart', (file, ack) => {
      const user = current();
      if (typeof ack !== 'function') return;
      if (!user || upload || !file || typeof file.name !== 'string' ||
          !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 50 * 1024 * 1024)
         return ack(false);
      upload = { name: file.name.slice(0,255), size: file.size, remaining: file.size,
         type: String(file.type || '').slice(0,100) };
      io.to(channel(user.room)).emit('fileStart', { sender: socket.id, name: upload.name,
         size: upload.size, type: upload.type });
      ack(true);
   });
   socket.on('fileChunk', (bytes, ack) => {
      const user = current();
      if (typeof ack !== 'function') return;
      if (!user || !upload || !Buffer.isBuffer(bytes) || !bytes.length ||
          bytes.length > 262144 || bytes.length > upload.remaining) return ack(false);
      const target = io.to(channel(user.room));
      target.emit('fileChunk', socket.id, bytes);
      upload.remaining -= bytes.length;
      if (!upload.remaining) {
         io.to(channel(user.room)).emit('message', {
            ...formatMessage(user.username, upload.name), sender: socket.id, attachment: true
         });
         upload = null;
      }
      ack(true);
   });
   socket.on('fileCancel', () => {
      if (upload && current()) io.to(channel(current().room)).emit('fileCancel', socket.id);
      upload = null;
   });
   socket.on('chatMessage', msg => {
      const user = current();
      if (!user || typeof msg !== 'string' || !msg.trim()) return;
      io.to(channel(user.room)).emit('message', { ...formatMessage(user.username, msg), sender: socket.id });
   });

   socket.on('disconnect', () => {
      const pending = waiting.get(socket.id);
      waiting.delete(socket.id);
      if (pending) return refresh(pending.room);
      const user = userLeave(socket.id);
      if (!user) return;
      const { room, username } = user;
      io.to(channel(room)).emit('message', formatMessage(botName, username + ' has left the chat!'));
      if (!getRoomUsers(room).length) unlock(room);
      refresh(room);
   });
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
   console.log(`🎯 Server is running on PORT: ${PORT}`);
});
