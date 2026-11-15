import React, { useState, useEffect } from 'react';
import api from '../services/api';
import { 
  FiCpu, FiAlertCircle, FiCheckCircle, FiZap, FiSettings, 
  FiRefreshCw, FiActivity, FiUsers, FiClock,
  FiBookOpen, FiList, FiDownload, FiAlertTriangle, FiUpload
} from 'react-icons/fi';
import Select from 'react-select';
import html2pdf from 'html2pdf.js';

const GenerateTimetable = () => {
  const [cycle, setCycle] = useState('odd'); // 'odd' (1, 3, 5, 7) or 'even' (2, 4, 6)
  const [genMode, setGenMode] = useState('priority'); // 'priority' (Sem 1/2) or 'grouped' (3,5,7 or 4,6)
  const [allFacultyMappings, setAllFacultyMappings] = useState({});
  const [allFixedTimings, setAllFixedTimings] = useState({});
  const [historicalRankings, setHistoricalRankings] = useState({});
  const [importingExperience, setImportingExperience] = useState(false);

  const [loading, setLoading] = useState(false);
  const [config, setConfig] = useState({
    semester: 1,
    branch: 'CSE'
  });
  const [subjects, setSubjects] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [facultyMapping, setFacultyMapping] = useState({});
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(0);
  const [showPreview, setShowPreview] = useState(false);
  const [numDivisions, setNumDivisions] = useState(1);
  const [divisions, setDivisions] = useState([{ name: 'DIV-A', strength: 60 }]);
  const [totalStudentStrength, setTotalStudentStrength] = useState(60);
  const [entryMode, setEntryMode] = useState('dynamic'); // 'dynamic' or 'static'
  
  const [fixedTimings, setFixedTimings] = useState({});
  const [peCredits, setPeCredits] = useState(3);
  const [oeCredits, setOeCredits] = useState(3);
  const [electiveCredits, setElectiveCredits] = useState({});
  const [selectedFixSub, setSelectedFixSub] = useState('');
  const [selectedFixDay, setSelectedFixDay] = useState('');
  const [selectedFixTime, setSelectedFixTime] = useState('');
  const [selectedFixDiv, setSelectedFixDiv] = useState('ALL');

  // Multiple view options
  const [activeTab, setActiveTab] = useState('division');
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState('');

  const [allDivisions, setAllDivisions] = useState({});
  const [allSubjects, setAllSubjects] = useState({});
  const [savedSemesters, setSavedSemesters] = useState({});
  const [bySemesterResults, setBySemesterResults] = useState({});
  const [previewSemester, setPreviewSemester] = useState(1);
  const [program, setProgram] = useState(null); // 'UG' or 'PG'
  const [allEntryModes, setAllEntryModes] = useState({});
  const [savingToDb, setSavingToDb] = useState(false);
  const [isSavedToDb, setIsSavedToDb] = useState(false);
  const [showViewModal, setShowViewModal] = useState(false);

  const getDefaultStartTime = (sem) => {
    const s = parseInt(sem, 10);
    return [1, 2, 5].includes(s) ? '08:00' : '09:00';
  };

  const [startTime, setStartTime] = useState(getDefaultStartTime(config.semester));
  const [allStartTimes, setAllStartTimes] = useState({});

  const handleStartTimeChange = (time) => {
    setStartTime(time);
    if (config.semester) {
      setAllStartTimes(prev => ({ ...prev, [config.semester]: time }));
    }
  };

  const isEntryModeSupported = (sem = config.semester, prog = program) => {
    const s = parseInt(sem);
    const activeProg = prog || 'UG';
    if (activeProg === 'PG') {
      return [1, 2, 3, 4].includes(s);
    }
    // UG: Semesters 1–7 support both Dynamic and Static entry modes
    return [1, 2, 3, 4, 5, 6, 7].includes(s);
  };

  const handleEntryModeChange = (mode) => {
    setEntryMode(mode);
    if (config.semester) {
      setAllEntryModes(prev => ({ ...prev, [config.semester]: mode }));
    }
  };

  const [allocatedClassroomsCount, setAllocatedClassroomsCount] = useState(1);

  const [roomAllocationWarnings, setRoomAllocationWarnings] = useState([]);

  const normalizeRoom = (r) => {
    if (!r) return '';
    let s = String(r).toLowerCase();
    for (const w of ['room', 'hall']) {
      s = s.replace(w, '');
    }
    return s.replace(/[-_\s]/g, '').trim();
  };

  const formatRoomDisplay = (r) => {
    if (!r) return 'No Room Assigned';
    const str = String(r).trim();
    if (str.toLowerCase().includes('seminar')) return 'CSE Seminar Hall';
    if (str.toLowerCase().startsWith('room') || str.toUpperCase().startsWith('PG') || str.toUpperCase().startsWith('R')) return str;
    return `Room ${str}`;
  };

  const autoAllocateRoomsAllSemesters = (targetSems, customRoomList = null, customAllDivs = null, progOverride = null) => {
    const activeProg = progOverride || program || 'UG';
    const sems = targetSems || getAllSemestersForCycle();
    const roomList = customRoomList || rooms;
    // Filter only lecture rooms configured in Infrastructure for this program
    const lectureRooms = roomList.filter(r => r.roomType === 'lecture' || !r.roomType);

    // Sort classrooms dynamically by natural order
    lectureRooms.sort((a, b) => {
      return String(a.roomNumber).localeCompare(String(b.roomNumber), undefined, { numeric: true, sensitivity: 'base' });
    });

    const usedRoomNorms = new Set();
    const updatedAllDivs = { ...(customAllDivs || allDivisions) };
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const newWarnings = [];

    sems.forEach(sem => {
      const existingDivs = updatedAllDivs[sem];
      const numDivsNeeded = existingDivs && existingDivs.length > 0
        ? existingDivs.length
        : (activeProg === 'PG' ? 1 : 2);
      const defaultStrength = activeProg === 'PG' ? 30 : 60;

      const semDivs = [];
      for (let i = 0; i < numDivsNeeded; i++) {
        const divName = existingDivs && existingDivs[i]?.name ? existingDivs[i].name : `DIV-${alphabet[i]}`;
        const divStrength = existingDivs && existingDivs[i]?.strength ? parseInt(existingDivs[i].strength, 10) : defaultStrength;
        
        // Find best room where capacity >= divStrength and not occupied in this cycle
        const candidates = lectureRooms.filter(r => {
          const norm = normalizeRoom(r.roomNumber);
          return !usedRoomNorms.has(norm) && (r.capacity || 0) >= divStrength;
        });

        // Closest capacity fit first, then natural order
        candidates.sort((a, b) => {
          const diffA = (a.capacity || 0) - divStrength;
          const diffB = (b.capacity || 0) - divStrength;
          if (diffA !== diffB) return diffA - diffB;
          return String(a.roomNumber).localeCompare(String(b.roomNumber), undefined, { numeric: true, sensitivity: 'base' });
        });

        const matched = candidates[0];
        if (matched) {
          usedRoomNorms.add(normalizeRoom(matched.roomNumber));
          semDivs.push({
            name: divName,
            strength: divStrength,
            assignedRoom: formatRoomDisplay(matched.roomNumber),
            rawRoomNumber: matched.roomNumber,
            roomId: matched._id || null,
            roomCapacity: matched.capacity || divStrength,
            roomWarning: null
          });
        } else {
          // If no suitable room exists, do NOT invent fake rooms or assign occupied rooms
          const warnText = `No available ${activeProg || 'UG'} classroom with capacity >= ${divStrength} found in Infrastructure for Sem ${sem} ${divName}.`;
          semDivs.push({
            name: divName,
            strength: divStrength,
            assignedRoom: null,
            rawRoomNumber: null,
            roomId: null,
            roomCapacity: null,
            roomWarning: warnText
          });
          newWarnings.push(warnText);
        }
      }

      updatedAllDivs[sem] = semDivs;
    });

    setRoomAllocationWarnings(newWarnings);
    setAllDivisions(prev => ({ ...prev, ...updatedAllDivs }));
    setSavedSemesters(prev => {
      const nextSaved = { ...prev };
      sems.forEach(s => { nextSaved[s] = true; });
      return nextSaved;
    });

    if (sems.includes(config.semester) && updatedAllDivs[config.semester]) {
      setDivisions(updatedAllDivs[config.semester]);
      setNumDivisions(updatedAllDivs[config.semester].length);
      const totalStr = updatedAllDivs[config.semester].reduce((acc, d) => acc + (d.strength || 0), 0);
      setTotalStudentStrength(totalStr);
      setAllocatedClassroomsCount(updatedAllDivs[config.semester].length);
    }

    return updatedAllDivs;
  };

  const autoAllocateDivisions = (strengthVal, customRoomsCount, customRooms, progOverride = null) => {
    const activeProg = progOverride || program || 'UG';
    const total = parseInt(strengthVal) !== undefined && !isNaN(parseInt(strengthVal)) ? parseInt(strengthVal) : (activeProg === 'PG' ? 30 : 60);
    const roomList = customRooms || rooms;
    const availableClassrooms = roomList.filter(r => r.roomType === 'lecture' || !r.roomType);
    const availableCount = availableClassrooms.length;

    let numDivs = 1;
    if (customRoomsCount && customRoomsCount > 0) {
      numDivs = Math.min(Math.max(1, customRoomsCount), availableCount > 0 ? availableCount : customRoomsCount);
    } else if (availableCount > 1) {
      if (availableCount <= 3 && total % availableCount === 0) {
        numDivs = availableCount;
      } else {
        const firstCap = availableClassrooms[0]?.capacity || 60;
        numDivs = Math.min(availableCount, Math.max(1, Math.ceil(total / firstCap)));
      }
    }
    if (numDivs < 1) numDivs = 1;

    // Divide the total strength as evenly as possible ensuring sum equals original strength
    const base = Math.floor(total / numDivs);
    const remainder = total % numDivs;

    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const newDivs = [];
    
    // Check rooms already assigned to other semesters to avoid clashes
    const otherSemOccupied = new Set();
    Object.entries(allDivisions).forEach(([sKey, sDivs]) => {
      if (parseInt(sKey, 10) !== parseInt(config.semester, 10) && Array.isArray(sDivs)) {
        sDivs.forEach(d => {
          if (d.rawRoomNumber || d.assignedRoom) {
            otherSemOccupied.add(normalizeRoom(d.rawRoomNumber || d.assignedRoom));
          }
        });
      }
    });

    for (let i = 0; i < numDivs; i++) {
      const divStrength = base + (i < remainder ? 1 : 0);
      
      // Find candidate room
      const candidates = availableClassrooms.filter(r => {
        const norm = normalizeRoom(r.roomNumber);
        return !otherSemOccupied.has(norm) && (r.capacity || 0) >= divStrength;
      });

      candidates.sort((a, b) => {
        const diffA = (a.capacity || 0) - divStrength;
        const diffB = (b.capacity || 0) - divStrength;
        if (diffA !== diffB) return diffA - diffB;
        return String(a.roomNumber).localeCompare(String(b.roomNumber), undefined, { numeric: true, sensitivity: 'base' });
      });

      const assignedRoom = candidates[0];
      if (assignedRoom) {
        otherSemOccupied.add(normalizeRoom(assignedRoom.roomNumber));
        const rNum = assignedRoom.roomNumber;
        const displayRoom = formatRoomDisplay(rNum);
        newDivs.push({
          name: `DIV-${alphabet[i]}`,
          strength: divStrength,
          assignedRoom: displayRoom,
          rawRoomNumber: rNum,
          roomId: assignedRoom._id || null,
          roomCapacity: assignedRoom.capacity || divStrength,
          roomWarning: null
        });
      } else {
        newDivs.push({
          name: `DIV-${alphabet[i]}`,
          strength: divStrength,
          assignedRoom: null,
          rawRoomNumber: null,
          roomId: null,
          roomCapacity: null,
          roomWarning: `No available ${program || 'UG'} room with capacity >= ${divStrength} found in Infrastructure`
        });
      }
    }

    setNumDivisions(numDivs);
    setDivisions(newDivs);
    setAllocatedClassroomsCount(numDivs);
    setAllDivisions(prev => ({ ...prev, [config.semester]: newDivs }));
    return newDivs;
  };

  const getGroupedSemesters = () => {
    if (program === 'PG') {
      return cycle === 'odd' ? [1, 3] : [2, 4];
    }
    return cycle === 'odd' ? [1, 3, 5, 7] : [2, 4, 6];
  };

  const getAllSemestersForCycle = () => {
    if (program === 'PG') {
      return cycle === 'odd' ? [1, 3] : [2, 4];
    }
    return cycle === 'odd' ? [1, 3, 5, 7] : [2, 4, 6];
  };

  const handleProgramChange = async (newProgram) => {
    setProgram(newProgram);
    const validSems = newProgram === 'PG'
      ? (cycle === 'odd' ? [1, 3] : [2, 4])
      : (cycle === 'odd' ? [1, 3, 5, 7] : [2, 4, 6]);

    let targetSem = config.semester;
    if (!validSems.includes(config.semester)) {
      targetSem = cycle === 'odd' ? 1 : 2;
      setConfig(prev => ({ ...prev, semester: targetSem }));
      setPreviewSemester(targetSem);
      setStartTime(allStartTimes[targetSem] || getDefaultStartTime(targetSem));
    }

    const defaultStr = newProgram === 'PG' ? 30 : 120;
    setTotalStudentStrength(defaultStr);

    // Build fresh initial divisions for the new program to prevent UG strength 60 clashing with PG 30-capacity rooms
    const freshAllDivs = {};
    validSems.forEach(s => {
      freshAllDivs[s] = newProgram === 'PG'
        ? [{ name: 'DIV-A', strength: 30 }]
        : [{ name: 'DIV-A', strength: 60 }, { name: 'DIV-B', strength: 60 }];
    });
    setAllDivisions(freshAllDivs);

    const updatedRooms = await fetchRooms(newProgram, freshAllDivs);
    autoAllocateRoomsAllSemesters(validSems, updatedRooms, freshAllDivs, newProgram);
  };

  const handleCycleChange = (newCycle) => {
    setCycle(newCycle);
    setGenMode('priority');
    const prioritySem = newCycle === 'odd' ? 1 : 2;
    setConfig(prev => ({ ...prev, semester: prioritySem }));
    setPreviewSemester(prioritySem);
    setEntryMode(allEntryModes[prioritySem] || 'dynamic');
    setStartTime(allStartTimes[prioritySem] || getDefaultStartTime(prioritySem));
    const cycleSems = program === 'PG' ? (newCycle === 'odd' ? [1, 3] : [2, 4]) : (newCycle === 'odd' ? [1, 3, 5, 7] : [2, 4, 6]);
    autoAllocateRoomsAllSemesters(cycleSems, rooms, null, program);
  };

  const handleModeChange = (newMode) => {
    setGenMode(newMode);
    if (newMode === 'priority') {
      const prioritySem = cycle === 'odd' ? 1 : 2;
      setConfig(prev => ({ ...prev, semester: prioritySem }));
      setPreviewSemester(prioritySem);
      setEntryMode(allEntryModes[prioritySem] || 'dynamic');
      setStartTime(allStartTimes[prioritySem] || getDefaultStartTime(prioritySem));
    } else {
      const groupedDefaultSem = cycle === 'odd' ? 1 : 2;
      setConfig(prev => ({ ...prev, semester: groupedDefaultSem }));
      setPreviewSemester(groupedDefaultSem);
      setEntryMode(allEntryModes[groupedDefaultSem] || 'dynamic');
      setStartTime(allStartTimes[groupedDefaultSem] || getDefaultStartTime(groupedDefaultSem));
    }
  };

  const handleSelectSemester = (semNum) => {
    const currentSem = config.semester;
    if (currentSem) {
      setAllFacultyMappings(prev => ({ ...prev, [currentSem]: facultyMapping }));
      setAllDivisions(prev => ({ ...prev, [currentSem]: divisions }));
      setAllFixedTimings(prev => ({ ...prev, [currentSem]: fixedTimings }));
      setAllSubjects(prev => ({ ...prev, [currentSem]: subjects }));
      setAllEntryModes(prev => ({ ...prev, [currentSem]: entryMode }));
      setAllStartTimes(prev => ({ ...prev, [currentSem]: startTime }));
    }

    setConfig(prev => ({ ...prev, semester: semNum }));
    setStartTime(allStartTimes[semNum] || getDefaultStartTime(semNum));

    if (allDivisions[semNum]) {
      setDivisions(allDivisions[semNum]);
      setNumDivisions(allDivisions[semNum].length);
      const totalStr = allDivisions[semNum].reduce((acc, d) => acc + (d.strength || 0), 0);
      setTotalStudentStrength(totalStr);
      setAllocatedClassroomsCount(allDivisions[semNum].length);
    } else {
      const updated = autoAllocateRoomsAllSemesters([semNum], rooms, null, program);
      if (updated[semNum]) {
        setDivisions(updated[semNum]);
        setNumDivisions(updated[semNum].length);
      }
    }
    if (allFacultyMappings[semNum]) {
      setFacultyMapping(allFacultyMappings[semNum]);
    }
    if (allFixedTimings[semNum]) {
      setFixedTimings(allFixedTimings[semNum]);
    }
    if (allEntryModes[semNum]) {
      setEntryMode(allEntryModes[semNum]);
    } else {
      setEntryMode('dynamic');
    }
  };

  const handleSaveSemesterInputs = async (semNum) => {
    const s = semNum || config.semester;
    setAllDivisions(prev => ({ ...prev, [s]: divisions }));
    setAllFacultyMappings(prev => ({ ...prev, [s]: facultyMapping }));
    setAllFixedTimings(prev => ({ ...prev, [s]: fixedTimings }));
    setAllSubjects(prev => ({ ...prev, [s]: subjects }));
    setAllEntryModes(prev => ({ ...prev, [s]: entryMode }));
    setAllStartTimes(prev => ({ ...prev, [s]: startTime }));
    setSavedSemesters(prev => ({ ...prev, [s]: true }));

    // Persist updated teacher working hours to database for this semester
    try {
      const currentSemWorkloads = calculateDynamicWorkloadsFrom(facultyMapping);
      await api.post('/teachers/workload', {
        semester: s,
        teacherWorkloads: currentSemWorkloads
      });
      await fetchFaculties();
    } catch (err) {
      console.error('Error saving teacher workloads to database:', err);
    }

    alert(`Semester ${s} inputs saved successfully!`);
  };

  const handleEditSemesterInputs = (semNum) => {
    const s = semNum || config.semester;
    setSavedSemesters(prev => ({ ...prev, [s]: false }));
  };

  useEffect(() => {
    if (config.semester) {
      setAllFacultyMappings(prev => ({
        ...prev,
        [config.semester]: facultyMapping
      }));
    }
  }, [facultyMapping, config.semester]);

  useEffect(() => {
    if (config.semester) {
      setAllFixedTimings(prev => ({
        ...prev,
        [config.semester]: fixedTimings
      }));
    }
  }, [fixedTimings, config.semester]);

  useEffect(() => {
    fetchFaculties();
    fetchRooms(program || 'UG');
  }, []);

  const fetchRooms = async (prog = program || 'UG', customDivs = null) => {
    try {
      const res = await api.get('/rooms', { params: { program: prog } });
      const roomList = res.data.data || [];
      setRooms(roomList);
      if (roomList.length > 0) {
        setSelectedRoomId(roomList[0]._id);
      }
      const sems = prog === 'PG' ? (cycle === 'odd' ? [1, 3] : [2, 4]) : (cycle === 'odd' ? [1, 3, 5, 7] : [2, 4, 6]);
      autoAllocateRoomsAllSemesters(sems, roomList, customDivs, prog);
      return roomList;
    } catch (err) {
      console.error('Error fetching rooms', err);
      return [];
    }
  };

  useEffect(() => {
    if (config.semester && config.branch) {
      fetchSubjects(program || 'UG');
      fetchFaculties();
      fetchHistoricalRankings(program || 'UG');
    }
  }, [config.semester, config.branch, program]);

  const normalizeSubjectTitle = (name) => {
    return (name || '')
      .toLowerCase()
      .replace(/\b(ai\s*(&|and)\s*ml|aiml)\b/gi, 'artificial intelligence and machine learning')
      .replace(/\b(laboratory|labs|lab)\b/gi, '')
      .replace(/[–—-]/g, ' ')
      .replace(/[^a-z0-9 ]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const findCorrespondingTheorySubject = (labSub, subjectList) => {
    if (!labSub) return null;
    if ((labSub.lectureHours || 0) > 0 || (labSub.tutorialHours || 0) > 0) {
      return labSub;
    }

    const normLab = normalizeSubjectTitle(labSub.subjectName);
    const candidates = (subjectList || subjects).filter(s =>
      s._id !== labSub._id &&
      s.semester === labSub.semester &&
      (s.program || 'UG') === (labSub.program || 'UG') &&
      ((s.lectureHours || 0) > 0 || s.subjectType === 'theory' || s.subjectType === 'elective')
    );

    let match = candidates.find(c => normalizeSubjectTitle(c.subjectName) === normLab);
    if (match) return match;

    match = candidates.find(c => {
      const normC = normalizeSubjectTitle(c.subjectName);
      return normLab.length > 5 && normC.length > 5 && (normLab.includes(normC) || normC.includes(normLab));
    });
    if (match) return match;

    const labWords = normLab.split(' ').filter(w => w.length > 3);
    if (labWords.length > 0) {
      let bestScore = 0;
      let bestCandidate = null;
      candidates.forEach(c => {
        const cWords = normalizeSubjectTitle(c.subjectName).split(' ').filter(w => w.length > 3);
        const overlap = labWords.filter(w => cWords.includes(w)).length;
        if (overlap > bestScore && overlap >= Math.min(2, labWords.length)) {
          bestScore = overlap;
          bestCandidate = c;
        }
      });
      if (bestCandidate) return bestCandidate;
    }

    return null;
  };

  const fetchHistoricalRankings = async (prog = program || 'UG') => {
    try {
      const res = await api.get(`/experience/rankings?semester=${config.semester}&program=${prog}`);
      if (res.data?.success && res.data?.data) {
        setHistoricalRankings(res.data.data);
      }
    } catch (err) {
      console.error('Error fetching historical experience rankings:', err);
    }
  };

  const handleExperienceFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportingExperience(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64 = reader.result;
        const res = await api.post('/experience/import', { base64, fileName: file.name });
        if (res.data?.success) {
          alert(`Historical allotment records imported successfully! (${res.data.data.totalRecordsProcessed} records)`);
          await fetchHistoricalRankings(program || 'UG');
        }
      } catch (err) {
        console.error('Import error:', err);
        alert('Error importing file: ' + (err.response?.data?.error || err.message));
      } finally {
        setImportingExperience(false);
        e.target.value = null;
      }
    };
    reader.onerror = () => {
      setImportingExperience(false);
      alert('Failed to read file.');
    };
    reader.readAsDataURL(file);
  };

  const fetchFaculties = async () => {
    try {
      const res = await api.get(`/teachers?semester=${config.semester}`);
      setFaculties(res.data.data);
    } catch (err) {
      console.error('Error fetching faculties', err);
    }
  };

  const fetchSubjects = async (prog = program || 'UG') => {
    try {
      const res = await api.get(`/subjects?semester=${config.semester}&branch=${config.branch}&program=${prog}`);
      setSubjects(res.data.data);
      
      const peSub = res.data.data.find(s => (s.subjectCode || '').includes('UCSE') || (s.subjectName || '').toLowerCase().includes('program') || (s.subjectName || '').toLowerCase().includes('elective') || s.subjectType === 'elective');
      if (peSub) setPeCredits(peSub.lectureHours || peSub.credits || 3);

      const oeSub = res.data.data.find(s => (s.subjectCode || '').includes('UCSO') || (s.subjectName || '').toLowerCase().includes('open'));
      if (oeSub) setOeCredits(oeSub.lectureHours || oeSub.credits || 3);

      // Initialize or restore mapping
      const savedMap = allFacultyMappings[config.semester];
      if (savedMap && Object.keys(savedMap).length > 0) {
        // Sync Lab Assistant 1 (lab[0]) with Theory Faculty for all divisions
        const syncedMap = { ...savedMap };
        divisions.forEach(div => {
          if (!syncedMap[div.name]) syncedMap[div.name] = {};
          res.data.data.forEach(sub => {
            if (sub.practicalHours > 0) {
              const theorySub = findCorrespondingTheorySubject(sub, res.data.data);
              const assignedTheoryId = theorySub ? (syncedMap[div.name]?.[theorySub._id]?.theory) : null;
              const curLab = syncedMap[div.name]?.[sub._id]?.lab || ['', ''];
              const newLab = [assignedTheoryId || '', curLab[1] || ''];
              if (newLab[0] && newLab[0] === newLab[1]) {
                newLab[1] = '';
              }
              syncedMap[div.name][sub._id] = {
                ...(syncedMap[div.name][sub._id] || {}),
                lab: newLab
              };
            }
          });
        });
        setFacultyMapping(syncedMap);
      } else {
        const initialMap = {};
        divisions.forEach(div => {
          initialMap[div.name] = {};
          res.data.data.forEach(sub => {
            initialMap[div.name][sub._id] = {
              theory: '',
              lab: ['', '']
            };
          });
        });
        setFacultyMapping(initialMap);
      }
      setResult(null);
    } catch (err) {
      console.error('Error fetching subjects', err);
    }
  };

  const getTeacherOtherSemestersWorkload = (teacher, currentSem) => {
    if (!teacher) return 0;
    let otherHours = 0;
    if (teacher.semesterWorkloads) {
      const semMap = teacher.semesterWorkloads instanceof Map 
        ? Object.fromEntries(teacher.semesterWorkloads)
        : teacher.semesterWorkloads;
      Object.entries(semMap).forEach(([semStr, hrs]) => {
        if (parseInt(semStr, 10) !== parseInt(currentSem, 10)) {
          otherHours += (Number(hrs) || 0);
        }
      });
    } else if (teacher.currentWorkload) {
      if (!savedSemesters[currentSem]) {
        otherHours = Number(teacher.currentWorkload) || 0;
      }
    }
    return otherHours;
  };

  const calculateDynamicWorkloadsFrom = (mapping) => {
    const workloads = {};
    divisions.forEach(div => {
      const divMap = mapping[div.name] || {};
      subjects.forEach(sub => {
        const map = divMap[sub._id];
        if (!map) return;
        
        const theoryHours = (sub.lectureHours || 0) + (sub.tutorialHours || 0);
        const labHours = sub.practicalHours || 0;
        
        if (map.theory) {
          workloads[map.theory] = (workloads[map.theory] || 0) + theoryHours;
        }
        if (map.lab && map.lab[0]) {
          workloads[map.lab[0]] = (workloads[map.lab[0]] || 0) + labHours;
        }
        if (map.lab && map.lab[1]) {
          workloads[map.lab[1]] = (workloads[map.lab[1]] || 0) + labHours;
        }
      });
    });
    return workloads;
  };

  const handleTheorySelect = (divName, subjectId, teacherId) => {
    // Find all lab subjects that correspond to this theory subject
    const relatedLabSubs = subjects.filter(sub => {
      if (sub.practicalHours > 0) {
        if (sub._id === subjectId) return true;
        const th = findCorrespondingTheorySubject(sub, subjects);
        return th && th._id === subjectId;
      }
      return false;
    });

    if (teacherId) {
      const tempMapping = { 
        ...facultyMapping, 
        [divName]: { 
           ...(facultyMapping[divName] || {}), 
           [subjectId]: { ...((facultyMapping[divName] || {})[subjectId] || {}), theory: teacherId } 
        } 
      };

      // Also set Lab Assistant 1 (lab[0]) for all corresponding lab subjects
      relatedLabSubs.forEach(labSub => {
        const curLab = tempMapping[divName]?.[labSub._id]?.lab || ['', ''];
        const newLab = [...curLab];
        newLab[0] = teacherId;
        if (newLab[1] === teacherId) newLab[1] = ''; // Ensure Assistant 1 & 2 are never the same
        tempMapping[divName][labSub._id] = {
          ...(tempMapping[divName][labSub._id] || {}),
          lab: newLab
        };
      });

      const tempWorkloads = calculateDynamicWorkloadsFrom(tempMapping);
      const teacher = faculties.find(f => f._id === teacherId);
      const otherWorkload = getTeacherOtherSemestersWorkload(teacher, config.semester);
      const totalRequested = otherWorkload + (tempWorkloads[teacherId] || 0);
      const maxAllowed = getFacultyMaxWorkload(teacherId);
      
      if (totalRequested > maxAllowed) {
        const currentThisSem = (calculateDynamicWorkloadsFrom(facultyMapping)[teacherId]) || 0;
        const remaining = maxAllowed - otherWorkload - currentThisSem;
        alert(`Cannot assign ${teacher.name}! Their working hours would be exceeded.\nThey only have ${Math.max(0, remaining)} hours remaining based on their Role.`);
        return;
      }
    }
    
    setFacultyMapping(prev => {
      const nextDivMap = { ...(prev[divName] || {}) };
      nextDivMap[subjectId] = { ...(nextDivMap[subjectId] || {}), theory: teacherId };

      relatedLabSubs.forEach(labSub => {
        const curLab = nextDivMap[labSub._id]?.lab || ['', ''];
        const newLab = [...curLab];
        newLab[0] = teacherId || '';
        // If Lab Assistant 2 was already this teacher, clear Lab Assistant 2
        if (newLab[1] === teacherId) {
          newLab[1] = '';
        }
        nextDivMap[labSub._id] = {
          ...(nextDivMap[labSub._id] || {}),
          lab: newLab
        };
      });

      return {
        ...prev,
        [divName]: nextDivMap
      };
    });
  };

  const handleLabSelect = (divName, subjectId, teacherId, index) => {
    if (teacherId) {
      // Validate that Lab Assistant 1 and 2 are never the same
      const labSub = subjects.find(s => s._id === subjectId);
      const theorySub = findCorrespondingTheorySubject(labSub, subjects);
      const labAssistant1Id = theorySub ? (facultyMapping[divName]?.[theorySub._id]?.theory) : (facultyMapping[divName]?.[subjectId]?.lab?.[0]);
      if (index === 1 && teacherId === labAssistant1Id) {
        alert('Lab Assistant 1 and Lab Assistant 2 cannot be the same teacher.');
        return;
      }

      const currentLab = (facultyMapping[divName]?.[subjectId]?.lab) || ['', ''];
      const newLab = [...currentLab];
      newLab[index] = teacherId;
      
      const tempMapping = { 
        ...facultyMapping, 
        [divName]: { 
           ...(facultyMapping[divName] || {}), 
           [subjectId]: { ...((facultyMapping[divName] || {})[subjectId] || {}), lab: newLab } 
        } 
      };
      
      const tempWorkloads = calculateDynamicWorkloadsFrom(tempMapping);
      const teacher = faculties.find(f => f._id === teacherId);
      const otherWorkload = getTeacherOtherSemestersWorkload(teacher, config.semester);
      const totalRequested = otherWorkload + (tempWorkloads[teacherId] || 0);
      const maxAllowed = getFacultyMaxWorkload(teacherId);
      
      if (totalRequested > maxAllowed) {
        const currentThisSem = (calculateDynamicWorkloadsFrom(facultyMapping)[teacherId]) || 0;
        const remaining = maxAllowed - otherWorkload - currentThisSem;
        alert(`Cannot assign ${teacher.name}! Their working hours would be exceeded.\nThey only have ${Math.max(0, remaining)} hours remaining based on their Role.`);
        return;
      }
    }

    setFacultyMapping(prev => {
      const currentLab = (prev[divName]?.[subjectId]?.lab) || ['', ''];
      const newLab = [...currentLab];
      newLab[index] = teacherId;
      return {
        ...prev,
        [divName]: {
           ...(prev[divName] || {}),
           [subjectId]: { ...((prev[divName] || {})[subjectId] || {}), lab: newLab }
        }
      };
    });
  };

  const getLTP = (sub) => {
    return `${sub.lectureHours || 0}-${sub.tutorialHours || 0}-${sub.practicalHours || 0}`;
  };

  const getHours = (sub) => {
    return (sub.lectureHours || 0) + (sub.tutorialHours || 0) + (sub.practicalHours || 0);
  };

  const hasTheory = (sub) => (sub.lectureHours || 0) > 0 || (sub.tutorialHours || 0) > 0;
  const hasLab = (sub) => (sub.practicalHours || 0) > 0;

  const handleNumDivisionsChange = (e) => {
    let num = parseInt(e.target.value) || 1;
    if (num < 1) num = 1;
    const maxRooms = Math.max(1, rooms.filter(r => r.roomType === 'lecture' || !r.roomType).length);
    if (num > maxRooms) num = maxRooms;
    setAllocatedClassroomsCount(num);
    autoAllocateDivisions(totalStudentStrength, num);
  };

  const handleTotalStrengthChange = (val) => {
    const num = parseInt(val) || 0;
    setTotalStudentStrength(num);
    autoAllocateDivisions(num, allocatedClassroomsCount);
  };

  const handleClassroomsCountChange = (val) => {
    const maxRooms = Math.max(1, rooms.filter(r => r.roomType === 'lecture' || !r.roomType).length);
    const count = Math.max(1, Math.min(maxRooms, parseInt(val) || 1));
    setAllocatedClassroomsCount(count);
    autoAllocateDivisions(totalStudentStrength, count);
  };

  const handleStrengthChange = (index, val) => {
    const newDivs = [...divisions];
    newDivs[index].strength = parseInt(val) || 0;
    setDivisions(newDivs);
  };

  const handleFixedTimingChange = (divName, subjectId, index, field, value) => {
    setFixedTimings(prev => {
      const updated = { ...prev };
      if (!updated[divName]) updated[divName] = {};
      const current = updated[divName][subjectId] || [];
      const newArr = [...current];
      if (!newArr[index]) newArr[index] = { day: '', time: '' };
      newArr[index] = { ...newArr[index], [field]: value };
      updated[divName][subjectId] = newArr;
      return updated;
    });
  };

  const handleElectiveCreditsChange = (electiveType, creditsVal) => {
    const validCredits = Math.max(1, Math.min(10, creditsVal || 1));
    if (electiveType === 'pe') setPeCredits(validCredits);
    if (electiveType === 'oe') setOeCredits(validCredits);

    setSubjects(prev => prev.map(sub => {
      const code = (sub.subjectCode || '').toUpperCase();
      const name = (sub.subjectName || '').toLowerCase();
      let matches = false;
      if (electiveType === 'pe') {
        matches = code.includes('UCSE') || name.includes('program elective') || name.includes('pe') || sub.subjectType === 'elective';
      }
      if (electiveType === 'oe') {
        matches = code.includes('UCSO') || name.includes('open elective') || name.includes('oe');
      }
      if (matches) {
        return { ...sub, lectureHours: validCredits };
      }
      return sub;
    }));
  };

  const handleGlobalElectiveTimingChange = (electiveType, index, field, value) => {
    setFixedTimings(prev => {
      const updated = { ...prev };
      const targetSubs = subjects.filter(s => {
        const code = (s.subjectCode || '').toUpperCase();
        const name = (s.subjectName || '').toLowerCase();
        if (electiveType === 'pe') {
          return code.includes('UCSE') || name.includes('program elective') || name.includes('pe') || s.subjectType === 'elective';
        }
        if (electiveType === 'oe') {
          return code.includes('UCSO') || name.includes('open elective') || name.includes('oe');
        }
        return false;
      });

      divisions.forEach(div => {
        if (!updated[div.name]) updated[div.name] = {};
        targetSubs.forEach(sub => {
          const current = updated[div.name][sub._id] || [];
          const newArr = [...current];
          if (!newArr[index]) newArr[index] = { day: '', time: '' };
          newArr[index] = { ...newArr[index], [field]: value };
          updated[div.name][sub._id] = newArr;
        });
      });
      return updated;
    });
  };

  const getElectiveConfig = (subs) => {
    const isOE = (s) => 
      s.subjectCategory === 'Open Elective' ||
      (s.subjectCode || '').toUpperCase().includes('UCSO') ||
      (s.subjectName || '').toLowerCase().includes('open');

    const peSubs = (subs || []).filter(s => 
      !isOE(s) && (
        (s.subjectCategory && s.subjectCategory.toLowerCase().includes('elective')) ||
        s.elective === true ||
        s.subjectType === 'elective' ||
        (s.subjectCode || '').toUpperCase().includes('UCSE') ||
        (s.subjectCode || '').toUpperCase().includes('PCSE') ||
        (s.subjectName || '').toLowerCase().includes('program elective') ||
        (s.subjectName || '').toLowerCase().includes('elective')
      )
    );

    const oeSubs = (subs || []).filter(isOE);

    // Group PE subjects by Category or naming
    const peGroupsMap = new Map();
    peSubs.forEach(s => {
      let groupKey = 'pe_1';
      let groupName = 'Program Elective 1';
      const cat = s.subjectCategory || '';

      if (/elective\s*1/i.test(cat)) {
        groupKey = 'pe_1';
        groupName = 'Program Elective 1';
      } else if (/elective\s*2/i.test(cat)) {
        groupKey = 'pe_2';
        groupName = 'Program Elective 2';
      } else if (/elective\s*3/i.test(cat)) {
        groupKey = 'pe_3';
        groupName = 'Program Elective 3';
      } else if (/elective\s*1|pe\s*1|pe-1/i.test(s.subjectName || '') || /e1|pe1/i.test(s.subjectCode || '')) {
        groupKey = 'pe_1';
        groupName = 'Program Elective 1';
      } else if (/elective\s*2|pe\s*2|pe-2/i.test(s.subjectName || '') || /e2|pe2/i.test(s.subjectCode || '')) {
        groupKey = 'pe_2';
        groupName = 'Program Elective 2';
      } else if (/elective\s*3|pe\s*3|pe-3/i.test(s.subjectName || '') || /e3|pe3/i.test(s.subjectCode || '')) {
        groupKey = 'pe_3';
        groupName = 'Program Elective 3';
      } else if (cat && cat !== 'Compulsory Subject') {
        groupKey = `pe_${cat.toLowerCase().replace(/\s+/g, '_')}`;
        groupName = `Program Elective (${cat})`;
      } else {
        groupKey = 'pe_1';
        groupName = 'Program Elective 1';
      }

      if (!peGroupsMap.has(groupKey)) {
        peGroupsMap.set(groupKey, {
          id: groupKey,
          name: groupName,
          category: cat,
          subjects: []
        });
      }
      peGroupsMap.get(groupKey).subjects.push(s);
    });

    const peGroups = Array.from(peGroupsMap.values());
    if (peGroups.length === 1 && peGroups[0].name === 'Program Elective 1') {
      peGroups[0].name = 'Program Elective';
    }

    return {
      peGroups,
      oeGroup: oeSubs.length > 0 ? { id: 'oe', name: 'Open Elective', subjects: oeSubs } : null
    };
  };

  const handleElectiveGroupCreditsChange = (groupId, groupSubs, credits) => {
    const validCredits = Math.max(1, Math.min(6, credits));
    setElectiveCredits(prev => ({ ...prev, [groupId]: validCredits }));
    if (groupId === 'oe') setOeCredits(validCredits);
    else setPeCredits(validCredits);

    const subIds = new Set(groupSubs.map(s => s._id));
    setSubjects(prev => prev.map(sub => {
      if (subIds.has(sub._id)) {
        return { ...sub, lectureHours: validCredits };
      }
      return sub;
    }));
  };

  const handleElectiveGroupTimingChange = (groupSubs, index, field, value) => {
    setFixedTimings(prev => {
      const updated = { ...prev };
      divisions.forEach(div => {
        if (!updated[div.name]) updated[div.name] = {};
        groupSubs.forEach(sub => {
          const current = updated[div.name][sub._id] || [];
          const newArr = [...current];
          if (!newArr[index]) newArr[index] = { day: '', time: '' };
          newArr[index] = { ...newArr[index], [field]: value };
          updated[div.name][sub._id] = newArr;
        });
      });
      return updated;
    });
  };

  const addFixedTiming = () => {
    if (!selectedFixSub || !selectedFixDay || !selectedFixTime) return;
    setFixedTimings(prev => {
      const updated = { ...prev };
      const targetDivs = selectedFixDiv === 'ALL' || !selectedFixDiv ? divisions.map(d => d.name) : [selectedFixDiv];
      targetDivs.forEach(divName => {
        if (!updated[divName]) updated[divName] = {};
        const current = updated[divName][selectedFixSub] || [];
        updated[divName][selectedFixSub] = [...current, { day: selectedFixDay, time: selectedFixTime }];
      });
      return updated;
    });
    setSelectedFixSub('');
    setSelectedFixDay('');
    setSelectedFixTime('');
  };

  const handleGenerate = async () => {
    if (!program) {
      alert('Please select a program (UG or PG) before generating.');
      return;
    }

    if (genMode === 'grouped') {
      const semsToGenerate = getGroupedSemesters();
      const allocatedNow = autoAllocateRoomsAllSemesters(semsToGenerate, rooms, null, program);
      
      const missing = [];
      semsToGenerate.forEach(s => {
        const sDivs = allocatedNow[s] || allDivisions[s] || [];
        sDivs.forEach(d => {
          if (!d.assignedRoom) {
            missing.push(`Sem ${s} ${d.name} (Strength: ${d.strength || (program === 'PG' ? 30 : 60)})`);
          }
        });
      });

      if (missing.length > 0) {
        alert(`⚠️ Room Allocation Warning:\n\nCannot generate timetables because no suitable unassigned ${program || 'UG'} classrooms are available in Infrastructure for:\n${missing.map(m => `• ${m}`).join('\n')}\n\nPlease add or configure classrooms with sufficient capacity in the Infrastructure page (/infrastructure).`);
        return;
      }
    } else {
      const prioritySem = cycle === 'odd' ? 1 : 2;
      const allocatedNow = autoAllocateRoomsAllSemesters([prioritySem], rooms, null, program);
      const sDivs = allocatedNow[prioritySem] || divisions;
      const missing = sDivs.filter(d => !d.assignedRoom);
      if (missing.length > 0) {
        alert(`⚠️ Room Allocation Warning:\n\nCannot generate timetable because no suitable unassigned ${program || 'UG'} classrooms are available in Infrastructure for:\n${missing.map(d => `• Sem ${prioritySem} ${d.name} (Strength: ${d.strength || (program === 'PG' ? 30 : 60)})`).join('\n')}\n\nPlease add or configure classrooms with sufficient capacity in the Infrastructure page (/infrastructure).`);
        return;
      }
    }

    setLoading(true);
    setProgress(10);
    setResult(null);
    setIsSavedToDb(false);
    
    const interval = setInterval(() => {
      setProgress(prev => (prev < 90 ? prev + 10 : prev));
    }, 500);

    try {
      setProgress(20);

      const facultyMaxWorkloads = {};
      faculties.forEach(f => facultyMaxWorkloads[f._id] = getFacultyMaxWorkload(f._id));

      const cleanFixedForSem = (rawFixed, sem, semSubs) => {
        if (!rawFixed) return {};
        const sNum = parseInt(sem);
        if (program !== 'PG' && [5, 6, 7].includes(sNum)) {
          const { peGroups } = getElectiveConfig(semSubs || subjects);
          const peSubIds = new Set(peGroups.flatMap(g => g.subjects.map(s => s._id)));
          const cleaned = {};
          Object.entries(rawFixed).forEach(([divName, divTimings]) => {
            cleaned[divName] = {};
            Object.entries(divTimings || {}).forEach(([subId, slots]) => {
              if (!peSubIds.has(subId)) {
                cleaned[divName][subId] = slots;
              }
            });
          });
          return cleaned;
        }
        return rawFixed;
      };

      if (genMode === 'priority') {
        const prioritySem = cycle === 'odd' ? 1 : 2;
        const semDivs = allDivisions[prioritySem] || divisions;
        const semMapping = allFacultyMappings[prioritySem] || facultyMapping;
        const semFixed = cleanFixedForSem(allFixedTimings[prioritySem] || fixedTimings, prioritySem, allSubjects[prioritySem] || subjects);
        const semStartTime = allStartTimes[prioritySem] || (prioritySem === parseInt(config.semester) ? startTime : getDefaultStartTime(prioritySem));

        const res = await api.post('/timetables/generate-ml', {
          branch: config.branch,
          semester: prioritySem,
          facultyMapping: semMapping,
          divisions: semDivs,
          facultyMaxWorkloads,
          fixedTimings: semFixed,
          entryMode: isEntryModeSupported(prioritySem, program) ? (allEntryModes[prioritySem] || entryMode) : 'dynamic',
          program: program || 'UG',
          startTime: semStartTime
        });

        // Timetable is NOT automatically saved to MongoDB. User can preview and click "Save to Database".
        setProgress(100);
        setResult(res.data);
        setBySemesterResults({
          [prioritySem]: res.data.data
        });
        setPreviewSemester(prioritySem);
        setShowPreview(false);
        setActiveTab('division');
        setShowViewModal(true);
      } else {
        // Grouped Generation
        const semsToGenerate = getGroupedSemesters();
        const combinedMatrix = {};
        const combinedRawSchedules = {};
        const newBySemesterResults = {};
        let lastMessage = '';

        for (let i = 0; i < semsToGenerate.length; i++) {
          const semNum = semsToGenerate[i];
          setProgress(30 + Math.floor((i / semsToGenerate.length) * 60));

          const semDivs = allDivisions[semNum] || divisions;
          const semMapping = allFacultyMappings[semNum] || facultyMapping;
          const semFixed = cleanFixedForSem(allFixedTimings[semNum] || fixedTimings, semNum, allSubjects[semNum] || subjects);
          const semStartTime = allStartTimes[semNum] || (semNum === parseInt(config.semester) ? startTime : getDefaultStartTime(semNum));

          // Provide previously generated in-memory schedules to backend for workload calculation
          const inMem = Object.entries(newBySemesterResults).map(([s, data]) => ({
            semester: parseInt(s, 10),
            rawSchedules: data.rawSchedules
          }));

          const res = await api.post('/timetables/generate-ml', {
            branch: config.branch,
            semester: semNum,
            facultyMapping: semMapping,
            divisions: semDivs,
            facultyMaxWorkloads,
            fixedTimings: semFixed,
            entryMode: isEntryModeSupported(semNum, program) ? (allEntryModes[semNum] || entryMode) : 'dynamic',
            program: program || 'UG',
            startTime: semStartTime,
            inMemoryTimetables: inMem
          });

          // In-memory collection only, not saved to MongoDB automatically
          if (res.data && res.data.data) {
            Object.assign(combinedMatrix, res.data.data.matrix || {});
            Object.assign(combinedRawSchedules, res.data.data.rawSchedules || {});
            newBySemesterResults[semNum] = res.data.data;
            lastMessage = res.data.message;
          }
        }

        setProgress(100);
        setResult({
          success: true,
          message: lastMessage || 'Grouped timetables generated successfully',
          data: {
            matrix: combinedMatrix,
            rawSchedules: combinedRawSchedules,
            slots: ["08:00", "09:00", "10:30", "11:30", "12:30", "14:30", "15:30"]
          }
        });
        setBySemesterResults(newBySemesterResults);
        setPreviewSemester(semsToGenerate[0]);
        setShowPreview(false);
        setActiveTab('division');
        setShowViewModal(true);
      }
    } catch (err) {
      console.error("Generation error:", err);
      alert(err.response?.data?.error || err.message || 'Generation failed. Conflicts detected.');
    } finally {
      clearInterval(interval);
      setLoading(false);
    }
  };

  const handleExportPDF = () => {
    const element = document.getElementById('timetable-preview-container') || document.getElementById('timetable-preview');
    if (!element) {
      alert('No timetable preview found to export.');
      return;
    }
    
    const opt = {
      margin:       0.4,
      filename:     `Timetable_${program || 'UG'}_Sem${previewSemester || config.semester}_${config.branch || 'CSE'}.pdf`,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, useCORS: true },
      jsPDF:        { unit: 'in', format: 'a4', orientation: 'landscape' }
    };

    html2pdf().set(opt).from(element).save();
  };

  const getAllSessions = () => {
    const all = [];
    if (result && result.data && result.data.rawSchedules) {
      Object.keys(result.data.rawSchedules).forEach(divName => {
        result.data.rawSchedules[divName].forEach(session => {
          all.push({ ...session, divisionName: divName });
        });
      });
    }
    return all;
  };

  const getFacultyGrid = (facultyId) => {
    const sessions = getAllSessions().filter(s => s.faculty.some(f => f._id === facultyId));
    const grid = {
      Monday: {}, Tuesday: {}, Wednesday: {}, Thursday: {}, Friday: {}, Saturday: {}
    };
    sessions.forEach(s => {
      const sub = subjects.find(sub => sub._id === s.subject._id) || s.subject;
      const rm = rooms.find(r => r._id === s.room?._id) || s.room;
      grid[s.day][s.startTime] = {
        subject: sub,
        room: rm,
        divisionName: s.divisionName,
        batch: s.batch
      };
    });
    return grid;
  };

  const getRoomGrid = (roomId) => {
    const sessions = getAllSessions().filter(s => s.room?._id === roomId);
    const grid = {
      Monday: {}, Tuesday: {}, Wednesday: {}, Thursday: {}, Friday: {}, Saturday: {}
    };
    sessions.forEach(s => {
      const sub = subjects.find(sub => sub._id === s.subject._id) || s.subject;
      const facNames = s.faculty.map(f => {
        const fullFac = faculties.find(fac => fac._id === f._id);
        return fullFac ? fullFac.name : 'Faculty';
      }).join(' & ');
      
      grid[s.day][s.startTime] = {
        subject: sub,
        facultyName: facNames,
        divisionName: s.divisionName,
        batch: s.batch
      };
    });
    return grid;
  };

  const getLabAllocationList = () => {
    const sessions = getAllSessions().filter(s => s.batch && s.batch.batchName);
    const grouped = {};
    sessions.forEach(s => {
      const key = `${s.day} @ ${s.startTime}`;
      if (!grouped[key]) {
        grouped[key] = {
          day: s.day,
          time: s.startTime,
          allocations: []
        };
      }
      
      const sub = subjects.find(sub => sub._id === s.subject._id) || s.subject;
      const rm = rooms.find(r => r._id === s.room?._id) || s.room;
      const facs = s.faculty.map(f => {
        const fullFac = faculties.find(fac => fac._id === f._id);
        return fullFac ? fullFac.name : 'Faculty';
      }).join(' & ');
      
      grouped[key].allocations.push({
        division: s.divisionName,
        batch: s.batch.batchName,
        subject: sub,
        faculty: facs,
        room: rm
      });
    });
    
    return Object.values(grouped).sort((a, b) => {
      const dayOrder = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };
      if (dayOrder[a.day] !== dayOrder[b.day]) {
        return dayOrder[a.day] - dayOrder[b.day];
      }
      return a.time.localeCompare(b.time);
    });
  };

  const getFacultyMaxWorkload = (facultyId) => {
    const teacher = faculties.find(f => f._id === facultyId);
    if (teacher && typeof teacher.maxWorkloadPerWeek === 'number' && teacher.maxWorkloadPerWeek > 0 && teacher.maxWorkloadPerWeek <= 24) {
      return teacher.maxWorkloadPerWeek;
    }

    if (!teacher) return 16;

    const name = (teacher.name || '').toLowerCase();
    const desig = (teacher.designation || '').toLowerCase();
    const roles = Array.isArray(teacher.extraRoles) ? teacher.extraRoles.map(r => String(r).toLowerCase()) : [];

    if (desig.includes('hod') || roles.some(r => r.includes('hod'))) return 12;
    if (desig.includes('dean') || roles.some(r => r.includes('dean'))) return 12;
    if (desig.includes('mic') || roles.some(r => r.includes('mic'))) return 14;
    if (desig.includes('naac') || roles.some(r => r.includes('naac'))) return 14;

    // Specific Faculty Mapping Rules from reference
    if (name.includes('umakant') || name.includes('u. p. kulkarni') || name.includes('u p kulkarni')) return 12; // Professor & HOD
    if (name.includes('shrihari') || name.includes('joshi')) return 13; // Professor + NAAC Coordinator
    if (name.includes('jayateerth') || name.includes('vadavi')) return 12; // Associate Professor + Dean SW
    if (name.includes('raghavendra')) return 12; // Associate Professor + MIS Officer
    if (name.includes('shrinivas') || name.includes('s. b. kulkarni') || name.includes('s b kulkarni')) return 12; // Associate Professor + Dean IPD
    if (name.includes('smitesh') || name.includes('patravali')) return 14; // Assistant Professor + Coordinator CCF

    // Designation-based workload rules
    if (desig.includes('principal')) return 6;
    if (desig.includes('dean') || desig.includes('coe')) return 12;
    if (desig.includes('hod')) {
      if (desig.includes('asst') || desig.includes('assistant')) return 14;
      return 12;
    }
    if (desig.includes('mis officer') || desig.includes('ccf')) {
      if (desig.includes('asst') || desig.includes('assistant')) return 14;
      return 12;
    }
    if (desig.includes('naac')) {
      if (desig.includes('asst') || desig.includes('assistant')) return 15;
      return 13;
    }
    if (desig.includes('professor') || desig.includes('associate')) return 14;
    
    return 16; // Assistant Professor default
  };

  const isMathematicsOrChemistryForCSE = (sub) => {
    if (!sub) return false;
    const currentBranch = (config.branch || 'CSE').toUpperCase();
    if (currentBranch !== 'CSE') return false;

    const subNameLower = (sub.subjectName || '').toLowerCase();
    const subCodeLower = (sub.subjectCode || '').toLowerCase();
    const subDeptLower = (sub.department || '').toLowerCase();

    const isMath = subNameLower.includes('math') || subNameLower.includes('mats') || subCodeLower.includes('mat') || subCodeLower.includes('mac') || subDeptLower.includes('math') || subCodeLower.includes('ma1') || subCodeLower.includes('ma2');
    const isChemistry = subNameLower.includes('chemistry') || subNameLower.includes('chem') || subCodeLower.includes('che') || subDeptLower.includes('chemistry') || subDeptLower.includes('chem') || subCodeLower.includes('ch1');

    return isMath || isChemistry;
  };

  const getFacultyOptionsForSubject = (divName, subjectId, type, labIndex) => {
     const sub = subjects.find(s => s._id === subjectId);
     const requiredHours = type === 'theory' 
         ? ((sub.lectureHours || 0) + (sub.tutorialHours || 0))
         : (sub.practicalHours || 0);
         
     const dynamicWorkloads = calculateDynamicWorkloadsFrom(facultyMapping);
     
     // Filter faculties by department/name for Maths, Physics, Chemistry and Computer Science
     let filteredFaculties = faculties;
     if (sub) {
       const subNameLower = (sub.subjectName || '').toLowerCase();
       const subCodeLower = (sub.subjectCode || '').toLowerCase();
       const subDeptLower = (sub.department || '').toLowerCase();

       const isMath = subNameLower.includes('math') || subNameLower.includes('mats') || subCodeLower.includes('mat') || subCodeLower.includes('mac') || subDeptLower.includes('math');
       const isPhysics = subNameLower.includes('physics') || subNameLower.includes('phys') || subCodeLower.includes('phy') || subDeptLower.includes('physics') || subDeptLower.includes('phys');
       const isChemistry = subNameLower.includes('chemistry') || subNameLower.includes('chem') || subCodeLower.includes('che') || subDeptLower.includes('chemistry') || subDeptLower.includes('chem');
       const isElectrical = subNameLower.includes('electrical') || subNameLower.includes('electronics') || subCodeLower.includes('ee1') || subCodeLower.includes('esc142') || subCodeLower.includes('esc243') || subCodeLower.includes('eee') || subCodeLower.includes('ece') || subDeptLower.includes('elect') || subDeptLower.includes('eee');

       if (isMath) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('math'));
       } else if (isPhysics) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('phys'));
       } else if (isChemistry) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('chem') || (f.department || '').toLowerCase().includes('chemistry'));
       } else if (isElectrical) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('elect') || (f.department || '').toLowerCase().includes('eee'));
       } else {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('cse') || (f.department || '').toLowerCase().includes('computer') || (f.department || '').toLowerCase().includes('other'));
       }
     }
         
     return filteredFaculties.map(f => {
       const dynamicAllocated = dynamicWorkloads[f._id] || 0;
       const otherWorkload = getTeacherOtherSemestersWorkload(f, config.semester);
       const totalUsed = otherWorkload + dynamicAllocated;
       const max = getFacultyMaxWorkload(f._id);
       
       const isCurrentlySelected = type === 'theory' 
            ? facultyMapping[divName]?.[subjectId]?.theory === f._id
            : facultyMapping[divName]?.[subjectId]?.lab?.[labIndex] === f._id;
            
       let isFull = false;
       if (!isCurrentlySelected) {
          isFull = (totalUsed + requiredHours) > max;
       }

       return {
         value: f._id,
         label: `${f.name} (${totalUsed}/${max} hrs) ${isFull && !isCurrentlySelected ? ' - NO HOURS LEFT' : ''}`,
         isDisabled: isFull && !isCurrentlySelected
       };
     });
  };

  const getLabAssistant2Options = (divName, subjectId) => {
    const sub = subjects.find(s => s._id === subjectId);
    if (!sub) return [];

    const requiredHours = sub.practicalHours || 0;
    const dynamicWorkloads = calculateDynamicWorkloadsFrom(facultyMapping);

    // Get Lab Assistant 1 (theory teacher) to exclude from options
    const theorySub = findCorrespondingTheorySubject(sub, subjects);
    const labAssistant1Id = theorySub ? (facultyMapping[divName]?.[theorySub._id]?.theory) : null;

    const rankingInfo = historicalRankings[subjectId];
    const hasHistorical = rankingInfo && rankingInfo.hasHistoricalRecords && Array.isArray(rankingInfo.rankings) && rankingInfo.rankings.length > 0;

    let candidateList = [];

    if (hasHistorical) {
      // Historical experience ranking
      candidateList = rankingInfo.rankings
        .filter(r => r.teacherId !== labAssistant1Id) // Cannot be Lab Assistant 1
        .map(r => {
          const f = faculties.find(fac => fac._id === r.teacherId);
          if (!f) return null;

          const dynamicAllocated = dynamicWorkloads[f._id] || 0;
          const otherWorkload = getTeacherOtherSemestersWorkload(f, config.semester);
          const totalUsed = otherWorkload + dynamicAllocated;
          const max = getFacultyMaxWorkload(f._id);

          const isCurrentlySelected = facultyMapping[divName]?.[subjectId]?.lab?.[1] === f._id;
          const isFull = !isCurrentlySelected && (totalUsed + requiredHours > max);

          const countStr = `${r.allotmentCount} allotment${r.allotmentCount === 1 ? '' : 's'}`;
          const label = `${f.name} – ${countStr} (${totalUsed}/${max} hrs)${isFull && !isCurrentlySelected ? ' - NO HOURS LEFT' : ''}`;

          return {
            value: f._id,
            label,
            isDisabled: isFull && !isCurrentlySelected,
            count: r.allotmentCount
          };
        })
        .filter(Boolean);
    }

    // Fallback: if no historical records or candidate list is empty
    if (candidateList.length === 0) {
      let filteredFaculties = faculties.filter(f => f._id !== labAssistant1Id);
      
      const subNameLower = (sub.subjectName || '').toLowerCase();
      const subDeptLower = (sub.department || '').toLowerCase();
      const isMath = subNameLower.includes('math') || subDeptLower.includes('math');
      const isPhysics = subNameLower.includes('phys') || subDeptLower.includes('phys');
      const isChemistry = subNameLower.includes('chem') || subDeptLower.includes('chem');
      const isElectrical = subNameLower.includes('elect') || subDeptLower.includes('eee');

      if (isMath) {
        filteredFaculties = filteredFaculties.filter(f => (f.department || '').toLowerCase().includes('math'));
      } else if (isPhysics) {
        filteredFaculties = filteredFaculties.filter(f => (f.department || '').toLowerCase().includes('phys'));
      } else if (isChemistry) {
        filteredFaculties = filteredFaculties.filter(f => (f.department || '').toLowerCase().includes('chem'));
      } else if (isElectrical) {
        filteredFaculties = filteredFaculties.filter(f => (f.department || '').toLowerCase().includes('elect'));
      } else {
        filteredFaculties = filteredFaculties.filter(f => (f.department || '').toLowerCase().includes('cse') || (f.department || '').toLowerCase().includes('computer'));
      }

      candidateList = filteredFaculties.map(f => {
        const dynamicAllocated = dynamicWorkloads[f._id] || 0;
        const otherWorkload = getTeacherOtherSemestersWorkload(f, config.semester);
        const totalUsed = otherWorkload + dynamicAllocated;
        const max = getFacultyMaxWorkload(f._id);

        const isCurrentlySelected = facultyMapping[divName]?.[subjectId]?.lab?.[1] === f._id;
        const isFull = !isCurrentlySelected && (totalUsed + requiredHours > max);

        return {
          value: f._id,
          label: `${f.name} (${totalUsed}/${max} hrs)${isFull && !isCurrentlySelected ? ' - NO HOURS LEFT' : ''}`,
          isDisabled: isFull && !isCurrentlySelected,
          count: 0
        };
      });
    }

    return candidateList;
  };

  // Removed duplicate functions handleFixedTimingChange and addFixedTiming

  const handleSaveTimetables = async () => {
    if (!result?.data) {
      alert('No generated timetable data available to save. Please generate a timetable first.');
      return;
    }
    try {
      setSavingToDb(true);
      const semKeys = bySemesterResults ? Object.keys(bySemesterResults) : [];
      if (semKeys.length > 0) {
        for (const semStr of semKeys) {
          const semNum = parseInt(semStr, 10);
          const semData = bySemesterResults[semStr];
          if (semData && semData.rawSchedules && Object.keys(semData.rawSchedules).length > 0) {
            const semStartTime = allStartTimes[semNum] || (semNum === parseInt(config.semester) ? startTime : getDefaultStartTime(semNum));
            await api.post('/timetables/save-ml', {
              semester: semNum,
              branch: config.branch || 'CSE',
              rawSchedules: semData.rawSchedules,
              divisions: allDivisions[semNum] || divisions,
              program: program || 'UG',
              startTime: semStartTime
            });
          }
        }
      } else if (result.data.rawSchedules) {
        const targetSem = previewSemester || (cycle === 'odd' ? 1 : 2) || config.semester;
        const semStartTime = allStartTimes[targetSem] || (targetSem === parseInt(config.semester) ? startTime : getDefaultStartTime(targetSem));
        await api.post('/timetables/save-ml', {
          semester: targetSem,
          branch: config.branch || 'CSE',
          rawSchedules: result.data.rawSchedules,
          divisions: allDivisions[targetSem] || divisions,
          program: program || 'UG',
          startTime: semStartTime
        });
      }
      setIsSavedToDb(true);
      setShowPreview(true);
    } catch (error) {
      console.error('Failed to save timetables:', error);
      alert('Failed to save timetables: ' + (error.response?.data?.error || error.message));
    } finally {
      setSavingToDb(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in relative">
      {/* View Timetable Popup */}
      {showViewModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 max-w-md w-full p-8 text-center relative animate-scale-up">
            <div className="w-20 h-20 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-5 text-green-600 shadow-inner">
              <FiCheckCircle size={44} />
            </div>
            <h2 className="text-2xl font-black text-gray-800 tracking-tight mb-2">
              Timetable Generated!
            </h2>
            <p className="text-gray-500 text-sm mb-6 leading-relaxed">
              Timetable generated successfully with 0 clashes. Click View to inspect the timetable before saving to database.
            </p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowViewModal(false);
                  setShowPreview(true);
                  setActiveTab('division');
                  setTimeout(() => {
                    const el = document.getElementById('engine-processing-results');
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                  }, 50);
                }}
                className="w-full py-3.5 px-6 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <FiCheckCircle size={18} /> View Timetable
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
        <div>
          <h1 className="text-3xl font-extrabold text-gray-800 flex items-center tracking-tight">
            <FiCpu className="mr-3 text-indigo-600" /> AI Generator
          </h1>
          <p className="text-gray-500 text-sm mt-1">Configure subjects, map faculties, and generate conflict-free timetables.</p>
        </div>
        <button 
          onClick={handleGenerate}
          disabled={loading || subjects.length === 0}
          className={`flex items-center px-8 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl shadow-lg hover:shadow-indigo-300 transition-all font-bold ${
            loading ? 'opacity-70 cursor-not-allowed' : 'hover:-translate-y-1'
          }`}
        >
          {loading ? (
            <><FiRefreshCw className="mr-2 animate-spin" /> Generating...</>
          ) : (
            <><FiZap className="mr-2" /> {
              genMode === 'priority' 
                ? `Generate Priority ${cycle === 'odd' ? '1st' : '2nd'} Semester`
                : (program === 'PG'
                    ? `Generate ${cycle === 'odd' ? '1st & 3rd' : '2nd & 4th'} Semesters Together`
                    : `Generate ${cycle === 'odd' ? '1st, 3rd, 5th & 7th' : '2nd, 4th & 6th'} Semesters Together`)
            }</>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col: Config & Subjects */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
            <h3 className="text-sm font-bold text-gray-400 uppercase mb-4 flex items-center tracking-wider">
              <FiSettings className="mr-2 text-indigo-500" /> Setup & Cycle Control
            </h3>
            <div className="space-y-5">
              {/* 1. Cycle Selector */}
              <div className="bg-gradient-to-r from-indigo-50 to-purple-50 p-3.5 rounded-xl border border-indigo-100 space-y-3">
                <label className="block text-[11px] font-black text-indigo-900 uppercase tracking-wider">
                  1. Academic Cycle
                </label>

                {/* Program Selector: UG and PG */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-wider block">
                    Program Level
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleProgramChange('UG')}
                      className={`p-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-0.5 ${
                        program === 'UG'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-md scale-[1.02]'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <span className="font-extrabold text-sm">UG</span>
                      <span className="text-[9px] opacity-85">(Undergraduate)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleProgramChange('PG')}
                      className={`p-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-0.5 ${
                        program === 'PG'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-md scale-[1.02]'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <span className="font-extrabold text-sm">PG</span>
                      <span className="text-[9px] opacity-85">(Postgraduate)</span>
                    </button>
                  </div>
                </div>

                {/* Odd/Even Selector - displayed only after UG or PG is selected */}
                {program ? (
                  <div className="space-y-1.5 pt-2 border-t border-indigo-100/70 animate-fade-in">
                    <span className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-wider block">
                      Academic Semester Cycle
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleCycleChange('odd')}
                        className={`p-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-0.5 ${
                          cycle === 'odd'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-md scale-[1.02]'
                            : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <span>Odd Semester</span>
                        <span className="text-[9px] opacity-85">
                          {program === 'PG' ? '(1st, 3rd)' : '(1st, 3rd, 5th, 7th)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCycleChange('even')}
                        className={`p-2.5 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-0.5 ${
                          cycle === 'even'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-md scale-[1.02]'
                            : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <span>Even Semester</span>
                        <span className="text-[9px] opacity-85">
                          {program === 'PG' ? '(2nd, 4th)' : '(2nd, 4th, 6th)'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-white/70 rounded-xl border border-dashed border-indigo-200 text-center">
                    <p className="text-[11px] text-indigo-700 font-semibold">
                      Please select UG or PG above to choose an academic cycle.
                    </p>
                  </div>
                )}
              </div>

              {/* 2. Generation Phase Selector */}
              <div className="bg-gray-50 p-3.5 rounded-xl border border-gray-200 space-y-2">
                <label className="block text-[11px] font-black text-gray-700 uppercase tracking-wider">
                  2. Generation Phase
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleModeChange('priority')}
                    className={`flex-1 py-2 px-2 rounded-lg text-xs font-bold transition-all ${
                      genMode === 'priority'
                        ? 'bg-purple-600 text-white shadow'
                        : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    Priority ({cycle === 'odd' ? '1st Sem' : '2nd Sem'})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeChange('grouped')}
                    className={`flex-1 py-2 px-2 rounded-lg text-xs font-bold transition-all ${
                      genMode === 'grouped'
                        ? 'bg-purple-600 text-white shadow'
                        : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    Grouped ({program === 'PG' ? (cycle === 'odd' ? '1st & 3rd' : '2nd & 4th') : (cycle === 'odd' ? '1st, 3rd, 5th, 7th' : '2nd, 4th, 6th')})
                  </button>
                </div>
              </div>

              {/* Grouped Semester Selector Pill Tabs */}
              {genMode === 'grouped' && (
                <div className="bg-indigo-50/60 p-3 rounded-xl border border-indigo-100 space-y-2">
                  <label className="block text-[10px] font-extrabold text-indigo-900 uppercase flex justify-between items-center">
                    <span>Map Inputs Semester by Semester:</span>
                    <span className="text-[10px] text-indigo-600 font-bold">
                      (Saved {getGroupedSemesters().filter(s => savedSemesters[s]).length}/{getGroupedSemesters().length})
                    </span>
                  </label>
                  <div className="flex gap-2">
                    {getGroupedSemesters().map(semNum => (
                      <button
                        key={semNum}
                        type="button"
                        onClick={() => handleSelectSemester(semNum)}
                        className={`flex-1 py-2 px-2 rounded-lg text-xs font-extrabold transition-all flex flex-col items-center gap-1 ${
                          config.semester === semNum
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-white text-indigo-800 border border-indigo-200 hover:bg-indigo-100'
                        }`}
                      >
                        <span>Sem {semNum}</span>
                        {savedSemesters[semNum] ? (
                          <span className="text-[9px] bg-green-500 text-white px-1.5 py-0.5 rounded-full font-bold">✓ Saved</span>
                        ) : (
                          <span className="text-[9px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-medium">Unsaved</span>
                        )}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const sems = getGroupedSemesters();
                      autoAllocateRoomsAllSemesters(sems, rooms, null, program);
                    }}
                    className="w-full py-2 px-3 bg-white hover:bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-black rounded-lg transition-all shadow-2xs flex items-center justify-center gap-1.5"
                  >
                    <span>🏢 Auto-Allocate Rooms ({program === 'PG' ? (cycle === 'odd' ? 'Sem 1, 3' : 'Sem 2, 4') : (cycle === 'odd' ? 'Sem 1, 3, 5, 7' : 'Sem 2, 4, 6')})</span>
                  </button>
                  {roomAllocationWarnings && roomAllocationWarnings.length > 0 && (
                    <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg text-amber-900 text-[11px] space-y-1">
                      <div className="flex items-center gap-1.5 font-bold text-amber-800">
                        <FiAlertTriangle className="text-amber-600 shrink-0" />
                        <span>Classroom Warning ({roomAllocationWarnings.length})</span>
                      </div>
                      <p className="text-[10px] text-amber-700">
                        Configured {program || 'UG'} classrooms in Infrastructure are insufficient for all divisions.
                      </p>
                      <a href="/infrastructure" className="text-[10px] text-indigo-700 font-extrabold underline block">
                        Configure Rooms in Infrastructure (/infrastructure) →
                      </a>
                    </div>
                  )}
                </div>
              )}

              {/* Save & Edit Semester Configuration Card */}
              <div className="bg-gradient-to-r from-indigo-50 to-purple-50 p-4 rounded-xl border border-indigo-100 space-y-3">
                <div className="flex justify-between items-center">
                  <div>
                    <h4 className="text-xs font-black text-indigo-950 uppercase tracking-wider">
                      Sem {config.semester} Configuration Status
                    </h4>
                    <p className="text-[10px] text-indigo-700">Save inputs for Semester {config.semester} before generating.</p>
                  </div>
                  {savedSemesters[config.semester] ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-800 border border-green-200">
                      <FiCheckCircle className="mr-1 text-green-600" /> Saved
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                      Unsaved
                    </span>
                  )}
                </div>

                <div className="flex gap-2">
                  {savedSemesters[config.semester] ? (
                    <button
                      type="button"
                      onClick={() => handleEditSemesterInputs(config.semester)}
                      className="w-full py-2 px-3 bg-white hover:bg-gray-50 text-indigo-700 border border-indigo-200 text-xs font-bold rounded-lg transition-all shadow-sm"
                    >
                      Edit Sem {config.semester} Inputs
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSaveSemesterInputs(config.semester)}
                      className="w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold rounded-lg shadow-md transition-all flex items-center justify-center gap-1.5"
                    >
                      <FiCheckCircle /> Save Sem {config.semester} Inputs
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-2">Branch</label>
                <select 
                  className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 transition-all outline-none"
                  value={config.branch}
                  onChange={(e) => setConfig({...config, branch: e.target.value})}
                >
                  <option value="CSE">Computer Science (CSE)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-2">Current Active Semester</label>
                <select 
                  className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 transition-all outline-none"
                  value={config.semester}
                  onChange={(e) => handleSelectSemester(parseInt(e.target.value))}
                >
                  {getAllSemestersForCycle().map(s => (
                    <option key={s} value={s}>Semester {s} {s === (cycle === 'odd' ? 1 : 2) ? '(Priority)' : '(Grouped)'}</option>
                  ))}
                </select>
              </div>

              <div className="pt-3 border-t border-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-extrabold text-indigo-950 uppercase tracking-wider">
                    Automatic Division & Room Allocation
                  </label>
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                    {program || 'UG'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 mb-1">Total Student Strength</label>
                    <input 
                      type="number"
                      min="1"
                      value={totalStudentStrength}
                      onChange={(e) => handleTotalStrengthChange(e.target.value)}
                      className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                      placeholder="e.g. 60"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-gray-500 mb-1">
                      Available Classrooms ({rooms.filter(r => r.roomType === 'lecture' || !r.roomType).length})
                    </label>
                    <input 
                      type="number"
                      min="1"
                      max={Math.max(1, rooms.filter(r => r.roomType === 'lecture' || !r.roomType).length)}
                      value={allocatedClassroomsCount}
                      onChange={(e) => handleClassroomsCountChange(e.target.value)}
                      className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[10px] text-gray-500">
                    Evenly distributes {totalStudentStrength} students across {divisions.length} division{divisions.length > 1 ? 's' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => autoAllocateDivisions(totalStudentStrength, allocatedClassroomsCount)}
                    className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
                  >
                    Auto-Calculate
                  </button>
                </div>

                {divisions.length > 0 && (
                  <div className="space-y-2 bg-indigo-50/40 p-3 rounded-xl border border-indigo-100">
                    <div className="flex items-center justify-between text-[11px] font-bold text-indigo-900">
                      <span>Allocated Divisions ({divisions.length})</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        divisions.reduce((a, b) => a + (parseInt(b.strength) || 0), 0) === parseInt(totalStudentStrength)
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-100 text-amber-800 border border-amber-200'
                      }`}>
                        Sum: {divisions.reduce((a, b) => a + (parseInt(b.strength) || 0), 0)} / {totalStudentStrength}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {divisions.map((div, idx) => (
                        <div key={idx} className="bg-white p-2.5 rounded-lg border border-indigo-100 flex items-center justify-between gap-2 shadow-2xs">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                              {div.name}
                            </span>
                            <div className="flex items-center gap-1">
                              <input 
                                type="number" 
                                value={div.strength}
                                onChange={(e) => handleStrengthChange(idx, e.target.value)}
                                className="w-14 p-1 bg-gray-50 border border-gray-200 rounded text-xs font-bold text-center outline-none focus:border-indigo-500"
                              />
                              <span className="text-[10px] text-gray-400 font-medium">students</span>
                            </div>
                          </div>
                          <div className="text-[11px] text-gray-600 font-semibold flex items-center gap-1">
                            {div.assignedRoom && div.assignedRoom !== 'No Room Assigned' ? (
                              <>
                                <span>Room:</span>
                                <span className="font-extrabold text-indigo-950 bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200">
                                  {div.assignedRoom}
                                </span>
                                {div.roomCapacity && (
                                  <span className="text-[9px] text-gray-400">(Cap: {div.roomCapacity})</span>
                                )}
                              </>
                            ) : (
                              <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded shadow-2xs" title={div.roomWarning || 'No room available'}>
                                ⚠️ No Room
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          </div>
          </div>

          {/* Subjects Summary */}
          <div className="bg-gradient-to-br from-indigo-50 to-purple-50 p-5 rounded-2xl shadow-sm border border-indigo-100">
            <h3 className="text-sm font-bold text-indigo-800 uppercase mb-3 flex items-center">
              <FiBookOpen className="mr-2" /> Semester Overview
            </h3>
            <div className="flex justify-between items-center bg-white p-3 rounded-xl shadow-xs border border-indigo-100/60">
              <span className="text-xs font-bold text-gray-500">Total Subjects</span>
              <div className="text-xl font-bold text-indigo-900">{subjects.length}</div>
            </div>
          </div>

          {/* Subject Timings & Constraints */}
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-gray-800 uppercase tracking-wider flex items-center gap-2">
                <FiClock className="text-indigo-600" />
                Subject Timings & Constraints
              </h3>
              <p className="text-xs text-gray-500 mt-1 leading-relaxed">
                {isEntryModeSupported(config.semester, program) && (
                  entryMode === 'dynamic'
                    ? (program === 'PG'
                        ? "Dynamic Entry: Subjects are scheduled automatically by AI. Configure custom slots below if needed."
                        : [5, 6, 7].includes(parseInt(config.semester))
                          ? "Dynamic Entry: Program Electives auto-scheduled by AI. Day & Time slots active for labs and subjects with labs. Configure other custom slots below if needed."
                          : "Dynamic Entry: Day & Time slots are active for Mathematics & Chemistry only (CSE). Configure other custom slots below if needed.")
                    : "Static Entry: Set day & time slots beside each subject in the Map Faculty section, or configure custom slot timings below."
                )}
                {(() => {
                  const { peGroups, oeGroup } = getElectiveConfig(subjects);
                  const isUGAutoPE = program !== 'PG' && [5, 6, 7].includes(parseInt(config.semester));
                  if (isUGAutoPE) {
                    if (oeGroup) {
                      return "Set timings for Open Elective (applied across all divisions). Program Electives are automatically scheduled in morning or last available periods.";
                    }
                    if (peGroups.length > 0) {
                      return "Program Electives are automatically scheduled by the AI algorithm in morning or last available periods across all divisions.";
                    }
                  }
                  if (peGroups.length > 0 || oeGroup) {
                    const parts = [];
                    if (peGroups.length > 0) parts.push(`${peGroups.length} Program Elective${peGroups.length > 1 ? 's' : ''}`);
                    if (oeGroup) parts.push("Open Elective");
                    return `Set timings for ${parts.join(' & ')} (applied across all divisions).`;
                  }
                  if (!isEntryModeSupported(config.semester, program)) {
                    return "Force specific subjects to be scheduled at an exact day and time.";
                  }
                  return "";
                })()}
              </p>
            </div>

            {/* Dynamic Elective Timings (Program Elective(s) & Open Elective) */}
            {(() => {
              const { peGroups, oeGroup } = getElectiveConfig(subjects);
              const isUGAutoPE = program !== 'PG' && [5, 6, 7].includes(parseInt(config.semester));
              if (peGroups.length === 0 && !oeGroup) return null;

              return (
                <div className="bg-indigo-50/70 p-3.5 rounded-xl border border-indigo-100 space-y-3">
                  <div className="flex justify-between items-center border-b border-indigo-100 pb-2">
                    <h4 className="text-xs font-bold text-indigo-900">
                      Elective Timings (All Divisions)
                    </h4>
                    <span className="text-[10px] text-indigo-600 font-bold">
                      {isUGAutoPE 
                        ? (peGroups.length > 0 ? 'PE: Auto-Scheduled • Morning/Last Period' : 'Applied to all divisions')
                        : (peGroups.length > 1 ? `${peGroups.length} Program Electives Configured` : 'Applied to all divisions')}
                    </span>
                  </div>

                  {/* Open Elective Section */}
                  {oeGroup && (
                    <div className="bg-white p-3 rounded-lg border border-indigo-100 shadow-xs space-y-2">
                      <div className="flex justify-between items-center mb-1 border-b border-indigo-50 pb-1.5">
                        <div>
                          <h5 className="text-[11px] font-bold text-indigo-800">Open Elective</h5>
                          {oeGroup.subjects.length > 0 && (
                            <p className="text-[9px] text-gray-400 truncate max-w-[220px]">
                              {oeGroup.subjects.map(s => s.subjectName).join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                          <label className="text-[10px] font-bold text-indigo-900">Credits:</label>
                          <input 
                            type="number" 
                            min="1" 
                            max="6" 
                            value={electiveCredits['oe'] !== undefined ? electiveCredits['oe'] : oeCredits}
                            onChange={e => handleElectiveGroupCreditsChange('oe', oeGroup.subjects, parseInt(e.target.value) || 1)}
                            className="w-8 p-0.5 bg-white border border-indigo-300 rounded text-xs text-center font-bold text-indigo-900 outline-none"
                          />
                        </div>
                      </div>
                      {Array.from({ length: electiveCredits['oe'] !== undefined ? electiveCredits['oe'] : oeCredits }).map((_, idx) => (
                        <div key={idx} className="flex gap-2 items-center">
                          <span className="text-[10px] text-gray-500 font-bold w-12 shrink-0">Slot {idx + 1}</span>
                          <select 
                            className="w-1/2 min-w-0 p-1.5 bg-white border border-gray-200 rounded text-xs outline-none font-medium text-gray-700 focus:border-indigo-500"
                            value={(() => {
                              const repSub = oeGroup.subjects[0];
                              return repSub ? fixedTimings[divisions[0]?.name]?.[repSub._id]?.[idx]?.day || '' : '';
                            })()}
                            onChange={e => handleElectiveGroupTimingChange(oeGroup.subjects, idx, 'day', e.target.value)}
                          >
                            <option value="">Day</option>
                            <option value="N/A">N/A</option>
                            <option value="Monday">Mon</option>
                            <option value="Tuesday">Tue</option>
                            <option value="Wednesday">Wed</option>
                            <option value="Thursday">Thu</option>
                            <option value="Friday">Fri</option>
                            <option value="Saturday">Sat</option>
                          </select>
                          <select 
                            className="w-1/2 min-w-0 p-1.5 bg-white border border-gray-200 rounded text-xs outline-none font-medium text-gray-700 focus:border-indigo-500"
                            value={(() => {
                              const repSub = oeGroup.subjects[0];
                              return repSub ? fixedTimings[divisions[0]?.name]?.[repSub._id]?.[idx]?.time || '' : '';
                            })()}
                            onChange={e => handleElectiveGroupTimingChange(oeGroup.subjects, idx, 'time', e.target.value)}
                          >
                            <option value="">Time</option>
                            <option value="N/A">N/A</option>
                            {["08:00", "09:00", "10:30", "11:30", "12:30", "14:30", "15:30"].map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Automated Program Elective info block for UG Sem 5, Sem 6, and Sem 7 */}
                  {isUGAutoPE && peGroups.length > 0 && (
                    <div className="bg-white p-3 rounded-lg border border-indigo-100 shadow-xs space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 font-bold text-xs flex items-center justify-center">
                          <FiCpu size={14} />
                        </span>
                        <div>
                          <h5 className="text-[11px] font-bold text-indigo-900">
                            {peGroups.length > 1 ? `${peGroups.length} Program Electives` : 'Program Elective'} — Automated AI Assignment
                          </h5>
                          <span className="text-[10px] text-indigo-600 font-medium">
                            Automatically scheduled in morning or last available period of the day (conflict-free across all divisions)
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1.5 border-t border-indigo-50">
                        {peGroups.flatMap(g => g.subjects).map(s => (
                          <span key={s._id} className="text-[10px] bg-indigo-50/80 text-indigo-800 px-2 py-0.5 rounded border border-indigo-100 font-medium">
                            {s.subjectCode ? `${s.subjectCode}: ` : ''}{s.subjectName}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Separate Program Elective Sections (Only when NOT UG Sem 5, Sem 6, or Sem 7) */}
                  {!isUGAutoPE && peGroups.map((group) => {
                    const groupCredits = electiveCredits[group.id] !== undefined 
                      ? electiveCredits[group.id] 
                      : (group.subjects[0]?.lectureHours || group.subjects[0]?.credits || peCredits);

                    return (
                      <div key={group.id} className="bg-white p-3 rounded-lg border border-indigo-100 shadow-xs space-y-2">
                        <div className="flex justify-between items-center mb-1 border-b border-indigo-50 pb-1.5">
                          <div>
                            <h5 className="text-[11px] font-bold text-indigo-800">{group.name}</h5>
                            {group.subjects.length > 0 && (
                              <p className="text-[9px] text-gray-400 truncate max-w-[220px]">
                                {group.subjects.map(s => s.subjectName).join(', ')}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                            <label className="text-[10px] font-bold text-indigo-900">Credits:</label>
                            <input 
                              type="number" 
                              min="1" 
                              max="6" 
                              value={groupCredits}
                              onChange={e => handleElectiveGroupCreditsChange(group.id, group.subjects, parseInt(e.target.value) || 1)}
                              className="w-8 p-0.5 bg-white border border-indigo-300 rounded text-xs text-center font-bold text-indigo-900 outline-none"
                            />
                          </div>
                        </div>
                        {Array.from({ length: groupCredits }).map((_, idx) => (
                          <div key={idx} className="flex gap-2 items-center">
                            <span className="text-[10px] text-gray-500 font-bold w-12 shrink-0">Slot {idx + 1}</span>
                            <select 
                              className="w-1/2 min-w-0 p-1.5 bg-white border border-gray-200 rounded text-xs outline-none font-medium text-gray-700 focus:border-indigo-500"
                              value={(() => {
                                const repSub = group.subjects[0];
                                return repSub ? fixedTimings[divisions[0]?.name]?.[repSub._id]?.[idx]?.day || '' : '';
                              })()}
                              onChange={e => handleElectiveGroupTimingChange(group.subjects, idx, 'day', e.target.value)}
                            >
                              <option value="">Day</option>
                              <option value="N/A">N/A</option>
                              <option value="Monday">Mon</option>
                              <option value="Tuesday">Tue</option>
                              <option value="Wednesday">Wed</option>
                              <option value="Thursday">Thu</option>
                              <option value="Friday">Fri</option>
                              <option value="Saturday">Sat</option>
                            </select>
                            <select 
                              className="w-1/2 min-w-0 p-1.5 bg-white border border-gray-200 rounded text-xs outline-none font-medium text-gray-700 focus:border-indigo-500"
                              value={(() => {
                                const repSub = group.subjects[0];
                                return repSub ? fixedTimings[divisions[0]?.name]?.[repSub._id]?.[idx]?.time || '' : '';
                              })()}
                              onChange={e => handleElectiveGroupTimingChange(group.subjects, idx, 'time', e.target.value)}
                            >
                              <option value="">Time</option>
                              <option value="N/A">N/A</option>
                              {["08:00", "09:00", "10:30", "11:30", "12:30", "14:30", "15:30"].map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Custom Slot Timings per Division */}
            <div className="pt-2 border-t border-gray-100">
              <h4 className="text-[11px] font-extrabold text-gray-700 uppercase tracking-wider mb-2.5">
                Custom Slot Timings per Division
              </h4>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Target Division</label>
                  <select 
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 outline-none focus:border-indigo-500 focus:bg-white transition-all"
                    value={selectedFixDiv} 
                    onChange={e => setSelectedFixDiv(e.target.value)}
                  >
                    <option value="ALL">All Divisions</option>
                    {divisions.map(d => <option key={d.name} value={d.name}>{d.name} Only</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Subject</label>
                  <select 
                    className="w-full p-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 outline-none focus:border-indigo-500 focus:bg-white transition-all truncate"
                    value={selectedFixSub} 
                    onChange={e => setSelectedFixSub(e.target.value)}
                  >
                    <option value="">-- Select Subject --</option>
                    {subjects.map(s => (
                      <option key={s._id} value={s._id}>
                        {s.subjectCode ? `${s.subjectCode} - ` : ''}{s.subjectName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Day & Time Slot</label>
                  <div className="grid grid-cols-2 gap-2">
                    <select 
                      className="w-full min-w-0 p-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 outline-none focus:border-indigo-500 focus:bg-white transition-all"
                      value={selectedFixDay} 
                      onChange={e => setSelectedFixDay(e.target.value)}
                    >
                      <option value="">Select Day</option>
                      <option value="N/A">N/A</option>
                      <option value="Monday">Mon</option>
                      <option value="Tuesday">Tue</option>
                      <option value="Wednesday">Wed</option>
                      <option value="Thursday">Thu</option>
                      <option value="Friday">Fri</option>
                      <option value="Saturday">Sat</option>
                    </select>
                    <select 
                      className="w-full min-w-0 p-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 outline-none focus:border-indigo-500 focus:bg-white transition-all"
                      value={selectedFixTime} 
                      onChange={e => setSelectedFixTime(e.target.value)}
                    >
                      <option value="">Select Time</option>
                      <option value="N/A">N/A</option>
                      {["08:00", "09:00", "10:30", "11:30", "12:30", "14:30", "15:30"].map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>

                <button 
                  type="button"
                  onClick={addFixedTiming} 
                  className="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1.5"
                >
                  <FiClock /> Add Division Slot Timing
                </button>
              </div>
            </div>
            
            {/* Active configured slots list */}
            <div className="space-y-1.5 pt-2">
              {divisions.map(div => {
                const divTimings = fixedTimings[div.name] || {};
                return Object.keys(divTimings).map(subId => {
                  const validSlots = (divTimings[subId] || []).filter(t => t.day && t.day !== 'N/A' && t.time && t.time !== 'N/A');
                  if (validSlots.length === 0) return null;
                  const subName = subjects.find(s => s._id === subId)?.subjectName || 'Subject';
                  return (
                    <div 
                      key={`${div.name}-${subId}`} 
                      className="text-xs text-gray-700 bg-gray-50 p-2.5 rounded-xl border border-gray-200 flex justify-between items-start gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-indigo-900 font-bold truncate">[{div.name}] {subName}</p> 
                        <p className="font-medium text-gray-500 text-[11px] break-words mt-0.5">
                          {validSlots.map(t => `${t.day} @ ${t.time}`).join(' • ')}
                        </p>
                      </div>
                      <button 
                        type="button"
                        onClick={() => {
                          setFixedTimings(prev => {
                            const updated = { ...prev };
                            if (updated[div.name]) {
                              delete updated[div.name][subId];
                            }
                            return updated;
                          });
                        }} 
                        className="text-gray-400 hover:text-red-600 font-bold p-1 shrink-0 transition-colors"
                        title="Remove"
                      >
                        ✕
                      </button>
                    </div>
                  );
                });
              })}
            </div>
          </div>
        </div>

        {/* Middle/Right Col: Faculty Mapping & Results */}
        <div className="lg:col-span-8 space-y-6">
          {loading ? (
            <div className="bg-white p-16 rounded-3xl shadow-lg border border-gray-100 text-center relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1 bg-gray-100">
                <div className="h-full bg-indigo-500 transition-all duration-500" style={{width: `${progress}%`}}></div>
              </div>
              <div className="w-24 h-24 bg-indigo-50 rounded-full flex items-center justify-center mx-auto mb-6 relative">
                <div className="absolute inset-0 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
                <FiCpu className="text-indigo-600" size={40} />
              </div>
              <h2 className="text-2xl font-black text-gray-800 mb-2">Engine Processing...</h2>
              <p className="text-gray-500 text-sm max-w-md mx-auto">
                Running constraint satisfaction algorithms, preventing clashes, and balancing faculty workloads.
              </p>
            </div>
          ) : result ? (
             <div id="engine-processing-results" className="space-y-6 animate-slide-up">
              <div className="bg-green-50 border border-green-200 p-6 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-xl font-bold text-green-800 flex items-center">
                    <FiCheckCircle className="mr-2" /> Timetable Generated Successfully
                  </h3>
                  <p className="text-sm text-green-600 mt-1">
                    {isSavedToDb 
                      ? '✓ 100% constraints satisfied. Saved to MongoDB database.' 
                      : '100% constraints satisfied. Displaying in-memory preview. Click "Save to Database" when ready.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button 
                    onClick={handleSaveTimetables} 
                    disabled={savingToDb || isSavedToDb}
                    className={`${
                      isSavedToDb 
                        ? 'bg-green-700 text-white cursor-default' 
                        : 'bg-blue-600 hover:bg-blue-700 text-white shadow-md'
                    } px-4 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 ${
                      savingToDb ? 'opacity-70 cursor-not-allowed' : ''
                    }`}
                  >
                    <FiCheckCircle /> {savingToDb ? 'Saving to Database...' : isSavedToDb ? 'Saved to Database' : 'Save to Database'}
                  </button>
                  <button 
                    onClick={handleExportPDF} 
                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-colors flex items-center gap-2"
                  >
                    <FiDownload /> Export PDF
                  </button>
                  <button 
                    onClick={() => setShowPreview(!showPreview)} 
                    className="bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 px-4 py-2 rounded-lg font-bold text-sm transition-colors"
                  >
                    {showPreview ? 'Hide Preview' : 'Show Preview'}
                  </button>
                </div>
              </div>

              {/* View Selection: Division View Only */}
              <div className="flex bg-gray-100 p-1.5 rounded-xl border border-gray-200">
                <button 
                  type="button"
                  onClick={() => setActiveTab('division')}
                  className="w-full py-2 text-xs font-extrabold rounded-lg bg-white shadow-xs text-indigo-700 cursor-default"
                >
                  Division View
                </button>
              </div>

              {/* Semester Selector Bar for Preview */}
              {genMode === 'grouped' && (
                <div className="bg-white p-4 rounded-xl border border-indigo-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-indigo-900 uppercase tracking-wider">Select Semester Timetable:</span>
                    <div className="flex gap-2">
                      {getGroupedSemesters().map(semNum => (
                        <button
                          key={semNum}
                          type="button"
                          onClick={() => setPreviewSemester(semNum)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 ${
                            previewSemester === semNum
                              ? 'bg-indigo-600 text-white shadow-md scale-[1.03]'
                              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                          }`}
                        >
                          <span>Sem {semNum} Timetable</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <span className="text-xs font-bold text-gray-500">
                    Showing separate timetable for <span className="text-indigo-600">Semester {previewSemester}</span>
                  </span>
                </div>
              )}

              {/* Division-wise Timetables */}
              {activeTab === 'division' && showPreview && (() => {
                const currentData = bySemesterResults[previewSemester] || result?.data;
                const currentMatrix = currentData?.matrix;
                const currentSubjects = allSubjects[previewSemester] || subjects;
                const currentMapping = allFacultyMappings[previewSemester] || facultyMapping;

                if (!currentMatrix) return null;

                return (
                  <div id="timetable-preview-container" className="space-y-8">
                    {Object.keys(currentMatrix).map(divId => {
                  const division = currentMatrix[divId];
                  const days = Object.keys(division.days);
                  const semDivs = allDivisions[previewSemester] || divisions;
                  const divInfo = semDivs.find(d => d.name === division.divisionName || d.name === divId) || division;
                  const displayStrength = divInfo.strength || division.strength || (program === 'PG' ? 30 : 60);
                  const displayRoom = divInfo.assignedRoom || division.assignedRoom || 'Room Assigned';
                  const roomCap = divInfo.roomCapacity || division.roomCapacity;

                  return (
                    <div key={divId} id="timetable-preview" className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 overflow-x-auto mb-8 last:mb-0">
                      {/* Timetable Header with Division & Student Count in the Left Corner */}
                      <div className="mb-5 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/90 pb-4">
                        {/* LEFT CORNER: Division Name, Student Count & Allocated Room */}
                        <div className="flex items-center gap-3">
                          <div className="bg-gradient-to-br from-indigo-700 via-indigo-800 to-indigo-950 text-white px-4 py-2.5 rounded-xl shadow-xs text-center min-w-[100px] border border-indigo-900">
                            <span className="text-[10px] uppercase font-bold tracking-wider text-indigo-200 block">Division</span>
                            <span className="text-2xl font-black">{division.divisionName || divId}</span>
                          </div>
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center gap-2">
                              <span className="bg-indigo-50 text-indigo-800 text-xs font-black px-3 py-1 rounded-full border border-indigo-200 shadow-2xs">
                                👥 {displayStrength} Students
                              </span>
                              <span className="bg-purple-50 text-purple-800 text-xs font-bold px-2.5 py-1 rounded-full border border-purple-200">
                                {program || 'UG'}
                              </span>
                            </div>
                            <div className="text-xs text-gray-700 font-semibold flex items-center gap-1.5 flex-wrap">
                              <span className="text-gray-500">Allocated Room:</span>
                              {displayRoom && displayRoom !== 'No Room Assigned' ? (
                                <>
                                  <span className="font-extrabold text-indigo-950 bg-gray-100 px-2.5 py-0.5 rounded-md border border-gray-300">
                                    🏢 {displayRoom}
                                  </span>
                                  {roomCap && (
                                    <span className="text-[11px] text-gray-500 font-medium">(Capacity: {roomCap})</span>
                                  )}
                                </>
                              ) : (
                                <span className="font-bold text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-md text-[11px]">
                                  ⚠️ No Room Assigned
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Center / Right: College Title & Academic Semester */}
                        <div className="text-left md:text-right">
                          <h2 className="text-xl font-black text-gray-800 tracking-tight">Class Timetable - {config.branch} Sem {previewSemester}</h2>
                          <p className="text-xs text-gray-500 font-medium mt-0.5">Department of Computer Science & Engineering • Academic Year 2024-25</p>
                        </div>
                      </div>

                      {(() => {
                        const divHas1230 = Object.values(division.days || {}).some(dayObj => dayObj && dayObj["12:30"] && dayObj["12:30"].type !== "busy");
                        const divHas0800 = Object.values(division.days || {}).some(dayObj => dayObj && dayObj["08:00"] && dayObj["08:00"].type !== "busy");
                        const effectiveDivStartTime = division.collegeStartTime || allStartTimes[previewSemester] || (previewSemester === parseInt(config.semester) ? startTime : getDefaultStartTime(previewSemester));
                        const is8amStart = effectiveDivStartTime === '08:00' || divHas0800;

                        return (
                          <>
                            <table className="w-full text-left border-collapse min-w-[800px] text-xs">
                              <thead>
                                <tr>
                                  <th className="border border-gray-400 p-2 bg-indigo-50/80 font-bold text-gray-700 text-center w-28">
                                    <div className="flex flex-col items-center">
                                      <span className="text-xs font-black text-indigo-900">{division.divisionName || divId}</span>
                                      <span className="text-[10px] font-bold text-indigo-600 bg-white px-1.5 py-0.5 rounded border border-indigo-200 shadow-2xs my-0.5">
                                        {displayStrength} Students
                                      </span>
                                      {displayRoom && displayRoom !== 'No Room Assigned' ? (
                                        <span className="text-[10px] font-extrabold text-indigo-950 bg-indigo-100 px-1.5 py-0.5 rounded my-0.5 border border-indigo-200">
                                          🏢 {displayRoom}
                                        </span>
                                      ) : (
                                        <span className="text-[9px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded my-0.5 border border-amber-300">
                                          ⚠️ No Room
                                        </span>
                                      )}
                                      <span className="text-[9px] font-extrabold text-gray-500 uppercase">Day \ Time</span>
                                    </div>
                                  </th>
                                  {is8amStart && (
                                    <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>8:00 to</span><span>9:00 AM</span></div></th>
                                  )}
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>9:00 to</span><span>10:00 AM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>10:00 AM</span><span>10:30 AM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>10:30 to</span><span>11:30 AM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>11:30 to</span><span>12:30 PM</span></div></th>
                                  {divHas1230 ? (
                                    <>
                                      <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>12:30 to</span><span>1:30 PM</span></div></th>
                                      <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>1:30 to</span><span>2:30 PM</span></div></th>
                                    </>
                                  ) : (
                                    <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>12:30 to</span><span>2:30 PM</span></div></th>
                                  )}
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>2:30 to</span><span>3:30 PM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>3:30 to</span><span>4:30 PM</span></div></th>
                                </tr>
                              </thead>
                              <tbody>
                                {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, dayIndex) => {
                                  const daySlots = [
                                    ...(is8amStart ? [{ time: '08:00', type: 'class' }] : []),
                                    { time: '09:00', type: 'class' },
                                    { type: 'break', label: 'T E A   B R E A K' },
                                    { time: '10:30', type: 'class' },
                                    { time: '11:30', type: 'class' },
                                    ...(divHas1230 ? [
                                      { time: '12:30', type: 'class' },
                                      { type: 'break', label: 'L U N C H   B R E A K' }
                                    ] : [
                                      { type: 'break', label: 'L U N C H   B R E A K' }
                                    ]),
                                    { time: '14:30', type: 'class' },
                                    { time: '15:30', type: 'class' }
                                  ];
                              
                              let skipNext = false;

                              return (
                                <tr key={day}>
                                  <td className="border border-gray-400 p-2 font-bold text-gray-800 bg-gray-50 text-center">{day.substring(0,3)}</td>
                                  {daySlots.map((slot, index) => {
                                    if (slot.type === 'break') {
                                      if (dayIndex === 0) {
                                        return <td key={index} rowSpan="6" className="border border-gray-400 bg-white text-center text-[10px] font-bold tracking-[0.2em]" style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>{slot.label}</td>;
                                      }
                                      return null;
                                    }

                                    if (skipNext) {
                                      skipNext = false;
                                      return null;
                                    }

                                    const cell = division.days[day][slot.time];
                                    
                                    if (cell?.type === 'busy') return null;

                                    if (!cell) {
                                      return <td key={index} className="border border-gray-400 p-1 bg-white text-center text-gray-300"></td>;
                                    }

                                    const isLab = cell.type === 'lab';
                                    const colSpan = isLab ? 2 : 1;
                                    if (isLab) skipNext = true;
                                    
                                    const facNames = Array.isArray(cell.faculty) ? cell.faculty.filter(f=>f).map(f => f.name || '').join(' / ') : (cell.faculty?.name || '');
                                    const roomString = Array.isArray(cell.room) 
                                      ? cell.room.filter(r=>r).map(r => (r.roomNumber || '').replace('R', '')).join('/') 
                                      : (cell.room?.roomNumber || '').replace('R', '');

                                    return (
                                      <td key={index} colSpan={colSpan} className={`border border-gray-400 p-1 text-center align-middle ${isLab ? 'bg-indigo-50' : 'bg-white'}`}>
                                        <div className="font-bold text-[11px] text-gray-800">{cell.subject?.subjectCode || ''}{roomString ? ` (R N ${roomString})` : ''}</div>
                                        <div className="text-[10px] text-gray-600 mt-1">{facNames}</div>
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>

                        {/* Faculty-Course-Credit Table */}
                        <div className="mt-8 border-t border-gray-200 pt-6">
                          <h3 className="text-base font-black text-gray-800 mb-3 text-center">Faculty - Course - Credit Mapping (Sem {previewSemester})</h3>
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-gray-50 font-bold text-gray-700">
                                <th className="border border-gray-400 p-2 text-center w-32">Course Code</th>
                                <th className="border border-gray-400 p-2">Course Title</th>
                                <th className="border border-gray-400 p-2 text-center w-20">Credits</th>
                                <th className="border border-gray-400 p-2 text-center w-24">L-T-P</th>
                                <th className="border border-gray-400 p-2">Course Instructor</th>
                              </tr>
                            </thead>
                            <tbody>
                              {currentSubjects.map(sub => {
                                const instructors = [];
                                const map = (currentMapping[division.divisionName] || {})[sub._id] || {};
                                if (map.theory) {
                                  const fac = faculties.find(f => f._id === map.theory);
                                  if (fac) instructors.push(fac.name);
                                }
                                if (map.lab && map.lab.length > 0) {
                                  map.lab.forEach(id => {
                                    if (id) {
                                      const fac = faculties.find(f => f._id === id);
                                      if (fac && !instructors.includes(fac.name)) instructors.push(fac.name);
                                    }
                                  });
                                }
                                const instructorName = instructors.length > 0 ? instructors.join(' / ') : 'TBD';

                                return (
                                  <tr key={sub._id}>
                                    <td className="border border-gray-400 p-2 text-center font-mono">{sub.subjectCode}</td>
                                    <td className="border border-gray-400 p-2 font-medium">{sub.subjectName}</td>
                                    <td className="border border-gray-400 p-2 text-center">{sub.credits}</td>
                                    <td className="border border-gray-400 p-2 text-center font-mono">{getLTP(sub)}</td>
                                    <td className="border border-gray-400 p-2">{instructorName}</td>
                                  </tr>
                                );
                              })}
                              <tr className="bg-gray-50 font-bold">
                                <td colSpan="2" className="border border-gray-400 p-2 text-right">Total</td>
                                <td className="border border-gray-400 p-2 text-center">
                                  {currentSubjects.reduce((sum, sub) => {
                                    const val = parseFloat(sub.credits);
                                    return isNaN(val) ? sum : sum + val;
                                  }, 0)}
                                </td>
                                <td colSpan="2" className="border border-gray-400 p-2"></td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        );
      })()}

              {/* Faculty-wise Timetables */}
              {activeTab === 'faculty' && (
                <div className="space-y-4">
                  <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex items-center gap-4">
                    <label className="text-xs font-bold text-gray-600">Select Faculty Member:</label>
                    <select 
                      value={selectedFacultyId} 
                      onChange={e => setSelectedFacultyId(e.target.value)}
                      className="p-2 border border-gray-200 rounded-lg text-xs bg-gray-50 outline-none focus:border-indigo-500 min-w-[200px]"
                    >
                      <option value="">-- Select Faculty --</option>
                      {faculties.map(f => <option key={f._id} value={f._id}>{f.name} ({f.department})</option>)}
                    </select>
                  </div>
                  {selectedFacultyId ? (
                    <div id="timetable-preview" className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 overflow-x-auto">
                      <div className="mb-4 text-center">
                        <h2 className="text-2xl font-black text-gray-800">Faculty Timetable</h2>
                        <p className="text-gray-500 font-medium">Instructor: {faculties.find(f => f._id === selectedFacultyId)?.name}</p>
                      </div>
                    {(() => {
                      const facultyGrid = getFacultyGrid(selectedFacultyId);
                      const facHas1230 = Object.values(facultyGrid || {}).some(dayObj => dayObj && dayObj["12:30"]);
                      return (
                        <table className="w-full text-left border-collapse min-w-[800px] text-xs">
                          <thead>
                            <tr>
                              <th className="border border-gray-400 p-2 bg-gray-50 font-bold text-gray-700 text-center w-16">Days</th>
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>8:00 to</span><span>9:00 AM</span></div></th>
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>9:00 to</span><span>10:00 AM</span></div></th>
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>10:00 AM</span><span>10:30 AM</span></div></th>
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>10:30 to</span><span>11:30 AM</span></div></th>
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>11:30 to</span><span>12:30 PM</span></div></th>
                              {facHas1230 ? (
                                <>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>12:30 to</span><span>1:30 PM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>1:30 to</span><span>2:30 PM</span></div></th>
                                </>
                              ) : (
                                <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>12:30 to</span><span>2:30 PM</span></div></th>
                              )}
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>2:30 to</span><span>3:30 PM</span></div></th>
                              <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>3:30 to</span><span>4:30 PM</span></div></th>
                            </tr>
                          </thead>
                          <tbody>
                            {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, dayIndex) => {
                              const daySlots = [
                                { time: '08:00', type: 'class' },
                                { time: '09:00', type: 'class' },
                                { type: 'break', label: 'T E A   B R E A K' },
                                { time: '10:30', type: 'class' },
                                { time: '11:30', type: 'class' },
                                ...(facHas1230 ? [
                                  { time: '12:30', type: 'class' },
                                  { type: 'break', label: 'L U N C H   B R E A K' }
                                ] : [
                                  { type: 'break', label: 'L U N C H   B R E A K' }
                                ]),
                                { time: '14:30', type: 'class' },
                                { time: '15:30', type: 'class' }
                              ];
                              
                              let skipNext = false;
                              const grid = facultyGrid;

                            return (
                              <tr key={day}>
                                <td className="border border-gray-400 p-2 font-bold text-gray-800 bg-gray-50 text-center">{day.substring(0,3)}</td>
                                {daySlots.map((slot, index) => {
                                  if (slot.type === 'break') {
                                    if (dayIndex === 0) {
                                      return <td key={index} rowSpan="6" className="border border-gray-400 bg-white text-center text-[10px] font-bold tracking-[0.2em]" style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>{slot.label}</td>;
                                    }
                                    return null;
                                  }

                                  if (skipNext) {
                                    skipNext = false;
                                    return null;
                                  }

                                  const cell = grid[day][slot.time];
                                  
                                  if (!cell) {
                                    return <td key={index} className="border border-gray-400 p-1 bg-white text-center text-gray-300"></td>;
                                  }

                                  const isLab = !!cell.batch;
                                  const colSpan = isLab ? 2 : 1;
                                  if (isLab) skipNext = true;

                                  return (
                                    <td key={index} colSpan={colSpan} className={`border border-gray-400 p-1 text-center align-middle ${isLab ? 'bg-indigo-50' : 'bg-white'}`}>
                                      <div className="font-bold text-[11px] text-gray-800">
                                        {cell.subject?.subjectCode || cell.subject?.subjectName}
                                      </div>
                                      <div className="text-[10px] text-gray-600 mt-1">
                                        Room: {cell.room?.roomNumber || 'TBD'}
                                      </div>
                                      <div className="text-[9px] text-indigo-600 font-bold mt-0.5">
                                        {cell.divisionName} {cell.batch ? `(${cell.batch.batchName})` : ''}
                                      </div>
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                            })}
                          </tbody>
                        </table>
                      );
                    })()}
                    </div>
                  ) : (
                    <p className="text-center text-gray-400 py-10 bg-white rounded-xl border border-gray-200 text-xs">Please select a faculty member to view their schedule.</p>
                  )}
                </div>
              )}


             </div>
          ) : (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="p-6 border-b border-gray-100 bg-gray-50/50 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-bold text-gray-800 flex items-center">
                    <FiUsers className="mr-2 text-indigo-500" /> Map Faculty to Subjects
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <p className="text-xs text-gray-500">Assign faculty for each division independently.</p>
                    <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-md text-[11px] font-semibold border border-purple-200 transition-colors shadow-2xs">
                      <FiUpload className="text-purple-600" />
                      {importingExperience ? 'Importing Records...' : 'Import Allotment Records (.xlsx/.csv)'}
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        className="hidden"
                        onChange={handleExperienceFileUpload}
                        disabled={importingExperience}
                      />
                    </label>
                  </div>
                </div>

                {/* Class Start-Time Selection */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 bg-white px-3.5 py-2 rounded-xl border border-gray-200 shadow-2xs self-start md:self-auto">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-gray-700">
                    <FiClock className="text-indigo-600" />
                    <span>Class Start Time:</span>
                  </div>
                  <div className="flex items-center gap-1.5 bg-gray-100 p-1 rounded-lg border border-gray-200">
                    <button
                      type="button"
                      id="start-time-8am-btn"
                      onClick={() => handleStartTimeChange('08:00')}
                      className={`py-1.5 px-3 rounded-md text-xs font-extrabold transition-all flex items-center gap-1.5 ${
                        startTime === '08:00'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/60'
                      }`}
                    >
                      8:00 AM
                      {getDefaultStartTime(config.semester) === '08:00' && (
                        <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold ${
                          startTime === '08:00' ? 'bg-indigo-700 text-indigo-100' : 'bg-gray-200 text-gray-600'
                        }`}>
                          Default
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      id="start-time-9am-btn"
                      onClick={() => handleStartTimeChange('09:00')}
                      className={`py-1.5 px-3 rounded-md text-xs font-extrabold transition-all flex items-center gap-1.5 ${
                        startTime === '09:00'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/60'
                      }`}
                    >
                      9:00 AM
                      {getDefaultStartTime(config.semester) === '09:00' && (
                        <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold ${
                          startTime === '09:00' ? 'bg-indigo-700 text-indigo-100' : 'bg-gray-200 text-gray-600'
                        }`}>
                          Default
                        </span>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {subjects.length === 0 ? (
                <div className="p-12 text-center">
                  <p className="text-gray-400">No subjects found for Semester {config.semester} {config.branch}.</p>
                </div>
              ) : (
                <div className="p-6">
                  {/* Timetable Entry Mode Toggle (Supported for UG Sem 1–7; PG Sem 1–4) */}
                  {isEntryModeSupported(config.semester, program) && (
                    <div className="mb-6 bg-gradient-to-r from-indigo-50/80 via-white to-purple-50/60 p-4 rounded-2xl border border-indigo-100 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <label className="text-xs font-extrabold text-indigo-950 uppercase tracking-wider">Timetable Entry Mode</label>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${entryMode === 'dynamic' ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-700'}`}>
                            {entryMode === 'dynamic' ? 'Dynamic Entry Active' : 'Static Entry Active'}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-600 mt-1">
                          {entryMode === 'dynamic' 
                            ? (program === 'PG'
                                ? 'Dynamic Entry: Subjects and labs are scheduled automatically by AI. Switch to Static Entry to pin custom day and time slots.'
                                : [5, 6, 7].includes(parseInt(config.semester))
                                  ? 'Dynamic Entry: Program Electives are auto-scheduled by AI. Day & Time dropdowns available for labs and core subjects. Switch to Static Entry for full manual control.'
                                  : 'Dynamic Entry: Day and Time dropdowns enabled for Mathematics and Chemistry for CSE only. Other subjects are scheduled automatically.')
                            : 'Static Entry: Day and Time dropdowns enabled for every subject for strict manual schedule entry.'}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2 bg-gray-100 p-1 rounded-xl border border-gray-200 shrink-0 self-start md:self-auto">
                        <button
                          type="button"
                          onClick={() => handleEntryModeChange('dynamic')}
                          className={`py-2 px-3.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                            entryMode === 'dynamic'
                              ? 'bg-white text-indigo-700 shadow-sm border border-indigo-100'
                              : 'text-gray-500 hover:text-gray-700'
                          }`}
                        >
                          <FiCpu className="text-indigo-500" /> Dynamic Entry
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEntryModeChange('static')}
                          className={`py-2 px-3.5 rounded-lg text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                            entryMode === 'static'
                              ? 'bg-white text-indigo-700 shadow-sm border border-indigo-100'
                              : 'text-gray-500 hover:text-gray-700'
                          }`}
                        >
                          <FiCheckCircle className="text-indigo-500" /> Static Entry
                        </button>
                      </div>
                    </div>
                  )}

                  {divisions.map(div => (
                    <div key={div.name} className="mb-8 last:mb-0">
                      <h4 className="text-sm font-bold text-indigo-900 mb-4 bg-indigo-50 p-3 rounded-lg border border-indigo-100 flex justify-between items-center">
                        <span>Division: {div.name}</span>
                        <span className="text-xs font-normal text-indigo-600 bg-white px-2 py-1 rounded-full border border-indigo-200">Strength: {div.strength}</span>
                      </h4>
                      
                      <div className="space-y-4">
                        {subjects.map(sub => {
                          const isMixed = hasTheory(sub) && hasLab(sub);
                          return (
                            <div key={sub._id} className="p-5 bg-gray-50/50 rounded-xl border border-gray-200 hover:border-indigo-200 transition-colors">
                              <div className="flex flex-col md:flex-row md:items-start gap-6">
                                {/* Subject Info */}
                                <div className="md:w-1/3">
                                  <div className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider mb-2 bg-indigo-100 text-indigo-800">
                                    {sub.subjectCode} • {isMixed ? 'Theory & Lab' : sub.subjectType}
                                  </div>
                                  <h4 className="font-bold text-gray-800 text-base leading-tight mb-2">{sub.subjectName}</h4>
                                  <div className="flex gap-3 mt-1 text-xs font-bold text-gray-500">
                                    <span>L: {sub.lectureHours}</span>
                                    <span>T: {sub.tutorialHours}</span>
                                    <span>P: {sub.practicalHours}</span>
                                    <span>Cr: {sub.credits}</span>
                                  </div>
                                </div>

                                {/* Faculty Selectors */}
                                <div className="md:w-2/3 grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {/* Theory */}
                                  {(sub.lectureHours > 0 || sub.tutorialHours > 0) && (
                                    <div className={sub.practicalHours > 0 ? "" : "md:col-span-2"}>
                                      <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Theory Faculty</label>
                                      <Select
                                        options={getFacultyOptionsForSubject(div.name, sub._id, 'theory')}
                                        value={getFacultyOptionsForSubject(div.name, sub._id, 'theory').find(opt => opt.value === facultyMapping[div.name]?.[sub._id]?.theory) || null}
                                        onChange={(selected) => handleTheorySelect(div.name, sub._id, selected ? selected.value : '')}
                                        placeholder="Search faculty..."
                                        isSearchable={true}
                                        isClearable={true}
                                        className="text-xs"
                                        menuPortalTarget={document.body}
                                        styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                                      />
                                    </div>
                                  )}
                                  
                                  {/* Labs */}
                                  {sub.practicalHours > 0 && (() => {
                                    // P=1: both lab assistants are manual dropdowns (no auto-theory assignment)
                                    if (sub.practicalHours === 1) {
                                      const selectedAsst1Id = facultyMapping[div.name]?.[sub._id]?.lab?.[0] || null;
                                      const asst1Options = getFacultyOptionsForSubject(div.name, sub._id, 'lab', 0);
                                      const selectedAsst1 = asst1Options.find(opt => opt.value === selectedAsst1Id) || null;
                                      // For Lab Asst 2: exclude the manually selected Lab Asst 1
                                      const asst2OptionsAll = getLabAssistant2Options(div.name, sub._id);
                                      const asst2Options = asst2OptionsAll.filter(opt => opt.value !== selectedAsst1Id);
                                      const selectedAsst2 = asst2Options.find(opt => opt.value === facultyMapping[div.name]?.[sub._id]?.lab?.[1]) || null;
                                      return (
                                        <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2 border-t border-gray-100 pt-3">
                                          {/* Lab Assistant 1 – Manual Dropdown (P=1) */}
                                          <div>
                                            <div className="flex items-center justify-between mb-1">
                                              <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                                                Lab Assistant 1
                                              </label>
                                              <span className="text-[9px] bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded font-semibold border border-indigo-200">
                                                Manual
                                              </span>
                                            </div>
                                            <Select
                                              options={asst1Options}
                                              value={selectedAsst1}
                                              onChange={(selected) => handleLabSelect(div.name, sub._id, selected ? selected.value : '', 0)}
                                              placeholder="Select Lab Assistant 1..."
                                              isSearchable={true}
                                              isClearable={true}
                                              className="text-xs"
                                              menuPortalTarget={document.body}
                                              styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                                            />
                                          </div>
                                          {/* Lab Assistant 2 – Manual Dropdown (P=1) */}
                                          <div>
                                            <div className="flex items-center justify-between mb-1">
                                              <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                                                Lab Assistant 2
                                              </label>
                                              <span className="text-[9px] bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded font-semibold border border-indigo-200">
                                                Manual
                                              </span>
                                            </div>
                                            <Select
                                              options={asst2Options}
                                              value={selectedAsst2}
                                              onChange={(selected) => handleLabSelect(div.name, sub._id, selected ? selected.value : '', 1)}
                                              placeholder="Select Lab Assistant 2..."
                                              isSearchable={true}
                                              isClearable={true}
                                              className="text-xs"
                                              menuPortalTarget={document.body}
                                              styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                                            />
                                          </div>
                                        </div>
                                      );
                                    }

                                    // P≠1: existing auto-theory + experience-based behaviour
                                    const theorySub = findCorrespondingTheorySubject(sub, subjects);
                                    const assignedTheoryId = theorySub ? (facultyMapping[div.name]?.[theorySub._id]?.theory) : null;
                                    const theoryTeacher = faculties.find(f => f._id === assignedTheoryId);
                                    const asst2Options = getLabAssistant2Options(div.name, sub._id);
                                    const selectedAsst2 = asst2Options.find(opt => opt.value === facultyMapping[div.name]?.[sub._id]?.lab?.[1]) || null;

                                    return (
                                      <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2 border-t border-gray-100 pt-3">
                                        {/* Lab Assistant 1 – Automatic Assignment */}
                                        <div>
                                          <div className="flex items-center justify-between mb-1">
                                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                                              Lab Assistant 1
                                            </label>
                                            <span className="text-[9px] bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-semibold border border-blue-200">
                                              Auto (Theory)
                                            </span>
                                          </div>
                                          {theoryTeacher ? (
                                            <div className="w-full px-3 py-2 bg-blue-50/70 border border-blue-200 rounded-md text-xs font-semibold text-blue-900 flex items-center justify-between min-h-[38px] shadow-xs">
                                              <span className="truncate">{theoryTeacher.name}</span>
                                              <span className="text-[10px] text-blue-600 font-normal ml-2 flex-shrink-0">
                                                {theorySub && theorySub._id !== sub._id ? `from ${theorySub.subjectCode}` : 'Theory Faculty'}
                                              </span>
                                            </div>
                                          ) : (
                                            <div className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-xs italic text-gray-400 flex items-center min-h-[38px]">
                                              Theory faculty not assigned
                                            </div>
                                          )}
                                        </div>

                                        {/* Lab Assistant 2 – Experience-Based Dropdown */}
                                        <div>
                                          <div className="flex items-center justify-between mb-1">
                                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                                              Lab Assistant 2
                                            </label>
                                            <span className="text-[9px] bg-purple-50 text-purple-700 px-1.5 py-0.5 rounded font-semibold border border-purple-200">
                                              Experience-Based
                                            </span>
                                          </div>
                                          <Select
                                            options={asst2Options}
                                            value={selectedAsst2}
                                            onChange={(selected) => handleLabSelect(div.name, sub._id, selected ? selected.value : '', 1)}
                                            placeholder="Select Assistant 2 (Ranked)..."
                                            isSearchable={true}
                                            isClearable={true}
                                            className="text-xs"
                                            menuPortalTarget={document.body}
                                            styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                                          />
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>

                              {/* Day + Time Dropdowns for Supported Semesters */}
                              {isEntryModeSupported(config.semester, program) && (() => {
                                const theorySlotCount = (sub.lectureHours || 0);
                                const hasLabSlot = (sub.practicalHours || 0) > 0;
                                // Non-Departmental Lab: lab component belongs to a different dept than the branch being configured
                                // (e.g. Physics Lab, Chemistry Lab, Electrical Lab for a CSE semester)
                                const isNonDeptLab = hasLabSlot && (sub.department || '').toUpperCase() !== (config.branch || 'CSE').toUpperCase();
                                // Principles of C Programming: identified by subject name (no Day+Time in Dynamic mode)
                                const isPrinciplesOfCProg = (sub.subjectName || '').toLowerCase().includes('c programming') || (sub.subjectName || '').toLowerCase().includes('principles of c');
                                const semNum = parseInt(config.semester);
                                const showTheorySlots = theorySlotCount > 0 && (entryMode === 'static' || (program !== 'PG' && isMathematicsOrChemistryForCSE(sub)));
                                // Lab slot visibility rules:
                                // - Static mode: hide for Non-Departmental Labs
                                // - Dynamic mode, UG Sem 1 & 2: show ONLY for Chem/Math labs; hide for C Programming and all other labs
                                // - Dynamic mode, UG Sem 3–8: hide all lab slots (auto-scheduled by AI)
                                // - Dynamic mode, PG: show all lab slots (unchanged)
                                let showLabSlot = hasLabSlot;
                                if (entryMode === 'static') {
                                  showLabSlot = hasLabSlot && !isNonDeptLab;
                                } else if (entryMode === 'dynamic' && program !== 'PG') {
                                  if ([1, 2].includes(semNum)) {
                                    showLabSlot = hasLabSlot && isMathematicsOrChemistryForCSE(sub) && !isPrinciplesOfCProg;
                                  } else {
                                    showLabSlot = false;
                                  }
                                }
                                if (!showTheorySlots && !showLabSlot) return null;
                                // Build valid 2-hour lab start times (must not cross breaks)
                                const getLabTimeOptions = (semStart) => {
                                  // Parse HH:MM to minutes
                                  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
                                  const fromMin = (mins) => { const h = Math.floor(mins / 60); const m = mins % 60; return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`; };
                                  // Break periods to avoid splitting
                                  const shortBreakStart = toMin('10:00'), shortBreakEnd = toMin('10:30');
                                  const lunchStart = semStart === '08:00' ? toMin('12:30') : toMin('13:30');
                                  const lunchEnd = toMin('14:30');
                                  const collegeEnd = toMin('16:30');
                                  const startMin = toMin(semStart);
                                  const labDuration = 120; // 2 hours
                                  const validStarts = [];
                                  // Step through each 30-min increment from college start to latest possible start
                                  for (let s = startMin; s + labDuration <= collegeEnd; s += 30) {
                                    const e = s + labDuration;
                                    // Check if this 2-hour window crosses any break
                                    const crossesShortBreak = s < shortBreakEnd && e > shortBreakStart;
                                    const crossesLunch = s < lunchEnd && e > lunchStart;
                                    if (!crossesShortBreak && !crossesLunch) {
                                      validStarts.push(fromMin(s));
                                    }
                                  }
                                  return validStarts;
                                };
                                const labTimeOptions = getLabTimeOptions(startTime);
                                const addTwoHours = (t) => { const [h, m] = t.split(':').map(Number); const total = h * 60 + m + 120; return `${String(Math.floor(total / 60)).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`; };
                                const labSlotIndex = theorySlotCount; // Lab slot stored after theory slots
                                const totalSlots = (showTheorySlots ? theorySlotCount : 0) + (showLabSlot ? 1 : 0);
                                return (
                                  <div className="mt-4 pt-3 border-t border-gray-200/80 bg-white/60 -mx-5 -mb-5 p-4 rounded-b-xl">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                      <label className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
                                        <FiClock className="text-indigo-600" /> Day & Time Slots ({totalSlots} slot{totalSlots > 1 ? 's' : ''} • {sub.credits || totalSlots} Credit{totalSlots > 1 ? 's' : ''})
                                      </label>
                                      <span className="text-[10px] text-gray-500 font-medium">
                                        {entryMode === 'static' ? '• Fixed timings for Static Entry' : '• Optional fixed timings for Dynamic Entry'}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                      {/* Theory slots – one per lecture hour */}
                                      {showTheorySlots && Array.from({ length: theorySlotCount }).map((_, i) => (
                                        <div key={`theory-${i}`} className="bg-white p-2 rounded-lg border border-indigo-100 shadow-xs flex flex-col gap-1.5">
                                          <span className="text-[10px] font-bold text-gray-600">
                                            {hasLabSlot ? `Theory Slot ${i + 1}` : `Slot ${i + 1}`}
                                          </span>
                                          <div className="flex gap-1.5">
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-medium outline-none focus:border-indigo-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[i]?.day || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'day', e.target.value)}
                                            >
                                              <option value="">Day</option>
                                              <option value="N/A">N/A</option>
                                              <option value="Monday">Mon</option>
                                              <option value="Tuesday">Tue</option>
                                              <option value="Wednesday">Wed</option>
                                              <option value="Thursday">Thu</option>
                                              <option value="Friday">Fri</option>
                                              <option value="Saturday">Sat</option>
                                            </select>
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-medium outline-none focus:border-indigo-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[i]?.time || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'time', e.target.value)}
                                            >
                                              <option value="">Time</option>
                                              <option value="N/A">N/A</option>
                                              {Array.from(new Set([
                                                ...(startTime === '08:00'
                                                  ? ["08:00", "09:00", "10:30", "11:30", "14:30", "15:30"]
                                                  : ["09:00", "10:30", "11:30", "12:30", "14:30", "15:30"]),
                                                ...(fixedTimings[div.name]?.[sub._id]?.[i]?.time ? [fixedTimings[div.name][sub._id][i].time] : [])
                                              ])).sort().map(t => (
                                                <option key={t} value={t}>{t}</option>
                                              ))}
                                            </select>
                                          </div>
                                        </div>
                                      ))}
                                      {/* Lab slot – exactly one 2-hour continuous slot */}
                                      {showLabSlot && (
                                        <div className="bg-white p-2 rounded-lg border border-purple-200 shadow-xs flex flex-col gap-1.5">
                                          <span className="text-[10px] font-bold text-purple-700 flex items-center gap-1">
                                            Lab Slot
                                            <span className="text-[9px] bg-purple-50 text-purple-600 px-1 rounded border border-purple-200 font-semibold">2 hrs</span>
                                          </span>
                                          <div className="flex gap-1.5">
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-purple-200 rounded text-xs font-medium outline-none focus:border-purple-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[labSlotIndex]?.day || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, labSlotIndex, 'day', e.target.value)}
                                            >
                                              <option value="">Day</option>
                                              <option value="N/A">N/A</option>
                                              <option value="Monday">Mon</option>
                                              <option value="Tuesday">Tue</option>
                                              <option value="Wednesday">Wed</option>
                                              <option value="Thursday">Thu</option>
                                              <option value="Friday">Fri</option>
                                              <option value="Saturday">Sat</option>
                                            </select>
                                            <select
                                              className="w-1/2 p-1.5 bg-gray-50 border border-purple-200 rounded text-xs font-medium outline-none focus:border-purple-500 text-gray-800"
                                              value={fixedTimings[div.name]?.[sub._id]?.[labSlotIndex]?.time || ''}
                                              onChange={e => handleFixedTimingChange(div.name, sub._id, labSlotIndex, 'time', e.target.value)}
                                            >
                                              <option value="">Time (2-hr slot)</option>
                                              <option value="N/A">N/A</option>
                                              {Array.from(new Set([
                                                ...labTimeOptions,
                                                ...(fixedTimings[div.name]?.[sub._id]?.[labSlotIndex]?.time ? [fixedTimings[div.name][sub._id][labSlotIndex].time] : [])
                                              ])).sort().map(t => (
                                                <option key={t} value={t}>{t} – {addTwoHours(t)}</option>
                                              ))}
                                            </select>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default GenerateTimetable;
