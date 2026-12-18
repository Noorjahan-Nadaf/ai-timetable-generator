import React, { useState, useEffect } from 'react';
import { FiMove, FiAlertCircle, FiX, FiLock } from 'react-icons/fi';
import {
  tryMoveFlatScheduleSlot,
  isValidSlotForDay,
  isLabSession,
  resolveTwoHourWindow,
  getUniqueFacultyAndAssistantNames,
  collectLockedLabSubjectKeys,
  isFlatSlotLocked,
  isOpenElectiveSubject,
  buildLockedSlotMessage,
} from '../utils/timetableDragUtils';

const TimetableGrid = ({
  schedule,
  timetable,
  isEditing = false,
  onScheduleChange,
  otherTimetables = [],
  keep1230Column = false,
}) => {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const has1230Slot = (schedule || []).some(s => s.startTime === '12:30') || (isEditing && keep1230Column);
  const has0800Slot = (schedule || []).some(s => s.startTime === '08:00');
  const is8amStart = timetable?.settings?.college_start_time === '08:00' || has0800Slot;

  const [dragSource, setDragSource] = useState(null);
  const [hoverTarget, setHoverTarget] = useState(null);
  const [hoverValidation, setHoverValidation] = useState(null);
  const [dragError, setDragError] = useState(null);
  const [moveFeedback, setMoveFeedback] = useState(null);

  useEffect(() => {
    if (!isEditing) {
      setDragSource(null);
      setHoverTarget(null);
      setHoverValidation(null);
      setDragError(null);
      setMoveFeedback(null);
    }
  }, [isEditing]);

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

  // Extract unique subjects for the bottom table (including all selected lab assistants)
  const uniqueSubjectsMap = new Map();
  schedule.forEach(session => {
    if (!session.subject) return;
    const code = session.subject.subjectCode || 'TBD';
    const personNames = getUniqueFacultyAndAssistantNames(session);
    const facNames = personNames.length > 0 ? personNames.join(' & ') : 'TBD';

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
  const isDenseForPrint = uniqueSubjects.length >= 12 || (schedule || []).filter((s) => isLabSession(s)).length >= 10;

  const skipSlots = {
    Monday: 0, Tuesday: 0, Wednesday: 0, Thursday: 0, Friday: 0, Saturday: 0
  };

  const rawRoom = timetable?.division?.assignedRoom || timetable?.settings?.assignedRoom || timetable?.roomAllocations?.assignedRoom || timetable?.assignedRoom || schedule?.find(e => e?.room?.roomNumber && e?.type !== 'lab')?.room?.roomNumber;
  const displayRoom = rawRoom ? (
    String(rawRoom).toLowerCase().includes('seminar') ? 'CSE Seminar Hall' :
    (String(rawRoom).startsWith('Room') || String(rawRoom).startsWith('PG') || String(rawRoom).startsWith('R') ? String(rawRoom) : `Room ${rawRoom}`)
  ) : null;

  const divisionName = timetable?.division?.divisionName || timetable?.roomAllocations?.divisionName || '';
  const timetableProgram = timetable?.program || timetable?.division?.program || 'UG';
  const lockedLabKeys = collectLockedLabSubjectKeys(schedule || [], timetable?.semester, timetableProgram);

  const evaluateDrop = (sourceObj, targetDay, targetStartTime) => {
    return tryMoveFlatScheduleSlot({
      schedule: schedule || [],
      source: sourceObj,
      target: { day: targetDay, startTime: targetStartTime },
      semester: timetable?.semester,
      program: timetableProgram,
      is8amStart,
      has1230Slot,
      currentTimetableId: timetable?._id,
      currentDivisionName: divisionName,
      otherTimetables,
    });
  };

  const executeMove = (sourceObj, targetDay, targetStartTime) => {
    if (!isEditing || !sourceObj) return;
    if (sourceObj.day === targetDay && sourceObj.startTime === targetStartTime && !sourceObj.batchKey && !sourceObj.batchName) {
      setDragSource(null);
      setHoverTarget(null);
      setHoverValidation(null);
      return;
    }

    const res = evaluateDrop(sourceObj, targetDay, targetStartTime);
    setDragSource(null);
    setHoverTarget(null);
    setHoverValidation(null);

    if (!res.valid) {
      setDragError(res.reason || 'Cannot move class to this slot due to a conflict.');
      return;
    }

    setDragError(null);
    const swapMsg =
      res.swapMode === 'lab_theory_swap' || res.swapMode === 'theory_lab_swap'
        ? `Swapped combined lab block and theory slots between ${sourceObj.day} and ${targetDay}`
        : res.swapped
          ? `Swapped slots with ${targetDay} ${formatTime(targetStartTime)}`
          : `Moved class to ${targetDay} ${formatTime(targetStartTime)}`;
    setMoveFeedback(swapMsg);
    if (onScheduleChange) {
      onScheduleChange(res.schedule);
    }
  };

  const handleSlotDragStart = (e, day, startTime, isLab, isLockedSlot = false, firstLockedSession = null) => {
    if (!isEditing) return;
    if (isLockedSlot) {
      e.preventDefault();
      setDragError(buildLockedSlotMessage(firstLockedSession || 'This subject'));
      return;
    }
    const payload = { day, startTime, isLab };
    setDragSource(payload);
    setDragError(null);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    }
  };

  const handleCellDragOver = (e, day, startTime) => {
    if (!isEditing || !dragSource) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (!hoverTarget || hoverTarget.day !== day || hoverTarget.startTime !== startTime) {
      setHoverTarget({ day, startTime });
      setHoverValidation(evaluateDrop(dragSource, day, startTime));
    }
  };

  const handleCellDrop = (e, day, startTime) => {
    if (!isEditing) return;
    e.preventDefault();
    let src = dragSource;
    if (!src && e.dataTransfer) {
      try {
        src = JSON.parse(e.dataTransfer.getData('text/plain'));
      } catch (_) {
        src = null;
      }
    }
    if (!src) return;
    executeMove(src, day, startTime);
  };

  const handleCellDragEnd = () => {
    setDragSource(null);
    setHoverTarget(null);
    setHoverValidation(null);
  };

  const handleCellClickInEdit = (day, startTime, sessionsInCell, isLab, isLockedSlot = false) => {
    if (!isEditing) return;
    if (dragSource) {
      if (dragSource.day === day && dragSource.startTime === startTime) {
        setDragSource(null);
        setHoverTarget(null);
        setHoverValidation(null);
        return;
      }
      executeMove(dragSource, day, startTime);
      return;
    }
    if (isLockedSlot) {
      setDragError(buildLockedSlotMessage(sessionsInCell?.[0] || 'This subject'));
      return;
    }
    if (sessionsInCell && sessionsInCell.length > 0) {
      setDragSource({ day, startTime, isLab });
      setDragError(null);
    }
  };

  return (
    <div className={`flex flex-col gap-4 pdf-single-page print:gap-2 ${isDenseForPrint ? 'pdf-dense-fit' : ''}`}>
      <div className="pdf-grid-section flex flex-col gap-4 print:gap-2">
      {isEditing && (
        <div className="print:hidden space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-300 text-amber-950 px-3.5 py-2.5 rounded-xl text-xs shadow-2xs">
            <div className="flex items-center gap-2 font-semibold">
              <FiMove className="text-amber-700 shrink-0" />
              <span>
                <strong>Edit Mode:</strong> Drag and drop any class or combined parallel lab block onto an empty slot, another lab, or theory slots to move or swap. You can also click a class, then click a destination slot. Mathematics, Chemistry, Physics, and associated labs remain locked.
              </span>
            </div>
            {dragSource ? (
              <button
                type="button"
                onClick={() => { setDragSource(null); setHoverTarget(null); setHoverValidation(null); }}
                className="px-2 py-0.5 bg-amber-200 hover:bg-amber-300 text-amber-900 rounded font-bold text-[11px]"
              >
                Clear Selection
              </button>
            ) : moveFeedback ? (
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                {moveFeedback}
              </span>
            ) : null}
          </div>
          {dragError && (
            <div className="flex items-center justify-between gap-2 bg-red-50 border border-red-300 text-red-800 px-3.5 py-2 rounded-xl text-xs font-semibold">
              <div className="flex items-center gap-2">
                <FiAlertCircle className="text-red-600 shrink-0" />
                <span>{dragError}</span>
              </div>
              <button type="button" onClick={() => setDragError(null)} className="text-red-600 hover:text-red-800 p-0.5">
                <FiX />
              </button>
            </div>
          )}
        </div>
      )}
      {timetable && (
        <div className="pdf-header-banner flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gradient-to-r from-indigo-50/90 via-purple-50/50 to-white p-3.5 rounded-xl border border-indigo-100 shadow-2xs print:p-2 print:gap-2 print:rounded-lg">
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
              {gridSlots.map((slot, i) => {
                const isBreakCol = slot.type === 'short_break' || slot.type === 'lunch_break';
                return (
                <th key={i} className={`border border-gray-400 p-2 font-semibold text-center ${isBreakCol ? 'pdf-break-col w-10 min-w-0' : 'min-w-[120px] print:min-w-0'}`}>
                  <div className="flex flex-col">
                    <span>{formatTime(slot.start)} to</span>
                    <span>{formatTime(slot.end)}</span>
                  </div>
                </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {days.map((day, dayIndex) => (
              <tr key={day} className="h-20 hover:bg-gray-50 transition-colors print:h-auto">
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
                          className="pdf-break-col border border-gray-400 bg-gray-100 text-center text-gray-700 font-bold w-12 tracking-[0.2em]"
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
                  const hoveredWin = isEditing && dragSource?.isLab && hoverTarget?.day === day
                    ? resolveTwoHourWindow(hoverTarget.day, hoverTarget.startTime, is8amStart)
                    : null;
                  const isHovered = isEditing && (
                    (hoverTarget?.day === day && hoverTarget?.startTime === slot.start) ||
                    Boolean(hoveredWin && (hoveredWin.start === slot.start || hoveredWin.second === slot.start))
                  );
                  const isSelectedSource = isEditing && dragSource?.day === day && dragSource?.startTime === slot.start;
                  const canDragHere = isEditing && dragSource;
                  const slotCheckEmpty = canDragHere && !isHovered
                    ? (dragSource.isLab
                        ? Boolean(resolveTwoHourWindow(day, slot.start, is8amStart))
                        : isValidSlotForDay({
                            day,
                            startTime: slot.start,
                            isLab: false,
                            is8amStart,
                            has1230Slot,
                          }).valid)
                    : false;

                  if (sessions.length > 0) {
                    const span = getSlotSpan(sessions[0]);
                    skipSlots[day] = span - 1;
                    
                    const isLabBlock = span > 1 || sessions.some(isLabSession);
                    const isLabGroup = isLabBlock || sessions.length > 1 || sessions.some(session =>
                      session.subject?.subjectType === 'lab' ||
                      (session.subject?.practicalHours || 0) > 0
                    );
                    const isLockedSlot = isFlatSlotLocked(sessions, timetable?.semester, timetableProgram, lockedLabKeys);

                    let cellEditClass = 'hover:bg-blue-50';
                    if (isEditing) {
                      if (isSelectedSource) {
                        cellEditClass = 'opacity-65 ring-2 ring-inset ring-indigo-500 bg-indigo-50/70 cursor-grabbing';
                      } else if (isHovered && hoverValidation) {
                        cellEditClass = hoverValidation.valid
                          ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-50/80 cursor-copy'
                          : 'ring-2 ring-inset ring-red-500 bg-red-50/80 cursor-not-allowed';
                      } else if (isLockedSlot) {
                        cellEditClass = 'bg-slate-50/90 cursor-not-allowed';
                      } else {
                        cellEditClass = 'cursor-grab hover:bg-indigo-50/50 hover:ring-1 hover:ring-inset hover:ring-indigo-300';
                      }
                    }
                    
                    return (
                      <td 
                        key={slotIndex} 
                        colSpan={span} 
                        draggable={isEditing && !isLockedSlot}
                        onDragStart={(e) => handleSlotDragStart(e, day, slot.start, isLabBlock, isLockedSlot, sessions[0])}
                        onDragOver={(e) => handleCellDragOver(e, day, slot.start)}
                        onDrop={(e) => handleCellDrop(e, day, slot.start)}
                        onDragEnd={handleCellDragEnd}
                        onClick={() => handleCellClickInEdit(day, slot.start, sessions, isLabBlock, isLockedSlot)}
                        className={`border border-gray-400 p-2 text-center align-middle transition-all relative ${cellEditClass}`}
                      >
                        {isEditing && (
                          <div className="flex justify-end mb-0.5 print:hidden">
                            {isLockedSlot ? (
                              <span
                                className="inline-flex items-center gap-0.5 text-[9px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded"
                                title={
                                  sessions.some((s) => isOpenElectiveSubject(s?.subject, s?.groupName))
                                    ? 'Open Elective — Locked from moving or swapping'
                                    : 'Configured via Dynamic Input — Locked from moving or swapping'
                                }
                              >
                                <FiLock className="w-2.5 h-2.5" /> Locked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-indigo-500 bg-indigo-50/80 px-1 py-0.2 rounded">
                                <FiMove className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                        )}
                        <div className="flex flex-col items-center justify-center gap-1.5 text-xs p-1 print:gap-1 print:p-0.5 print:text-[11px]">
                          {isLabGroup ? (
                            <div className="flex flex-col gap-1.5 w-full print:gap-1">
                              {sessions.map((s, sIdx) => {
                                const code = s.subject?.subjectCode || s.subject?.subjectName || '';
                                const bName = s.batch?.batchName;
                                const roomName = s.labRoom?.labName || s.room?.labName || s.room?.roomNumber || 'Lab';
                                const allNames = getUniqueFacultyAndAssistantNames(s);
                                const facList = allNames.length > 0 ? allNames.join(', ') : 'Faculty TBD';

                                return (
                                  <div
                                    key={sIdx}
                                    className="pdf-lab-card bg-indigo-50/80 border border-indigo-100 rounded-lg p-1.5 flex flex-col items-center shadow-2xs transition-all print:p-1 print:rounded"
                                  >
                                    <div className="font-extrabold text-indigo-900 flex items-center gap-1 flex-wrap justify-center print:text-[10.5px]">
                                      <span>{s.subject?.subjectName || code}</span>
                                      {s.subject?.subjectCode && <span className="font-mono text-[10px] print:text-[9.5px]">{s.subject.subjectCode}</span>}
                                      {bName && <span className="bg-indigo-600 text-white text-[10px] px-1.5 py-0.5 rounded font-black print:text-[9.5px] print:px-1.5 print:py-0">{bName}</span>}
                                    </div>
                                    {s.startTime && s.endTime && (
                                      <span className="text-[10px] font-semibold text-gray-600 print:text-[9.5px]">
                                        {formatTime(s.startTime)} – {formatTime(s.endTime)}
                                      </span>
                                    )}
                                    <span className="text-[11px] text-gray-700 font-semibold mt-0.5 print:text-[10px] print:mt-0">
                                      📍 {roomName}
                                    </span>
                                    <span className="text-[10px] text-indigo-700 font-bold italic text-center print:text-[10px]">
                                      👨‍🏫 {facList}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            sessions.map((s, idx) => (
                              <React.Fragment key={idx}>
                                <span className="font-bold text-gray-800 text-sm print:text-[12.5px]">
                                  {s.subject?.subjectCode || s.subject?.subjectName}
                                </span>
                                {s.room && s.room.roomNumber && (
                                  <span className="text-gray-600 font-semibold print:text-[10.5px]">
                                    (R N {s.room.roomNumber.replace('R', '')})
                                  </span>
                                )}
                                {s.faculty && (Array.isArray(s.faculty) ? s.faculty.map(f => f?.name).join(', ') : s.faculty.name) && (
                                  <span className="text-gray-500 italic mt-0.5 print:text-[10.5px] print:mt-0">
                                    {Array.isArray(s.faculty) ? s.faculty.map(f => f?.name).join(', ') : s.faculty.name}
                                  </span>
                                )}
                                {idx < sessions.length - 1 && <span className="text-gray-400 my-1 border-b border-gray-300 w-full block print:my-0.5"></span>}
                              </React.Fragment>
                            ))
                          )}
                        </div>
                      </td>
                    );
                  }

                  let emptyEditClass = '';
                  if (isEditing) {
                    if (isHovered && hoverValidation) {
                      emptyEditClass = hoverValidation.valid
                        ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-50/70'
                        : 'ring-2 ring-inset ring-red-400 bg-red-50/70 cursor-not-allowed';
                    } else if (slotCheckEmpty) {
                      emptyEditClass = 'bg-indigo-50/20 border-dashed hover:bg-indigo-50/60 cursor-pointer';
                    } else {
                      emptyEditClass = 'hover:bg-gray-50';
                    }
                  }

                  return (
                    <td
                      key={slotIndex}
                      onDragOver={(e) => handleCellDragOver(e, day, slot.start)}
                      onDrop={(e) => handleCellDrop(e, day, slot.start)}
                      onClick={() => handleCellClickInEdit(day, slot.start, [], false)}
                      className={`border border-gray-400 p-2 transition-all ${emptyEditClass}`}
                    >
                      {isEditing && canDragHere && slotCheckEmpty && (
                        <div className="text-[10px] font-semibold text-indigo-400 text-center select-none pointer-events-none">
                          Drop here
                        </div>
                      )}
                    </td>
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
