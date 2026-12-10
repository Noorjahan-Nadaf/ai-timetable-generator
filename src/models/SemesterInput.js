const mongoose = require('mongoose');

const semesterInputSchema = new mongoose.Schema(
  {
    semester: {
      type: Number,
      required: true,
    },
    branch: {
      type: String,
      default: 'CSE',
      trim: true,
    },
    program: {
      type: String,
      enum: ['UG', 'PG'],
      default: 'UG',
    },
    entryMode: {
      type: String,
      enum: ['dynamic', 'static'],
      default: 'dynamic',
    },
    startTime: {
      type: String,
      default: '09:00',
    },
    semBatchCount: {
      type: Number,
      default: 1,
    },
    divisions: {
      type: mongoose.Schema.Types.Mixed,
      default: [],
    },
    facultyMapping: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    fixedTimings: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
  },
  {
    timestamps: true,
  }
);

semesterInputSchema.index({ semester: 1, branch: 1, program: 1 }, { unique: true });

module.exports = mongoose.model('SemesterInput', semesterInputSchema);
