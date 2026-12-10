const mongoose = require('mongoose');
require('dotenv').config();
const Subject = require('../src/models/Subject');

async function check() {
  await mongoose.connect(process.env.MONGODB_URI);
  for (const sem of [1, 3, 5, 7]) {
    const subs = await Subject.find({ semester: sem }).lean();
    console.log(`=== SEMESTER ${sem} ===`);
    subs.forEach(s => {
      console.log(`${s.subjectCode} | ${s.subjectName} | type:${s.subjectType} | L:${s.lectureHours} T:${s.tutorialHours} P:${s.practicalHours} | batches:${s.numberOfBatches} | fullClass:${s.isFullClassLab}`);
    });
  }
  await mongoose.disconnect();
}
check();
