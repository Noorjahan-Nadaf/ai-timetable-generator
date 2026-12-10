const Teacher = require('../models/Teacher');

const timeToMinutes = (time) => {
  if (!time || !String(time).includes(':')) return 0;
  const [hrs, mins] = String(time).split(':').map(Number);
  return (hrs || 0) * 60 + (mins || 0);
};

// Compute exact per-semester hours per teacher exclusively from saved Timetable documents (never pre-generation guesses)
const computeWorkloadsFromTimetables = (timetables) => {
  const byTeacher = {};
  const seenSlots = new Set();

  (timetables || []).forEach(tt => {
    const semKey = String(tt.semester);
    (tt.generatedSchedule || []).forEach(entry => {
      const duration = entry.endTime && entry.startTime
        ? Math.max(1, (timeToMinutes(entry.endTime) - timeToMinutes(entry.startTime)) / 60)
        : (entry.type === 'lab' || entry.batch ? 2 : 1);

      const rawFacList = (Array.isArray(entry.faculty) && entry.faculty.length > 0)
        ? entry.faculty
        : [entry.labFaculty, ...(Array.isArray(entry.labAssistants) ? entry.labAssistants : [])];

      rawFacList.forEach(f => {
        const tId = f && (f._id ? f._id : f).toString();
        if (!tId) return;
        const dedupKey = `${tId}_${semKey}_${entry.day}_${entry.startTime}_${duration}`;
        if (seenSlots.has(dedupKey)) return;
        seenSlots.add(dedupKey);
        if (!byTeacher[tId]) byTeacher[tId] = {};
        byTeacher[tId][semKey] = (byTeacher[tId][semKey] || 0) + duration;
      });
    });
  });

  return byTeacher;
};

// Recalculate and persist Teacher.semesterWorkloads and Teacher.currentWorkload from actual Timetable records
const syncAllTeacherWorkloads = async () => {
  const Timetable = require('../models/Timetable');
  const [teachers, activeTimetables] = await Promise.all([
    Teacher.find(),
    Timetable.find()
  ]);

  const byTeacher = computeWorkloadsFromTimetables(activeTimetables);
  const ops = teachers.map(teacher => {
    const semMap = byTeacher[teacher._id.toString()] || {};
    const totalWorkload = Object.values(semMap).reduce((acc, h) => acc + (Number(h) || 0), 0);
    return {
      updateOne: {
        filter: { _id: teacher._id },
        update: { $set: { semesterWorkloads: semMap, currentWorkload: totalWorkload } }
      }
    };
  });

  if (ops.length > 0) {
    await Teacher.bulkWrite(ops);
  }
  return byTeacher;
};

exports.computeWorkloadsFromTimetables = computeWorkloadsFromTimetables;
exports.syncAllTeacherWorkloads = syncAllTeacherWorkloads;

// @desc    Get all teachers
// @route   GET /api/teachers
// @access  Private (Admin/Teacher)
exports.getTeachers = async (req, res) => {
  try {
    const Timetable = require('../models/Timetable');
    const [teachers, activeTimetables] = await Promise.all([
      Teacher.find().populate('user', 'name email'),
      Timetable.find()
    ]);

    const byTeacher = computeWorkloadsFromTimetables(activeTimetables);
    const filterSem = req.query.semester ? parseInt(req.query.semester, 10) : NaN;
    const hasParityFilter = !isNaN(filterSem);
    const isCurrentOdd = hasParityFilter ? (filterSem % 2 !== 0) : null;

    const teachersJSON = teachers.map(t => {
      const tObj = t.toJSON();
      const semMap = byTeacher[tObj._id.toString()] || {};
      const parityWorkload = Object.entries(semMap).reduce((sum, [semStr, hrs]) => {
        const semNum = parseInt(semStr, 10);
        if (hasParityFilter && (semNum % 2 !== 0) !== isCurrentOdd) return sum;
        return sum + (Number(hrs) || 0);
      }, 0);

      tObj.semesterWorkloads = semMap;
      tObj.currentWorkload = parityWorkload;
      return tObj;
    });

    res.status(200).json({
      success: true,
      count: teachersJSON.length,
      data: teachersJSON,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Get single teacher
// @route   GET /api/teachers/:id
// @access  Private (Admin/Teacher)
exports.getTeacher = async (req, res) => {
  try {
    const teacher = await Teacher.findById(req.params.id).populate('user', 'name email');
    if (!teacher) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }
    res.status(200).json({ success: true, data: teacher });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Create new teacher
// @route   POST /api/teachers
// @access  Private (Admin)
exports.createTeacher = async (req, res) => {
  try {
    const teacher = await Teacher.create(req.body);
    res.status(201).json({ success: true, data: teacher });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Update teacher
// @route   PUT /api/teachers/:id
// @access  Private (Admin/Teacher)
exports.updateTeacher = async (req, res) => {
  try {
    let teacher = await Teacher.findById(req.params.id);
    if (!teacher) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }

    // Make sure user is teacher owner or admin
    let isAuthorized = req.user.role === 'admin';

    if (!isAuthorized) {
      if (teacher.user) {
        isAuthorized = teacher.user.toString() === req.user.id;
      } else {
        // Fallback: match by email or name if user field is not populated/linked yet
        const emailMatch = teacher.email && req.user.email && 
          teacher.email.toLowerCase() === req.user.email.toLowerCase();
        const nameMatch = teacher.name && req.user.name && 
          (teacher.name.toLowerCase().includes(req.user.name.toLowerCase()) || 
           req.user.name.toLowerCase().includes(teacher.name.toLowerCase()));
        
        if (emailMatch || nameMatch) {
          isAuthorized = true;
        }
      }

      // If authorized, ensure the teacher profile is linked to the user ID
      if (isAuthorized) {
        req.body.user = req.user.id;
      }
    }

    if (!isAuthorized) {
      return res.status(401).json({ success: false, error: 'Not authorized to update this profile' });
    }

    teacher = await Teacher.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });

    res.status(200).json({ success: true, data: teacher });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Delete teacher
// @route   DELETE /api/teachers/:id
// @access  Private (Admin)
exports.deleteTeacher = async (req, res) => {
  try {
    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) {
      return res.status(404).json({ success: false, error: 'Teacher not found' });
    }

    await teacher.deleteOne();

    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Synchronize teacher workloads strictly from saved timetables in DB
// @route   POST /api/teachers/workload
// @access  Private (Admin/Teacher)
exports.updateSemesterWorkloads = async (req, res) => {
  try {
    await syncAllTeacherWorkloads();

    res.status(200).json({
      success: true,
      message: 'Teacher workloads synchronized from generated timetables successfully',
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

