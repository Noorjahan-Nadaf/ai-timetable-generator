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
    const { schedule } = req.body;

    if (!schedule || !Array.isArray(schedule)) {
      return res.status(400).json({ success: false, error: 'Schedule array is required' });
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

      // 11. Update Faculty Workload in DB
      for (const [facultyId, workload] of Object.entries(workloadReport)) {
        if (workload.summary.totalWeeklyHours > 0) {
          await Teacher.findByIdAndUpdate(facultyId, {
            $inc: { currentWorkload: workload.summary.totalWeeklyHours }
          });
        }
      }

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
    
    let allParityTimetables = activeTimetables.filter(t => {
      const isOdd = t.semester % 2 !== 0;
      return isOdd === isCurrentOdd;
    });

    if (Array.isArray(req.body.inMemoryTimetables)) {
      req.body.inMemoryTimetables.forEach(mem => {
        const memSem = parseInt(mem.semester) || 1;
        const isMemOdd = memSem % 2 !== 0;
        if (isMemOdd === isCurrentOdd && mem.rawSchedules && typeof mem.rawSchedules === 'object') {
          const flatSchedule = [];
          Object.values(mem.rawSchedules).forEach(schedArr => {
            if (Array.isArray(schedArr)) {
              schedArr.forEach(entry => flatSchedule.push(entry));
            }
          });
          allParityTimetables.push({ semester: memSem, generatedSchedule: flatSchedule });
        }
      });
    }

    const timeToMinutes = (time) => {
      if (!time) return 0;
      const [hrs, mins] = time.split(':').map(Number);
      return hrs * 60 + mins;
    };

    const teachersJSON = teachers.map(t => {
      const tObj = t.toJSON();
      
      let dynamicWorkload = 0;
      allParityTimetables.forEach(tt => {
        if (tt.generatedSchedule && Array.isArray(tt.generatedSchedule)) {
          tt.generatedSchedule.forEach(entry => {
            const hasFaculty = Array.isArray(entry.faculty)
              ? entry.faculty.some(f => f.toString() === tObj._id.toString())
              : entry.faculty && entry.faculty.toString() === tObj._id.toString();
              
            if (hasFaculty) {
              const duration = entry.endTime && entry.startTime
                ? (timeToMinutes(entry.endTime) - timeToMinutes(entry.startTime)) / 60
                : (entry.batch ? 2 : 1);
              dynamicWorkload += duration;
            }
          });
        }
      });
      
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
      if ((semesterVal === 1 || semesterVal === 2) && (subName.includes('mathematic') || subName.includes('math'))) {
        sObj.isFullClassLab = true;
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

    // Sanitize fixedTimings for UG Sem 5, Sem 6 & Sem 7 (PE subjects are automatically assigned by algorithm)
    let processedFixedTimings = { ...(fixedTimings || {}) };
    if (prog !== 'PG' && [5, 6, 7].includes(semesterVal)) {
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
    const occupiedRoomNorms = new Set();
    allParityTimetables.forEach(tt => {
      if (tt.generatedSchedule && Array.isArray(tt.generatedSchedule)) {
        tt.generatedSchedule.forEach(entry => {
          if (entry.room) {
            const rNum = typeof entry.room === 'object' ? (entry.room.roomNumber || entry.room.assignedRoom) : entry.room;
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

    // 2. Format the payload to send to Python
    const payload = {
      subjects: formattedSubjects,
      teachers: teachersJSON.map(t => ({
        ...t,
        maxWorkloadPerWeek: adjustedMaxWorkloads[t._id.toString()]
      })),
      rooms: rooms.map(r => (r.toJSON ? r.toJSON() : r)),
      constraints: constraints || {},
      facultyMapping: facultyMapping || {},
      divisions: allocatedDivisions,
      facultyMaxWorkloads: adjustedMaxWorkloads,
      fixedTimings: processedFixedTimings,
      entryMode: entryMode || 'dynamic',
      labsConfig: (labsConfig && labsConfig.length > 0) ? labsConfig : labs.map((l, i) => ({
        _id: l._id.toString(),
        id: l._id.toString(),
        name: l.labName,
        labName: l.labName,
        capacity: l.capacity
      })),
      semester: semesterVal,
      branch: branch || 'CSE',
      timetableRules,
      startTime: timetableRules.college_start_time,
      program: prog,
      inMemoryTimetables: req.body.inMemoryTimetables || []
    };

    // 3. Make HTTP request to the Python FastAPI microservice with Auto-Repair loop
    console.log("Sending data to Python ML Engine...");
    
    let mlData = null;
    let attempts = 0;
    const maxAttempts = 5;

    while (attempts < maxAttempts) {
      attempts++;
      const pythonResponse = await fetch('http://127.0.0.1:8000/api/ml/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!pythonResponse.ok) {
        const errorText = await pythonResponse.text();
        throw new Error(`Python engine responded with status: ${pythonResponse.status} - ${errorText}`);
      }

      mlData = await pythonResponse.json();
      const conflictMsg = mlData.message || '';
      
      if (conflictMsg.includes('Conflicts: 0')) {
        console.log(`Timetable generated cleanly with 0 conflicts on attempt ${attempts}`);
        break;
      }
      console.warn(`Attempt ${attempts} had minor conflicts (${conflictMsg}), retrying auto-repair...`);
    }

    // 4. Return the response to the frontend
    res.status(200).json({
      success: true,
      message: mlData.message,
      data: mlData
    });

  } catch (error) {
    console.error("ML Engine Error:", error);
    res.status(500).json({ 
      success: false, 
      error: error.message.includes('fetch') ? 'Failed to connect to Python ML Engine. Is it running on port 8000?' : error.message,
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
          }
        }
        if (entry.room) {
          const rid = typeof entry.room === 'object' ? entry.room._id : entry.room;
          if (rid && !labRoomId && mongoose.Types.ObjectId.isValid(rid)) {
            roomId = rid;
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
    const timetables = await Timetable.find()
      .populate('division')
      .populate('createdBy', 'name')
      .sort({ semester: 1, updatedAt: -1, createdAt: -1 });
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
    const timetable = await Timetable.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!timetable) return res.status(404).json({ success: false, error: 'Timetable not found' });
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
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
