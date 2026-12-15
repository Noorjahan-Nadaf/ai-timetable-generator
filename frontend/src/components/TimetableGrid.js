import React from 'react';

const TimetableGrid = ({ schedule, timetable }) => {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const has1230Slot = (schedule || []).some(s => s.startTime === '12:30');
  const has0800Slot = (schedule || []).some(s => s.startTime === '08:00');
  const is8amStart = timetable?.settings?.college_start_time === '08:00' || has0800Slot;

  const gridSlots = [
    ...(is8amStart ? [{ start: '08:00', end: '09:00', type: 'class' }] : []),
    { start: '09:00', end: '10:00', type: 'class' },
    { start: '10:00', end: '10:30', type: 'short_break', label: 'T E A   B R E A K' },
    { start: '10:30', end: '11:30', type: 'class' },
    { start: '11:30', end: '12:30', type: 'class' },
    ...(has1230Slot ? [
      { start: '12:30', end: '13:30', type: 'class' },
      { start: '13:30', end: '14:30', type: 'lunch_break', label: 'L U N C H   B R E A K' }
    ] : [
      { start: '12:30', end: '14:30', type: 'lunch_break', label: 'L U N C H   B R E A K' }
    ]),
    { start: '14:30', end: '15:30', type: 'class' },
    { start: '15:30', end: '16:30', type: 'class' },
  ];

  const formatTime = (timeStr) => {
    const [hrs, mins] = timeStr.split(':');
    let h = parseInt(hrs);
    const ampm = h >= 12 ? 'PM' : 'AM';
    if (h > 12) h -= 12;
    return `${h}:${mins} ${ampm}`;
  };

  const getSessions = (day, slotStart) => {
    return schedule.filter(s => s.day === day && s.startTime === slotStart);
  };

  const getSlotSpan = (session) => {
    if (!session) return 1;
    const startIndex = gridSlots.findIndex(s => s.start === session.startTime);
    const endIndex = gridSlots.findIndex(s => s.end === session.endTime);
    if (startIndex === -1 || endIndex === -1) return 1;
    
    // Count how many non-break slots are covered by this session
    let span = 0;
    for (let i = startIndex; i <= endIndex; i++) {
      if (gridSlots[i].type !== 'short_break' && gridSlots[i].type !== 'lunch_break') {
        span++;
      }
    }
    return span > 0 ? span : 1;
  };

  // Extract unique subjects for the bottom table
  const uniqueSubjectsMap = new Map();
  schedule.forEach(session => {
    if (!session.subject) return;
    const code = session.subject.subjectCode || 'TBD';
    const facNames = Array.isArray(session.faculty) 
      ? session.faculty.map(f => f?.name || 'Unknown').join(' & ') 
      : session.faculty?.name || 'TBD';

    if (!uniqueSubjectsMap.has(code)) {
      uniqueSubjectsMap.set(code, {
        code: code,
        title: session.subject.subjectName,
        credits: session.subject.credits || '-',
        ltp: `${session.subject.lectureHours || 0}-${session.subject.tutorialHours || 0}-${session.subject.practicalHours || 0}`,
        instructors: new Set([facNames])
      });
    } else {
      uniqueSubjectsMap.get(code).instructors.add(facNames);
    }
  });

  const uniqueSubjects = Array.from(uniqueSubjectsMap.values()).map(s => ({
    ...s,
    instructors: Array.from(s.instructors).join(' / ')
  }));

  const skipSlots = {
    Monday: 0, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0
  };

  const rawRoom = timetable?.division?.assignedRoom || timetable?.settings?.assignedRoom || timetable?.roomAllocations?.assignedRoom || timetable?.assignedRoom || schedule?.find(e => e?.room?.roomNumber && e?.type !== 'lab')?.room?.roomNumber;
  const displayRoom = rawRoom ? (
    String(rawRoom).toLowerCase().includes('seminar') ? 'CSE Seminar Hall' :
    (String(rawRoom).startsWith('Room') || String(rawRoom).startsWith('PG') || String(rawRoom).startsWith('R') ? String(rawRoom) : `Room ${rawRoom}`)
  ) : null;

  return (
    <div className="flex flex-col gap-4 pdf-single-page print:gap-2">
      <div className="pdf-grid-section flex flex-col gap-4 print:gap-2">
      {timetable && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-indigo-50/90 via-purple-50/50 to-white p-3.5 rounded-xl border border-indigo-100 shadow-2xs">
          {/* Left Corner Division, Student Count & Room */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="bg-gradient-to-r from-indigo-700 to-indigo-900 text-white font-extrabold text-xs px-3 py-1 rounded-lg shadow-2xs">
              Division: {timetable.division?.divisionName || 'DIV-A'}
            </span>
            <span className="bg-white text-indigo-900 font-bold text-xs px-2.5 py-0.5 rounded-full border border-indigo-200 shadow-2xs">
              👥 {timetable.division?.strength || 60} Students
            </span>
            {displayRoom && displayRoom !== 'No Room Assigned' ? (
              <span className="text-xs font-bold text-indigo-950 bg-amber-100/90 border border-amber-300 px-3 py-1 rounded-lg shadow-2xs flex items-center gap-1.5">
                <span>🏢 Assigned Room:</span>
                <span className="font-black text-indigo-950">{displayRoom}</span>
              </span>
            ) : (
              <span className="text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 px-3 py-1 rounded-lg shadow-2xs flex items-center gap-1.5">
                <span>⚠️ No Room Assigned</span>
              </span>
            )}
            <span className="text-[10px] font-extrabold text-purple-700 bg-purple-100/70 px-2 py-0.5 rounded-full border border-purple-200">
              {timetable.division?.program || 'UG'}
            </span>
          </div>

          <div className="text-right">
            <span className="text-xs font-extrabold text-indigo-900">Semester {timetable.semester} Timetable</span>
          </div>
        </div>
      )}

      <div className="overflow-x-auto bg-white rounded shadow border border-gray-300 p-2 print:overflow-visible print:border-none print:shadow-none print:p-0">
        <table className="w-full border-collapse border border-gray-400 text-sm timetable-grid-table">
          <thead>
            <tr className="bg-gray-100">
              <th className="border border-gray-400 p-2 w-32 bg-indigo-50/80 text-center">
                <div className="flex flex-col items-center gap-1">
                  <span className="text-xs font-black text-indigo-950">
                    {timetable?.division?.divisionName || 'Division'}
                  </span>
                  {displayRoom && displayRoom !== 'No Room Assigned' ? (
                    <span className="text-[10px] font-black text-indigo-950 bg-amber-100/90 border border-amber-300 px-1.5 py-0.5 rounded shadow-2xs">
                      🏢 {displayRoom}
                    </span>
                  ) : (
                    <span className="text-[9px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded shadow-2xs">
                      ⚠️ No Room
                    </span>
                  )}
                  {timetable?.division?.strength && (
                    <span className="text-[9px] font-bold text-gray-600 bg-white px-1.5 py-0.2 rounded border border-gray-200 shadow-2xs">
                      {timetable.division.strength} Students
                    </span>
                  )}
                  <span className="text-[9px] font-bold text-gray-500 uppercase">Day \ Time</span>
                </div>
              </th>
              {gridSlots.map((slot, i) => (
                <th key={i} className="border border-gray-400 p-2 min-w-[120px] font-semibold text-center">
                  <div className="flex flex-col">
                    <span>{formatTime(slot.start)} to</span>
                    <span>{formatTime(slot.end)}</span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day, dayIndex) => (
              <tr key={day} className="h-20 hover:bg-gray-50 transition-colors">
                <td className="border border-gray-400 p-2 font-bold text-center bg-gray-50">
                  {day.substring(0, 3)}
                </td>
                
                {gridSlots.map((slot, slotIndex) => {
                  if (slot.type === 'short_break' || slot.type === 'lunch_break') {
                    if (dayIndex === 0) {
                      return (
                        <td 
                          key={slotIndex} 
                          rowSpan={days.length} 
                          className="border border-gray-400 bg-gray-100 text-center text-gray-700 font-bold w-12 tracking-[0.2em]"
                        >
                          <div className="flex items-center justify-center h-full">
                            <span style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>
                              {slot.label}
                            </span>
                          </div>
                        </td>
                      );
                    }
                    return null;
                  }

                  if (skipSlots[day] > 0) {
                    skipSlots[day]--;
                    return null;
                  }

                  const sessions = getSessions(day, slot.start);
                  if (sessions.length > 0) {
                    const span = getSlotSpan(sessions[0]);
                    skipSlots[day] = span - 1;
                    
                    const isLabGroup = sessions.length > 1 || sessions.some(session =>
                      session.type === 'lab' ||
                      (session.batch && session.batch.batchName) ||
                      session.subject?.subjectType === 'lab' ||
                      (session.subject?.practicalHours || 0) > 0
                    );
                    
                    return (
                      <td 
                        key={slotIndex} 
                        colSpan={span} 
                        className="border border-gray-400 p-2 text-center align-middle hover:bg-blue-50 transition-colors"
                      >
                        <div className="flex flex-col items-center justify-center gap-1.5 text-xs p-1">
                          {isLabGroup ? (
                            <div className="flex flex-col gap-1.5 w-full">
                              {sessions.map((s, sIdx) => {
                                const code = s.subject?.subjectCode || s.subject?.subjectName || '';
                                const bName = s.batch?.batchName;
                                const roomName = s.labRoom?.labName || s.room?.labName || s.room?.roomNumber || 'Lab';
                                const facList = Array.isArray(s.faculty)
                                  ? s.faculty.map(f => f?.name || f?.toString()).join(', ')
                                  : (s.faculty?.name || 'Faculty TBD');

                                return (
                                  <div key={sIdx} className="bg-indigo-50/80 border border-indigo-100 rounded-lg p-1.5 flex flex-col items-center shadow-2xs">
                                    <div className="font-extrabold text-indigo-900 flex items-center gap-1">
                                      <span>{s.subject?.subjectName || code}</span>
                                      {s.subject?.subjectCode && <span className="font-mono text-[10px]">{s.subject.subjectCode}</span>}
                                      {bName && <span className="bg-indigo-600 text-white text-[10px] px-1.5 py-0.5 rounded font-black">{bName}</span>}
                                    </div>
                                    {s.startTime && s.endTime && (
                                      <span className="text-[10px] font-semibold text-gray-600">
                                        {formatTime(s.startTime)} – {formatTime(s.endTime)}
                                      </span>
                                    )}
                                    <span className="text-[11px] text-gray-700 font-semibold mt-0.5">
                                      📍 {roomName}
                                    </span>
                                    <span className="text-[10px] text-indigo-700 font-bold italic text-center">
                                      👨‍🏫 {facList}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            sessions.map((s, idx) => (
                              <React.Fragment key={idx}>
                                <span className="font-bold text-gray-800 text-sm">
                                  {s.subject?.subjectCode || s.subject?.subjectName}
                                </span>
                                {s.room && s.room.roomNumber && (
                                  <span className="text-gray-600 font-semibold">
                                    (R N {s.room.roomNumber.replace('R', '')})
                                  </span>
                                )}
                                {s.faculty && (Array.isArray(s.faculty) ? s.faculty.map(f => f?.name).join(', ') : s.faculty.name) && (
                                  <span className="text-gray-500 italic mt-0.5">
                                    {Array.isArray(s.faculty) ? s.faculty.map(f => f?.name).join(', ') : s.faculty.name}
                                  </span>
                                )}
                                {idx < sessions.length - 1 && <span className="text-gray-400 my-1 border-b border-gray-300 w-full block"></span>}
                              </React.Fragment>
                            ))
                          )}
                        </div>
                      </td>
                    );
                  }

                  return (
                    <td key={slotIndex} className="border border-gray-400 p-2"></td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </div>

      <div className="pdf-courses-section overflow-x-auto bg-white rounded shadow border border-gray-300 p-2 mt-4 print:overflow-visible print:border-none print:shadow-none print:p-0 print:mt-2">
        <table className="w-full border-collapse border border-gray-400 text-sm">
          <thead>
            <tr className="bg-gray-100">
              <th className="border border-gray-400 p-2 text-left font-bold w-32">Course Code</th>
              <th className="border border-gray-400 p-2 text-left font-bold">Course Title</th>
              <th className="border border-gray-400 p-2 text-center font-bold w-20">Credits</th>
              <th className="border border-gray-400 p-2 text-center font-bold w-24">L-T-P</th>
              <th className="border border-gray-400 p-2 text-left font-bold w-64">Course Instructor</th>
            </tr>
          </thead>
          <tbody>
            {uniqueSubjects.map((sub, i) => (
              <tr key={i} className="hover:bg-gray-50">
                <td className="border border-gray-400 p-2 font-semibold text-gray-800">{sub.code}</td>
                <td className="border border-gray-400 p-2 text-gray-800">{sub.title}</td>
                <td className="border border-gray-400 p-2 text-center text-gray-700">{sub.credits}</td>
                <td className="border border-gray-400 p-2 text-center text-gray-700">{sub.ltp}</td>
                <td className="border border-gray-400 p-2 text-gray-800 italic">{sub.instructors}</td>
              </tr>
            ))}
            {uniqueSubjects.length > 0 && (
              <tr className="bg-gray-50 font-bold">
                <td colSpan="2" className="border border-gray-400 p-2 text-right">Total</td>
                <td className="border border-gray-400 p-2 text-center">
                  {uniqueSubjects.reduce((acc, curr) => acc + (parseInt(curr.credits) || 0), 0)}
                </td>
                <td colSpan="2" className="border border-gray-400 p-2"></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default TimetableGrid;
