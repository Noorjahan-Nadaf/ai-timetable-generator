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

/**
 * Returns unique display names preserving order across faculty, labFaculty, and labAssistants (1..N).
 */
export const getUniqueFacultyAndAssistantNames = (entry) => {
  if (!entry) return [];
  const seen = new Set();
  const names = [];
  const addPerson = (p) => {
    if (!p) return;
    const id = extractId(p);
    const name = typeof p === 'object' ? (p.name || p.inst || '') : String(p);
    const norm = String(name).trim().toLowerCase();
    const key = id || norm;
    if (!key || seen.has(key) || (norm && seen.has(`name:${norm}`))) return;
    seen.add(key);
    if (norm) seen.add(`name:${norm}`);
    if (name && String(name).trim()) {
      names.push(String(name).trim());
    }
  };

  if (Array.isArray(entry.faculty)) entry.faculty.forEach(addPerson);
  else if (entry.faculty) addPerson(entry.faculty);
  if (entry.labFaculty) addPerson(entry.labFaculty);
  if (Array.isArray(entry.labAssistants)) entry.labAssistants.forEach(addPerson);
  return names;
};

/**
 * Resolves a valid continuous 2-hour lab window ({ start, second, end }) containing `slotTime` on `day`,
 * or null if that slot cannot be part of a continuous 2-hour lab block.
 */
export const resolveTwoHourWindow = (day, slotTime, is8amStart) => {
  if (!DAYS_OF_WEEK.includes(day)) return null;
  if (slotTime === '08:00' || slotTime === '09:00') {
    if (!is8amStart) return null;
    return { start: '08:00', second: '09:00', end: '10:00' };
  }
  if (slotTime === '10:30' || slotTime === '11:30') {
    return { start: '10:30', second: '11:30', end: '12:30' };
  }
  if (slotTime === '14:30' || slotTime === '15:30') {
    if (day === 'Saturday') return null;
    return { start: '14:30', second: '15:30', end: '16:30' };
  }
  return null;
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

export const isPhysicalEducationOrYogaSubject = (subject) => {
  if (!subject || typeof subject !== 'object') return false;
  const name = (subject.subjectName || '').toLowerCase();
  const code = (subject.subjectCode || '').toLowerCase();
  const dept = (subject.department || '').toLowerCase();
  return (
    name.includes('physical education') ||
    name.includes('yoga') ||
    code.includes('pyk') ||
    dept.includes('physical education')
  );
};

/**
 * Returns true if the subject (or elective group name) represents an Open Elective (OE).
 * Open Electives are fixed in their configured day/time slot and locked in Edit mode.
 */
export const isOpenElectiveSubject = (subject, groupName = '') => {
  if (String(groupName || '').trim().toLowerCase() === 'open elective') return true;
  if (!subject || typeof subject !== 'object') return false;
  const cat = String(subject.subjectCategory || subject.category || '').trim().toLowerCase();
  const code = String(subject.subjectCode || '').trim().toUpperCase();
  const name = String(subject.subjectName || '').trim().toLowerCase();
  return (
    cat === 'open elective' ||
    code.includes('UCSO') ||
    code.includes('PCSO') ||
    name.includes('open elective')
  );
};

export const isMathsSubject = (subject, semester, program = 'UG') => {
  if (!subject || typeof subject !== 'object' || (program || 'UG') === 'PG') return false;
  const sem = parseInt(semester || subject?.semester, 10);
  if (!Number.isNaN(sem) && (sem < 1 || sem > 4)) return false;
  const name = (subject.subjectName || '').toLowerCase();
  const code = (subject.subjectCode || '').toLowerCase();
  const dept = (subject.department || '').toLowerCase();
  return (
    name.includes('math') ||
    name.includes('mats') ||
    /^ma\d/i.test(code) ||
    code.includes('mat') ||
    code.includes('mac') ||
    dept.includes('math')
  );
};

/**
 * Returns true if the subject is Mathematics, Chemistry, or Physics in UG Semesters 1-4
 * (configured via Dynamic Input and locked from drag/drop/swap in Edit mode).
 */
export const isLockedDynamicSubject = (subject, semester, program = 'UG') => {
  if (!subject || typeof subject !== 'object' || (program || 'UG') === 'PG') return false;
  const sem = parseInt(semester || subject?.semester, 10);
  if (!Number.isNaN(sem) && (sem < 1 || sem > 4)) return false;
  if (isPhysicalEducationOrYogaSubject(subject)) return false;

  const name = (subject.subjectName || '').toLowerCase();
  const code = (subject.subjectCode || '').toLowerCase();
  const dept = (subject.department || '').toLowerCase();

  const isMath = isMathsSubject(subject, sem, program);
  const isChem =
    name.includes('chemistry') ||
    /\bchem/.test(name) ||
    /\bche\b/.test(code) ||
    /^2\d*che/i.test(code) ||
    code.includes('chem') ||
    code.includes('ches') ||
    dept.includes('chemistry') ||
    /\bchem/.test(dept);
  const isPhys =
    name.includes('physics') ||
    (/\bphys/.test(name) && !name.includes('physical')) ||
    code.includes('phy') ||
    ((dept.includes('physics') || dept.includes('phys')) && !dept.includes('physical'));

  return isMath || isChem || isPhys;
};

/**
 * Finds all lab subject keys that share a parallel lab slot with any Mathematics, Chemistry,
 * or Physics lab (e.g. C Programming Lab scheduled alongside Chemistry Lab in Odd sem, or
 * partner labs scheduled alongside Physics Lab in Even sem).
 */
export const collectLockedLabSubjectKeys = (schedule, semester, program = 'UG') => {
  const lockedKeys = new Set();
  if (!Array.isArray(schedule) || (program || 'UG') === 'PG') return lockedKeys;
  const sem = parseInt(semester, 10);
  if (!Number.isNaN(sem) && (sem < 1 || sem > 4)) return lockedKeys;

  const labsBySlot = new Map();
  schedule.forEach((entry) => {
    if (!entry || !isLabSession(entry) || !entry.day || !entry.startTime) return;
    const slotKey = `${entry.day}_${entry.startTime}`;
    if (!labsBySlot.has(slotKey)) labsBySlot.set(slotKey, []);
    labsBySlot.get(slotKey).push(entry);
  });

  labsBySlot.forEach((slotEntries) => {
    const hasLockedLab = slotEntries.some((entry) =>
      isLockedDynamicSubject(entry.subject, semester, program)
    );
    if (!hasLockedLab) return;
    slotEntries.forEach((entry) => {
      const sKey = extractSubjectKey(entry);
      if (sKey) lockedKeys.add(sKey);
      const code = entry.subject?.subjectCode ? String(entry.subject.subjectCode).trim() : null;
      if (code) lockedKeys.add(code);
    });
  });

  return lockedKeys;
};

/**
 * Collects partner locked lab keys directly from GenerateTimetable `matrix[div].days` as well
 * (in case `rawSchedules` entries differ slightly from `cell.batches` keys).
 */
export const collectLockedLabKeysFromMatrix = (divisionMatrix, semester, program = 'UG') => {
  const lockedKeys = new Set();
  if (!divisionMatrix?.days || (program || 'UG') === 'PG') return lockedKeys;
  const sem = parseInt(semester, 10);
  if (!Number.isNaN(sem) && (sem < 1 || sem > 4)) return lockedKeys;

  Object.values(divisionMatrix.days).forEach((dayObj) => {
    if (!dayObj) return;
    Object.values(dayObj).forEach((cell) => {
      if (!cell || cell.type === 'busy') return;
      if (cell.type === 'lab' || isLabSession(cell)) {
        const subList = Array.isArray(cell.batches) && cell.batches.length > 0
          ? cell.batches.map((b) => b.subject).filter(Boolean)
          : [cell.subject].filter(Boolean);
        const hasLocked = subList.some((s) => isLockedDynamicSubject(s, semester, program));
        if (hasLocked) {
          subList.forEach((s) => {
            const k = extractId(s) || s?.subjectCode || s?.subjectName;
            if (k) lockedKeys.add(k);
            if (s?.subjectCode) lockedKeys.add(String(s.subjectCode).trim());
          });
        }
      }
    });
  });

  return lockedKeys;
};

export const isEntryLocked = (entry, semester, program = 'UG', lockedLabKeys = null) => {
  if (!entry) return false;
  if (isOpenElectiveSubject(entry.subject, entry.groupName)) return true;
  if ((program || 'UG') === 'PG') return false;
  if (isLockedDynamicSubject(entry.subject, semester, program)) return true;
  if (isLabSession(entry) && lockedLabKeys && lockedLabKeys.size > 0) {
    const sKey = extractSubjectKey(entry);
    const code = entry.subject?.subjectCode ? String(entry.subject.subjectCode).trim() : null;
    if ((sKey && lockedLabKeys.has(sKey)) || (code && lockedLabKeys.has(code))) {
      return true;
    }
  }
  return false;
};

export const isFlatSlotLocked = (sessionsInCell, semester, program = 'UG', lockedLabKeys = null) => {
  if (!Array.isArray(sessionsInCell) || sessionsInCell.length === 0) return false;
  return sessionsInCell.some((entry) => isEntryLocked(entry, semester, program, lockedLabKeys));
};

export const isMatrixCellLocked = (cell, semester, program = 'UG', lockedLabKeys = null) => {
  if (!cell || cell.type === 'busy') return false;
  if (isOpenElectiveSubject(cell.subject, cell.groupName)) return true;
  const subList = [];
  if (Array.isArray(cell.batches)) {
    cell.batches.forEach((b) => {
      if (b?.subject) subList.push(b.subject);
    });
  }
  if (Array.isArray(cell.electives)) {
    cell.electives.forEach((el) => {
      if (el?.subject) subList.push(el.subject);
    });
  }
  if (cell.subject) subList.push(cell.subject);

  if (subList.some((sub) => isOpenElectiveSubject(sub, cell.groupName))) return true;
  if ((program || 'UG') === 'PG') return false;
  if (isLockedDynamicSubject(cell.subject, semester, program)) return true;

  return subList.some((sub) => {
    if (isLockedDynamicSubject(sub, semester, program)) return true;
    if ((cell.type === 'lab' || isLabSession(cell)) && lockedLabKeys && lockedLabKeys.size > 0) {
      const k = extractId(sub) || sub?.subjectCode || sub?.subjectName;
      const code = sub?.subjectCode ? String(sub.subjectCode).trim() : null;
      if ((k && lockedLabKeys.has(k)) || (code && lockedLabKeys.has(code))) return true;
    }
    return false;
  });
};

export const buildLockedSlotMessage = (entryOrLabel, isPartnerLab = false) => {
  const isSubjectObj =
    typeof entryOrLabel === 'object' &&
    entryOrLabel !== null &&
    !entryOrLabel.subject &&
    (entryOrLabel.subjectCode || entryOrLabel.subjectName || entryOrLabel.subjectCategory);
  const label =
    typeof entryOrLabel === 'string'
      ? entryOrLabel
      : isSubjectObj
        ? (entryOrLabel.subjectCode || entryOrLabel.subjectName || 'Subject')
        : extractSubjectLabel(entryOrLabel);
  if (isPartnerLab) {
    return `${label} is scheduled alongside Mathematics/Chemistry/Physics and is locked from moving or swapping in Edit mode.`;
  }
  if (
    typeof entryOrLabel === 'object' &&
    entryOrLabel !== null &&
    isOpenElectiveSubject(entryOrLabel?.subject || entryOrLabel, entryOrLabel?.groupName)
  ) {
    return `${label} (Open Elective) must remain in its originally configured slot and cannot be moved or swapped in Edit mode.`;
  }
  return `${label} is configured via Dynamic Input and is locked from moving or swapping in Edit mode.`;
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
  program = 'UG',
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
  const isTargetLabDropSlot = Boolean(resolveTwoHourWindow(target.day, target.startTime, is8amStart));
  if (source.day === target.day && source.startTime === target.startTime && !source.batchKey) {
    return { valid: false, reason: 'Dropped on the same time slot.' };
  }

  const all = schedule.map((item) => ({ ...item }));
  const lockedLabKeys = collectLockedLabSubjectKeys(all, semester, program);
  const checkEntriesUnlocked = (entriesList, isSwapTarget = false) => {
    for (const entry of entriesList || []) {
      if (isEntryLocked(entry, semester, program, lockedLabKeys)) {
        const isOE = isOpenElectiveSubject(entry.subject, entry.groupName);
        const isPartnerLab = !isOE && isLabSession(entry) && !isLockedDynamicSubject(entry.subject, semester, program);
        const msg = isSwapTarget
          ? `Cannot swap because ${extractSubjectLabel(entry)} is locked and must remain in its configured slot.`
          : buildLockedSlotMessage(entry, isPartnerLab);
        return { valid: false, reason: msg, locked: true };
      }
    }
    return { valid: true };
  };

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

  const srcLockCheck = checkEntriesUnlocked(movingEntries, false);
  if (!srcLockCheck.valid) return srcLockCheck;

  const movingIsLab = movingEntries.some(isLabSession);
  let nextSchedule = [];
  let swapMode = 'move';
  let sourceWindow = null;
  let targetWindow = null;
  let swapped = false;

  if (movingIsLab) {
    // Allow dropping onto either the 1st hour or 2nd hour of a valid 2-hour block
    const targetWin = resolveTwoHourWindow(target.day, target.startTime, is8amStart);
    if (!targetWin || !isTargetLabDropSlot) {
      return {
        valid: false,
        reason:
          target.day === 'Saturday' && (target.startTime === '14:30' || target.startTime === '15:30')
            ? 'Labs cannot be placed on Saturday afternoon (14:30-16:30).'
            : 'Labs require a continuous 2-hour block (08:00-10:00 in 8 AM start, 10:30-12:30, or 14:30-16:30 on weekdays) without spanning breaks.',
      };
    }

    const srcWin = resolveTwoHourWindow(source.day, source.startTime, is8amStart) || {
      start: source.startTime,
      second: NEXT_HOUR_FOR_LAB[source.startTime],
      end: LAB_END_TIME[source.startTime] || movingEntries[0]?.endTime,
    };

    if (source.day === target.day && srcWin.start === targetWin.start && !source.batchKey && !source.batchName) {
      return { valid: false, reason: 'Dropped on the same 2-hour lab block.' };
    }

    sourceWindow = srcWin;
    targetWindow = targetWin;

    const targetStartMin = toMinutes(targetWin.start);
    const targetEndMin = toMinutes(targetWin.end);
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

    if (overlappingTarget.length === 0) {
      const moved = movingEntries.map((item) => ({
        ...item,
        day: target.day,
        startTime: targetWin.start,
        endTime: targetWin.end,
      }));
      nextSchedule = [...untouched, ...moved];
      swapMode = 'move';
    } else if ((source.batchKey || source.batchName) && overlappingTarget.every((it) => isLabSession(it) && it.startTime === targetWin.start && it.endTime === targetWin.end)) {
      if (source.day === target.day && srcWin.start === targetWin.start) {
        return { valid: false, reason: 'Batch is already in this slot.' };
      }
      const moved = movingEntries.map((item) => ({
        ...item,
        day: target.day,
        startTime: targetWin.start,
        endTime: targetWin.end,
      }));
      nextSchedule = [...untouched, ...overlappingTarget, ...moved];
      swapMode = 'move';
    } else {
      if (source.batchKey || source.batchName) {
        return { valid: false, reason: 'Move the combined lab block as a whole to swap slots.' };
      }

      const targetLockCheck = checkEntriesUnlocked(overlappingTarget, true);
      if (!targetLockCheck.valid) return targetLockCheck;

      const targetHasLab = overlappingTarget.some(isLabSession);
      if (targetHasLab) {
        const alignedAtTargetStart = overlappingTarget.every(
          (item) => isLabSession(item) && item.startTime === targetWin.start && item.endTime === targetWin.end
        );
        if (!alignedAtTargetStart) {
          return { valid: false, reason: 'Target 2-hour window has an incompatible class layout.' };
        }
        const swapBackCheck = isValidSlotForDay({
          day: source.day,
          startTime: srcWin.start,
          isLab: true,
          is8amStart,
          has1230Slot,
        });
        if (!swapBackCheck.valid) return swapBackCheck;

        const movedToTarget = movingEntries.map((item) => ({
          ...item,
          day: target.day,
          startTime: targetWin.start,
          endTime: targetWin.end,
        }));
        const movedToSource = overlappingTarget.map((item) => ({
          ...item,
          day: source.day,
          startTime: srcWin.start,
          endTime: srcWin.end,
        }));
        nextSchedule = [...untouched, ...movedToTarget, ...movedToSource];
        swapMode = 'lab_lab_swap';
        swapped = true;
      } else {
        // Lab -> Theory swap: shift both hours in targetWin to source's 2-hr block!
        const allTargetAre1Hr = overlappingTarget.every(
          (item) => (item.startTime === targetWin.start || item.startTime === targetWin.second) && !isLabSession(item)
        );
        if (!allTargetAre1Hr) {
          return { valid: false, reason: 'Target window cannot be cleanly swapped with a 2-hour lab.' };
        }

        const firstEnd = THEORY_END_TIME[srcWin.start];
        const secondEnd = srcWin.second ? THEORY_END_TIME[srcWin.second] : null;
        if (!firstEnd || !secondEnd) {
          return { valid: false, reason: 'Source lab window cannot map cleanly to theory hours.' };
        }

        const check1 = isValidSlotForDay({ day: source.day, startTime: srcWin.start, isLab: false, is8amStart, has1230Slot });
        const check2 = isValidSlotForDay({ day: source.day, startTime: srcWin.second, isLab: false, is8amStart, has1230Slot });
        if (!check1.valid) return check1;
        if (!check2.valid) return check2;

        const movedLab = movingEntries.map((item) => ({
          ...item,
          day: target.day,
          startTime: targetWin.start,
          endTime: targetWin.end,
        }));
        const movedTheory = overlappingTarget.map((item) => {
          const destStart = item.startTime === targetWin.start ? srcWin.start : srcWin.second;
          return {
            ...item,
            day: source.day,
            startTime: destStart,
            endTime: THEORY_END_TIME[destStart],
          };
        });

        nextSchedule = [...untouched, ...movedLab, ...movedTheory];
        swapMode = 'lab_theory_swap';
        swapped = true;
      }
    }
  } else {
    // Source is a 1-hour Theory / Elective slot
    const targetEndTime = THEORY_END_TIME[target.startTime];
    if (!targetEndTime) {
      return { valid: false, reason: 'Invalid target time slot.' };
    }

    const slotCheck = isValidSlotForDay({
      day: target.day,
      startTime: target.startTime,
      isLab: false,
      is8amStart,
      has1230Slot,
    });
    if (!slotCheck.valid) return slotCheck;

    const targetStartMin = toMinutes(target.startTime);
    const targetEndMin = toMinutes(targetEndTime);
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

    if (overlappingTarget.length === 0) {
      const moved = movingEntries.map((item) => ({
        ...item,
        day: target.day,
        startTime: target.startTime,
        endTime: targetEndTime,
      }));
      nextSchedule = [...untouched, ...moved];
      swapMode = 'move';
    } else if (!overlappingTarget.some(isLabSession)) {
      const targetLockCheck = checkEntriesUnlocked(overlappingTarget, true);
      if (!targetLockCheck.valid) return targetLockCheck;

      // Standard 1-hr Theory/Elective <-> Theory/Elective swap
      const alignedAtTargetStart = overlappingTarget.every((item) => item.startTime === target.startTime);
      if (!alignedAtTargetStart) {
        return { valid: false, reason: 'Target slot has an incompatible overlapping session.' };
      }
      const srcEndTime = THEORY_END_TIME[source.startTime];
      const swapBackCheck = isValidSlotForDay({
        day: source.day,
        startTime: source.startTime,
        isLab: false,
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
      swapMode = 'theory_theory_swap';
      swapped = true;
    } else {
      // Reverse Swap: Theory slot dragged onto a 2-hr Combined Lab block!
      const srcWin = resolveTwoHourWindow(source.day, source.startTime, is8amStart);
      if (!srcWin) {
        return {
          valid: false,
          reason: 'Cannot swap this slot with a 2-hour lab because its 2-hour window spans a break or invalid timing.',
        };
      }

      const targetLabWin = resolveTwoHourWindow(target.day, overlappingTarget[0].startTime, is8amStart);
      if (!targetLabWin) {
        return { valid: false, reason: 'Target lab block has invalid window timing.' };
      }
      if (source.day === target.day && srcWin.start === targetLabWin.start) {
        return { valid: false, reason: 'Slots are already in the same 2-hour block.' };
      }

      const srcWinStartMin = toMinutes(srcWin.start);
      const srcWinEndMin = toMinutes(srcWin.end);
      const targetLabStartMin = toMinutes(targetLabWin.start);
      const targetLabEndMin = toMinutes(targetLabWin.end);

      const srcWindowEntries = [];
      const dstWindowEntries = [];
      const otherEntries = [];
      for (const item of all) {
        const sM = toMinutes(item.startTime);
        const eM = toMinutes(item.endTime);
        if (item.day === source.day && intervalsOverlap(srcWinStartMin, srcWinEndMin, sM, eM)) {
          srcWindowEntries.push(item);
        } else if (item.day === target.day && intervalsOverlap(targetLabStartMin, targetLabEndMin, sM, eM)) {
          dstWindowEntries.push(item);
        } else {
          otherEntries.push(item);
        }
      }

      if (srcWindowEntries.some(isLabSession)) {
        return { valid: false, reason: 'Source 2-hour window already contains another lab.' };
      }
      const srcWinLockCheck = checkEntriesUnlocked(srcWindowEntries, true);
      if (!srcWinLockCheck.valid) return srcWinLockCheck;
      const dstWinLockCheck = checkEntriesUnlocked(dstWindowEntries, true);
      if (!dstWinLockCheck.valid) return dstWinLockCheck;
      const allSrcAre1Hr = srcWindowEntries.every(
        (item) => (item.startTime === srcWin.start || item.startTime === srcWin.second) && !isLabSession(item)
      );
      if (!allSrcAre1Hr) {
        return { valid: false, reason: 'Source window contains an incompatible session.' };
      }

      const allDstAreAlignedLab = dstWindowEntries.every(
        (item) => isLabSession(item) && item.startTime === targetLabWin.start && item.endTime === targetLabWin.end
      );
      if (!allDstAreAlignedLab || dstWindowEntries.length === 0) {
        return { valid: false, reason: 'Target 2-hour lab block is not aligned.' };
      }

      const movedLabToSource = dstWindowEntries.map((item) => ({
        ...item,
        day: source.day,
        startTime: srcWin.start,
        endTime: srcWin.end,
      }));
      const movedTheoryToTarget = srcWindowEntries.map((item) => {
        const destStart = item.startTime === srcWin.start ? targetLabWin.start : targetLabWin.second;
        return {
          ...item,
          day: target.day,
          startTime: destStart,
          endTime: THEORY_END_TIME[destStart],
        };
      });

      nextSchedule = [...otherEntries, ...movedLabToSource, ...movedTheoryToTarget];
      swapMode = 'theory_lab_swap';
      sourceWindow = srcWin;
      targetWindow = targetLabWin;
      swapped = true;
    }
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

  return {
    valid: true,
    schedule: nextSchedule,
    swapped,
    swapMode,
    sourceWindow,
    targetWindow,
  };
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
  program = 'UG',
  is8amStart,
  has1230Slot,
  divKey,
  otherTimetables = [],
}) => {
  if (!divisionMatrix?.days || !Array.isArray(rawSchedule)) {
    return { valid: false, reason: 'Schedule data is incomplete for this division.' };
  }

  // Guard matrix source/target cells directly for locked Open Electives or Dynamic subjects
  const matrixSrcCell = source?.day && source?.startTime ? divisionMatrix.days[source.day]?.[source.startTime] : null;
  const matrixDstCell = target?.day && target?.startTime ? divisionMatrix.days[target.day]?.[target.startTime] : null;
  const matrixLockedLabKeys = collectLockedLabKeysFromMatrix(divisionMatrix, semester, program);
  if (matrixSrcCell && matrixSrcCell.type !== 'busy' && isMatrixCellLocked(matrixSrcCell, semester, program, matrixLockedLabKeys)) {
    return { valid: false, reason: buildLockedSlotMessage(matrixSrcCell), locked: true };
  }
  if (matrixDstCell && matrixDstCell.type !== 'busy' && isMatrixCellLocked(matrixDstCell, semester, program, matrixLockedLabKeys)) {
    return {
      valid: false,
      reason: `Cannot swap because ${extractSubjectLabel(matrixDstCell)} is locked and must remain in its configured slot.`,
      locked: true,
    };
  }

  // First try on the raw flat schedule (this performs lock, break, semester-hour, lab, intra-div, and cross-div checks!)
  const flatResult = tryMoveFlatScheduleSlot({
    schedule: rawSchedule,
    source,
    target,
    semester,
    program,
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
  } else if (flatResult.swapMode === 'lab_theory_swap') {
    const srcWin = flatResult.sourceWindow;
    const dstWin = flatResult.targetWindow;
    const rawTheory1 = dstDayObj[dstWin.start];
    const rawTheory2 = dstDayObj[dstWin.second];

    dstDayObj[dstWin.start] = { ...srcCell, startTime: dstWin.start, endTime: dstWin.end };
    dstDayObj[dstWin.second] = { type: 'busy' };

    srcDayObj[srcWin.start] =
      rawTheory1 && rawTheory1.type !== 'busy'
        ? { ...rawTheory1, startTime: srcWin.start, endTime: THEORY_END_TIME[srcWin.start] }
        : null;
    srcDayObj[srcWin.second] =
      rawTheory2 && rawTheory2.type !== 'busy'
        ? { ...rawTheory2, startTime: srcWin.second, endTime: THEORY_END_TIME[srcWin.second] }
        : null;
  } else if (flatResult.swapMode === 'theory_lab_swap') {
    const srcWin = flatResult.sourceWindow;
    const dstWin = flatResult.targetWindow;
    const rawTheory1 = srcDayObj[srcWin.start];
    const rawTheory2 = srcDayObj[srcWin.second];
    const labCell = dstDayObj[dstWin.start];

    srcDayObj[srcWin.start] = { ...labCell, startTime: srcWin.start, endTime: srcWin.end };
    srcDayObj[srcWin.second] = { type: 'busy' };

    dstDayObj[dstWin.start] =
      rawTheory1 && rawTheory1.type !== 'busy'
        ? { ...rawTheory1, startTime: dstWin.start, endTime: THEORY_END_TIME[dstWin.start] }
        : null;
    dstDayObj[dstWin.second] =
      rawTheory2 && rawTheory2.type !== 'busy'
        ? { ...rawTheory2, startTime: dstWin.second, endTime: THEORY_END_TIME[dstWin.second] }
        : null;
  } else if (srcCell.type === 'lab' || isLabSession(srcCell)) {
    const srcWin = flatResult.sourceWindow || {
      start: source.startTime,
      second: NEXT_HOUR_FOR_LAB[source.startTime],
      end: LAB_END_TIME[source.startTime] || srcCell.endTime,
    };
    const dstWin = flatResult.targetWindow || {
      start: target.startTime,
      second: NEXT_HOUR_FOR_LAB[target.startTime],
      end: LAB_END_TIME[target.startTime] || srcCell.endTime,
    };
    const dstExistingLab = dstDayObj[dstWin.start];

    const newDstCell = { ...srcCell, startTime: dstWin.start, endTime: dstWin.end };
    if (dstExistingLab && (dstExistingLab.type === 'lab' || isLabSession(dstExistingLab))) {
      const newSrcCell = { ...dstExistingLab, startTime: srcWin.start, endTime: srcWin.end };
      srcDayObj[srcWin.start] = newSrcCell;
      if (srcWin.second) srcDayObj[srcWin.second] = { type: 'busy' };
    } else {
      srcDayObj[srcWin.start] = null;
      if (srcWin.second) srcDayObj[srcWin.second] = null;
    }

    dstDayObj[dstWin.start] = newDstCell;
    if (dstWin.second) dstDayObj[dstWin.second] = { type: 'busy' };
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
    swapMode: flatResult.swapMode,
    sourceWindow: flatResult.sourceWindow,
    targetWindow: flatResult.targetWindow,
  };
};
