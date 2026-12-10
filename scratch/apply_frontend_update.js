const fs = require('fs');

let content = fs.readFileSync('frontend/src/pages/GenerateTimetable.js', 'utf8');

const oldBlock = `                                const semNum = parseInt(config.semester);
                                const isManualSub = [1, 2, 3, 4].includes(semNum) && isMathematicsChemistryOrPhysics(sub, semNum);
                                const showTheorySlots = theorySlotCount > 0 && (entryMode === 'static' || isManualSub);
                                const showLabSlot = hasLabSlot;
                                if (!showTheorySlots && !showLabSlot) return null;
                                const getLabTimeOptions = (semStart, day) => {
                                  if (day === 'Saturday') {
                                    return semStart === '08:00' ? ['08:00', '10:30'] : ['10:30'];
                                  }
                                  return semStart === '08:00'
                                    ? ['08:00', '10:30', '14:30']
                                    : ['10:30', '14:30'];
                                };
                                const addTwoHours = (t) => { const [h, m] = t.split(':').map(Number); const total = h * 60 + m + 120; return \`\${String(Math.floor(total / 60)).padStart(2,'0')}:\${String(total % 60).padStart(2,'0')}\`; };
                                const labSlotIndex = theorySlotCount; // Lab slot stored after theory slots
                                const labBatchNames = showLabSlot
                                  ? getLabBatchNames(sub, div.name, semNum, program)
                                  : [];
                                const numTheorySessions = entryMode === 'static' ? theorySlotCount : Math.max(1, Math.ceil(theorySlotCount / 2));
                                const totalSlots = (showTheorySlots ? numTheorySessions : 0) + labBatchNames.length;
                                return (
                                  <div className="mt-4 pt-3 border-t border-gray-200/80 bg-white/60 -mx-5 -mb-5 p-4 rounded-b-xl">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                      <label className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
                                        <FiClock className="text-indigo-600" /> {entryMode === 'static' ? \`Day & Time Slots (\${totalSlots} slot\${totalSlots > 1 ? 's' : ''} • \${sub.credits || totalSlots} Credit\${totalSlots > 1 ? 's' : ''})\` : (isManualSub ? 'Day & Time Slots (Manual 2-hr Sessions)' : 'Lab Configuration & Assistants')}
                                      </label>
                                      <span className="text-[10px] text-gray-500 font-medium">
                                        {entryMode === 'static' ? '• Fixed timings for Static Entry' : (isManualSub ? '• Manual Day & Time (2 Consecutive Hours)' : '• Automatic Day & Time Scheduling Active')}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                      {/* Theory slots */}
                                      {showTheorySlots && Array.from({ length: numTheorySessions }).map((_, i) => (
                                        <div key={\`theory-\${i}\`} className="bg-white p-2 rounded-lg border border-indigo-100 shadow-xs flex flex-col gap-1.5">
                                          <span className="text-[10px] font-bold text-gray-600 flex items-center gap-1">
                                            {entryMode === 'static' ? (hasLabSlot ? \`Theory Slot \${i + 1}\` : \`Slot \${i + 1}\`) : \`Theory Session \${i + 1}\`}
                                            {entryMode !== 'static' && (
                                              <span className="text-[9px] bg-indigo-50 text-indigo-700 px-1 rounded border border-indigo-200 font-semibold">2 hrs</span>
                                            )}
                                          </span>
                                          <div className="flex gap-1.5">
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-medium outline-none focus:border-indigo-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[i]?.day || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'day', e.target.value)}
                                            >
                                              <option value="">Day</option>
                                              <option value="N/A">N/A</option>
                                              <option value="Monday">Mon</option>
                                              <option value="Tuesday">Tue</option>
                                              <option value="Wednesday">Wed</option>
                                              <option value="Thursday">Thu</option>
                                              <option value="Friday">Fri</option>
                                              <option value="Saturday">Sat</option>
                                            </select>
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-medium outline-none focus:border-indigo-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[i]?.time || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'time', e.target.value)}
                                            >
                                              <option value="">{entryMode === 'static' ? 'Time' : 'Time (2-hr)'}</option>
                                              <option value="N/A">N/A</option>
                                              {entryMode === 'static' ? (
                                                Array.from(new Set([
                                                  ...(startTime === '08:00'
                                                    ? ["08:00", "09:00", "10:30", "11:30", "14:30", "15:30"]
                                                    : ["09:00", "10:30", "11:30", "12:30", "14:30", "15:30"]),
                                                  ...(fixedTimings[div.name]?.[sub._id]?.[i]?.time ? [fixedTimings[div.name][sub._id][i].time] : [])
                                                ])).sort().map(t => (
                                                  <option key={t} value={t}>{t}</option>
                                                ))
                                              ) : (
                                                Array.from(new Set([
                                                  ...getLabTimeOptions(startTime, fixedTimings[div.name]?.[sub._id]?.[i]?.day),
                                                  ...(fixedTimings[div.name]?.[sub._id]?.[i]?.time ? [fixedTimings[div.name][sub._id][i].time] : [])
                                                ])).sort().map(t => (
                                                  <option key={t} value={t}>{t} – {addTwoHours(t)}</option>
                                                ))
                                              )}
                                            </select>
                                          </div>
                                        </div>
                                      ))}
                                      {/* Each batch receives its own two-hour lab timing. */}
                                      {showLabSlot && labBatchNames.map((batchName, batchIndex) => (
                                        <div key={\`lab-\${batchName}\`} className="bg-white p-2 rounded-lg border border-purple-200 shadow-xs flex flex-col gap-1.5">
                                          <span className="text-[10px] font-bold text-purple-700 flex items-center gap-1">
                                            {sub.subjectName} · {batchName === 'Full Class' ? 'Full Class' : batchName}
                                            <span className="text-[9px] bg-purple-50 text-purple-600 px-1 rounded border border-purple-200 font-semibold">2 hrs</span>
                                          </span>
                                          {(() => {
                                            const slotIndex = labSlotIndex + batchIndex;
                                            const batchTiming = fixedTimings[div.name]?.[sub._id]?.[slotIndex] || {};
                                            const labTimeOptions = getLabTimeOptions(startTime, batchTiming.day);
                                            return (
                                              <>
                                                {entryMode === 'static' || isManualSub ? (`;

const newBlock = `                                const semNum = parseInt(config.semester);
                                const isManualSub = [1, 2, 3, 4].includes(semNum) && isMathematicsChemistryOrPhysics(sub, semNum);
                                const showTheorySlots = theorySlotCount > 0 && entryMode === 'static';
                                const showLabSlot = hasLabSlot;
                                if (!showTheorySlots && !showLabSlot) return null;
                                const getLabTimeOptions = (semStart, day) => {
                                  if (day === 'Saturday') {
                                    return semStart === '08:00' ? ['08:00', '10:30'] : ['10:30'];
                                  }
                                  return semStart === '08:00'
                                    ? ['08:00', '10:30', '14:30']
                                    : ['10:30', '14:30'];
                                };
                                const addTwoHours = (t) => { const [h, m] = t.split(':').map(Number); const total = h * 60 + m + 120; return \`\${String(Math.floor(total / 60)).padStart(2,'0')}:\${String(total % 60).padStart(2,'0')}\`; };
                                const labSlotIndex = theorySlotCount; // Lab slot stored after theory slots
                                const labBatchNames = showLabSlot
                                  ? getLabBatchNames(sub, div.name, semNum, program)
                                  : [];
                                const numTheorySessions = theorySlotCount;
                                const totalSlots = (showTheorySlots ? numTheorySessions : 0) + labBatchNames.length;
                                return (
                                  <div className="mt-4 pt-3 border-t border-gray-200/80 bg-white/60 -mx-5 -mb-5 p-4 rounded-b-xl">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                      <label className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
                                        <FiClock className="text-indigo-600" /> {entryMode === 'static' ? \`Day & Time Slots (\${totalSlots} slot\${totalSlots > 1 ? 's' : ''} • \${sub.credits || totalSlots} Credit\${totalSlots > 1 ? 's' : ''})\` : 'Lab Configuration & Assistants'}
                                      </label>
                                      <span className="text-[10px] text-gray-500 font-medium">
                                        {entryMode === 'static' ? '• Fixed timings for Static Entry' : '• Automatic Day & Time Scheduling Active (1 Theory Credit = 1 Hour Slot)'}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                      {/* Theory slots */}
                                      {showTheorySlots && Array.from({ length: numTheorySessions }).map((_, i) => (
                                        <div key={\`theory-\${i}\`} className="bg-white p-2 rounded-lg border border-indigo-100 shadow-xs flex flex-col gap-1.5">
                                          <span className="text-[10px] font-bold text-gray-600 flex items-center gap-1">
                                            {hasLabSlot ? \`Theory Slot \${i + 1}\` : \`Slot \${i + 1}\`}
                                          </span>
                                          <div className="flex gap-1.5">
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-medium outline-none focus:border-indigo-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[i]?.day || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'day', e.target.value)}
                                            >
                                              <option value="">Day</option>
                                              <option value="N/A">N/A</option>
                                              <option value="Monday">Mon</option>
                                              <option value="Tuesday">Tue</option>
                                              <option value="Wednesday">Wed</option>
                                              <option value="Thursday">Thu</option>
                                              <option value="Friday">Fri</option>
                                              <option value="Saturday">Sat</option>
                                            </select>
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-medium outline-none focus:border-indigo-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[i]?.time || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'time', e.target.value)}
                                            >
                                              <option value="">Time</option>
                                              <option value="N/A">N/A</option>
                                              {Array.from(new Set([
                                                ...(startTime === '08:00'
                                                  ? ["08:00", "09:00", "10:30", "11:30", "14:30", "15:30"]
                                                  : ["09:00", "10:30", "11:30", "12:30", "14:30", "15:30"]),
                                                ...(fixedTimings[div.name]?.[sub._id]?.[i]?.time ? [fixedTimings[div.name][sub._id][i].time] : [])
                                              ])).sort().map(t => (
                                                <option key={t} value={t}>{t}</option>
                                              ))}
                                            </select>
                                          </div>
                                        </div>
                                      ))}
                                      {/* Each batch receives its own two-hour lab timing. */}
                                      {showLabSlot && labBatchNames.map((batchName, batchIndex) => (
                                        <div key={\`lab-\${batchName}\`} className="bg-white p-2 rounded-lg border border-purple-200 shadow-xs flex flex-col gap-1.5">
                                          <span className="text-[10px] font-bold text-purple-700 flex items-center gap-1">
                                            {sub.subjectName} · {batchName === 'Full Class' ? 'Full Class' : batchName}
                                            <span className="text-[9px] bg-purple-50 text-purple-600 px-1 rounded border border-purple-200 font-semibold">2 hrs</span>
                                          </span>
                                          {(() => {
                                            const slotIndex = labSlotIndex + batchIndex;
                                            const batchTiming = fixedTimings[div.name]?.[sub._id]?.[slotIndex] || {};
                                            const labTimeOptions = getLabTimeOptions(startTime, batchTiming.day);
                                            return (
                                              <>
                                                {entryMode === 'static' ? (`;

const normalize = s => s.replace(/\r\n/g, '\n');
if (!normalize(content).includes(normalize(oldBlock))) {
  console.error("Could not find oldBlock in GenerateTimetable.js!");
  process.exit(1);
}

const isCRLF = content.includes('\r\n');
const replacement = isCRLF ? newBlock.replace(/\n/g, '\r\n') : newBlock;
const target = isCRLF ? oldBlock.replace(/\n/g, '\r\n') : oldBlock;

content = content.replace(target, replacement);
fs.writeFileSync('frontend/src/pages/GenerateTimetable.js', content, 'utf8');
console.log("Successfully updated GenerateTimetable.js!");
