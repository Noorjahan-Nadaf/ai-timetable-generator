const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const connectDB = require('./config/db');
const { notFound, errorHandler } = require('./middleware/errorMiddleware');

// Load environment variables
dotenv.config();

// Connect to Database
connectDB().then(async () => {
  try {
    const HistoricalExperience = require('./models/HistoricalExperience');
    const count = await HistoricalExperience.countDocuments();
    if (count === 0) {
      console.log('Importing historical teacher experience data...');
      const { importHistoricalExcel } = require('./services/historicalExperienceService');
      await importHistoricalExcel();
      console.log('Historical experience data imported successfully.');
    }
  } catch (err) {
    console.error('Auto-import error:', err.message);
  }
});

const app = express();

// Middleware
app.use(helmet()); // Security headers
app.use(cors()); // Enable CORS
app.use(morgan('dev')); // Logging
app.use(express.json()); // Body parser
app.use(express.urlencoded({ extended: false }));

// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/teachers', require('./routes/teacherRoutes'));
app.use('/api/subjects', require('./routes/subjectRoutes'));
app.use('/api/rooms', require('./routes/roomRoutes'));
app.use('/api/labs', require('./routes/labRoutes'));
app.use('/api/divisions', require('./routes/divisionRoutes'));
app.use('/api/batches', require('./routes/batchRoutes'));
app.use('/api/constraints', require('./routes/constraintRoutes'));
app.use('/api/timetables', require('./routes/timetableRoutes'));
app.use('/api/experience', require('./routes/historicalExperienceRoutes'));

app.get('/', (req, res) => {
  res.json({ message: 'API is running...' });
});

// Error handling middleware
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

const server = app.listen(PORT, () => {
  console.log(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});
server.timeout = 600000;
server.requestTimeout = 600000;
server.headersTimeout = 610000;
