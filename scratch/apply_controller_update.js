const fs = require('fs');

let content = fs.readFileSync('src/controllers/timetableController.js', 'utf8');

const oldBlock = `        for (const div of allocatedDivisions) {
          const divName = div.name;
          if (!processedFacultyMapping[divName]) processedFacultyMapping[divName] = {};

          for (const sub of formattedSubjects) {
            const subId = sub._id.toString();
            const isLab = sub.subjectType === 'lab' || (Number(sub.practicalHours) || 0) > 0;
            if (!isLab) continue;

            const existingEntry = processedFacultyMapping[divName][subId] || {};
            // 1. Keep Theory Faculty
            let theoryTeacherId = existingEntry.theory;
            if (!theoryTeacherId) {
              const baseCode = (sub.subjectCode || '').replace(/L|Lab/i, '').trim();
              const baseName = (sub.subjectName || '').toLowerCase().replace(/lab/g, '').trim();
              const theorySub = formattedSubjects.find(s =>
                s._id.toString() !== subId &&
                ((Number(s.practicalHours) || 0) === 0 || s.subjectType !== 'lab') &&
                (((s.subjectCode || '').trim() === baseCode) || ((s.subjectName || '').toLowerCase().trim() === baseName))
              );
              if (theorySub && processedFacultyMapping[divName][theorySub._id.toString()]?.theory) {
                theoryTeacherId = processedFacultyMapping[divName][theorySub._id.toString()].theory;
              }
            }

            // 2. Automatically assign Lab Assistant 1 from Theory Faculty
            let labAsst1 = theoryTeacherId || (Array.isArray(existingEntry.lab) ? existingEntry.lab[0] : null);

            // 3. Select Lab Assistant 2 from Import Allotment Records
            let labAsst2 = Array.isArray(existingEntry.lab) && existingEntry.lab[1] ? existingEntry.lab[1] : null;
            if (!labAsst2 || labAsst2 === labAsst1) {
              const subRankings = historicalRankings[subId]?.rankings || [];
              const candidate = subRankings.find(r =>
                r.teacherId !== labAsst1 &&
                teachersJSON.some(t => t._id.toString() === r.teacherId) &&
                (adjustedMaxWorkloads[r.teacherId] !== undefined ? adjustedMaxWorkloads[r.teacherId] >= 2 : true)
              ) || subRankings.find(r => r.teacherId !== labAsst1 && teachersJSON.some(t => t._id.toString() === r.teacherId));

              if (candidate) {
                labAsst2 = candidate.teacherId;
              } else {
                // Fallback: pick any eligible CSE/department faculty not labAsst1
                const fallbackTeacher = teachersJSON.find(t =>
                  t._id.toString() !== labAsst1 &&
                  (adjustedMaxWorkloads[t._id.toString()] !== undefined ? adjustedMaxWorkloads[t._id.toString()] >= 2 : true)
                );
                if (fallbackTeacher) labAsst2 = fallbackTeacher._id.toString();
              }
            }

            processedFacultyMapping[divName][subId] = {
              theory: theoryTeacherId || existingEntry.theory || '',
              lab: [labAsst1 || '', labAsst2 || '']
            };
          }
        }`;

const newBlock = `        const usedAssistantsPerSubject = {};
        for (const div of allocatedDivisions) {
          const divName = div.name;
          if (!processedFacultyMapping[divName]) processedFacultyMapping[divName] = {};

          for (const sub of formattedSubjects) {
            const subId = sub._id.toString();
            if (!usedAssistantsPerSubject[subId]) usedAssistantsPerSubject[subId] = new Set();
            const isLab = sub.subjectType === 'lab' || (Number(sub.practicalHours) || 0) > 0;
            if (!isLab) continue;

            const existingEntry = processedFacultyMapping[divName][subId] || {};
            // 1. Keep Theory Faculty
            let theoryTeacherId = existingEntry.theory;
            if (!theoryTeacherId) {
              const baseCode = (sub.subjectCode || '').replace(/L|Lab/i, '').trim();
              const baseName = (sub.subjectName || '').toLowerCase().replace(/lab/g, '').trim();
              const theorySub = formattedSubjects.find(s =>
                s._id.toString() !== subId &&
                ((Number(s.practicalHours) || 0) === 0 || s.subjectType !== 'lab') &&
                (((s.subjectCode || '').trim() === baseCode) || ((s.subjectName || '').toLowerCase().trim() === baseName))
              );
              if (theorySub && processedFacultyMapping[divName][theorySub._id.toString()]?.theory) {
                theoryTeacherId = processedFacultyMapping[divName][theorySub._id.toString()].theory;
              }
            }

            // 2. Automatically assign Lab Assistant 1 from Theory Faculty
            let labAsst1 = theoryTeacherId || (Array.isArray(existingEntry.lab) ? existingEntry.lab[0] : null);

            // 3. Select Lab Assistant 2 from Import Allotment Records
            let labAsst2 = Array.isArray(existingEntry.lab) && existingEntry.lab[1] ? existingEntry.lab[1] : null;
            if (!labAsst2 || labAsst2 === labAsst1) {
              const subRankings = historicalRankings[subId]?.rankings || [];
              const candidate = subRankings.find(r =>
                r.teacherId !== labAsst1 &&
                !usedAssistantsPerSubject[subId].has(r.teacherId) &&
                teachersJSON.some(t => t._id.toString() === r.teacherId) &&
                (adjustedMaxWorkloads[r.teacherId] !== undefined ? adjustedMaxWorkloads[r.teacherId] >= 2 : true)
              ) || subRankings.find(r =>
                r.teacherId !== labAsst1 &&
                teachersJSON.some(t => t._id.toString() === r.teacherId) &&
                (adjustedMaxWorkloads[r.teacherId] !== undefined ? adjustedMaxWorkloads[r.teacherId] >= 2 : true)
              ) || subRankings.find(r => r.teacherId !== labAsst1 && teachersJSON.some(t => t._id.toString() === r.teacherId));

              if (candidate) {
                labAsst2 = candidate.teacherId;
              } else {
                // Fallback: pick any eligible CSE/department faculty not labAsst1
                const fallbackTeacher = teachersJSON.find(t =>
                  t._id.toString() !== labAsst1 &&
                  !usedAssistantsPerSubject[subId].has(t._id.toString()) &&
                  (adjustedMaxWorkloads[t._id.toString()] !== undefined ? adjustedMaxWorkloads[t._id.toString()] >= 2 : true)
                ) || teachersJSON.find(t =>
                  t._id.toString() !== labAsst1 &&
                  (adjustedMaxWorkloads[t._id.toString()] !== undefined ? adjustedMaxWorkloads[t._id.toString()] >= 2 : true)
                );
                if (fallbackTeacher) labAsst2 = fallbackTeacher._id.toString();
              }
            }

            if (labAsst2) usedAssistantsPerSubject[subId].add(labAsst2);

            processedFacultyMapping[divName][subId] = {
              theory: theoryTeacherId || existingEntry.theory || '',
              lab: [labAsst1 || '', labAsst2 || '']
            };
          }
        }`;

const normalize = s => s.replace(/\r\n/g, '\n');
if (!normalize(content).includes(normalize(oldBlock))) {
  console.error("Could not find oldBlock!");
  process.exit(1);
}

const isCRLF = content.includes('\r\n');
const replacement = isCRLF ? newBlock.replace(/\n/g, '\r\n') : newBlock;
const target = isCRLF ? oldBlock.replace(/\n/g, '\r\n') : oldBlock;

content = content.replace(target, replacement);
fs.writeFileSync('src/controllers/timetableController.js', content, 'utf8');
console.log("Successfully updated timetableController.js with distinct lab assistants per division!");
