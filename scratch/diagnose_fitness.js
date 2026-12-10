const jwt = require('jsonwebtoken');

const token = jwt.sign({ id: '65f1a2b3c4d5e6f7a8b9c0d1', role: 'admin' }, 'supersecretkey123', { expiresIn: '30d' });

async function diagnose() {
  const mongoose = require('mongoose');
  await mongoose.connect('mongodb://127.0.0.1:27017/ai-timetable-generator');
  const User = require('../src/models/User');
  let admin = await User.findOne({ role: 'admin' }) || await User.findOne();
  const validToken = jwt.sign({ id: admin._id, role: 'admin' }, 'supersecretkey123', { expiresIn: '30d' });

  for (const sem of [3, 7]) {
    console.log(`\n================ Diagnosing Sem ${sem} ================`);
    const res = await fetch('http://localhost:5000/api/timetables/generate-ml', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${validToken}`
      },
      body: JSON.stringify({
        semester: sem,
        branch: 'CSE',
        divisions: [
          { name: 'DIV-A', strength: 60 },
          { name: 'DIV-B', strength: 60 }
        ],
        entryMode: 'dynamic',
        fixedTimings: {},
        program: 'UG'
      })
    });
    const json = await res.json();
    console.log(`Sem ${sem} status:`, res.status, 'message:', json.data?.message || json.error);
    if (json.data?.conflicts) {
      console.log(`Sem ${sem} conflicts detail:`, JSON.stringify(json.data.conflicts, null, 2));
    }
  }
  process.exit(0);
}

diagnose().catch(err => {
  console.error(err);
  process.exit(1);
});
