const mongoose = require('mongoose');

mongoose.connect('mongodb://127.0.0.1:27017/ai-timetable-generator').then(async () => {
  const Room = require('../src/models/Room');
  const rooms = await Room.find();
  console.log('Total rooms:', rooms.length);
  rooms.forEach(r => console.log(`Room: ${r.roomNumber} | Cap: ${r.capacity} | Program: ${r.program}`));
  process.exit(0);
});
