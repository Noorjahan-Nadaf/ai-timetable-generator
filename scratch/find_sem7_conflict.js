const jwt = require('jsonwebtoken');

async function test() {
  const mongoose = require('mongoose');
  await mongoose.connect('mongodb://127.0.0.1:27017/ai-timetable-generator');
  const User = require('../src/models/User');
  let admin = await User.findOne({ role: 'admin' }) || await User.findOne();
  const token = jwt.sign({ id: admin._id, role: 'admin' }, 'supersecretkey123', { expiresIn: '30d' });

  for (const sem of [3, 7]) {
    const res = await fetch('http://localhost:5000/api/timetables/generate-ml', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({
        semester: sem,
        branch: 'CSE',
        divisions: [{ name: 'DIV-A', strength: 60 }],
        entryMode: 'dynamic',
        program: 'UG'
      })
    });
    const json = await res.json();
    console.log(`Sem ${sem} (1 division):`, json.data?.message || json.error);

    // Now with 2 divisions
    const res2 = await fetch('http://localhost:5000/api/timetables/generate-ml', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({
        semester: sem,
        branch: 'CSE',
        divisions: [{ name: 'DIV-A', strength: 60 }, { name: 'DIV-B', strength: 60 }],
        entryMode: 'dynamic',
        program: 'UG'
      })
    });
    const json2 = await res2.json();
    console.log(`Sem ${sem} (2 divisions):`, json2.data?.message || json2.error);
  }
  process.exit(0);
}

test();

