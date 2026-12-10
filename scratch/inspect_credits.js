const mongoose = require('mongoose');

mongoose.connect('mongodb://127.0.0.1:27017/ai-timetable-generator').then(async () => {
  const Subject = require('../src/models/Subject');
  const subs = await Subject.find({
    semester: { $in: [1, 3, 5, 7] },
    department: 'CSE',
    $or: [{ program: 'UG' }, { program: { $exists: false } }, { program: null }]
  }).sort({ semester: 1, subjectCode: 1 });

  subs.forEach(s => {
    console.log(`Sem ${s.semester} | ${s.subjectCode} | ${s.subjectName} | Credits: ${s.credits} | L: ${s.lectureHours} | T: ${s.tutorialHours} | P: ${s.practicalHours} | Type: ${s.subjectType}`);
  });
  process.exit(0);
}).catch(err => {
  console.error(err);
  process.exit(1);
});
