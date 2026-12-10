const Subject = require('../models/Subject');

// @desc    Get all subjects
// @route   GET /api/subjects
// @access  Private
exports.getSubjects = async (req, res) => {
  try {
    const { semester, branch, program } = req.query;
    const filter = {};
    if (semester !== undefined && semester !== '' && semester !== 'All') {
      const semNum = Number(semester);
      if (!Number.isInteger(semNum) || semNum < 1 || semNum > 8) {
        return res.status(400).json({ success: false, error: 'Invalid semester filter' });
      }
      filter.semester = semNum;
    }
    if (branch && branch !== 'All') filter.branch = branch;
    const prog = program || 'UG';
    if (prog === 'UG') {
      filter.$or = [{ program: 'UG' }, { program: { $exists: false } }, { program: null }];
    } else {
      filter.program = prog;
    }

    const subjects = await Subject.find(filter);
    res.status(200).json({
      success: true,
      count: subjects.length,
      data: subjects,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Get single subject
// @route   GET /api/subjects/:id
// @access  Private
exports.getSubject = async (req, res) => {
  try {
    const subject = await Subject.findById(req.params.id);
    if (!subject) {
      return res.status(404).json({ success: false, error: 'Subject not found' });
    }
    res.status(200).json({ success: true, data: subject });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Create new subject
// @route   POST /api/subjects
// @access  Private (Admin)
exports.createSubject = async (req, res) => {
  try {
    const data = { ...req.body };
    if (!data.program) data.program = 'UG';
    const semNum = Number(data.semester);
    const maxSem = data.program === 'PG' ? 4 : 8;
    if (!Number.isInteger(semNum) || semNum < 1 || semNum > maxSem) {
      return res.status(400).json({
        success: false,
        error: `Semester must be an integer between 1 and ${maxSem} for ${data.program}`
      });
    }
    data.semester = semNum;

    if (data.subjectCategory) {
      data.elective = data.subjectCategory !== 'Compulsory Subject';
    } else if (data.elective !== undefined) {
      data.subjectCategory = data.elective ? 'Elective 1' : 'Compulsory Subject';
    } else {
      data.subjectCategory = 'Compulsory Subject';
      data.elective = false;
    }
    const subject = await Subject.create(data);
    res.status(201).json({ success: true, data: subject });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        error: `A subject with code "${req.body?.subjectCode}" already exists for ${req.body?.program || 'UG'}`
      });
    }
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Update subject
// @route   PUT /api/subjects/:id
// @access  Private (Admin)
exports.updateSubject = async (req, res) => {
  try {
    const existingSubject = await Subject.findById(req.params.id);
    if (!existingSubject) {
      return res.status(404).json({ success: false, error: 'Subject not found' });
    }

    const data = { ...req.body };
    const effectiveProgram = data.program || existingSubject.program || 'UG';
    if (data.semester !== undefined) {
      const semNum = Number(data.semester);
      const maxSem = effectiveProgram === 'PG' ? 4 : 8;
      if (!Number.isInteger(semNum) || semNum < 1 || semNum > maxSem) {
        return res.status(400).json({
          success: false,
          error: `Semester must be an integer between 1 and ${maxSem} for ${effectiveProgram}`
        });
      }
      data.semester = semNum;
    }

    if (data.subjectCategory !== undefined) {
      data.elective = data.subjectCategory !== 'Compulsory Subject';
    } else if (data.elective !== undefined) {
      data.subjectCategory = data.elective ? 'Elective 1' : 'Compulsory Subject';
    }
    const subject = await Subject.findByIdAndUpdate(req.params.id, data, {
      new: true,
      runValidators: true,
    });
    res.status(200).json({ success: true, data: subject });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        error: `A subject with code "${req.body?.subjectCode}" already exists`
      });
    }
    res.status(500).json({ success: false, error: error.message });
  }
};

// @desc    Delete subject
// @route   DELETE /api/subjects/:id
// @access  Private (Admin)
exports.deleteSubject = async (req, res) => {
  try {
    const subject = await Subject.findById(req.params.id);
    if (!subject) {
      return res.status(404).json({ success: false, error: 'Subject not found' });
    }
    await subject.deleteOne();
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
