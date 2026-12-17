const mongoose = require('mongoose');
const { getRulesForSemester } = require('../config/timetableRules');

const VALID_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const toMinutes = (timeStr) => {
  if (!timeStr || typeof timeStr !== 'string') return NaN;
  const trimmed = timeStr.trim();
  const ampmMatch = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    const period = ampmMatch[3].toUpperCase();
    if (period === 'PM' && h < 12) h += 12;
    if (period === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  const parts = trimmed.split(':');
  if (parts.length !== 2) return NaN;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return NaN;
  return h * 60 + m;
};

const extractId = (val) => {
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

const extractIdList = (arr) => {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  arr.forEach((item) => {
    const id = extractId(item);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  });
  return out;
};

const collectEntryFacultyIds = (entry) => {
  const ids = new Set();
  extractIdList(entry?.faculty).forEach((id) => ids.add(id));
  const labFacId = extractId(entry?.labFaculty);
  if (labFacId) ids.add(labFacId);
  extractIdList(entry?.labAssistants).forEach((id) => ids.add(id));
  return Array.from(ids);
};

const resolveFacultyLabel = (entry, id) => {
  const candidates = [
    ...(Array.isArray(entry?.faculty) ? entry.faculty : []),
    entry?.labFaculty,
    ...(Array.isArray(entry?.labAssistants) ? entry.labAssistants : []),
  ];
  for (const item of candidates) {
    if (item && typeof item === 'object' && extractId(item) === id && item.name) {
      return item.name;
    }
  }
  return id;
};

const resolveRoomId = (entry) => extractId(entry?.labRoom) || extractId(entry?.room);

const resolveRoomLabel = (entry) => {
  if (entry?.labRoom && typeof entry.labRoom === 'object') {
    return entry.labRoom.labName || entry.labRoom.roomNumber || extractId(entry.labRoom);
  }
  if (entry?.room && typeof entry.room === 'object') {
    return entry.room.labName || entry.room.roomNumber || extractId(entry.room);
  }
  return resolveRoomId(entry) || 'Room';
};

const resolveSubjectLabel = (entry) => {
  if (entry?.subject && typeof entry.subject === 'object') {
    return entry.subject.subjectCode || entry.subject.subjectName || extractId(entry.subject) || 'Subject';
  }
  return extractId(entry?.subject) || 'Subject';
};

const resolveBatchLabel = (entry) => {
  if (entry?.batch && typeof entry.batch === 'object') {
    return entry.batch.batchName || extractId(entry.batch) || null;
  }
  return extractId(entry?.batch);
};

const intervalsOverlap = (s1, e1, s2, e2) => s1 < e2 && s2 < e1;

/**
 * Normalizes populated or raw schedule entries into Mongoose ObjectId references
 * matching the Timetable.generatedSchedule subdocument schema.
 */
const normalizeScheduleEntries = (schedule) => {
  if (!Array.isArray(schedule)) return [];
  return schedule.map((entry) => {
    const clean = {
      day: entry.day,
      startTime: entry.startTime,
      endTime: entry.endTime,
      subject: extractId(entry.subject),
      faculty: extractIdList(entry.faculty),
    };

    if (entry._id && mongoose.Types.ObjectId.isValid(String(entry._id))) {
      clean._id = String(entry._id);
    }

    const roomId = extractId(entry.room);
    if (roomId && mongoose.Types.ObjectId.isValid(roomId)) {
      clean.room = roomId;
    }

    const labRoomId = extractId(entry.labRoom);
    if (labRoomId && mongoose.Types.ObjectId.isValid(labRoomId)) {
      clean.labRoom = labRoomId;
    }

    const labAssistants = extractIdList(entry.labAssistants).filter((id) =>
      mongoose.Types.ObjectId.isValid(id)
    );
    if (labAssistants.length > 0) {
      clean.labAssistants = labAssistants;
    }

    const labFacultyId = extractId(entry.labFaculty);
    if (labFacultyId && mongoose.Types.ObjectId.isValid(labFacultyId)) {
      clean.labFaculty = labFacultyId;
    }

    const batchId = extractId(entry.batch);
    if (batchId && mongoose.Types.ObjectId.isValid(batchId)) {
      clean.batch = batchId;
    }

    if (entry.type && ['theory', 'lab', 'elective'].includes(entry.type)) {
      clean.type = entry.type;
    }

    return clean;
  });
};

const isCombinedElectivePair = (a, b, sameSemester = true) => {
  if (!sameSemester) return false;
  if (a?.type !== 'elective' || b?.type !== 'elective') return false;
  const subA = extractId(a.subject);
  const subB = extractId(b.subject);
  return Boolean(subA && subB && subA === subB && a.startTime === b.startTime && a.endTime === b.endTime);
};

const isOpenElectiveSubjectBackend = (subject) => {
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

const isLockedDynamicSubjectBackend = (subject, semester, program = 'UG') => {
  if (!subject || typeof subject !== 'object' || (program || 'UG') === 'PG') return false;
  const sem = parseInt(semester || subject?.semester, 10);
  if (!Number.isNaN(sem) && (sem < 1 || sem > 4)) return false;

  const name = (subject.subjectName || '').toLowerCase();
  const code = (subject.subjectCode || '').toLowerCase();
  const dept = (subject.department || '').toLowerCase();
  if (name.includes('physical education') || name.includes('yoga') || code.includes('pyk') || dept.includes('physical education')) {
    return false;
  }

  const isMath =
    name.includes('math') ||
    name.includes('mats') ||
    /^ma\d/i.test(code) ||
    code.includes('mat') ||
    code.includes('mac') ||
    dept.includes('math');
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

const collectLockedLabKeysBackend = (schedule, semester, program = 'UG') => {
  const lockedKeys = new Set();
  if (!Array.isArray(schedule) || (program || 'UG') === 'PG') return lockedKeys;
  const sem = parseInt(semester, 10);
  if (!Number.isNaN(sem) && (sem < 1 || sem > 4)) return lockedKeys;

  const labsBySlot = new Map();
  schedule.forEach((entry) => {
    if (!entry || (entry.type !== 'lab' && !entry.batch)) return;
    const key = `${entry.day}_${entry.startTime}`;
    if (!labsBySlot.has(key)) labsBySlot.set(key, []);
    labsBySlot.get(key).push(entry);
  });

  labsBySlot.forEach((entries) => {
    if (entries.some((e) => isLockedDynamicSubjectBackend(e.subject, semester, program))) {
      entries.forEach((e) => {
        const sid = extractId(e.subject);
        if (sid) lockedKeys.add(sid);
      });
    }
  });
  return lockedKeys;
};

/**
 * Validates a manual timetable edit against break timings, semester rules,
 * lab continuity, intra-division rules, locked dynamic subjects/labs,
 * and same-parity cross-timetable faculty/room overlaps.
 */
const validateTimetableEdit = ({
  schedule,
  semester = 1,
  program = 'UG',
  settings = {},
  currentTimetableId = null,
  currentDivisionName = '',
  otherTimetables = [],
  existingSchedule = null,
}) => {
  const conflicts = [];
  if (!Array.isArray(schedule)) {
    return {
      valid: false,
      conflicts: [{ type: 'INVALID_PAYLOAD', message: 'generatedSchedule must be an array.' }],
    };
  }

  const semNum = parseInt(semester, 10) || 1;
  const has0800 = schedule.some((s) => s.startTime === '08:00');
  const has1230 = schedule.some((s) => s.startTime === '12:30');
  const rules = getRulesForSemester(semNum, program, settings?.college_start_time || null);
  const is8amStart = settings?.college_start_time
    ? rules.is8amStart
    : (program !== 'PG' && (rules.is8amStart || has0800));

  const breaks = [
    { name: 'Tea Break (10:00-10:30)', start: toMinutes('10:00'), end: toMinutes('10:30') },
    has1230 || !is8amStart
      ? { name: 'Lunch Break (13:30-14:30)', start: toMinutes('13:30'), end: toMinutes('14:30') }
      : { name: 'Lunch Break (12:30-14:30)', start: toMinutes('12:30'), end: toMinutes('14:30') },
  ];

  // 0. Enforce lock on Open Elective subjects and UG Sem 1-4 Dynamic Input subjects (Maths/Chem/Phys + partner labs)
  if (Array.isArray(existingSchedule)) {
    const canHaveDynamicSemLabs = (program || 'UG') !== 'PG' && semNum >= 1 && semNum <= 4;
    const lockedLabKeys = canHaveDynamicSemLabs
      ? collectLockedLabKeysBackend(existingSchedule, semNum, program)
      : new Set();
    const buildSig = (e) => `${extractId(e.subject) || ''}_${extractId(e.batch) || 'none'}_${e.day}_${e.startTime}_${e.endTime}`;
    const incomingCounts = new Map();
    schedule.forEach((e) => {
      const sig = buildSig(e);
      incomingCounts.set(sig, (incomingCounts.get(sig) || 0) + 1);
    });

    for (const orig of existingSchedule) {
      const isLockedOrig =
        isOpenElectiveSubjectBackend(orig.subject) ||
        isLockedDynamicSubjectBackend(orig.subject, semNum, program) ||
        (canHaveDynamicSemLabs && (orig.type === 'lab' || Boolean(orig.batch)) && lockedLabKeys.has(extractId(orig.subject)));
      if (!isLockedOrig) continue;

      const sig = buildSig(orig);
      const count = incomingCounts.get(sig) || 0;
      if (count <= 0) {
        conflicts.push({
          type: 'LOCKED_SUBJECT_MOVE',
          message: `${resolveSubjectLabel(orig)} on ${orig.day} (${orig.startTime}-${orig.endTime}) is locked and cannot be moved or swapped in Edit mode.`,
        });
      } else {
        incomingCounts.set(sig, count - 1);
      }
    }
  }

  // 1. Validate each entry's day, time bounds, breaks, and 2-hour lab continuity
  for (let i = 0; i < schedule.length; i++) {
    const entry = schedule[i];
    const subLabel = resolveSubjectLabel(entry);

    if (!VALID_DAYS.includes(entry.day)) {
      conflicts.push({
        type: 'INVALID_DAY',
        message: `${subLabel}: Invalid day "${entry.day}".`,
        index: i,
      });
      continue;
    }

    const sMin = toMinutes(entry.startTime);
    const eMin = toMinutes(entry.endTime);
    if (Number.isNaN(sMin) || Number.isNaN(eMin) || sMin >= eMin) {
      conflicts.push({
        type: 'INVALID_TIME_RANGE',
        message: `${subLabel} on ${entry.day}: Invalid time range (${entry.startTime}-${entry.endTime}).`,
        index: i,
      });
      continue;
    }

    if (!is8amStart && sMin < toMinutes('09:00')) {
      conflicts.push({
        type: 'OUTSIDE_SEMESTER_HOURS',
        message: `${subLabel} on ${entry.day} (${entry.startTime}): Semester ${semNum} starts at 09:00 AM.`,
        index: i,
      });
    }

    if (entry.day === 'Saturday' && eMin > toMinutes('13:30')) {
      conflicts.push({
        type: 'SATURDAY_AFTERNOON_DISABLED',
        message: `${subLabel}: Cannot schedule classes on Saturday afternoon (${entry.startTime}-${entry.endTime}).`,
        index: i,
      });
    }

    if (is8amStart && entry.day === 'Saturday' && eMin > toMinutes('12:30')) {
      conflicts.push({
        type: 'SATURDAY_AFTERNOON_DISABLED',
        message: `${subLabel}: Saturday classes for 8:00 AM semesters end by 12:30 PM.`,
        index: i,
      });
    }

    for (const br of breaks) {
      if (intervalsOverlap(sMin, eMin, br.start, br.end)) {
        conflicts.push({
          type: 'BREAK_OVERLAP',
          message: `${subLabel} on ${entry.day} (${entry.startTime}-${entry.endTime}) overlaps ${br.name}.`,
          index: i,
        });
      }
    }

    if (entry.type === 'lab' && eMin - sMin !== 120) {
      conflicts.push({
        type: 'INVALID_LAB_DURATION',
        message: `${subLabel} lab on ${entry.day} must be a continuous 2-hour session.`,
        index: i,
      });
    }
  }

  // 2. Intra-timetable checks (division/slot, batch, same-lab-across-batches, faculty, room)
  for (let i = 0; i < schedule.length; i++) {
    const a = schedule[i];
    const aStart = toMinutes(a.startTime);
    const aEnd = toMinutes(a.endTime);
    if (Number.isNaN(aStart) || Number.isNaN(aEnd)) continue;

    for (let j = i + 1; j < schedule.length; j++) {
      const b = schedule[j];
      if (a.day !== b.day) continue;
      const bStart = toMinutes(b.startTime);
      const bEnd = toMinutes(b.endTime);
      if (Number.isNaN(bStart) || Number.isNaN(bEnd)) continue;
      if (!intervalsOverlap(aStart, aEnd, bStart, bEnd)) continue;

      const aIsLab = a.type === 'lab';
      const bIsLab = b.type === 'lab';
      const aIsElective = a.type === 'elective';
      const bIsElective = b.type === 'elective';
      const aBatchId = extractId(a.batch);
      const bBatchId = extractId(b.batch);

      // Simultaneous elective subjects in the exact same 1-hour slot are valid
      const bothSameElectiveSlot =
        aIsElective && bIsElective && a.startTime === b.startTime && a.endTime === b.endTime;

      // Parallel labs for different batches are valid unless same subject or same batch
      const parallelBatchLabs = aIsLab && bIsLab && aBatchId && bBatchId && aBatchId !== bBatchId;

      if (!bothSameElectiveSlot && !parallelBatchLabs) {
        if (aIsLab && bIsLab && aBatchId && bBatchId && aBatchId === bBatchId) {
          conflicts.push({
            type: 'BATCH_OVERLAP',
            message: `Batch ${resolveBatchLabel(a)} has overlapping labs on ${a.day} (${a.startTime}-${a.endTime}).`,
          });
        } else {
          conflicts.push({
            type: 'DIVISION_OVERLAP',
            message: `${resolveSubjectLabel(a)} and ${resolveSubjectLabel(b)} overlap on ${a.day} at ${a.startTime}.`,
          });
        }
      }

      if (parallelBatchLabs) {
        const subA = extractId(a.subject);
        const subB = extractId(b.subject);
        if (subA && subB && subA === subB) {
          conflicts.push({
            type: 'SAME_LAB_MULTIPLE_BATCHES',
            message: `${resolveSubjectLabel(a)} cannot run for multiple batches (${resolveBatchLabel(a)} & ${resolveBatchLabel(b)}) in the same slot on ${a.day}.`,
          });
        }
      }

      // Faculty overlap within the same timetable
      const facA = collectEntryFacultyIds(a);
      const facB = new Set(collectEntryFacultyIds(b));
      const sharedFac = facA.find((fid) => facB.has(fid));
      if (sharedFac && !isCombinedElectivePair(a, b, true)) {
        conflicts.push({
          type: 'FACULTY_OVERLAP',
          message: `Faculty clash for ${resolveFacultyLabel(a, sharedFac)} on ${a.day} (${a.startTime}-${a.endTime}) in ${currentDivisionName || 'current division'}.`,
        });
      }

      // Lab Room / Room overlap within the same timetable (parallel labs cannot share the same lab room!)
      const roomA = resolveRoomId(a);
      const roomB = resolveRoomId(b);
      if (roomA && roomB && roomA === roomB && !bothSameElectiveSlot) {
        conflicts.push({
          type: 'ROOM_OVERLAP',
          message: `Room/Lab ${resolveRoomLabel(a)} is double-booked on ${a.day} (${a.startTime}-${a.endTime}).`,
        });
      }
    }
  }

  // 3. Cross-timetable same-parity checks (faculty & room/lab clashes across divisions and other semesters)
  const currentOdd = semNum % 2 !== 0;
  (otherTimetables || []).forEach((otherTt) => {
    const otherId = extractId(otherTt?._id);
    if (currentTimetableId && otherId && String(currentTimetableId) === String(otherId)) return;

    const otherSem = parseInt(otherTt?.semester, 10);
    if (!Number.isNaN(otherSem) && (otherSem % 2 !== 0) !== currentOdd) return;

    const otherDivName =
      otherTt?.division?.divisionName ||
      otherTt?.roomAllocations?.divisionName ||
      otherTt?.divisionName ||
      'Other Division';
    const otherLabel = !Number.isNaN(otherSem) ? `Sem ${otherSem} ${otherDivName}` : otherDivName;
    const sameSemester = !Number.isNaN(otherSem) && otherSem === semNum;

    const otherEntries = Array.isArray(otherTt?.generatedSchedule) ? otherTt.generatedSchedule : [];
    for (const a of schedule) {
      const aStart = toMinutes(a.startTime);
      const aEnd = toMinutes(a.endTime);
      if (Number.isNaN(aStart) || Number.isNaN(aEnd)) continue;
      const facA = collectEntryFacultyIds(a);
      const roomA = resolveRoomId(a);

      for (const b of otherEntries) {
        if (a.day !== b.day) continue;
        const bStart = toMinutes(b.startTime);
        const bEnd = toMinutes(b.endTime);
        if (Number.isNaN(bStart) || Number.isNaN(bEnd)) continue;
        if (!intervalsOverlap(aStart, aEnd, bStart, bEnd)) continue;

        if (isCombinedElectivePair(a, b, sameSemester)) continue;

        const facB = new Set(collectEntryFacultyIds(b));
        const sharedFac = facA.find((fid) => facB.has(fid));
        if (sharedFac) {
          conflicts.push({
            type: 'CROSS_DIVISION_FACULTY_OVERLAP',
            message: `Faculty clash: ${resolveFacultyLabel(a, sharedFac)} is already teaching ${resolveSubjectLabel(b)} in ${otherLabel} on ${a.day} (${b.startTime}-${b.endTime}).`,
          });
        }

        const roomB = resolveRoomId(b);
        if (roomA && roomB && roomA === roomB) {
          conflicts.push({
            type: 'CROSS_DIVISION_ROOM_OVERLAP',
            message: `Room/Lab clash: ${resolveRoomLabel(a)} is already booked by ${otherLabel} on ${a.day} (${b.startTime}-${b.endTime}).`,
          });
        }
      }
    }
  });

  // Deduplicate identical messages
  const seenMsg = new Set();
  const deduped = conflicts.filter((c) => {
    if (seenMsg.has(c.message)) return false;
    seenMsg.add(c.message);
    return true;
  });

  return {
    valid: deduped.length === 0,
    hasConflicts: deduped.length > 0,
    conflicts: deduped,
  };
};

module.exports = {
  VALID_DAYS,
  toMinutes,
  extractId,
  normalizeScheduleEntries,
  validateTimetableEdit,
};
