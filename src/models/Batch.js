const mongoose = require('mongoose');

/*
 * Batch names are division-prefixed identifiers (A1, A2, ...).
 */

const normalizeBatchName = (value) => {
  if (!value) return value;
  return value
    .toString()
    .trim()
    .replace(/^batch\s*/i, '')
    .toUpperCase();
};

const batchSchema = new mongoose.Schema(
  {
    batchName: {
      type: String,
      required: [true, 'Please add a batch name'],
      trim: true,
      set: normalizeBatchName,
      validate: {
        validator: function (value) {
          return /^[A-Z]\d+$/.test(value);
        },
        message: 'Batch name must use a letter followed by a number',
      },
    },
    division: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Division',
      required: [true, 'Please associate with a division'],
    },
    studentCount: {
      type: Number,
      required: [true, 'Please add student count for the batch'],
      min: [1, 'Student count must be greater than 0'],
    },
  },
  {
    timestamps: true,
  }
);

batchSchema.index(
  {
    division: 1,
    batchName: 1,
  },
  {
    unique: true,
  }
);

module.exports = mongoose.model('Batch', batchSchema);
