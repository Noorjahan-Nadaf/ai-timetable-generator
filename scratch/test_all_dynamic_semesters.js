const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

const connectDB = require('../src/config/db');
const Subject = require('../src/models/Subject');
const Teacher = require('../src/models/Teacher');
const Room = require('../src/models/Room');
const Lab = require('../src/models/Lab');
const Timetable = require('../src/models/Timetable');
const User = require('../src/models/User');

async function runDynamicEndToEndTest() {
  await connectDB();
  console.log('MongoDB connected successfully for E2E verification.');

  await Timetable.deleteMany({});
  console.log('Cleaned previous timetable runs from MongoDB for clean E2E test.');

  const adminUser = await User.findOne({ role: 'admin' }) || await User.findOne();
  if (!adminUser) {
    console.error('No admin user found!');
    process.exit(1);
  }

  // We need an auth token or we can call timetableController directly or login/jwt
  const jwt = require('jsonwebtoken');
  const token = jwt.sign({ id: adminUser._id }, process.env.JWT_SECRET || 'secret123', { expiresIn: '1h' });

  const testSemesters = [1, 3, 5, 7];
  const summaryResults = [];

  for (const sem of testSemesters) {
    console.log(`\n======================================================================`);
    console.log(`TESTING DYNAMIC ENTRY GENERATION FOR SEMESTER ${sem} (CSE)`);
    console.log(`======================================================================`);

    const subjects = await Subject.find({ semester: sem, branch: 'CSE' });
    if (!subjects.length) {
      console.warn(`No subjects found for Semester ${sem}! Skipping...`);
      continue;
    }

    const divisions = [
      { name: 'DIV-A', strength: 60 },
      { name: 'DIV-B', strength: 60 }
    ];

    const payload = {
      semester: sem,
      branch: 'CSE',
      divisions: divisions,
      entryMode: 'dynamic',
      facultyMapping: {},
      fixedTimings: {},
      facultyMaxWorkloads: {}
    };

    console.log(`Sending POST /api/timetables/generate-ml for Sem ${sem}...`);
    const resp = await fetch('http://127.0.0.1:5000/api/timetables/generate-ml', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    if (!resp.ok) {
      const errText = await resp.text();
      console.error(`❌ HTTP Error ${resp.status} for Sem ${sem}: ${errText}`);
      summaryResults.push({ semester: sem, status: 'FAILED', error: `HTTP ${resp.status}: ${errText}` });
      continue;
    }

    const data = await resp.json();
    const rawSchedules = data.data?.rawSchedules || data.rawSchedules || {};
    const conflicts = data.data?.conflicts !== undefined ? data.data.conflicts : (data.conflicts !== undefined ? data.conflicts : 0);
    console.log(`✔ Generation Succeeded! Message: "${data.message || data.data?.message}" | Conflicts: ${conflicts}`);
    const divNames = Object.keys(rawSchedules);
    console.log(`Divisions generated: ${divNames.join(', ')}`);

    let totalEntries = 0;
    let theory1HrSlots = 0;
    let lab2HrSlots = 0;
    let batchClashes = 0;
    let facultyClashes = 0;
    let roomClashes = 0;

    // Verify constraints across schedules
    const occupiedFacultySlots = {}; // key: `${facultyId}_${day}_${time}`
    const occupiedRoomSlots = {};    // key: `${roomId}_${day}_${time}`
    const occupiedBatchSlots = {};   // key: `${div}_${batch}_${day}_${time}`

    // Let's also check theory credits mapping
    const subjectCreditCheck = {};
    for (const sub of subjects) {
      subjectCreditCheck[sub._id.toString()] = {
        name: sub.subjectName,
        code: sub.subjectCode,
        theoryCredits: sub.theoryHours || sub.lectureCredits || 0,
        practicalHours: sub.practicalHours || 0,
        observed1HrSlots: { 'DIV-A': 0, 'DIV-B': 0 },
        observedLabSlots: { 'DIV-A': 0, 'DIV-B': 0 }
      };
    }

    for (const divName of divNames) {
      const schedule = rawSchedules[divName] || [];
      totalEntries += schedule.length;

      for (const entry of schedule) {
        const subId = entry.subject?._id?.toString() || entry.subject?.id?.toString() || entry.subjectId;
        const isLab = entry.batch && entry.batch.batchName;

        if (!isLab) {
          theory1HrSlots++;
          if (subjectCreditCheck[subId]) {
            subjectCreditCheck[subId].observed1HrSlots[divName]++;
          }
        } else {
          lab2HrSlots++;
          if (subjectCreditCheck[subId]) {
            subjectCreditCheck[subId].observedLabSlots[divName]++;
          }
        }

        // Check clashes
        const slotKeyTime = `${entry.day}_${entry.startTime}`;
        
        // Batch clash
        if (isLab) {
          const bKey = `${divName}_${entry.batch.batchName}_${slotKeyTime}`;
          if (occupiedBatchSlots[bKey]) {
            batchClashes++;
            console.error(`  ❌ Batch Clash: ${bKey} already occupied by ${occupiedBatchSlots[bKey]}!`);
          } else {
            occupiedBatchSlots[bKey] = `${entry.subject?.subjectCode || entry.subject?.subjectName}`;
          }
        }

        // Check if this entry is an elective (electives are shared across divisions)
        const isElective = entry.session?.type === 'elective_group' ||
          (entry.subject?.subjectCategory && entry.subject.subjectCategory.includes('Elective')) ||
          entry.subject?.subjectType === 'elective' ||
          entry.subject?.elective ||
          (entry.subject?.subjectCode || '').startsWith('22UCSE') ||
          (entry.subject?.subjectCode || '').startsWith('22UCSO');

        // Room clash
        const roomName = entry.room?.roomNumber || entry.room?.roomName || entry.room?.assignedRoom || entry.assignedRoom || entry.room;
        if (roomName) {
          const rKey = `${roomName}_${slotKeyTime}`;
          if (occupiedRoomSlots[rKey]) {
            const prev = occupiedRoomSlots[rKey];
            // If it's the exact same elective subject shared across divisions, it's a combined lecture
            if (isElective && prev.isElective && prev.subjectCode === (entry.subject?.subjectCode || entry.subject?.subjectName)) {
              // Valid shared elective session across divisions
            } else {
              roomClashes++;
              console.error(`  ❌ Room Clash: Room ${roomName} at ${slotKeyTime} for both ${prev.desc} and ${entry.subject?.subjectCode || entry.subject?.subjectName} (${divName})!`);
            }
          } else {
            occupiedRoomSlots[rKey] = {
              desc: `${entry.subject?.subjectCode || entry.subject?.subjectName} (${divName})`,
              isElective,
              subjectCode: entry.subject?.subjectCode || entry.subject?.subjectName
            };
          }
        }

        // Faculty clash
        const facultyList = Array.isArray(entry.faculty) ? entry.faculty : (entry.faculty ? [entry.faculty] : []);
        for (const fac of facultyList) {
          const facId = fac._id?.toString() || fac.id?.toString() || fac.name;
          if (facId) {
            const fKey = `${facId}_${slotKeyTime}`;
            if (occupiedFacultySlots[fKey]) {
              const prev = occupiedFacultySlots[fKey];
              if (isElective && prev.isElective && prev.subjectCode === (entry.subject?.subjectCode || entry.subject?.subjectName)) {
                // Valid shared elective session across divisions
              } else {
                facultyClashes++;
                console.error(`  ❌ Faculty Clash: Faculty ${fac.name || facId} at ${slotKeyTime} for both ${prev.desc} and ${entry.subject?.subjectCode || entry.subject?.subjectName} (${divName})!`);
              }
            } else {
              occupiedFacultySlots[fKey] = {
                desc: `${entry.subject?.subjectCode || entry.subject?.subjectName} (${divName})`,
                isElective,
                subjectCode: entry.subject?.subjectCode || entry.subject?.subjectName
              };
            }
          }
        }
      }
    }

    console.log(`Total Schedule Entries: ${totalEntries} (Theory: ${theory1HrSlots}, Lab entries: ${lab2HrSlots})`);
    console.log(`Clashes Detected: Batch Clashes = ${batchClashes}, Faculty Clashes = ${facultyClashes}, Room Clashes = ${roomClashes}`);

    // Specific semester checks
    let semSpecificPassed = true;
    if (sem === 1) {
      // Chemistry and Principles of C Programming rotating simultaneously across 2 batches
      console.log('Verifying Sem 1 simultaneous rotation...');
      const chemOrPop = Object.values(subjectCreditCheck).filter(s => s.code.includes('CHE') || s.code.includes('POP') || s.name.toLowerCase().includes('chemistry') || s.name.toLowerCase().includes('programming'));
      for (const item of chemOrPop) {
        console.log(`  - ${item.code} (${item.name}): Observed Lab Slots DIV-A=${item.observedLabSlots['DIV-A']}, DIV-B=${item.observedLabSlots['DIV-B']}`);
      }
    } else if (sem === 3) {
      // Data Structures, Digital Systems, Unix Shell rotating across 3 batches
      console.log('Verifying Sem 3 3-batch rotating labs...');
      const sem3Labs = Object.values(subjectCreditCheck).filter(s => s.observedLabSlots['DIV-A'] > 0);
      for (const item of sem3Labs) {
        console.log(`  - ${item.code} (${item.name}): Observed Lab Slots DIV-A=${item.observedLabSlots['DIV-A']}, DIV-B=${item.observedLabSlots['DIV-B']}`);
      }
    } else if (sem === 5) {
      // DBMS & Python rotating across 2 batches, DIP theory only
      console.log('Verifying Sem 5 DBMS/Python rotation & DIP theory-only...');
      const dip = Object.values(subjectCreditCheck).find(s => s.code.includes('523') || s.name.toLowerCase().includes('image'));
      if (dip) {
        const dipLabCount = dip.observedLabSlots['DIV-A'] + dip.observedLabSlots['DIV-B'];
        console.log(`  - DIP (${dip.code}): Theory Slots DIV-A=${dip.observed1HrSlots['DIV-A']}, Lab Slots=${dipLabCount} (Must be 0)`);
        if (dipLabCount > 0) {
          console.error('  ❌ DIP has lab slots when it should be theory-only!');
          semSpecificPassed = false;
        } else {
          console.log('  ✔ DIP is theory-only as required.');
        }
      }
    } else if (sem === 7) {
      // CNS Lab across 3 batches
      console.log('Verifying Sem 7 CNS lab 3 batches...');
      const cns = Object.values(subjectCreditCheck).find(s => s.code.includes('700') || s.code.includes('701') || s.name.toLowerCase().includes('cns'));
      if (cns) {
        console.log(`  - CNS (${cns.code}): Lab Slots DIV-A=${cns.observedLabSlots['DIV-A']}, DIV-B=${cns.observedLabSlots['DIV-B']}`);
      }
    }

    // Now test database persistence: /api/timetables/save-ml
    console.log(`Testing MongoDB persistence via /api/timetables/save-ml for Sem ${sem}...`);
    const saveResp = await fetch('http://127.0.0.1:5000/api/timetables/save-ml', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        semester: sem,
        branch: 'CSE',
        program: 'UG',
        rawSchedules: rawSchedules
      })
    });

    if (!saveResp.ok) {
      const saveErr = await saveResp.text();
      console.error(`❌ Save Timetable failed for Sem ${sem}: ${saveErr}`);
      summaryResults.push({ semester: sem, status: 'SAVE_FAILED', error: saveErr });
      continue;
    }

    const saveData = await saveResp.json();
    console.log(`✔ Timetable persisted in MongoDB! Saved ${saveData.count || saveData.savedTimetables?.length || 'all'} records.`);

    // Verify stored records in MongoDB
    const persistedDocs = await Timetable.find({ semester: sem, program: 'UG' });
    console.log(`✔ Found ${persistedDocs.length} saved timetable documents in MongoDB collection for Sem ${sem}.`);

    const passed = (batchClashes === 0 && facultyClashes === 0 && roomClashes === 0 && semSpecificPassed);
    summaryResults.push({
      semester: sem,
      status: passed ? 'PASSED' : 'CONFLICTS_FOUND',
      batchClashes,
      facultyClashes,
      roomClashes,
      totalEntries,
      persistedCount: persistedDocs.length
    });
  }

  console.log(`\n======================================================================`);
  console.log(`FINAL E2E VERIFICATION SUMMARY`);
  console.log(`======================================================================`);
  console.table(summaryResults);

  process.exit(0);
}

runDynamicEndToEndTest().catch(err => {
  console.error('Fatal error during E2E verification:', err);
  process.exit(1);
});
