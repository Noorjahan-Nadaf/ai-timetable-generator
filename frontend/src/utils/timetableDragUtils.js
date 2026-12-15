/**
 * Shared drag-and-drop validation and schedule transformation utilities
 * Used by both Saved Timetables (TimetableGrid / Timetables) and AI Generator (GenerateTimetable).
 */

export const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const NEXT_HOUR_FOR_LAB = {
  '08:00': '09:00',
  '10:30': '11:30',
  '14:30': '15:30',
};

export const LAB_END_TIME = {
  '08:00': '10:00',
  '10:30': '12:30',
  '14:30': '16:30',
};

export const THEORY_END_TIME = {
  '08:00': '09:00',
  '09:00': '10:00',
  '10:30': '11:30',
  '11:30': '12:30',
  '12:30': '13:30',
  '14:30': '15:30',
  '15:30': '16:30',
};

export const toMinutes = (timeStr) => {
  if (!timeStr || typeof timeStr !== 'string') return NaN;
  const trimmed = timeStr.trim();
  const ampm = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampm) {
    let h = parseInt(ampm[1], 10);
    const m = parseInt(ampm[2], 10);
    const p = ampm[3].toUpperCase();
    if (p === 'PM' && h < 12) h += 12;
    if (p === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  const [hStr, mStr] = trimmed.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return NaN;
  return h * 60 + m;
};

export const intervalsOverlap = (s1, e1, s2, e2) => s1 < e2 && s2 < e1;

export const extractId = (val) => {
  if (!val) return null;
  if (typeof val === 'string') return val.trim() || null;
  if (typeof val === 'object') {
    if (val._id !== undefined && val._id !== null) return String(val._id);
    if (typeof val.toString === 'function') {
      const s = val.toString();
      return s && s !== '[object Object]' ? s : null;
    }
  }
  return null;
};

export const extractRoomKey = (entry) => {
  if (!entry) return null;
  if (entry.labRoom) {
    return extractId(entry.labRoom) || (typeof entry.labRoom === 'object' ? (entry.labRoom.labName || entry.labRoom.roomNumber || null) : null);
  }
  if (entry.room) {
    return extractId(entry.room) || (typeof entry.room === 'object' ? (entry.room.labName || entry.room.roomNumber || null) : null);
  }
  return null;
};

export const extractRoomLabel = (entry) => {
  if (!entry) return 'Room';
  if (entry.labRoom && typeof entry.labRoom === 'object') {
    return entry.labRoom.labName || entry.labRoom.roomNumber || 'Lab';
  }
  if (entry.room && typeof entry.room === 'object') {
    return entry.room.labName || entry.room.roomNumber || 'Room';
  }
  return extractRoomKey(entry) || 'Room';
};

export const extractFacultyEntries = (entry) => {
  const map = new Map();
  const addFac = (f) => {
    if (!f) return;
    const id = extractId(f);
    if (!id) return;
    const label = (typeof f === 'object' && f.name) ? f.name : id;
    if (!map.has(id) || (map.get(id) === id && label !== id)) {
      map.set(id, label);
    }
  };
  if (Array.isArray(entry?.faculty)) entry.faculty.forEach(addFac);
  else if (entry?.faculty) addFac(entry.faculty);
  if (entry?.labFaculty) addFac(entry.labFaculty);
  if (Array.isArray(entry?.labAssistants)) entry.labAssistants.forEach(addFac);
  return map;
};

export const extractSubjectKey = (entry) => {
  if (!entry?.subject) return null;
  return extractId(entry.subject) || entry.subject?.subjectCode || entry.subject?.subjectName || null;
};

export const extractSubjectLabel = (entry) => {
  if (!entry?.subject) return 'Subject';
  if (typeof entry.subject === 'object') {
    return entry.subject.subjectCode || entry.subject.subjectName || extractId(entry.subject) || 'Subject';
  }
  return String(entry.subject);
};

export const extractBatchKey = (entry) => {
  if (!entry?.batch) return null;
  if (typeof entry.batch === 'object') {
    return extractId(entry.batch) || entry.batch.batchName || null;
  }
  return String(entry.batch);
};

export const extractBatchLabel = (entry) => {
  if (!entry?.batch) return null;
  if (typeof entry.batch === 'object') {
    return entry.batch.batchName || extractId(entry.batch) || null;
  }
  return String(entry.batch);
};

export const isLabSession = (entry) => {
  if (!entry) return false;
  if (entry.type === 'lab') return true;
  if (entry.batch && (typeof entry.batch === 'object' ? entry.batch.batchName : true)) return true;
  const duration = toMinutes(entry.endTime) - toMinutes(entry.startTime);
  return duration >= 110;
};

export const getAllowedSlotsForConfig = ({ is8amStart, has1230Slot }) => {
  const slots = [];
  if (is8amStart) slots.push('08:00');
  slots.push('09:00', '10:30', '11:30');
  if (has1230Slot) slots.push('12:30');
  slots.push('14:30', '15:30');
  return slots;
};

export const isValidSlotForDay = ({ day, startTime, isLab, is8amStart, has1230Slot }) => {
  if (!DAYS_OF_WEEK.includes(day)) {
    return { valid: false, reason: `Invalid day "${day}".` };
  }
  const allowedSlots = getAllowedSlotsForConfig({ is8amStart, has1230Slot });

  if (isLab) {
    if (!NEXT_HOUR_FOR_LAB[startTime]) {
      return { valid: false, reason: `Labs require a continuous 2-hour block starting at 08:00, 10:30, or 14:30.` };
    }
    if (!allowedSlots.includes(startTime) || !allowedSlots.includes(NEXT_HOUR_FOR_LAB[startTime])) {
      return { valid: false, reason: `${startTime} is outside this semester's timings.` };
    }
    if (day === 'Saturday' && startTime === '14:30') {
      return { valid: false, reason: 'Labs cannot be placed on Saturday afternoon (14:30-16:30).' };
    }
    return { valid: true };
  }

  if (!allowedSlots.includes(startTime) || !THEORY_END_TIME[startTime]) {
    return { valid: false, reason: `${startTime} is outside this semester's class hours.` };
  }
  if (day === 'Saturday' && (startTime === '14:30' || startTime === '15:30')) {
    return { valid: false, reason: 'Classes cannot be moved to Saturday afternoon.' };
  }
  return { valid: true };
};

const isCombinedElectiveMatch = (a, b, semA, semB) => {
  if (a?.type !== 'elective' || b?.type !== 'elective') return false;
  if (semA && semB && Number(semA) !== Number(semB)) return false;
  const subA = extractSubjectKey(a);
  const subB = extractSubjectKey(b);
  return Boolean(subA && subB && subA === subB && a.startTime === b.startTime && a.endTime === b.endTime);
};

/**
 * Checks a candidate schedule array for intra-timetable and same-parity cross-timetable conflicts.
 */
export const validateFlatSchedule = ({
  schedule,
  semester,
  is8amStart,
  has1230Slot,
  currentTimetableId = null,
  currentDivisionName = '',
  otherTimetables = [],
}) => {
  const semNum = parseInt(semester, 10);
  const hasSem = !Number.isNaN(semNum);
  const currentOdd = hasSem ? semNum % 2 !== 0 : null;

  // 1. Validate time slot rules + intra-timetable overlaps
  for (let i = 0; i < schedule.length; i++) {
    const a = schedule[i];
    const aLab = isLabSession(a);
    const slotOk = isValidSlotForDay({
      day: a.day,
      startTime: a.startTime,
      isLab: aLab,
      is8amStart,
      has1230Slot,
    });
    if (!slotOk.valid) return slotOk;

    const aStart = toMinutes(a.startTime);
    const aEnd = toMinutes(a.endTime);
    const facA = extractFacultyEntries(a);
    const roomA = extractRoomKey(a);
    const batchA = extractBatchKey(a);
    const subA = extractSubjectKey(a);

    for (let j = i + 1; j < schedule.length; j++) {
      const b = schedule[j];
      if (a.day !== b.day) continue;
      const bStart = toMinutes(b.startTime);
      const bEnd = toMinutes(b.endTime);
      if (!intervalsOverlap(aStart, aEnd, bStart, bEnd)) continue;

      const bLab = isLabSession(b);
      const bothElectives = a.type === 'elective' && b.type === 'elective' && a.startTime === b.startTime && a.endTime === b.endTime;
      const batchB = extractBatchKey(b);
      const parallelBatchLabs = aLab && bLab && batchA && batchB && batchA !== batchB;

      if (!bothElectives && !parallelBatchLabs) {
        if (aLab && bLab && batchA && batchB && batchA === batchB) {
          return {
            valid: false,
            reason: `Batch ${extractBatchLabel(a)} already has a lab on ${a.day} (${a.startTime}-${a.endTime}).`,
          };
        }
        return {
          valid: false,
          reason: `${extractSubjectLabel(a)} overlaps with ${extractSubjectLabel(b)} on ${a.day} (${a.startTime}-${a.endTime}).`,
        };
      }

      if (parallelBatchLabs) {
        const subB = extractSubjectKey(b);
        if (subA && subB && subA === subB) {
          return {
            valid: false,
            reason: `${extractSubjectLabel(a)} cannot run simultaneously for Batch ${extractBatchLabel(a)} and Batch ${extractBatchLabel(b)}.`,
          };
        }
      }

      const facB = extractFacultyEntries(b);
      for (const [fid, fname] of facA.entries()) {
        if (facB.has(fid) && !isCombinedElectiveMatch(a, b, semNum, semNum)) {
          return {
            valid: false,
            reason: `Faculty clash in ${currentDivisionName || 'this division'}: ${fname} is assigned to both ${extractSubjectLabel(a)} and ${extractSubjectLabel(b)} on ${a.day} (${a.startTime}-${a.endTime}).`,
          };
        }
      }

      const roomB = extractRoomKey(b);
      if (roomA && roomB && roomA === roomB && !bothElectives) {
        return {
          valid: false,
          reason: `Room/Lab clash: ${extractRoomLabel(a)} is already used by ${extractSubjectLabel(b)} on ${a.day} (${a.startTime}-${a.endTime}).`,
        };
      }
    }
  }

  // 2. Cross-timetable same-parity checks (faculty and room/lab overlaps)
  for (const other of otherTimetables || []) {
    const otherId = extractId(other?._id);
    if (currentTimetableId && otherId && String(currentTimetableId) === String(otherId)) continue;

    const otherSem = parseInt(other?.semester, 10);
    if (hasSem && !Number.isNaN(otherSem) && (otherSem % 2 !== 0) !== currentOdd) continue;

    const otherDivName =
      other?.division?.divisionName ||
      other?.roomAllocations?.divisionName ||
      other?.divisionName ||
      'other division';
    const otherLabel = !Number.isNaN(otherSem) ? `Sem ${otherSem} ${otherDivName}` : otherDivName;
    const otherEntries = Array.isArray(other?.generatedSchedule) ? other.generatedSchedule : [];

    for (const a of schedule) {
      const aStart = toMinutes(a.startTime);
      const aEnd = toMinutes(a.endTime);
      const facA = extractFacultyEntries(a);
      const roomA = extractRoomKey(a);

      for (const b of otherEntries) {
        if (a.day !== b.day) continue;
        const bStart = toMinutes(b.startTime);
        const bEnd = toMinutes(b.endTime);
        if (!intervalsOverlap(aStart, aEnd, bStart, bEnd)) continue;
        if (isCombinedElectiveMatch(a, b, semNum, otherSem)) continue;

        const facB = extractFacultyEntries(b);
        for (const [fid, fname] of facA.entries()) {
          if (facB.has(fid)) {
            return {
              valid: false,
              reason: `Faculty clash: ${fname} teaches ${extractSubjectLabel(b)} in ${otherLabel} on ${a.day} (${b.startTime}-${b.endTime}).`,
            };
          }
        }

        const roomB = extractRoomKey(b);
        if (roomA && roomB && roomA === roomB) {
          return {
            valid: false,
            reason: `Room/Lab clash: ${extractRoomLabel(a)} is booked by ${otherLabel} on ${a.day} (${b.startTime}-${b.endTime}).`,
          };
        }
      }
    }
  }

  return { valid: true };
};

/**
 * Attempts a drag-and-drop move or swap inside a flat Mongo Timetable `generatedSchedule[]`.
 * Supports:
 *  - Whole slot drag (1-hr theory/elective or whole 2-hr lab block): moves to empty slot or swaps with compatible slot
 *  - Individual batch drag (`source.batchKey`): moves single batch out of a parallel lab cell to an empty 2-hr window or merges with a compatible parallel lab window
 */
export const tryMoveFlatScheduleSlot = ({
  schedule,
  source,
  target,
  semester,
  is8amStart,
  has1230Slot,
  currentTimetableId = null,
  currentDivisionName = '',
  otherTimetables = [],
}) => {
  if (!Array.isArray(schedule)) {
    return { valid: false, reason: 'Invalid schedule data.' };
  }
  if (!source || !target) {
    return { valid: false, reason: 'Missing source or target slot.' };
  }
  if (source.day === target.day && source.startTime === target.startTime && !source.batchKey) {
    return { valid: false, reason: 'Dropped on the same time slot.' };
  }

  const all = schedule.map((item) => ({ ...item }));
  const isSameSrcSlot = (item) => item.day === source.day && item.startTime === source.startTime;

  const movingEntries = [];
  const remaining = [];

  for (const item of all) {
    if (isSameSrcSlot(item)) {
      if (source.batchKey || source.batchName) {
        const bKey = extractBatchKey(item);
        const bLabel = extractBatchLabel(item);
        const batchMatches = (source.batchKey && bKey === source.batchKey) || (source.batchName && bLabel === source.batchName);
        const subMatches = !source.subjectKey || extractSubjectKey(item) === source.subjectKey;
        if (batchMatches && subMatches) {
          movingEntries.push(item);
        } else {
          remaining.push(item);
        }
      } else {
        movingEntries.push(item);
      }
    } else {
      remaining.push(item);
    }
  }

  if (movingEntries.length === 0) {
    return { valid: false, reason: 'No movable class found in selected slot.' };
  }

  const movingIsLab = movingEntries.some(isLabSession);
  const targetStartMin = toMinutes(target.startTime);
  const targetEndTime = movingIsLab ? LAB_END_TIME[target.startTime] : THEORY_END_TIME[target.startTime];
  if (!targetEndTime) {
    return {
      valid: false,
      reason: movingIsLab
        ? 'Labs must start at a valid 2-hour block (08:00, 10:30, or 14:30).'
        : 'Invalid target time slot.',
    };
  }

  const slotCheck = isValidSlotForDay({
    day: target.day,
    startTime: target.startTime,
    isLab: movingIsLab,
    is8amStart,
    has1230Slot,
  });
  if (!slotCheck.valid) return slotCheck;

  const targetEndMin = toMinutes(targetEndTime);

  // Find any existing entries overlapping the target window
  const overlappingTarget = [];
  const untouched = [];
  for (const item of remaining) {
    if (
      item.day === target.day &&
      intervalsOverlap(targetStartMin, targetEndMin, toMinutes(item.startTime), toMinutes(item.endTime))
    ) {
      overlappingTarget.push(item);
    } else {
      untouched.push(item);
    }
  }

  let nextSchedule = [];

  if (overlappingTarget.length === 0) {
    // Simple move to empty slot
    const moved = movingEntries.map((item) => ({
      ...item,
      day: target.day,
      startTime: target.startTime,
      endTime: targetEndTime,
    }));
    nextSchedule = [...untouched, ...moved];
  } else if ((source.batchKey || source.batchName) && movingIsLab) {
    // Moving one batch card into a slot that already has other parallel batch lab(s)
    const allTargetLabsSameWindow = overlappingTarget.every(
      (item) => isLabSession(item) && item.startTime === target.startTime && item.endTime === targetEndTime
    );
    if (!allTargetLabsSameWindow) {
      return { valid: false, reason: 'Target 2-hour window already contains an incompatible class or lab.' };
    }
    if (source.day === target.day && source.startTime === target.startTime) {
      return { valid: false, reason: 'Batch is already in this slot.' };
    }
    const moved = movingEntries.map((item) => ({
      ...item,
      day: target.day,
      startTime: target.startTime,
      endTime: targetEndTime,
    }));
    nextSchedule = [...untouched, ...overlappingTarget, ...moved];
  } else {
    // Swap whole slot with target slot!
    if (source.batchKey || source.batchName) {
      return { valid: false, reason: 'Drag the whole slot header or choose an empty/parallel lab slot for single-batch moves.' };
    }

    const targetIsLab = overlappingTarget.some(isLabSession);
    if (movingIsLab !== targetIsLab) {
      return {
        valid: false,
        reason: 'Cannot swap a 2-hour Lab block directly with a 1-hour Theory slot. Move one to an empty slot first.',
      };
    }

    const alignedAtTargetStart = overlappingTarget.every((item) => item.startTime === target.startTime);
    if (!alignedAtTargetStart) {
      return {
        valid: false,
        reason: 'Drop onto the starting slot of that 2-hour Lab block to swap.',
      };
    }

    const srcIsLab = movingIsLab;
    const srcEndTime = srcIsLab ? LAB_END_TIME[source.startTime] : THEORY_END_TIME[source.startTime];
    const swapBackCheck = isValidSlotForDay({
      day: source.day,
      startTime: source.startTime,
      isLab: targetIsLab,
      is8amStart,
      has1230Slot,
    });
    if (!swapBackCheck.valid) return swapBackCheck;

    const movedToTarget = movingEntries.map((item) => ({
      ...item,
      day: target.day,
      startTime: target.startTime,
      endTime: targetEndTime,
    }));
    const movedToSource = overlappingTarget.map((item) => ({
      ...item,
      day: source.day,
      startTime: source.startTime,
      endTime: srcEndTime,
    }));

    nextSchedule = [...untouched, ...movedToTarget, ...movedToSource];
  }

  const validation = validateFlatSchedule({
    schedule: nextSchedule,
    semester,
    is8amStart,
    has1230Slot,
    currentTimetableId,
    currentDivisionName,
    otherTimetables,
  });

  if (!validation.valid) {
    return validation;
  }

  return { valid: true, schedule: nextSchedule, swapped: overlappingTarget.length > 0 && !source.batchKey };
};

/**
 * Helper for GenerateTimetable: converts `rawSchedules` across all divisions & semesters
 * into the `otherTimetables` format expected by `validateFlatSchedule`.
 */
export const buildComparableTimetablesFromPreview = ({
  bySemesterResults,
  fallbackResultData,
  excludeSem,
  excludeDivKey,
  savedDbTimetables = [],
}) => {
  const list = [];

  // 1. Add saved DB timetables (excluding current edited division/sem if tracked, or matched by label)
  const inMemorySemDivKeys = new Set();

  const pushRawMap = (semNum, rawMap) => {
    if (!rawMap || typeof rawMap !== 'object') return;
    Object.entries(rawMap).forEach(([rawKey, entries]) => {
      if (!Array.isArray(entries)) return;
      // Normalize rawKey (in grouped mode fallbackResultData keys may be "Sem 3 DIV-A")
      const strippedDiv = String(rawKey).replace(/^Sem\s*\d+\s*/i, '').trim();
      const sNum = parseInt(semNum, 10);
      inMemorySemDivKeys.add(`${sNum}_${strippedDiv}`);
      if (Number(sNum) === Number(excludeSem) && (strippedDiv === excludeDivKey || rawKey === excludeDivKey)) {
        return;
      }
      list.push({
        _id: `mem_${sNum}_${strippedDiv}`,
        semester: sNum,
        divisionName: strippedDiv,
        generatedSchedule: entries,
      });
    });
  };

  if (bySemesterResults && Object.keys(bySemesterResults).length > 0) {
    Object.entries(bySemesterResults).forEach(([sKey, sData]) => {
      pushRawMap(parseInt(sKey, 10), sData?.rawSchedules);
    });
  } else if (fallbackResultData?.rawSchedules) {
    pushRawMap(excludeSem, fallbackResultData.rawSchedules);
  }

  // Include saved DB timetables that aren't overridden by current in-memory generation
  (savedDbTimetables || []).forEach((tt) => {
    const tSem = parseInt(tt?.semester, 10);
    const tDiv = tt?.division?.divisionName || tt?.roomAllocations?.divisionName || '';
    if (Number(tSem) === Number(excludeSem) && tDiv === excludeDivKey) return;
    if (inMemorySemDivKeys.has(`${tSem}_${tDiv}`)) return;
    list.push(tt);
  });

  return list;
};

/**
 * Synchronizes a division's `matrix` (`days[day][slot]`) cell move/swap in GenerateTimetable.js
 * AND mirrors the exact move/swap onto `rawSchedules` entries so DB save & Faculty tab stay consistent.
 */
export const tryMoveGeneratorCell = ({
  divisionMatrix,
  rawSchedule,
  source,
  target,
  semester,
  is8amStart,
  has1230Slot,
  divKey,
  otherTimetables = [],
}) => {
  if (!divisionMatrix?.days || !Array.isArray(rawSchedule)) {
    return { valid: false, reason: 'Schedule data is incomplete for this division.' };
  }

  // First try on the raw flat schedule (this performs complete break, semester-hour, lab, intra-div, and cross-div checks!)
  const flatResult = tryMoveFlatScheduleSlot({
    schedule: rawSchedule,
    source,
    target,
    semester,
    is8amStart,
    has1230Slot,
    currentTimetableId: `mem_${semester}_${divKey}`,
    currentDivisionName: `Sem ${semester} ${divisionMatrix.divisionName || divKey}`,
    otherTimetables,
  });

  if (!flatResult.valid) {
    return flatResult;
  }

  // Now update the visual matrix grid (`days`) identically!
  const nextDays = {};
  DAYS_OF_WEEK.forEach((d) => {
    nextDays[d] = { ...(divisionMatrix.days[d] || {}) };
  });

  const srcDayObj = nextDays[source.day];
  const dstDayObj = nextDays[target.day];
  const srcCell = srcDayObj[source.startTime];
  const dstCell = dstDayObj[target.startTime];

  if (!srcCell || srcCell.type === 'busy') {
    return { valid: false, reason: 'Source slot is empty.' };
  }

  const updateLabMeta = (cell, day, startTime, endTime, batchesArr) => {
    const cleanBatches = batchesArr.filter(Boolean);
    if (cleanBatches.length === 0) return null;
    const facMap = [];
    const seenF = new Set();
    cleanBatches.forEach((b) => {
      (b.faculty || []).forEach((f) => {
        const fid = extractId(f) || f?.name;
        if (fid && !seenF.has(fid)) {
          seenF.add(fid);
          facMap.push(f);
        }
      });
    });
    const roomList = cleanBatches.map((b) => b.room || b.labRoom).filter(Boolean);
    const pairLabel = cleanBatches.map((b) => b.batchName).filter(Boolean).join(' + ');
    const displayLabel = cleanBatches
      .map((b) => {
        const code = b.subject?.subjectCode || b.subject?.subjectName || 'Lab';
        return b.batchName ? `${code} (${b.batchName})` : code;
      })
      .join(' / ');

    return {
      ...cell,
      type: 'lab',
      day,
      startTime,
      endTime,
      batches: cleanBatches,
      room: roomList.length <= 1 ? (roomList[0] || cell.room) : roomList,
      faculty: facMap.length > 0 ? facMap : cell.faculty,
      pairLabel: pairLabel || cell.pairLabel,
      displayLabel: displayLabel || cell.displayLabel,
    };
  };

  if ((source.batchKey || source.batchName) && srcCell.type === 'lab' && Array.isArray(srcCell.batches)) {
    const movingBatch = srcCell.batches.find(
      (b) => {
        const bId = extractId(b.batch) || b.batchName;
        const bName = b.batchName || extractId(b.batch);
        const batchMatches = (source.batchKey && bId === source.batchKey) || (source.batchName && bName === source.batchName);
        const subKey = extractId(b.subject) || b.subject?.subjectCode || b.subject?.subjectName;
        const subMatches = !source.subjectKey || subKey === source.subjectKey;
        return batchMatches && subMatches;
      }
    );
    if (!movingBatch) {
      return { valid: false, reason: 'Could not locate selected batch in lab cell.' };
    }
    const remainingSrcBatches = srcCell.batches.filter((b) => b !== movingBatch);
    const srcSecond = NEXT_HOUR_FOR_LAB[source.startTime];
    const dstSecond = NEXT_HOUR_FOR_LAB[target.startTime];
    const dstEnd = LAB_END_TIME[target.startTime];

    if (remainingSrcBatches.length === 0) {
      srcDayObj[source.startTime] = null;
      if (srcSecond) srcDayObj[srcSecond] = null;
    } else {
      srcDayObj[source.startTime] = updateLabMeta(
        srcCell,
        source.day,
        source.startTime,
        LAB_END_TIME[source.startTime],
        remainingSrcBatches
      );
    }

    if (dstCell && dstCell.type === 'lab') {
      const existingDstBatches = Array.isArray(dstCell.batches)
        ? dstCell.batches
        : [{
            subject: dstCell.subject,
            room: dstCell.room,
            faculty: Array.isArray(dstCell.faculty) ? dstCell.faculty : [dstCell.faculty].filter(Boolean),
            batchName: dstCell.batch?.batchName || '',
            batch: dstCell.batch,
          }];
      dstDayObj[target.startTime] = updateLabMeta(
        dstCell,
        target.day,
        target.startTime,
        dstEnd,
        [...existingDstBatches, movingBatch]
      );
      if (dstSecond) dstDayObj[dstSecond] = { type: 'busy' };
    } else {
      dstDayObj[target.startTime] = updateLabMeta(
        srcCell,
        target.day,
        target.startTime,
        dstEnd,
        [movingBatch]
      );
      if (dstSecond) dstDayObj[dstSecond] = { type: 'busy' };
    }
  } else if (srcCell.type === 'lab') {
    const srcSecond = NEXT_HOUR_FOR_LAB[source.startTime];
    const dstSecond = NEXT_HOUR_FOR_LAB[target.startTime];
    const srcEnd = LAB_END_TIME[source.startTime];
    const dstEnd = LAB_END_TIME[target.startTime];

    const newDstCell = { ...srcCell, startTime: target.startTime, endTime: dstEnd };
    if (dstCell && dstCell.type === 'lab') {
      const newSrcCell = { ...dstCell, startTime: source.startTime, endTime: srcEnd };
      srcDayObj[source.startTime] = newSrcCell;
      if (srcSecond) srcDayObj[srcSecond] = { type: 'busy' };
    } else {
      srcDayObj[source.startTime] = null;
      if (srcSecond) srcDayObj[srcSecond] = null;
    }

    dstDayObj[target.startTime] = newDstCell;
    if (dstSecond) dstDayObj[dstSecond] = { type: 'busy' };
  } else {
    // 1-hour theory/elective move or swap
    const srcEnd = THEORY_END_TIME[source.startTime];
    const dstEnd = THEORY_END_TIME[target.startTime];
    const newDstCell = { ...srcCell, startTime: target.startTime, endTime: dstEnd };
    const newSrcCell = dstCell && dstCell.type !== 'busy' ? { ...dstCell, startTime: source.startTime, endTime: srcEnd } : null;

    srcDayObj[source.startTime] = newSrcCell;
    dstDayObj[target.startTime] = newDstCell;
  }

  return {
    valid: true,
    nextMatrixDivision: {
      ...divisionMatrix,
      days: nextDays,
    },
    nextRawSchedule: flatResult.schedule,
    swapped: flatResult.swapped,
  };
};
