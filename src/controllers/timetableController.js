const Timetable = require('../models/Timetable');
const Teacher = require('../models/Teacher');
const Room = require('../models/Room');
const Lab = require('../models/Lab');
const Subject = require('../models/Subject');
const Division = require('../models/Division');
const Batch = require('../models/Batch');
const Constraint = require('../models/Constraint');
const TimetableSetting = require('../models/TimetableSetting');
const { getRulesForSemester } = require('../config/timetableRules');
const TimetableGenerator = require('../services/timetableGenerator');
const ConflictChecker = require('../services/conflictChecker');
const { validateTimetableEdit, normalizeScheduleEntries, extractId } = require('../services/timetableEditValidator');
const WorkloadService = require('../services/workloadService');

// @desc    Get faculty workload for a timetable
// @route   GET /api/timetables/:id/workload
// @access  Private
exports.getWorkload = async (req, res) => {
  try {
    const timetable = await Timetable.findById(req.params.id);
    if (!timetable) return res.status(404).json({ success: false, error: 'Timetable not found' });

    const teachers = await Teacher.find();
    const service = new WorkloadService(timetable.generatedSchedule, teachers);
    const report = service.getCompleteReport();

    res.status(200).json({
      success: true,
      data: report,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
// @route   POST /api/timetables/validate
// @access  Private
exports.validateTimetable = async (req, res) => {
  try {
    const { schedule, timetableId, semester, program, settings, otherTimetables } = req.body;

    if (!schedule || !Array.isArray(schedule)) {
      return res.status(400).json({ success: false, error: 'Schedule array is required' });
    }

    if (timetableId || semester || Array.isArray(otherTimetables)) {
      let refTimetable = null;
      if (timetableId) {
        refTimetable = await Timetable.findById(timetableId)
          .populate('division', 'divisionName semester program')
          .populate('generatedSchedule.subject', 'subjectCode subjectName subjectType subjectCategory department semester');
      }
      const targetSem = semester || refTimetable?.semester || 1;
      const targetProg = program || refTimetable?.program || refTimetable?.division?.program || 'UG';
      const targetSettings = settings || refTimetable?.settings || {};
      const divName = refTimetable?.division?.divisionName || refTimetable?.roomAllocations?.divisionName || '';

      let dbOthers = [];
      if (Array.isArray(otherTimetables)) {
        dbOthers = otherTimetables;
      } else {
        const query = timetableId ? { _id: { $ne: timetableId } } : {};
        dbOthers = await Timetable.find(query)
          .populate('division', 'divisionName semester program')
          .populate('generatedSchedule.subject', 'subjectCode subjectName subjectType subjectCategory')
          .populate('generatedSchedule.faculty', 'name')
          .populate('generatedSchedule.room', 'roomNumber')
          .populate('generatedSchedule.labRoom', 'labName roomNumber')
          .populate('generatedSchedule.labAssistants', 'name')
          .populate('generatedSchedule.labFaculty', 'name')
          .populate('generatedSchedule.batch', 'batchName');
      }

      const editReport = validateTimetableEdit({
        schedule,
        semester: targetSem,
        program: targetProg,
        settings: targetSettings,
        currentTimetableId: timetableId,
        currentDivisionName: divName,
        otherTimetables: dbOthers,
        existingSchedule: refTimetable?.generatedSchedule || null,
      });

      return res.status(200).json({
        success: true,
        data: editReport,
      });
    }

    const checker = new ConflictChecker(schedule);
    const report = checker.checkAll();

    res.status(200).json({
      success: true,
      data: report,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
// @desc    Generate a new timetable
// @route   POST /api/timetables/generate
// @access  Private (Admin)
exports.generateTimetable = async (req, res) => {
  try {
    const { semester, branch, facultyMapping } = req.body;

    // 1-5. Load all necessary data
    const teachers = await Teacher.find();
    const prog = req.body.program || 'UG';
    const programFilter = prog === 'UG' ? { $or: [{ program: 'UG' }, { program: { $exists: false } }, { program: null }] } : { program: prog };
    const rooms = await Room.find(programFilter);
    const labs = await Lab.find(programFilter).populate('supportedSubjects');
    const subjects = await Subject.find({ semester, branch: branch || 'CSE', ...programFilter });
    const divisions = await Division.find({
      semester,
      department: branch || 'CSE',
      ...programFilter
    });
    const batches = await Batch.find().populate('division');

    // 6. Apply constraints
    const constraints = await Constraint.findOne({ semester, department: branch || 'CSE' });

    let settings = await TimetableSetting.findOne();
    if (!settings) {
      settings = await TimetableSetting.create({});
    }

    if (!divisions.length || !subjects.length) {
      return res.status(400).json({ success: false, error: 'No divisions or subjects found for the given criteria' });
    }

    const labBatchCount = subjects
      .filter(subject => subject.subjectType === 'lab' || subject.practicalHours > 0)
      .reduce((count, subject) => Math.max(count, Number(subject.numberOfBatches) || 1), 0);
    if (labBatchCount > 0) {
      for (const division of divisions) {
        const divisionName = String(division.divisionName || '').toUpperCase();
        const batchPrefix = divisionName.includes('B') ? 'B' : 'A';
        for (let index = 1; index <= labBatchCount; index++) {
          const batchName = `${batchPrefix}${index}`;
          const existingBatch = await Batch.findOne({ division: division._id, batchName });
          if (!existingBatch) {
            const batch = await Batch.create({
              division: division._id,
              batchName,
              studentCount: Math.max(1, Math.ceil((division.strength || 1) / labBatchCount))
            });
            batches.push(batch);
          }
        }
      }
    }

    const timetableRules = getRulesForSemester(parseInt(semester) || 1, req.body.program || 'UG', req.body.startTime);

    // 7. Initialize Generator and Generate
    const generator = new TimetableGenerator({
      teachers,
      rooms,
      labs,
      divisions,
      subjects,
      constraints,
      batches,
      facultyMapping,
      settings,
      timetableRules,
    });

    const result = generator.generate();

    if (result.success) {
      // 8. Detect Conflicts
      const checker = new ConflictChecker(result.schedule);
      const conflictReport = checker.checkAll();

      // 9. Calculate Workload Report
      const workloadService = new WorkloadService(result.schedule, teachers);
      const workloadReport = workloadService.getCompleteReport();

      // 10. Save Timetable
      const timetable = await Timetable.create({
        semester,
        division: divisions[0]._id,
        program: prog,
        generatedSchedule: result.schedule.map(entry => ({
          day: entry.day,
          startTime: entry.startTime,
          endTime: entry.endTime,
          subject: entry.subject._id,
          faculty: Array.isArray(entry.faculty) ? entry.faculty.map(f => f._id) : [entry.faculty._id],
          room: entry.type === 'lab' ? undefined : entry.room._id,
          labRoom: entry.type === 'lab' ? entry.room._id : undefined,
          batch: entry.batch ? entry.batch._id : undefined,
          type: entry.type
        })),
        conflicts: conflictReport.conflicts.map(c => c.message),
        settings: {
          college_start_time: settings.college_start_time,
          college_end_time: settings.college_end_time,
          period_duration: settings.period_duration,
          short_break_start: settings.short_break_start,
          short_break_end: settings.short_break_end,
          lunch_break_start: settings.lunch_break_start,
          lunch_break_end: settings.lunch_break_end
        },
        createdBy: req.user.id,
        generatedAt: Date.now(),
      });

      // 11. Recalculate Faculty Workloads in DB directly from saved timetables (prevents duplicate deductions)
      const { syncAllTeacherWorkloads } = require('./teacherController');
      await syncAllTeacherWorkloads();

      res.status(201).json({
        success: true,
        data: {
          timetable,
          conflicts: conflictReport,
          workload: workloadReport,
          matrix: result.matrix,
          slots: result.slots
        }
      });
    } else {
      res.status(422).json({ success: false, error: result.error });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

const isMathsSubject = (subject, semester, program = 'UG') => {
  if (program === 'PG') return false;
  const semNum = Number(semester);
  if (![1, 2, 3, 4].includes(semNum)) return false;
  const name = ((subject && (subject.subjectName || subject.name)) || '').toLowerCase();
  const code = ((subject && subject.subjectCode) || '').toUpperCase();
  const dept = ((subject && subject.department) || '').toLowerCase();
  return (
    name.includes('math') ||
    name.includes('mats') ||
    /^ma\d/i.test(code) ||
    code.includes('UMAC') ||
    code.includes('MAT') ||
    dept.includes('math')
  );
};

const isMinorProject1Subject = (subject, semester, prog = 'UG') => {
  if (!subject || (prog || 'UG') === 'PG') return false;
  const semNum = Number(semester || subject.semester);
  const name = ((subject.subjectName || subject.name) || '').toLowerCase();
  const code = (subject.subjectCode || '').toUpperCase();
  return (
    semNum === 5 &&
    (code.includes('22UCSL505') || /minor\s*project\s*[–—-]?\s*i\b/.test(name) || name === 'minor project')
  );
};

const isPhysicalEducationOrYogaSubject = (subject) => {
  if (!subject) return false;
  const name = ((subject.subjectName || subject.name) || '').toLowerCase();
  const code = ((subject.subjectCode) || '').toLowerCase();
  const dept = ((subject.department) || '').toLowerCase();
  return (
    name.includes('physical education') ||
    name.includes('yoga') ||
    code.includes('pyk') ||
    dept.includes('physical education')
  );
};

const isMathematicsChemistryOrPhysics = (subject, semester) => {
  const semNum = Number(semester);
  if (![1, 2, 3, 4].includes(semNum)) return false;
  if (isPhysicalEducationOrYogaSubject(subject)) return false;
  const name = ((subject && (subject.subjectName || subject.name)) || '').toLowerCase();
  const code = ((subject && subject.subjectCode) || '').toUpperCase();
  const dept = ((subject && subject.department) || '').toLowerCase();
  return (
    isMathsSubject(subject, semester, 'UG') ||
    name.includes('chemistry') ||
    /\bchem/.test(name) ||
    /\bche\b/.test(code.toLowerCase()) ||
    /\bchem/.test(dept) ||
    name.includes('physics') ||
    (/\bphys/.test(name) && !name.includes('physical')) ||
    code.includes('PHY') ||
    (dept.includes('phys') && !dept.includes('physical'))
  );
};

const isOpenElectiveSubject = (subject) => {
  if (!subject) return false;
  const cat = ((subject.subjectCategory) || '').toLowerCase();
  const code = ((subject.subjectCode) || '').toUpperCase();
  const name = ((subject.subjectName || subject.name) || '').toLowerCase();
  return cat === 'open elective' || code.includes('UCSO') || name.includes('open elective');
};

const isNaSlotVal = (val) => {
  const s = String(val || '').trim().toUpperCase();
  return s === 'N/A' || s === 'NA';
};

const SLOT_SEQUENCE = ['08:00', '09:00', '10:30', '11:30', '12:30', '14:30', '15:30'];

const getOccupiedHourTimesForSlot = (slot) => {
  if (!slot || !slot.time || isNaSlotVal(slot.time)) return [];
  if (!slot.batch) return [slot.time];
  const idx = SLOT_SEQUENCE.indexOf(slot.time);
  if (idx !== -1 && idx + 1 < SLOT_SEQUENCE.length) {
    return [SLOT_SEQUENCE[idx], SLOT_SEQUENCE[idx + 1]];
  }
  return [slot.time];
};

// @desc    Generate a new timetable using the Python ML Engine
// @route   POST /api/timetables/generate-ml
// @access  Private (Admin)
exports.generateTimetableML = async (req, res) => {
  try {
    const { semester, branch, facultyMapping, divisions, facultyMaxWorkloads, fixedTimings, labsConfig, entryMode, startTime } = req.body;

    // 1. Gather all data from MongoDB exactly like the normal generator
    const teachers = await Teacher.find();
    const prog = req.body.program || 'UG';
    const programFilter = prog === 'UG' ? { $or: [{ program: 'UG' }, { program: { $exists: false } }, { program: null }] } : { program: prog };
    const rooms = await Room.find(programFilter);
    const labs = await Lab.find(programFilter).populate('supportedSubjects');
    const subjects = await Subject.find({ semester, branch: branch || 'CSE', ...programFilter });
    const constraints = await Constraint.findOne({ semester, department: branch || 'CSE' });

    if (!subjects.length) {
      return res.status(400).json({ success: false, error: 'No subjects found for the given criteria' });
    }

    // Dynamic same-parity workload calculation for ML generation
    const semesterVal = parseInt(semester) || 1;
    const isCurrentOdd = semesterVal % 2 !== 0;
    const Timetable = require('../models/Timetable');
    const activeTimetables = await Timetable.find();

    const inMemoryList = Array.isArray(req.body.inMemoryTimetables) ? req.body.inMemoryTimetables : [];
    const inMemorySemKeys = new Set();
    const inMemoryParityTimetables = [];
    inMemoryList.forEach(mem => {
      const memSem = parseInt(mem.semester, 10) || 1;
      const isMemOdd = memSem % 2 !== 0;
      const memProg = mem.program || prog;
      if (isMemOdd === isCurrentOdd && memSem !== semesterVal && mem.rawSchedules && typeof mem.rawSchedules === 'object') {
        inMemorySemKeys.add(`${memProg}_${memSem}`);
        inMemorySemKeys.add(`_${memSem}`);
        const flatSchedule = [];
        Object.values(mem.rawSchedules).forEach(schedArr => {
          if (Array.isArray(schedArr)) {
            schedArr.forEach(entry => flatSchedule.push(entry));
          }
        });
        inMemoryParityTimetables.push({ semester: memSem, program: memProg, generatedSchedule: flatSchedule });
      }
    });

    const savedParityTimetables = activeTimetables.filter(t => {
      const isOdd = t.semester % 2 !== 0;
      const tProg = t.program || 'UG';
      return isOdd === isCurrentOdd && t.semester !== semesterVal && !inMemorySemKeys.has(`${tProg}_${t.semester}`);
    });

    const allParityTimetables = [...savedParityTimetables, ...inMemoryParityTimetables];

    const { computeWorkloadsFromTimetables } = require('./teacherController');
    const parityWorkloadsByTeacher = computeWorkloadsFromTimetables(allParityTimetables);

    const teachersJSON = teachers.map(t => {
      const tObj = t.toJSON();
      const semMap = parityWorkloadsByTeacher[tObj._id.toString()] || {};
      const dynamicWorkload = Object.values(semMap).reduce((sum, h) => sum + (Number(h) || 0), 0);
      tObj.currentWorkload = dynamicWorkload;
      return tObj;
    });

    const adjustedMaxWorkloads = { ...(facultyMaxWorkloads || {}) };
    for (const teacher of teachersJSON) {
      const tId = teacher._id.toString();
      const currentLimit = facultyMaxWorkloads && facultyMaxWorkloads[tId] !== undefined ? facultyMaxWorkloads[tId] : teacher.maxWorkloadPerWeek;
      adjustedMaxWorkloads[tId] = Math.max(0, currentLimit - teacher.currentWorkload);
    }

    const timetableRules = getRulesForSemester(semesterVal, prog, startTime);

    // Format subjects to ensure isFullClassLab is set correctly and electives are categorized
    const formattedSubjects = subjects.map(s => {
      const sObj = s.toJSON ? s.toJSON() : { ...s };
      const subName = (sObj.subjectName || '').toLowerCase();
      const subCode = (sObj.subjectCode || '').toUpperCase();

      // Dynamic Entry semester-specific lab configuration rules
      if (entryMode === 'dynamic') {
        if (prog !== 'PG' && [1, 2, 3, 4].includes(semesterVal) && isMathsSubject(sObj, semesterVal, prog) && ((sObj.practicalHours || 0) > 0 || sObj.subjectType === 'lab')) {
          sObj.isFullClassLab = true;
        } else if (semesterVal === 1) {
          if (subName.includes('chem') || subName.includes('c prog') || subName.includes('pop') || subCode.includes('CHES') || subCode.includes('POP')) {
            sObj.numberOfBatches = 2;
          }
        } else if (semesterVal === 3) {
          if (subName.includes('data struct') || subName.includes('digital system') || subName.includes('unix') ||
            subCode.includes('300') || subCode.includes('301') || subCode.includes('321') || subCode.includes('303') || subCode.includes('304')) {
            sObj.numberOfBatches = 3;
          }
        } else if (semesterVal === 5) {
          if (subName.includes('digital image') || subName.includes('image processing') || subCode.includes('523')) {
            // Digital Image Processing must be theory-only
            sObj.practicalHours = 0;
            sObj.numberOfBatches = 0;
            sObj.subjectType = 'elective';
          } else if (subName.includes('dbms') || subName.includes('database') || subName.includes('python') ||
            subCode.includes('501') || subCode.includes('503') || subCode.includes('504')) {
            if (!sObj.numberOfBatches || Number(sObj.numberOfBatches) <= 1) {
              sObj.numberOfBatches = 2;
            }
          }
        } else if (semesterVal === 7) {
          if (subName.includes('cns') || subName.includes('network security') || subCode.includes('700') || subCode.includes('701')) {
            sObj.numberOfBatches = 3;
          }
        }
      } else {
        if ((semesterVal === 1 || semesterVal === 2) && (subName.includes('mathematic') || subName.includes('math'))) {
          sObj.isFullClassLab = true;
        }
      }

      if (subCode.includes('UCSO') || subName.includes('open elective')) {
        sObj.subjectCategory = 'Open Elective';
        sObj.elective = true;
      } else if (subCode.includes('UCSE') || subCode.includes('PCSE') || subName.includes('program elective') || sObj.subjectType === 'elective' || sObj.elective) {
        if (!sObj.subjectCategory || sObj.subjectCategory === 'Compulsory Subject') {
          sObj.subjectCategory = 'Program Elective 1';
        }
        sObj.elective = true;
      }
      return sObj;
    });

    // Sanitize fixedTimings
    const validSubjectIdSet = new Set(formattedSubjects.map(s => s._id.toString()));
    let processedFixedTimings = {};
    Object.entries(fixedTimings || {}).forEach(([divName, subMap]) => {
      if (!subMap || typeof subMap !== 'object') return;
      processedFixedTimings[divName] = {};
      Object.entries(subMap).forEach(([subId, slots]) => {
        if (!validSubjectIdSet.has(subId.toString()) || !Array.isArray(slots)) return;
        const cleanSlots = slots.filter(s => s && typeof s === 'object');
        if (cleanSlots.length > 0) {
          processedFixedTimings[divName][subId] = cleanSlots;
        }
      });
    });

    if (entryMode === 'dynamic') {
      // In Dynamic Entry:
      // - UG Semesters 1-4 Mathematics, Chemistry, and Physics preserve manual Day/Time dropdowns (including N/A)
      // - Open Elective subjects preserve configured exact Day/Time slots (including N/A)
      // - All other subjects: auto-assign Day and Time (clear manual day/time).
      const dynamicTimings = {};
      Object.entries(processedFixedTimings || {}).forEach(([divName, subMap]) => {
        dynamicTimings[divName] = {};
        Object.entries(subMap || {}).forEach(([subId, slots]) => {
          if (Array.isArray(slots)) {
            const subject = formattedSubjects.find(s => s._id.toString() === subId.toString());
            const isManual =
              isOpenElectiveSubject(subject) ||
              (prog !== 'PG' && [1, 2, 3, 4].includes(semesterVal) && isMathematicsChemistryOrPhysics(subject, semesterVal));
            if (isManual) {
              // Preserve both valid manual slots and N/A exclusions (normalizing NA -> N/A)
              dynamicTimings[divName][subId] = slots.map(slot => {
                if (isNaSlotVal(slot.day) || isNaSlotVal(slot.time)) {
                  return { ...slot, day: 'N/A', time: 'N/A' };
                }
                return { ...slot };
              });
            } else {
              dynamicTimings[divName][subId] = slots.map(slot => ({
                ...slot,
                day: '',
                time: ''
              }));
            }
          }
        });
      });
      processedFixedTimings = dynamicTimings;

      // Server-side validation for manual slots (UG Sem 1-4 Maths/Chem/Phys + Open Elective across UG semesters)
      const manualClashes = [];
      const divSlotTracker = {};
      const facSlotTracker = {};
      const oeSlotIndexTracker = {};
      const startTimeStr = timetableRules.college_start_time || '09:00';
      const allowedWeekHours = startTimeStr === '08:00'
        ? new Set(['08:00', '09:00', '10:30', '11:30', '14:30', '15:30'])
        : new Set(['09:00', '10:30', '11:30', '12:30', '14:30', '15:30']);
      const allowedSatHours = startTimeStr === '08:00'
        ? new Set(['08:00', '09:00', '10:30', '11:30'])
        : new Set(['09:00', '10:30', '11:30', '12:30']);

      if (prog !== 'PG') {
        Object.entries(processedFixedTimings || {}).forEach(([divName, subMap]) => {
          Object.entries(subMap || {}).forEach(([subId, slots]) => {
            if (!Array.isArray(slots)) return;
            const subject = formattedSubjects.find(s => s._id.toString() === subId.toString());
            const isMcPhys = [1, 2, 3, 4].includes(semesterVal) && isMathematicsChemistryOrPhysics(subject, semesterVal);
            const isOE = isOpenElectiveSubject(subject);
            if (!isMcPhys && !isOE) return;

            const theoryFacId = facultyMapping?.[divName]?.[subId]?.theory;
            slots.forEach((slot, sIdx) => {
              if (!slot?.day || !slot?.time || isNaSlotVal(slot.day) || isNaSlotVal(slot.time)) return;

              const hourTimes = getOccupiedHourTimesForSlot(slot);
              const slotLabel = slot.batch ? `Lab (${slot.batch})` : (isOE ? `Open Elective Slot ${sIdx + 1}` : `Credit ${sIdx + 1}`);
              const subDisplayName = subject?.subjectCode || subject?.subjectName || 'Subject';
              const curIsBatch = Boolean(slot.batch && slot.batch !== 'Full Class');
              const slotFacIds = Array.from(new Set(
                [theoryFacId, ...(slot.batch ? (slot.labAssistants || []) : [])].filter(Boolean).map(f => f.toString())
              ));

              hourTimes.forEach(hourTime => {
                const allowedSet = slot.day === 'Saturday' ? allowedSatHours : allowedWeekHours;
                if (!allowedSet.has(hourTime)) {
                  manualClashes.push(`Timing Error in ${divName}: ${subDisplayName} (${slotLabel}) on ${slot.day} at ${hourTime} is outside allowed semester timings (start ${startTimeStr})`);
                }

                const slotKey = `${slot.day}_${hourTime}`;
                const divKey = `${divName}_${slotKey}`;
                const existingDivEntries = divSlotTracker[divKey] || [];

                if (isOE) {
                  const oeSubKey = `${divName}_${subId}_${slotKey}`;
                  if (oeSlotIndexTracker[oeSubKey] !== undefined && oeSlotIndexTracker[oeSubKey] !== sIdx) {
                    manualClashes.push(`Duplicate Open Elective slot in ${divName}: ${subDisplayName} has multiple credits set to ${slot.day} at ${hourTime}`);
                  }
                  oeSlotIndexTracker[oeSubKey] = sIdx;
                }

                existingDivEntries.forEach(prev => {
                  const bothParallelOE = isOE && prev.isOE && prev.sIdx === sIdx && prev.subId !== subId.toString();
                  const bothDifferentBatches =
                    prev.subId !== subId.toString() && curIsBatch && prev.isBatch && slot.batch !== prev.batch;
                  if (!bothDifferentBatches && !bothParallelOE) {
                    manualClashes.push(`Division Conflict in ${divName}: ${subDisplayName} (${slotLabel}) overlaps with ${prev.label} on ${slot.day} at ${hourTime}`);
                  }
                });
                divSlotTracker[divKey] = [
                  ...existingDivEntries,
                  { subId: subId.toString(), batch: slot.batch || '', isBatch: curIsBatch, isOE, sIdx, label: `${subDisplayName} ${slotLabel}` }
                ];

                slotFacIds.forEach(facId => {
                  const teacherObj = teachers.find(t => t._id.toString() === facId);
                  const facKey = `${facId}_${slotKey}`;
                  const prevHolder = facSlotTracker[facKey];
                  const sameCombinedOE = prevHolder && isOE && prevHolder.isOE && prevHolder.subId === subId.toString();
                  if (prevHolder && prevHolder.divName !== divName && !sameCombinedOE) {
                    manualClashes.push(`Faculty Conflict: ${teacherObj?.name || 'Faculty'} is assigned on ${slot.day} at ${hourTime} in both ${prevHolder.divName} and ${divName}`);
                  } else if (!prevHolder) {
                    facSlotTracker[facKey] = { divName, subId: subId.toString(), isOE };
                  }

                  if (Array.isArray(allParityTimetables)) {
                    for (const otherTt of allParityTimetables) {
                      if (otherTt.semester === semesterVal) continue;
                      if (Array.isArray(otherTt.generatedSchedule)) {
                        for (const entry of otherTt.generatedSchedule) {
                          const entryStart = entry.startTime || entry.time;
                          if (entry.day !== slot.day || !entryStart) continue;
                          const entryIsLab = entry.type === 'lab' || Boolean(entry.batch);
                          const entryHours = getOccupiedHourTimesForSlot({
                            day: entry.day,
                            time: entryStart,
                            batch: entryIsLab ? 'lab' : ''
                          });
                          if (!entryHours.includes(hourTime)) continue;
                          const facList = Array.isArray(entry.faculty)
                            ? entry.faculty
                            : [entry.faculty || entry.teacher];
                          const hasMatch = facList.some(f => {
                            const fid = f && (f._id || f);
                            return fid && fid.toString() === facId;
                          });
                          if (hasMatch) {
                            manualClashes.push(`Faculty Conflict: ${teacherObj?.name || 'Faculty'} is already scheduled in Sem ${otherTt.semester} on ${slot.day} at ${hourTime}`);
                            break;
                          }
                        }
                      }
                    }
                  }
                });
              });
            });
          });
        });
      }

      if (manualClashes.length > 0) {
        return res.status(400).json({
          success: false,
          error: "Manual slot conflict detected: " + manualClashes.join("; ")
        });
      }
    } else if (prog !== 'PG' && [5, 6, 7].includes(semesterVal)) {
      const peSubIds = new Set(
        formattedSubjects
          .filter(s => (s.subjectCode || '').toUpperCase().includes('UCSE') || (s.subjectName || '').toLowerCase().includes('program elective') || s.subjectType === 'elective' || s.elective)
          .map(s => s._id.toString())
      );
      const labSubIds = new Set(
        formattedSubjects
          .filter(s => s.subjectType === 'lab' || s.practicalHours > 0)
          .map(s => s._id.toString())
      );
      const cleaned = {};
      Object.entries(processedFixedTimings).forEach(([divName, subMap]) => {
        cleaned[divName] = {};
        Object.entries(subMap || {}).forEach(([subId, slots]) => {
          if (!peSubIds.has(subId.toString()) || labSubIds.has(subId.toString())) {
            cleaned[divName][subId] = slots;
          }
        });
      });
      processedFixedTimings = cleaned;
    }

    // Automatic Room Allocation avoiding clashes across semesters and divisions
    const { allocateRoomsForDivisions, normalizeRoomIdentifier } = require('../services/roomAllocationService');
    const roomByIdMap = new Map(rooms.map(r => [r._id.toString(), r]));
    const occupiedRoomNorms = new Set();
    allParityTimetables.forEach(tt => {
      if (tt.generatedSchedule && Array.isArray(tt.generatedSchedule)) {
        tt.generatedSchedule.forEach(entry => {
          // Only exclude division theory homerooms; elective rooms are shared spare classrooms tracked per-slot via inMemoryTimetables
          if (entry.type === 'elective') return;
          if (entry.room) {
            let rNum = null;
            if (typeof entry.room === 'object' && (entry.room.roomNumber || entry.room.assignedRoom)) {
              rNum = entry.room.roomNumber || entry.room.assignedRoom;
            } else {
              const roomDoc = roomByIdMap.get(entry.room.toString());
              rNum = roomDoc ? roomDoc.roomNumber : null;
            }
            if (rNum) occupiedRoomNorms.add(normalizeRoomIdentifier(rNum));
          }
        });
      }
    });

    const defaultStrength = prog === 'PG' ? 30 : 60;
    const inputDivs = divisions && divisions.length > 0 ? divisions : [{ name: 'DIV-A', strength: defaultStrength }];
    const allocatedDivisions = await allocateRoomsForDivisions(inputDivs, rooms, occupiedRoomNorms, prog, semesterVal);

    if (allocatedDivisions.warnings && allocatedDivisions.warnings.length > 0) {
      return res.status(400).json({
        success: false,
        error: `Room Allocation Warning: ${allocatedDivisions.warnings.join(' ')} Please configure additional classrooms in Infrastructure (/infrastructure).`,
        warnings: allocatedDivisions.warnings
      });
    }

    // Process faculty mapping for dynamic entry:
    // Keep Theory Faculty, automatically assign Lab Assistant 1 from Theory Faculty,
    // and select Lab Assistant 2 from Import Allotment Records
    let processedFacultyMapping = JSON.parse(JSON.stringify(facultyMapping || {}));
    if (entryMode === 'dynamic') {
      try {
        const { getAllSubjectsRankings } = require('../services/historicalExperienceService');
        const historicalRankings = await getAllSubjectsRankings(semesterVal, prog);

        const usedAssistantsPerSubject = {};
        // Track pending hours per teacher in this generation request so auto-picked Assistant 2 respects batch-weighted workload limits
        const pendingHours = {};
        for (const div of allocatedDivisions) {
          const dMap = processedFacultyMapping[div.name] || {};
          for (const sub of formattedSubjects) {
            const subId = sub._id.toString();
            const isDynMinor1 = isMinorProject1Subject(sub, semesterVal, prog);
            const divSubFt = Array.isArray(processedFixedTimings?.[div.name]?.[subId]) ? processedFixedTimings[div.name][subId] : [];
            const hasManualMinorAssts = isDynMinor1 && divSubFt.some(sl => sl && Array.isArray(sl.labAssistants) && sl.labAssistants.some(Boolean));
            const thId = dMap[subId]?.theory;
            if (thId && !hasManualMinorAssts) {
              const thHrs = (Number(sub.lectureHours) || 0) + (Number(sub.tutorialHours) || 0) ||
                ((sub.subjectName || '').toLowerCase().includes('minor') ? 2 : ((Number(sub.practicalHours) || 0) === 0 ? (Number(sub.credits) || 3) : 0));
              pendingHours[thId.toString()] = (pendingHours[thId.toString()] || 0) + thHrs;
            }
          }
        }
        const getRemaining = (tid) => {
          const cap = adjustedMaxWorkloads[tid] !== undefined ? adjustedMaxWorkloads[tid] : 16;
          return cap - (pendingHours[tid] || 0);
        };

        for (const div of allocatedDivisions) {
          const divName = div.name;
          if (!processedFacultyMapping[divName]) processedFacultyMapping[divName] = {};

          for (const sub of formattedSubjects) {
            const subId = sub._id.toString();
            if (!usedAssistantsPerSubject[subId]) usedAssistantsPerSubject[subId] = new Set();
            const isDynMinor1 = isMinorProject1Subject(sub, semesterVal, prog);
            const isLab = sub.subjectType === 'lab' || (Number(sub.practicalHours) || 0) > 0 || isDynMinor1;
            if (!isLab) continue;
            const labBatchesCount = (sub.isFullClassLab || isDynMinor1) ? 1 : (Number(sub.numberOfBatches) || (prog === 'PG' ? 1 : 2));
            const labHoursNeeded = 2 * labBatchesCount;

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

            // 2. Automatically assign Lab Assistant 1 from Theory Faculty (or inspect manual batch-level Lab Assistant 1 selections)
            const divSubFixed = Array.isArray(processedFixedTimings?.[divName]?.[subId])
              ? processedFixedTimings[divName][subId]
              : [];
            const manualAsst1Ids = [];
            const manualExtraAsstIds = [];
            divSubFixed.forEach(sl => {
              const slAssts = Array.isArray(sl?.labAssistants) ? sl.labAssistants : [];
              const a1 = slAssts[0] ? slAssts[0].toString() : '';
              if (a1) {
                manualAsst1Ids.push(a1);
                pendingHours[a1] = (pendingHours[a1] || 0) + 2;
              }
              slAssts.slice(1).forEach(extraAsst => {
                const eid = extraAsst ? extraAsst.toString() : '';
                if (eid) {
                  manualExtraAsstIds.push(eid);
                  usedAssistantsPerSubject[subId].add(eid);
                  pendingHours[eid] = (pendingHours[eid] || 0) + 2;
                }
              });
            });
            const explicitSingleAssistantOnly = divSubFixed.length > 0 && divSubFixed.every(sl => Number(sl?.labAssistantCount) === 1);
            const manualAsst1Set = new Set(manualAsst1Ids);
            let labAsst1 = theoryTeacherId || (Array.isArray(existingEntry.lab) && existingEntry.lab[0] ? existingEntry.lab[0].toString() : null) || (manualAsst1Ids.length === 1 ? manualAsst1Ids[0] : null);
            if (labAsst1 && !manualAsst1Set.has(labAsst1.toString())) {
              pendingHours[labAsst1.toString()] = (pendingHours[labAsst1.toString()] || 0) + labHoursNeeded;
            }
            const excludedAsst1Set = new Set([
              ...(labAsst1 ? [labAsst1.toString()] : []),
              ...manualAsst1Set
            ]);

            // 3. Select Lab Assistant 2 from Import Allotment Records (unless user explicitly requested only 1 assistant)
            let labAsst2 = explicitSingleAssistantOnly ? '' : (Array.isArray(existingEntry.lab) && existingEntry.lab[1] ? existingEntry.lab[1].toString() : null);
            if (!explicitSingleAssistantOnly && (!labAsst2 || excludedAsst1Set.has(labAsst2))) {
              const subRankings = historicalRankings[subId]?.rankings || [];
              const candidate = subRankings.find(r =>
                !excludedAsst1Set.has(r.teacherId) &&
                !usedAssistantsPerSubject[subId].has(r.teacherId) &&
                teachersJSON.some(t => t._id.toString() === r.teacherId) &&
                getRemaining(r.teacherId) >= labHoursNeeded
              ) || subRankings.find(r =>
                !excludedAsst1Set.has(r.teacherId) &&
                teachersJSON.some(t => t._id.toString() === r.teacherId) &&
                getRemaining(r.teacherId) >= labHoursNeeded
              ) || subRankings.find(r =>
                !excludedAsst1Set.has(r.teacherId) &&
                teachersJSON.some(t => t._id.toString() === r.teacherId) &&
                getRemaining(r.teacherId) >= 2
              );

              if (candidate) {
                labAsst2 = candidate.teacherId;
              } else {
                // Fallback: pick any eligible same-department (if Maths) or highest remaining capacity faculty not labAsst1
                const preferMathDept = isMathsSubject(sub, semesterVal, prog);
                const eligiblePool = teachersJSON
                  .filter(t => !excludedAsst1Set.has(t._id.toString()))
                  .sort((a, b) => {
                    if (preferMathDept) {
                      const aM = (a.department || '').toLowerCase().includes('math') ? 1 : 0;
                      const bM = (b.department || '').toLowerCase().includes('math') ? 1 : 0;
                      if (aM !== bM) return bM - aM;
                    }
                    return getRemaining(b._id.toString()) - getRemaining(a._id.toString());
                  });
                const fallbackTeacher = eligiblePool.find(t =>
                  !usedAssistantsPerSubject[subId].has(t._id.toString()) &&
                  getRemaining(t._id.toString()) >= labHoursNeeded
                ) || eligiblePool.find(t => getRemaining(t._id.toString()) >= 2) || eligiblePool[0];
                if (fallbackTeacher) labAsst2 = fallbackTeacher._id.toString();
              }
            }

            if (labAsst2) {
              usedAssistantsPerSubject[subId].add(labAsst2);
              pendingHours[labAsst2.toString()] = (pendingHours[labAsst2.toString()] || 0) + labHoursNeeded;
            }

            processedFacultyMapping[divName][subId] = {
              theory: theoryTeacherId || existingEntry.theory || '',
              lab: [labAsst1 || '', labAsst2 || '']
            };
          }
        }
      } catch (err) {
        console.error('Error auto-allotting lab assistants for dynamic entry:', err);
      }
    }

    const dbLabsFormatted = labs.map((l) => {
      const suppList = Array.isArray(l.supportedSubjects) ? l.supportedSubjects : [];
      const suppIds = [];
      const suppCodes = [];
      suppList.forEach(s => {
        if (s && typeof s === 'object') {
          if (s._id) suppIds.push(s._id.toString());
          if (s.subjectCode) suppCodes.push(s.subjectCode);
        } else if (s) {
          suppIds.push(s.toString());
        }
      });
      return {
        _id: l._id.toString(),
        id: l._id.toString(),
        name: l.labName,
        labName: l.labName,
        labType: l.labType || '',
        capacity: l.capacity || 30,
        supportedSubjects: suppIds,
        supportedSubjectCodes: suppCodes
      };
    });

    const enrichedLabsConfig = (labsConfig && labsConfig.length > 0)
      ? labsConfig.map(cfg => {
        const cfgId = cfg._id ? cfg._id.toString() : (cfg.id ? cfg.id.toString() : '');
        const cfgName = (cfg.labName || cfg.name || '').toLowerCase();
        const matchedDbLab = dbLabsFormatted.find(dl =>
          (cfgId && dl._id === cfgId) || (cfgName && dl.labName.toLowerCase() === cfgName)
        );
        if (!matchedDbLab) return cfg;
        return {
          ...matchedDbLab,
          ...cfg,
          labType: cfg.labType || matchedDbLab.labType || '',
          supportedSubjects: (Array.isArray(cfg.supportedSubjects) && cfg.supportedSubjects.length > 0)
            ? cfg.supportedSubjects
            : matchedDbLab.supportedSubjects,
          supportedSubjectCodes: (Array.isArray(cfg.supportedSubjectCodes) && cfg.supportedSubjectCodes.length > 0)
            ? cfg.supportedSubjectCodes
            : matchedDbLab.supportedSubjectCodes
        };
      })
      : dbLabsFormatted;

    let mergedInMemoryTimetables = inMemoryList;
    if (entryMode !== 'static') {
      const savedInMem = savedParityTimetables.map(tt => {
        const divKey = `SAVED_SEM${tt.semester}_${tt.division ? tt.division.toString() : tt._id.toString()}`;
        const entries = (tt.generatedSchedule || []).map(e => {
          const roomRef = e.labRoom
            ? { _id: e.labRoom.toString() }
            : (e.room ? { _id: e.room.toString() } : null);
          const labRoomRef = e.labRoom ? { _id: e.labRoom.toString() } : null;
          const facs = Array.isArray(e.faculty)
            ? e.faculty.map(f => ({ _id: (f && f._id ? f._id : f).toString() })).filter(f => f._id)
            : (e.faculty ? [{ _id: (e.faculty._id ? e.faculty._id : e.faculty).toString() }] : []);
          return {
            day: e.day,
            startTime: e.startTime,
            endTime: e.endTime,
            type: e.type,
            room: roomRef,
            labRoom: labRoomRef,
            faculty: facs
          };
        });
        return {
          semester: tt.semester,
          program: tt.program || 'UG',
          rawSchedules: { [divKey]: entries }
        };
      });
      mergedInMemoryTimetables = [...inMemoryList, ...savedInMem];
    }

    // 2. Format the payload to send to Python
    const payload = {
      subjects: formattedSubjects,
      teachers: teachersJSON.map(t => ({
        ...t,
        maxWorkloadPerWeek: adjustedMaxWorkloads[t._id.toString()]
      })),
      rooms: rooms.map(r => (r.toJSON ? r.toJSON() : r)),
      constraints: constraints || {},
      facultyMapping: processedFacultyMapping,
      divisions: allocatedDivisions,
      facultyMaxWorkloads: adjustedMaxWorkloads,
      fixedTimings: processedFixedTimings,
      entryMode: entryMode || 'dynamic',
      labsConfig: enrichedLabsConfig,
      semester: semesterVal,
      branch: branch || 'CSE',
      timetableRules,
      startTime: timetableRules.college_start_time,
      program: prog,
      inMemoryTimetables: mergedInMemoryTimetables
    };

    // 3. Make HTTP request to the Python FastAPI microservice with Auto-Repair loop
    const http = require('http');
    const mlBaseUrl = process.env.ML_ENGINE_URL || 'http://127.0.0.1:8000';
    const mlEndpoint = new URL('/api/ml/generate', mlBaseUrl);
    const ML_REQUEST_TIMEOUT_MS = Number(process.env.ML_ENGINE_TIMEOUT_MS) || 600000;

    const postToMlEngine = (bodyObj) => new Promise((resolve, reject) => {
      const bodyStr = JSON.stringify(bodyObj);
      const options = {
        hostname: mlEndpoint.hostname,
        port: Number(mlEndpoint.port) || 8000,
        path: mlEndpoint.pathname + mlEndpoint.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr)
        }
      };
      const reqOut = http.request(options, (resp) => {
        const chunks = [];
        resp.on('data', chunk => chunks.push(chunk));
        resp.on('end', () => {
          resolve({
            status: resp.statusCode || 500,
            ok: (resp.statusCode || 500) >= 200 && (resp.statusCode || 500) < 300,
            text: Buffer.concat(chunks).toString('utf8')
          });
        });
      });
      reqOut.setTimeout(ML_REQUEST_TIMEOUT_MS, () => {
        const timeoutErr = new Error(`Python ML Engine timed out after ${Math.round(ML_REQUEST_TIMEOUT_MS / 1000)}s`);
        timeoutErr.code = 'ETIMEDOUT';
        reqOut.destroy(timeoutErr);
      });
      reqOut.on('error', (err) => reject(err));
      reqOut.write(bodyStr);
      reqOut.end();
    });

    console.log(`Sending data to Python ML Engine (${mlEndpoint.href})...`);

    let bestMlData = null;
    let lowestConflicts = Infinity;
    let prevConflicts = null;
    let attempts = 0;
    const maxAttempts = 3;

    while (attempts < maxAttempts) {
      attempts++;
      const pythonResponse = await postToMlEngine(payload);

      if (!pythonResponse.ok) {
        const errorText = pythonResponse.text;
        if (pythonResponse.status === 400 || pythonResponse.status === 422) {
          let detail = errorText;
          try {
            const parsed = JSON.parse(errorText);
            if (parsed && parsed.detail) detail = parsed.detail;
          } catch (_) { }
          return res.status(pythonResponse.status).json({
            success: false,
            error: detail
          });
        }
        throw new Error(`Python engine responded with status: ${pythonResponse.status} - ${errorText}`);
      }

      const candidateData = JSON.parse(pythonResponse.text);
      const conflictMsg = candidateData.message || '';
      const conflictMatch = conflictMsg.match(/Conflicts:\s*(\d+)/i);
      const conflictVal = conflictMatch ? Number(conflictMatch[1]) : (conflictMsg.includes('Conflicts: 0') ? 0 : 1);

      if (conflictVal < lowestConflicts) {
        lowestConflicts = conflictVal;
        bestMlData = candidateData;
      }

      if (conflictVal === 0 || conflictMsg.includes('Conflicts: 0')) {
        console.log(`Timetable generated cleanly with 0 conflicts on attempt ${attempts}`);
        break;
      }

      if (prevConflicts !== null && conflictVal === prevConflicts) {
        console.warn(`Attempt ${attempts} produced identical score (${conflictMsg}); using best schedule without redundant retries.`);
        break;
      }
      prevConflicts = conflictVal;
      console.warn(`Attempt ${attempts} had minor conflicts (${conflictMsg}), retrying auto-repair...`);
    }

    const mlData = bestMlData;

    // 4. Return the response to the frontend
    res.status(200).json({
      success: true,
      message: mlData.message,
      data: mlData
    });

  } catch (error) {
    console.error("ML Engine Error:", error);
    const isConnRefused = error.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNREFUSED';
    const isTimeout = error.code === 'ETIMEDOUT' || error.cause?.code === 'UND_ERR_HEADERS_TIMEOUT';
    const statusCode = isConnRefused ? 503 : (isTimeout ? 504 : 500);
    const friendlyMsg = isConnRefused
      ? 'Failed to connect to Python ML Engine on port 8000 (connection refused). Ensure FastAPI is running.'
      : isTimeout
        ? `Python ML Engine timed out while generating timetable: ${error.message}`
        : error.message;
    res.status(statusCode).json({
      success: false,
      error: friendlyMsg,
      details: error.stack
    });
  }
};

// @desc    Save Timetables from ML Engine
// @route   POST /api/timetables/save-ml
// @access  Private (Admin)
exports.saveTimetableML = async (req, res) => {
  try {
    const { semester, branch, rawSchedules, divisions: inputDivisions, program } = req.body;
    if (!rawSchedules || typeof rawSchedules !== 'object') {
      return res.status(400).json({ success: false, error: 'rawSchedules is required and must be an object' });
    }

    const Timetable = require('../models/Timetable');
    const Division = require('../models/Division');
    const Batch = require('../models/Batch');
    const Lab = require('../models/Lab');
    const mongoose = require('mongoose');

    const prog = program || 'UG';
    const divFilter = { semester, department: branch || 'CSE' };
    if (prog === 'PG') {
      divFilter.program = 'PG';
    } else {
      divFilter.$or = [{ program: 'UG' }, { program: { $exists: false } }, { program: null }];
    }

    const divisions = await Division.find(divFilter);
    const saved = [];

    for (const [divName, schedule] of Object.entries(rawSchedules)) {
      if (!Array.isArray(schedule)) continue;

      const inputDiv = Array.isArray(inputDivisions) ? inputDivisions.find(d => d.name === divName) : null;
      const targetStrength = inputDiv?.strength || (prog === 'PG' ? 30 : 60);
      const targetRoom = inputDiv?.assignedRoom || inputDiv?.rawRoomNumber || '';
      const batchCount = Math.max(1, new Set(schedule
        .map(entry => entry.batch?.batchName)
        .filter(Boolean)
        .map(name => name.toString().trim().replace(/^batch\s*/i, '').toUpperCase())
      ).size);

      let div = divisions.find(d => d.divisionName === divName);
      if (!div) {
        div = await Division.create({
          divisionName: divName,
          semester,
          department: branch || 'CSE',
          strength: targetStrength,
          program: prog,
          assignedRoom: targetRoom
        });
      } else {
        div.strength = targetStrength;
        div.program = prog;
        if (targetRoom) div.assignedRoom = targetRoom;
        await div.save();
      }

      const formattedSchedule = [];
      for (const entry of schedule) {
        let batchId = undefined;
        if (entry.batch) {
          if (typeof entry.batch === 'object' && entry.batch._id && mongoose.Types.ObjectId.isValid(entry.batch._id)) {
            batchId = entry.batch._id;
          } else if (entry.batch.batchName) {
            const normalizedBatch = entry.batch.batchName.toString().trim().replace(/^batch\s*/i, '').toUpperCase();
            let batch = await Batch.findOne({ batchName: normalizedBatch, division: div._id });
            if (!batch) {
              const fallbackCount = Math.max(1, Math.ceil((div.strength || (prog === 'PG' ? 30 : 60)) / batchCount));
              batch = await Batch.create({ batchName: normalizedBatch, division: div._id, studentCount: fallbackCount });
            }
            batchId = batch._id;
          }
        }

        let roomId = undefined;
        let labRoomId = undefined;
        const labRoomValue = entry.labRoom || (entry.type === 'lab' ? entry.room : null);
        if (labRoomValue) {
          const candidateId = typeof labRoomValue === 'object' ? labRoomValue._id : labRoomValue;
          if (candidateId && mongoose.Types.ObjectId.isValid(candidateId) && await Lab.exists({ _id: candidateId })) {
            labRoomId = candidateId;
          } else {
            const labName = typeof labRoomValue === 'object' ? (labRoomValue.labName || labRoomValue.name) : labRoomValue;
            if (labName) {
              const labDoc = await Lab.findOne({ labName: new RegExp(`^${labName}$`, 'i') });
              if (labDoc) labRoomId = labDoc._id;
            }
          }
        }
        if (entry.room) {
          const rid = typeof entry.room === 'object' ? entry.room._id : entry.room;
          if (rid && !labRoomId && mongoose.Types.ObjectId.isValid(rid) && await Room.exists({ _id: rid })) {
            roomId = rid;
          } else if (!labRoomId) {
            const rNum = typeof entry.room === 'object' ? (entry.room.roomNumber || entry.room.assignedRoom) : entry.room;
            if (rNum) {
              const roomDoc = await Room.findOne({ roomNumber: rNum });
              if (roomDoc) roomId = roomDoc._id;
            }
          }
        }

        let facultyIds = [];
        if (Array.isArray(entry.faculty)) {
          facultyIds = entry.faculty
            .map(f => (typeof f === 'object' ? f?._id : f))
            .filter(id => id && mongoose.Types.ObjectId.isValid(id));
        } else if (entry.faculty) {
          const fid = typeof entry.faculty === 'object' ? entry.faculty?._id : entry.faculty;
          if (fid && mongoose.Types.ObjectId.isValid(fid)) {
            facultyIds = [fid];
          }
        }

        const subjectId = (entry.subject && typeof entry.subject === 'object') ? entry.subject._id : entry.subject;
        const labFacultyValue = entry.labFaculty
          ? (typeof entry.labFaculty === 'object' ? entry.labFaculty._id : entry.labFaculty)
          : undefined;

        formattedSchedule.push({
          day: entry.day,
          startTime: entry.startTime,
          endTime: entry.endTime,
          subject: subjectId,
          faculty: facultyIds,
          room: roomId,
          labRoom: labRoomId,
          labAssistants: (Array.isArray(entry.labAssistants) ? entry.labAssistants : [])
            .map(f => (typeof f === 'object' ? f?._id : f))
            .filter(id => id && mongoose.Types.ObjectId.isValid(id)),
          labFaculty: labFacultyValue && mongoose.Types.ObjectId.isValid(labFacultyValue)
            ? labFacultyValue
            : undefined,
          batch: batchId,
          type: entry.type
        });
      }

      // Delete existing timetable for this semester & division to avoid stale duplicates
      await Timetable.deleteMany({ semester, division: div._id });

      const creatorId = (req.user && req.user.id) || div._id;
      const effectiveStartTime = req.body.startTime || ([1, 2, 5].includes(parseInt(semester, 10)) ? "08:00" : "09:00");
      const timetable = await Timetable.create({
        semester,
        division: div._id,
        program: prog,
        generatedSchedule: formattedSchedule,
        roomAllocations: {
          assignedRoom: targetRoom,
          roomCapacity: inputDiv?.roomCapacity || 60,
          divisionName: divName
        },
        settings: {
          college_start_time: effectiveStartTime,
          assignedRoom: targetRoom
        },
        createdBy: creatorId
      });
      saved.push(timetable);
    }

    // Synchronize Teacher workloads in MongoDB from saved timetables
    const { syncAllTeacherWorkloads } = require('./teacherController');
    await syncAllTeacherWorkloads();

    res.status(201).json({ success: true, count: saved.length, data: saved });
  } catch (error) {
    console.error("SAVE ML ERROR:", error);
    res.status(500).json({ success: false, error: error.message, details: error.errors });
  }
};

// @desc    Get all timetables
// @route   GET /api/timetables
// @access  Private
exports.getTimetables = async (req, res) => {
  try {
    let query = Timetable.find()
      .populate('division')
      .populate('createdBy', 'name');

    if (req.query.includeRefs === 'true') {
      query = query
        .populate('generatedSchedule.subject')
        .populate('generatedSchedule.faculty')
        .populate('generatedSchedule.room')
        .populate('generatedSchedule.labRoom')
        .populate('generatedSchedule.labAssistants')
        .populate('generatedSchedule.labFaculty')
        .populate('generatedSchedule.batch');
    }

    const timetables = await query.sort({ semester: 1, updatedAt: -1, createdAt: -1 });
    res.status(200).json({ success: true, count: timetables.length, data: timetables });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Get single timetable
// @route   GET /api/timetables/:id
// @access  Private
exports.getTimetable = async (req, res) => {
  try {
    const timetable = await Timetable.findById(req.params.id)
      .populate('division')
      .populate('generatedSchedule.subject')
      .populate('generatedSchedule.faculty')
      .populate('generatedSchedule.room')
      .populate('generatedSchedule.labRoom')
      .populate('generatedSchedule.labAssistants')
      .populate('generatedSchedule.labFaculty')
      .populate('generatedSchedule.batch');

    if (!timetable) return res.status(404).json({ success: false, error: 'Timetable not found' });
    res.status(200).json({ success: true, data: timetable });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Create new timetable
// @route   POST /api/timetables
// @access  Private (Admin)
exports.createTimetable = async (req, res) => {
  try {
    req.body.createdBy = req.user.id;
    const timetable = await Timetable.create(req.body);
    const { syncAllTeacherWorkloads } = require('./teacherController');
    await syncAllTeacherWorkloads();
    res.status(201).json({ success: true, data: timetable });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Update timetable
// @route   PUT /api/timetables/:id
// @access  Private (Admin)
exports.updateTimetable = async (req, res) => {
  try {
    const existing = await Timetable.findById(req.params.id)
      .populate('division', 'divisionName semester program')
      .populate('generatedSchedule.subject', 'subjectCode subjectName subjectType subjectCategory department semester');
    if (!existing) return res.status(404).json({ success: false, error: 'Timetable not found' });

    const updatePayload = { ...req.body };
    delete updatePayload._id;
    if (updatePayload.division && typeof updatePayload.division === 'object') {
      updatePayload.division = extractId(updatePayload.division) || existing.division?._id;
    }

    if (Array.isArray(req.body.generatedSchedule)) {
      const otherTimetables = await Timetable.find({ _id: { $ne: existing._id } })
        .populate('division', 'divisionName semester program')
        .populate('generatedSchedule.subject', 'subjectCode subjectName subjectType subjectCategory')
        .populate('generatedSchedule.faculty', 'name')
        .populate('generatedSchedule.room', 'roomNumber')
        .populate('generatedSchedule.labRoom', 'labName roomNumber')
        .populate('generatedSchedule.labAssistants', 'name')
        .populate('generatedSchedule.labFaculty', 'name')
        .populate('generatedSchedule.batch', 'batchName');

      const validation = validateTimetableEdit({
        schedule: req.body.generatedSchedule,
        semester: updatePayload.semester || existing.semester,
        program: updatePayload.program || existing.program || existing.division?.program || 'UG',
        settings: updatePayload.settings || existing.settings || {},
        currentTimetableId: existing._id,
        currentDivisionName: existing.division?.divisionName || existing.roomAllocations?.divisionName || '',
        otherTimetables,
        existingSchedule: existing.generatedSchedule,
      });

      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          error: validation.conflicts[0]?.message || 'Timetable edit contains scheduling conflicts.',
          conflicts: validation.conflicts,
        });
      }

      const divBatches = await Batch.find({ division: existing.division?._id || existing.division });
      const batchByName = new Map();
      divBatches.forEach((b) => {
        if (b?.batchName) batchByName.set(String(b.batchName).trim().toUpperCase(), b._id);
      });

      const resolvedInputSchedule = req.body.generatedSchedule.map((entry) => {
        if (entry?.batch && typeof entry.batch === 'object' && !entry.batch._id && entry.batch.batchName) {
          const normName = String(entry.batch.batchName).trim().replace(/^batch\s*/i, '').toUpperCase();
          const matchedBatchId = batchByName.get(normName);
          if (matchedBatchId) {
            return { ...entry, batch: matchedBatchId };
          }
        }
        return entry;
      });

      updatePayload.generatedSchedule = normalizeScheduleEntries(resolvedInputSchedule);
    }

    const timetable = await Timetable.findByIdAndUpdate(req.params.id, updatePayload, {
      new: true,
      runValidators: true,
    })
      .populate('division')
      .populate('generatedSchedule.subject')
      .populate('generatedSchedule.faculty')
      .populate('generatedSchedule.room')
      .populate('generatedSchedule.labRoom')
      .populate('generatedSchedule.labAssistants')
      .populate('generatedSchedule.labFaculty')
      .populate('generatedSchedule.batch');

    if (!timetable) return res.status(404).json({ success: false, error: 'Timetable not found' });
    const { syncAllTeacherWorkloads } = require('./teacherController');
    await syncAllTeacherWorkloads();
    res.status(200).json({ success: true, data: timetable });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Delete timetable
// @route   DELETE /api/timetables/:id
// @access  Private (Admin)
exports.deleteTimetable = async (req, res) => {
  try {
    const timetable = await Timetable.findById(req.params.id);
    if (!timetable) return res.status(404).json({ success: false, error: 'Timetable not found' });
    await timetable.deleteOne();
    const { syncAllTeacherWorkloads } = require('./teacherController');
    await syncAllTeacherWorkloads();
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Get saved Dynamic/Static Entry semester inputs
// @route   GET /api/timetables/inputs
// @access  Private
exports.getSemesterInputs = async (req, res) => {
  try {
    const SemesterInput = require('../models/SemesterInput');
    const branch = req.query.branch || 'CSE';
    const program = req.query.program || 'UG';
    if (req.query.semester) {
      const semester = parseInt(req.query.semester, 10);
      const doc = await SemesterInput.findOne({ semester, branch, program });
      return res.status(200).json({ success: true, data: doc || null });
    }
    const docs = await SemesterInput.find({ branch, program }).sort({ semester: 1 });
    return res.status(200).json({ success: true, count: docs.length, data: docs });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Save Dynamic/Static Entry semester inputs to database
// @route   POST /api/timetables/inputs
// @access  Private (Admin)
exports.saveSemesterInputs = async (req, res) => {
  try {
    const SemesterInput = require('../models/SemesterInput');
    const semester = parseInt(req.body.semester, 10);
    if (isNaN(semester)) {
      return res.status(400).json({ success: false, error: 'Valid semester is required' });
    }
    const branch = req.body.branch || 'CSE';
    const program = req.body.program || 'UG';
    const updatePayload = {
      semester,
      branch,
      program,
      entryMode: req.body.entryMode === 'static' ? 'static' : 'dynamic',
      startTime: req.body.startTime || ([1, 2, 5].includes(semester) ? '08:00' : '09:00'),
      semBatchCount: Number(req.body.semBatchCount) || 1,
      divisions: Array.isArray(req.body.divisions) ? req.body.divisions : [],
      facultyMapping: req.body.facultyMapping && typeof req.body.facultyMapping === 'object' ? req.body.facultyMapping : {},
      fixedTimings: req.body.fixedTimings && typeof req.body.fixedTimings === 'object' ? req.body.fixedTimings : {},
      updatedBy: req.user?.id
    };
    const doc = await SemesterInput.findOneAndUpdate(
      { semester, branch, program },
      { $set: updatePayload },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return res.status(200).json({ success: true, data: doc });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
