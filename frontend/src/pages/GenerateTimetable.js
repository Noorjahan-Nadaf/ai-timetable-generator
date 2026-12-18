import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../services/api';
import { 
  FiCpu, FiCheckCircle, FiZap, FiSettings,
  FiRefreshCw, FiUsers, FiClock,
  FiBookOpen, FiDownload, FiAlertTriangle, FiUpload,
  FiEdit3, FiCheck, FiX, FiMove, FiAlertCircle, FiLock
} from 'react-icons/fi';
import {
  tryMoveGeneratorCell,
  buildComparableTimetablesFromPreview,
  isValidSlotForDay,
  isLabSession,
  resolveTwoHourWindow,
  getUniqueFacultyAndAssistantNames,
  collectLockedLabKeysFromMatrix,
  isMatrixCellLocked,
  buildLockedSlotMessage,
} from '../utils/timetableDragUtils';
import Select from 'react-select';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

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
  const candidates = (subjectList || []).filter(s =>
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

const getFixedTimingSlots = (timings, divisionName, subjectId) => {
  const slots = timings?.[divisionName]?.[subjectId];
  return Array.isArray(slots) ? slots : [];
};

const isMathsSubject = (subject, semester, prog = 'UG') => {
  if (prog === 'PG') return false;
  const sem = parseInt(semester || subject?.semester, 10);
  if (sem && (sem < 1 || sem > 4)) return false;
  const name = (subject?.subjectName || '').toLowerCase();
  const code = (subject?.subjectCode || '').toLowerCase();
  const dept = (subject?.department || '').toLowerCase();
  return (
    name.includes('math') ||
    name.includes('mats') ||
    /^ma\d/i.test(code) ||
    code.includes('mat') ||
    code.includes('mac') ||
    dept.includes('math')
  );
};

const SLOT_SEQUENCE = ['08:00', '09:00', '10:30', '11:30', '12:30', '14:30', '15:30'];

const getOccupiedHourTimesForSlot = (slot) => {
  if (!slot || !slot.time || slot.time === 'N/A') return [];
  if (!slot.batch) return [slot.time];
  const idx = SLOT_SEQUENCE.indexOf(slot.time);
  if (idx !== -1 && idx + 1 < SLOT_SEQUENCE.length) {
    return [SLOT_SEQUENCE[idx], SLOT_SEQUENCE[idx + 1]];
  }
  return [slot.time];
};

const isMinorProject1Subject = (subject, semester, prog = 'UG') => {
  if (!subject || (prog || 'UG') === 'PG') return false;
  const sem = Number(semester || subject.semester);
  const name = (subject.subjectName || '').toLowerCase();
  const code = (subject.subjectCode || '').toUpperCase();
  return (
    sem === 5 &&
    (code.includes('22UCSL505') || /minor\s*project\s*[–—-]?\s*i\b/.test(name) || name === 'minor project')
  );
};

const getLabBatchNames = (subject, divisionName, semester, program, mode = 'static') => {
  const name = (subject.subjectName || '').toLowerCase();
  const code = (subject.subjectCode || '').toUpperCase();
  const isMathLab = (program || 'UG') !== 'PG' && [1, 2, 3, 4].includes(Number(semester)) && isMathsSubject(subject, semester, program || 'UG');
  const isMajorProject = Number(semester) === 7 && (code.includes('22UCSL702') || name.includes('major project'));
  const isDynamicMinorProject1 = mode === 'dynamic' && isMinorProject1Subject(subject, semester, program || 'UG');
  if (subject.isFullClassLab || isMathLab || isMajorProject || isDynamicMinorProject1) return ['Full Class'];
  const count = Math.max(1, Number(subject.numberOfBatches) || 1);
  const divMatch = (divisionName || '').replace(/DIV|div|Section|section/g, '').match(/[A-Za-z]/);
  const prefix = divMatch ? divMatch[0].toUpperCase() : ((divisionName || '').toUpperCase().includes('B') ? 'B' : 'A');
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);
};

const isPhysicalEducationOrYogaSubject = (sub) => {
  if (!sub) return false;
  const name = (sub.subjectName || '').toLowerCase();
  const code = (sub.subjectCode || '').toLowerCase();
  const dept = (sub.department || '').toLowerCase();
  return (
    name.includes('physical education') ||
    name.includes('yoga') ||
    code.includes('pyk') ||
    dept.includes('physical education')
  );
};

const isManualLabAssistant1Subject = (sub) => {
  if (!sub) return false;
  const name = (sub.subjectName || '').toLowerCase();
  return (
    name.includes('unix shell programming') ||
    name.includes('python programming lab') ||
    name.includes('minor project') ||
    name.includes('major project')
  );
};

const isMathematicsChemistryOrPhysics = (subject, semester) => {
  const sem = parseInt(semester || subject?.semester);
  if (sem && (sem < 1 || sem > 4)) return false;
  if (isPhysicalEducationOrYogaSubject(subject)) return false;
  const name = (subject?.subjectName || '').toLowerCase();
  const code = (subject?.subjectCode || '').toLowerCase();
  const dept = (subject?.department || '').toLowerCase();

  const isMath = isMathsSubject(subject, sem, 'UG');
  const isChem = name.includes('chemistry') || /\bchem/.test(name) || /\bche\b/.test(code) || /^2\d*che/i.test(code) || dept.includes('chemistry') || /\bchem/.test(dept);
  const isPhys = name.includes('physics') || (/\bphys/.test(name) && !name.includes('physical')) || code.includes('phy') || ((dept.includes('physics') || dept.includes('phys')) && !dept.includes('physical'));

  return isMath || isChem || isPhys;
};

const getTheorySlotCountForSubject = (sub, semNum, mode, prog = 'UG') => {
  if (!sub) return 0;
  const isSpecialDyn = mode === 'dynamic' && (prog || 'UG') !== 'PG' && [1, 2, 3, 4].includes(Number(semNum)) && isMathematicsChemistryOrPhysics(sub, semNum);
  if (isSpecialDyn) {
    const rawHours = (Number(sub.lectureHours) || 0) + (Number(sub.tutorialHours) || 0);
    const hasLabSlot = (Number(sub.practicalHours) || 0) > 0 || sub.subjectType === 'lab';
    return rawHours > 0 ? rawHours : (!hasLabSlot ? (Number(sub.credits) || 0) : 0);
  }
  return Number(sub.lectureHours) || 0;
};

const isNaValue = (val) => {
  const s = String(val || '').trim().toUpperCase();
  return s === 'N/A' || s === 'NA';
};

const isOpenElectiveSubject = (sub) => {
  if (!sub) return false;
  const cat = (sub.subjectCategory || '').toLowerCase();
  const code = (sub.subjectCode || '').toUpperCase();
  const name = (sub.subjectName || '').toLowerCase();
  return cat === 'open elective' || code.includes('UCSO') || name.includes('open elective');
};

const getSem56PairwiseLabMeta = (subjectList, semNum, mode, prog = 'UG') => {
  const sNum = Number(semNum);
  if ((prog || 'UG') === 'PG' || mode !== 'dynamic' || ![5, 6].includes(sNum)) {
    return { isActive: false, labIds: new Set(), getLabOrderForSubject: null };
  }
  const regularLabs = (subjectList || []).filter(s => {
    const isLab = (Number(s.practicalHours) || 0) > 0 || s.subjectType === 'lab';
    if (!isLab || s.isFullClassLab) return false;
    const sName = (s.subjectName || '').toLowerCase();
    const sCode = (s.subjectCode || '').toUpperCase();
    if (sName.includes('minor')) return false;
    if (sNum === 5 && (sName.includes('digital image') || sName.includes('image processing') || sCode.includes('523'))) {
      return false;
    }
    return true;
  });

  let pairLabs = regularLabs;
  if (sNum === 5) {
    const dbms = regularLabs.find(s => {
      const sn = (s.subjectName || '').toLowerCase();
      const sc = (s.subjectCode || '').toUpperCase();
      return sn.includes('dbms') || sn.includes('database') || sc.includes('501') || sc.includes('504');
    });
    const py = regularLabs.find(s => {
      const sn = (s.subjectName || '').toLowerCase();
      const sc = (s.subjectCode || '').toUpperCase();
      return sn.includes('python') || sc.includes('503');
    });
    if (dbms && py) pairLabs = [dbms, py];
  } else if (regularLabs.length > 2) {
    pairLabs = regularLabs.filter(s => !s.elective && (!s.subjectCategory || s.subjectCategory === 'Compulsory Subject')).slice(0, 2);
  }

  if (pairLabs.length !== 2) {
    return { isActive: false, labIds: new Set(), getLabOrderForSubject: null };
  }
  const hasThreeBatches = pairLabs.every(s => Number(s.numberOfBatches) === 3);
  if (!hasThreeBatches) {
    return { isActive: false, labIds: new Set(), getLabOrderForSubject: null };
  }

  const sub0Id = String(pairLabs[0]._id);
  const sub1Id = String(pairLabs[1]._id);
  return {
    isActive: true,
    labIds: new Set([sub0Id, sub1Id]),
    pairLabs,
    getLabOrderForSubject: (subId, divName) => {
      const divMatch = (divName || '').replace(/DIV|div|Section|section/g, '').match(/[A-Za-z]/);
      const p = divMatch ? divMatch[0].toUpperCase() : ((divName || '').toUpperCase().includes('B') ? 'B' : 'A');
      const isSecond = String(subId) === sub1Id;
      const combos = [
        { slotNum: 1, pairLabel: `${p}1 + ${p}2`, batch: isSecond ? `${p}2` : `${p}1` },
        { slotNum: 2, pairLabel: `${p}2 + ${p}3`, batch: isSecond ? `${p}3` : `${p}2` },
        { slotNum: 3, pairLabel: `${p}3 + ${p}1`, batch: isSecond ? `${p}1` : `${p}3` }
      ];
      return combos;
    }
  };
};

const formatSlotLabel = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const endHour = h + 1;
  const to12 = (hr, min) => {
    const period = hr >= 12 ? 'PM' : 'AM';
    const h12 = hr % 12 || 12;
    return min === 0 ? `${h12} ${period}` : `${h12}:${String(min).padStart(2, '0')} ${period}`;
  };
  return `${t} (${to12(h, m)}–${to12(endHour, m)})`;
};

const GenerateTimetable = () => {
  const [cycle, setCycle] = useState('');
  const [genMode, setGenMode] = useState('priority');
  const [allFacultyMappings, setAllFacultyMappings] = useState({});
  const [allFixedTimings, setAllFixedTimings] = useState({});
  const [historicalRankings, setHistoricalRankings] = useState({});
  const [importingExperience, setImportingExperience] = useState(false);
  const [labAsstModal, setLabAsstModal] = useState(null);
  const [labAsstSearch, setLabAsstSearch] = useState('');

  const [loading, setLoading] = useState(false);
  const [config, setConfig] = useState({
    semester: 1,
    branch: 'CSE'
  });
  const [subjects, setSubjects] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [labs, setLabs] = useState([]);
  const [facultyMapping, setFacultyMapping] = useState({});
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(0);
  const [showPreview, setShowPreview] = useState(false);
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
  const allFacultyMappingsRef = useRef(allFacultyMappings);
  const allFixedTimingsRef = useRef(allFixedTimings);
  const divisionsRef = useRef(divisions);
  const historicalRankingsRef = useRef(historicalRankings);
  const fetchRoomsRef = useRef(null);

  const [allDivisions, setAllDivisions] = useState({});
  const [allSubjects, setAllSubjects] = useState({});
  const allDivisionsRef = useRef(allDivisions);
  const allSubjectsRef = useRef(allSubjects);
  const [savedSemesters, setSavedSemesters] = useState({});
  const [bySemesterResults, setBySemesterResults] = useState({});
  const [previewSemester, setPreviewSemester] = useState(1);
  const [program, setProgram] = useState(null); // 'UG' or 'PG'
  const [allEntryModes, setAllEntryModes] = useState({});
  const allEntryModesRef = useRef(allEntryModes);
  const [savingToDb, setSavingToDb] = useState(false);
  const [isSavedToDb, setIsSavedToDb] = useState(false);
  const [showViewModal, setShowViewModal] = useState(false);
  const [savedDbIds, setSavedDbIds] = useState({});
  const [isPreviewEditing, setIsPreviewEditing] = useState(false);
  const [previewEditSnapshot, setPreviewEditSnapshot] = useState(null);
  const [previewKeep1230Map, setPreviewKeep1230Map] = useState({});
  const [previewDragSource, setPreviewDragSource] = useState(null);
  const [previewHoverTarget, setPreviewHoverTarget] = useState(null);
  const [previewHoverValidation, setPreviewHoverValidation] = useState(null);
  const [previewEditError, setPreviewEditError] = useState(null);
  const [previewEditFeedback, setPreviewEditFeedback] = useState(null);
  const [savingPreviewEdit, setSavingPreviewEdit] = useState(false);
  const [savedDbTimetablesForEdit, setSavedDbTimetablesForEdit] = useState([]);

  const getDefaultStartTime = (sem) => {
    const s = parseInt(sem, 10);
    return [1, 2, 5].includes(s) ? '08:00' : '09:00';
  };

  const [startTime, setStartTime] = useState(getDefaultStartTime(config.semester));
  const [allStartTimes, setAllStartTimes] = useState({});
  const allStartTimesRef = useRef(allStartTimes);
  const [semBatchCount, setSemBatchCount] = useState(1);
  const [allSemBatchCounts, setAllSemBatchCounts] = useState({});
  const allSemBatchCountsRef = useRef(allSemBatchCounts);
  const loadedSemesterRef = useRef(null);
  const latestRequestedSemRef = useRef(config.semester);
  const hydratedSemestersRef = useRef({});

  const normalizeSemSubjectsList = (rawSubjects, semNum) => {
    const sNum = Number(semNum);
    return (Array.isArray(rawSubjects) ? rawSubjects : []).map(s => {
      const sName = (s.subjectName || '').toLowerCase();
      const sCode = (s.subjectCode || '').toUpperCase();
      if (sNum === 5 && (sName.includes('digital image') || sName.includes('image processing') || sCode.includes('523'))) {
        return { ...s, practicalHours: 0, numberOfBatches: 0, subjectType: 'elective' };
      }
      return s;
    });
  };

  const normalizeFixedTimingsMap = (rawFixed, allowedSubIds = null) => {
    const clean = {};
    if (!rawFixed || typeof rawFixed !== 'object') return clean;
    Object.entries(rawFixed).forEach(([divName, divTimings]) => {
      if (!divTimings || typeof divTimings !== 'object') return;
      clean[divName] = {};
      Object.entries(divTimings).forEach(([subId, slots]) => {
        if (allowedSubIds && !allowedSubIds.has(String(subId))) return;
        if (!Array.isArray(slots)) return;
        const dense = [];
        let maxIdx = -1;
        for (let i = 0; i < slots.length; i++) {
          if (slots[i] && typeof slots[i] === 'object') {
            maxIdx = i;
          }
        }
        for (let i = 0; i <= maxIdx; i++) {
          const item = slots[i];
          dense.push(item && typeof item === 'object' ? { ...item } : { day: '', time: '' });
        }
        if (dense.length > 0) {
          clean[divName][subId] = dense;
        }
      });
    });
    return clean;
  };

  const filterFacultyMappingBySubjects = (rawMap, allowedSubIds = null) => {
    const clean = {};
    if (!rawMap || typeof rawMap !== 'object') return clean;
    Object.entries(rawMap).forEach(([divName, divMap]) => {
      if (!divMap || typeof divMap !== 'object') return;
      clean[divName] = {};
      Object.entries(divMap).forEach(([subId, entry]) => {
        if (allowedSubIds && !allowedSubIds.has(String(subId))) return;
        if (!entry || typeof entry !== 'object') return;
        clean[divName][subId] = {
          theory: entry.theory || '',
          lab: Array.isArray(entry.lab) ? [...entry.lab] : ['', '']
        };
      });
    });
    return clean;
  };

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
    return Number.isInteger(s) && s >= 1 && s <= 8;
  };

  const getDefaultBatchCount = (sem) => {
    const s = Number(sem);
    if (s === 1) return 2;
    if (s === 3) return 3;
    if (s === 5) return 2;
    if (s === 7) return 3;
    return 1;
  };

  const handleEntryModeChange = (mode) => {
    setEntryMode(mode);
    if (config.semester) {
      setAllEntryModes(prev => ({ ...prev, [config.semester]: mode }));
    }
    if (mode === 'dynamic') {
      setFacultyMapping(prev => {
        const next = { ...prev };
        let changed = false;
        Object.keys(next).forEach(dName => {
          const divMap = { ...(next[dName] || {}) };
          subjects.forEach(sub => {
            if ((sub.practicalHours || 0) > 0 || sub.subjectType === 'lab') {
              const curLab = divMap[sub._id]?.lab || ['', ''];
              const theorySub = findCorrespondingTheorySubject(sub, subjects);
              const asst1 = theorySub ? (divMap[theorySub._id]?.theory || curLab[0]) : curLab[0];
              let asst2 = curLab[1];
              if (!asst2 || asst2 === asst1) {
                const rankInfo = historicalRankings[sub._id];
                if (rankInfo && Array.isArray(rankInfo.rankings)) {
                  const topCandidate = rankInfo.rankings.find(r => r.teacherId !== asst1);
                  if (topCandidate) {
                    asst2 = topCandidate.teacherId;
                    changed = true;
                  }
                }
              }
              divMap[sub._id] = {
                ...(divMap[sub._id] || {}),
                lab: [asst1 || '', asst2 || '']
              };
            }
          });
          next[dName] = divMap;
        });
        return changed ? next : prev;
      });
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

    setDivisions(newDivs);
    setAllocatedClassroomsCount(numDivs);
    setAllDivisions(prev => ({ ...prev, [config.semester]: newDivs }));
    return newDivs;
  };

  const getProgramSemesters = (prog = program) =>
    Array.from({ length: prog === 'PG' ? 4 : 8 }, (_, index) => index + 1);

  const getGroupedSemesters = () => {
    if (!program || !cycle) return [];
    return getProgramSemesters().filter(semester => semester % 2 === (cycle === 'odd' ? 1 : 0));
  };

  const getAllSemestersForCycle = getGroupedSemesters;

  const switchToSemesterState = (semNum, options = {}) => {
    const targetSem = parseInt(semNum, 10);
    const { updatePreview = false, skipAutoAllocate = false } = options;
    const prevSem = loadedSemesterRef.current;

    if (prevSem && prevSem !== targetSem) {
      allFacultyMappingsRef.current = { ...allFacultyMappingsRef.current, [prevSem]: facultyMapping };
      allDivisionsRef.current = { ...allDivisionsRef.current, [prevSem]: divisions };
      allFixedTimingsRef.current = { ...allFixedTimingsRef.current, [prevSem]: fixedTimings };
      allSubjectsRef.current = { ...allSubjectsRef.current, [prevSem]: subjects };
      allEntryModesRef.current = { ...allEntryModesRef.current, [prevSem]: entryMode };
      allStartTimesRef.current = { ...allStartTimesRef.current, [prevSem]: startTime };
      allSemBatchCountsRef.current = { ...allSemBatchCountsRef.current, [prevSem]: semBatchCount };

      setAllFacultyMappings(prev => ({ ...prev, [prevSem]: facultyMapping }));
      setAllDivisions(prev => ({ ...prev, [prevSem]: divisions }));
      setAllFixedTimings(prev => ({ ...prev, [prevSem]: fixedTimings }));
      setAllSubjects(prev => ({ ...prev, [prevSem]: subjects }));
      setAllEntryModes(prev => ({ ...prev, [prevSem]: entryMode }));
      setAllStartTimes(prev => ({ ...prev, [prevSem]: startTime }));
      setAllSemBatchCounts(prev => ({ ...prev, [prevSem]: semBatchCount }));
    }

    // Prevent stale useEffect sync across semester transition until targetSem is hydrated/loaded
    loadedSemesterRef.current = null;
    latestRequestedSemRef.current = targetSem;

    setConfig(prev => ({ ...prev, semester: targetSem }));
    if (updatePreview) {
      setPreviewSemester(targetSem);
    }

    const nextStart = allStartTimesRef.current[targetSem] || getDefaultStartTime(targetSem);
    const nextBatchCount = allSemBatchCountsRef.current[targetSem] || getDefaultBatchCount(targetSem);
    const nextMode = allEntryModesRef.current[targetSem] || 'dynamic';
    const nextMap = allFacultyMappingsRef.current[targetSem] || {};
    const nextFixed = allFixedTimingsRef.current[targetSem] || {};
    const nextSubs = allSubjectsRef.current[targetSem] || [];
    const nextDivs = allDivisionsRef.current[targetSem];

    setStartTime(nextStart);
    setSemBatchCount(nextBatchCount);
    setEntryMode(nextMode);
    setFacultyMapping(nextMap);
    setFixedTimings(nextFixed);

    if (nextDivs) {
      setDivisions(nextDivs);
      const totalStr = nextDivs.reduce((acc, d) => acc + (d.strength || 0), 0);
      setTotalStudentStrength(totalStr);
      setAllocatedClassroomsCount(nextDivs.length);
    } else if (!skipAutoAllocate) {
      const updated = autoAllocateRoomsAllSemesters([targetSem], rooms, null, program);
      if (updated[targetSem]) {
        setDivisions(updated[targetSem]);
      }
    }

    const activeKey = `${program || 'UG'}_${config.branch || 'CSE'}_${targetSem}`;
    if (nextSubs.length > 0 && hydratedSemestersRef.current[activeKey]) {
      setSubjects(nextSubs);
      loadedSemesterRef.current = targetSem;
    } else {
      setSubjects([]);
    }
  };

  const handleProgramChange = async (newProgram) => {
    if (newProgram === program) return;
    setProgram(newProgram);
    setCycle('');
    setGenMode('priority');

    loadedSemesterRef.current = null;
    hydratedSemestersRef.current = {};
    allFacultyMappingsRef.current = {};
    allFixedTimingsRef.current = {};
    allSubjectsRef.current = {};
    allEntryModesRef.current = {};
    allStartTimesRef.current = {};
    allSemBatchCountsRef.current = {};
    allDivisionsRef.current = {};
    setAllFacultyMappings({});
    setAllFixedTimings({});
    setAllSubjects({});
    setAllEntryModes({});
    setAllStartTimes({});
    setAllSemBatchCounts({});
    setAllDivisions({});
    setSubjects([]);
    setFacultyMapping({});
    setFixedTimings({});
    setSavedSemesters({});
    setResult(null);
    setBySemesterResults({});

    const defaultStr = newProgram === 'PG' ? 30 : 120;
    setTotalStudentStrength(defaultStr);
    setDivisions(
      newProgram === 'PG'
        ? [{ name: 'DIV-A', strength: 30 }]
        : [{ name: 'DIV-A', strength: 60 }, { name: 'DIV-B', strength: 60 }]
    );

    await fetchRooms(newProgram, {});
  };

  const handleCycleChange = (newCycle) => {
    if (!program) return;
    setCycle(newCycle);
    setGenMode('priority');
    const prioritySem = newCycle === 'odd' ? 1 : 2;
    const cycleSems = getProgramSemesters(program)
      .filter(semester => semester % 2 === (newCycle === 'odd' ? 1 : 0));

    const nextAllDivs = { ...allDivisionsRef.current };
    let divsInitialized = false;
    cycleSems.forEach(s => {
      if (!Array.isArray(nextAllDivs[s]) || nextAllDivs[s].length === 0) {
        nextAllDivs[s] = program === 'PG'
          ? [{ name: 'DIV-A', strength: 30 }]
          : [{ name: 'DIV-A', strength: 60 }, { name: 'DIV-B', strength: 60 }];
        divsInitialized = true;
      }
    });
    if (divsInitialized) {
      allDivisionsRef.current = nextAllDivs;
      setAllDivisions(nextAllDivs);
    }

    switchToSemesterState(prioritySem, { updatePreview: true, skipAutoAllocate: true });
    autoAllocateRoomsAllSemesters(cycleSems, rooms, nextAllDivs, program);
  };

  const handleModeChange = (newMode) => {
    setGenMode(newMode);
    if (newMode === 'priority') {
      const prioritySem = cycle === 'odd' ? 1 : 2;
      switchToSemesterState(prioritySem, { updatePreview: true });
    } else {
      const groupedDefaultSem = cycle === 'odd' ? 1 : 2;
      switchToSemesterState(groupedDefaultSem, { updatePreview: true });
    }
  };

  const handleSelectSemester = (semNum) => {
    switchToSemesterState(semNum);
  };

  const handleSaveSemesterInputs = async (semNum) => {
    const s = semNum || config.semester;
    const validSubIds = new Set(subjects.map(sub => String(sub._id)));
    const normalizedFixed = normalizeFixedTimingsMap(fixedTimings, validSubIds);
    setAllDivisions(prev => ({ ...prev, [s]: divisions }));
    setAllFacultyMappings(prev => ({ ...prev, [s]: facultyMapping }));
    setAllFixedTimings(prev => ({ ...prev, [s]: normalizedFixed }));
    setAllSubjects(prev => ({ ...prev, [s]: subjects }));
    setAllEntryModes(prev => ({ ...prev, [s]: entryMode }));
    setAllStartTimes(prev => ({ ...prev, [s]: startTime }));
    setAllSemBatchCounts(prev => ({ ...prev, [s]: semBatchCount }));
    hydratedSemestersRef.current[`${program || 'UG'}_${config.branch || 'CSE'}_${s}`] = true;
    setSavedSemesters(prev => ({ ...prev, [s]: true }));

    // Save Dynamic/Static semester inputs to DB without prematurely deducting faculty working hours
    try {
      await api.post('/timetables/inputs', {
        semester: s,
        branch: config.branch || 'CSE',
        program: program || 'UG',
        entryMode,
        startTime,
        semBatchCount,
        divisions,
        facultyMapping,
        fixedTimings: normalizedFixed
      });
      await fetchFaculties();
    } catch (err) {
      console.error('Error saving semester inputs to database:', err);
    }

    alert(`Semester ${s} inputs saved successfully!`);
  };

  const handleEditSemesterInputs = (semNum) => {
    const s = semNum || config.semester;
    setSavedSemesters(prev => ({ ...prev, [s]: false }));
  };

  useEffect(() => {
    if (config.semester && loadedSemesterRef.current === config.semester) {
      setAllFacultyMappings(prev => ({
        ...prev,
        [config.semester]: facultyMapping
      }));
    }
  }, [facultyMapping, config.semester]);

  useEffect(() => {
    if (config.semester && loadedSemesterRef.current === config.semester) {
      setAllFixedTimings(prev => ({
        ...prev,
        [config.semester]: fixedTimings
      }));
    }
  }, [fixedTimings, config.semester]);

  const fetchRooms = async (prog = 'UG', customDivs = null) => {
    try {
      const res = await api.get('/rooms', { params: { program: prog } });
      const roomList = res.data.data || [];
      setRooms(roomList);
      const sems = (prog && cycle)
        ? getProgramSemesters(prog).filter(semester => semester % 2 === (cycle === 'odd' ? 1 : 0))
        : [];
      if (sems.length > 0) {
        autoAllocateRoomsAllSemesters(sems, roomList, customDivs, prog);
      }
      return roomList;
    } catch (err) {
      console.error('Error fetching rooms', err);
      return [];
    }
  };
  fetchRoomsRef.current = fetchRooms;

  const fetchHistoricalRankings = useCallback(async (prog = 'UG') => {
    try {
      const res = await api.get(`/experience/rankings?semester=${config.semester}&program=${prog}`);
      if (res.data?.success && res.data?.data) {
        setHistoricalRankings(res.data.data);
      }
    } catch (err) {
      console.error('Error fetching historical experience rankings:', err);
    }
  }, [config.semester]);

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

  const fetchFaculties = useCallback(async () => {
    try {
      const res = await api.get(`/teachers?semester=${config.semester}`);
      setFaculties(res.data.data);
    } catch (err) {
      console.error('Error fetching faculties', err);
    }
  }, [config.semester]);

  const fetchLabs = useCallback(async () => {
    try {
      const res = await api.get('/labs', { params: { program: program || 'UG' } });
      setLabs(res.data.data || []);
    } catch (err) {
      console.error('Error fetching labs', err);
    }
  }, [program]);

  const fetchSubjects = useCallback(async (prog = 'UG') => {
    const targetSem = parseInt(config.semester, 10);
    const targetBranch = config.branch || 'CSE';
    const targetProg = prog || 'UG';
    latestRequestedSemRef.current = targetSem;
    try {
      const res = await api.get(`/subjects?semester=${targetSem}&branch=${targetBranch}&program=${targetProg}`);
      if (parseInt(latestRequestedSemRef.current, 10) !== targetSem) return;

      const rawSubjects = res.data.data;
      const processedSubjects = normalizeSemSubjectsList(rawSubjects, targetSem);
      const validSubIds = new Set(processedSubjects.map(s => String(s._id)));
      setSubjects(processedSubjects);
      allSubjectsRef.current = { ...allSubjectsRef.current, [targetSem]: processedSubjects };
      setAllSubjects(prev => ({ ...prev, [targetSem]: processedSubjects }));
      
      const peSub = processedSubjects.find(s => (s.subjectCode || '').includes('UCSE') || (s.subjectName || '').toLowerCase().includes('program') || (s.subjectName || '').toLowerCase().includes('elective') || s.subjectType === 'elective');
      if (peSub) setPeCredits(peSub.lectureHours || peSub.credits || 3);

      const oeSub = processedSubjects.find(s => (s.subjectCode || '').includes('UCSO') || (s.subjectName || '').toLowerCase().includes('open'));
      if (oeSub) setOeCredits(oeSub.lectureHours || oeSub.credits || 3);

      // Initialize or restore mapping & saved Dynamic/Static inputs from DB when reopening
      const semCacheKey = `${targetProg}_${targetBranch}_${targetSem}`;
      let savedMap = filterFacultyMappingBySubjects(allFacultyMappingsRef.current[targetSem], validSubIds);
      let savedFixed = normalizeFixedTimingsMap(allFixedTimingsRef.current[targetSem], validSubIds);
      let currentDivisions = allDivisionsRef.current[targetSem] || divisionsRef.current;
      const hasMappedFaculty = savedMap && Object.values(savedMap).some(dMap =>
        Object.values(dMap || {}).some(entry => Boolean(entry?.theory || (entry?.lab || []).some(Boolean)))
      );
      const alreadyHydrated = Boolean(hydratedSemestersRef.current[semCacheKey]);
      if (!alreadyHydrated && !hasMappedFaculty && Object.keys(savedFixed).length === 0) {
        try {
          const inputRes = await api.get('/timetables/inputs', {
            params: {
              semester: targetSem,
              branch: targetBranch,
              program: targetProg
            }
          });
          if (parseInt(latestRequestedSemRef.current, 10) !== targetSem) return;
          const restored = inputRes.data?.data;
          if (restored) {
            if (Array.isArray(restored.divisions) && restored.divisions.length > 0) {
              currentDivisions = restored.divisions;
              setDivisions(restored.divisions);
              allDivisionsRef.current = { ...allDivisionsRef.current, [targetSem]: restored.divisions };
              setAllDivisions(prev => ({ ...prev, [targetSem]: restored.divisions }));
              const totalStr = restored.divisions.reduce((acc, d) => acc + (d.strength || 0), 0);
              setTotalStudentStrength(totalStr);
              setAllocatedClassroomsCount(restored.divisions.length);
            }
            if (restored.facultyMapping && Object.keys(restored.facultyMapping).length > 0) {
              savedMap = filterFacultyMappingBySubjects(restored.facultyMapping, validSubIds);
              allFacultyMappingsRef.current = { ...allFacultyMappingsRef.current, [targetSem]: savedMap };
              setAllFacultyMappings(prev => ({ ...prev, [targetSem]: savedMap }));
            }
            if (restored.fixedTimings && Object.keys(restored.fixedTimings).length > 0) {
              savedFixed = normalizeFixedTimingsMap(restored.fixedTimings, validSubIds);
              setFixedTimings(savedFixed);
              allFixedTimingsRef.current = { ...allFixedTimingsRef.current, [targetSem]: savedFixed };
              setAllFixedTimings(prev => ({ ...prev, [targetSem]: savedFixed }));
              if (oeSub) {
                const firstDivName = currentDivisions[0]?.name || 'DIV-A';
                const restoredOeSlots = savedFixed[firstDivName]?.[oeSub._id];
                if (Array.isArray(restoredOeSlots) && restoredOeSlots.length > 0 && restoredOeSlots.length <= 6) {
                  setOeCredits(restoredOeSlots.length);
                  setElectiveCredits(prev => ({ ...prev, oe: restoredOeSlots.length }));
                }
              }
            }
            if (restored.entryMode) {
              setEntryMode(restored.entryMode);
              allEntryModesRef.current = { ...allEntryModesRef.current, [targetSem]: restored.entryMode };
              setAllEntryModes(prev => ({ ...prev, [targetSem]: restored.entryMode }));
            }
            if (restored.startTime) {
              setStartTime(restored.startTime);
              allStartTimesRef.current = { ...allStartTimesRef.current, [targetSem]: restored.startTime };
              setAllStartTimes(prev => ({ ...prev, [targetSem]: restored.startTime }));
            }
            if (restored.semBatchCount) {
              setSemBatchCount(restored.semBatchCount);
              allSemBatchCountsRef.current = { ...allSemBatchCountsRef.current, [targetSem]: restored.semBatchCount };
              setAllSemBatchCounts(prev => ({ ...prev, [targetSem]: restored.semBatchCount }));
            }
          }
        } catch (restoreErr) {
          console.error('Error restoring saved semester inputs from database:', restoreErr);
        }
      }
      if (parseInt(latestRequestedSemRef.current, 10) !== targetSem) return;

      hydratedSemestersRef.current[semCacheKey] = true;
      const effectiveSemMode = allEntryModesRef.current[targetSem] || 'dynamic';

      if (savedMap && Object.keys(savedMap).length > 0) {
        // Sync Lab Assistant 1 (lab[0]) with Theory Faculty for all divisions
        const syncedMap = { ...savedMap };
        const updatedFixed = { ...(savedFixed || {}) };
        let fixedMigrated = false;
        currentDivisions.forEach(div => {
          if (!syncedMap[div.name]) syncedMap[div.name] = {};
          processedSubjects.forEach(sub => {
            if (effectiveSemMode === 'dynamic' && isMinorProject1Subject(sub, targetSem, targetProg)) {
              const legacyTheoryId = syncedMap[div.name]?.[sub._id]?.theory || '';
              const curFixedSlots = Array.isArray(updatedFixed[div.name]?.[sub._id]) ? updatedFixed[div.name][sub._id] : [];
              const hasFullClassSlot = curFixedSlots.some(s => s && s.batch === 'Full Class' && Array.isArray(s.labAssistants) && (s.labAssistants[0] || s.labAssistants[1]));
              if (!hasFullClassSlot && legacyTheoryId) {
                const rankInfo = historicalRankingsRef.current?.[sub._id];
                let asst2 = syncedMap[div.name]?.[sub._id]?.lab?.[1] || '';
                if (!asst2 && rankInfo && Array.isArray(rankInfo.rankings)) {
                  const topCand = rankInfo.rankings.find(r => r.teacherId !== legacyTheoryId);
                  if (topCand) asst2 = topCand.teacherId;
                }
                updatedFixed[div.name] = {
                  ...(updatedFixed[div.name] || {}),
                  [sub._id]: [{ day: '', time: '', batch: 'Full Class', labAssistants: [legacyTheoryId, asst2 || ''] }]
                };
                syncedMap[div.name][sub._id] = {
                  ...(syncedMap[div.name][sub._id] || {}),
                  lab: [legacyTheoryId, asst2 || '']
                };
                fixedMigrated = true;
              }
            }
            if (sub.practicalHours > 0) {
              const theorySub = findCorrespondingTheorySubject(sub, processedSubjects);
              const assignedTheoryId = theorySub ? (syncedMap[div.name]?.[theorySub._id]?.theory) : null;
              const curLab = syncedMap[div.name]?.[sub._id]?.lab || ['', ''];
              let asst2 = curLab[1] || '';
              if (assignedTheoryId && asst2 === assignedTheoryId) {
                asst2 = '';
              }
              const rankInfo = historicalRankingsRef.current?.[sub._id];
              if (!asst2 && rankInfo && Array.isArray(rankInfo.rankings)) {
                const topCandidate = rankInfo.rankings.find(r => r.teacherId !== assignedTheoryId);
                if (topCandidate) asst2 = topCandidate.teacherId;
              }
              const newLab = [assignedTheoryId || curLab[0] || '', asst2];
              syncedMap[div.name][sub._id] = {
                ...(syncedMap[div.name][sub._id] || {}),
                lab: newLab
              };
            }
          });
        });
        setFacultyMapping(syncedMap);
        allFacultyMappingsRef.current = { ...allFacultyMappingsRef.current, [targetSem]: syncedMap };
        const finalFixed = fixedMigrated ? updatedFixed : savedFixed;
        setFixedTimings(finalFixed);
        allFixedTimingsRef.current = { ...allFixedTimingsRef.current, [targetSem]: finalFixed };
        if (fixedMigrated) {
          setAllFixedTimings(prev => ({ ...prev, [targetSem]: finalFixed }));
        }
      } else {
        setFixedTimings(savedFixed);
        allFixedTimingsRef.current = { ...allFixedTimingsRef.current, [targetSem]: savedFixed };
        const initialMap = {};
        currentDivisions.forEach(div => {
          initialMap[div.name] = {};
          processedSubjects.forEach(sub => {
            initialMap[div.name][sub._id] = {
              theory: '',
              lab: ['', '']
            };
          });
        });
        setFacultyMapping(initialMap);
        allFacultyMappingsRef.current = { ...allFacultyMappingsRef.current, [targetSem]: initialMap };
      }
      loadedSemesterRef.current = targetSem;
      setResult(null);
    } catch (err) {
      console.error('Error fetching subjects', err);
    }
  }, [config.branch, config.semester]);

  useEffect(() => {
    allFacultyMappingsRef.current = allFacultyMappings;
  }, [allFacultyMappings]);

  useEffect(() => {
    allFixedTimingsRef.current = allFixedTimings;
  }, [allFixedTimings]);

  useEffect(() => {
    allDivisionsRef.current = allDivisions;
  }, [allDivisions]);

  useEffect(() => {
    allSubjectsRef.current = allSubjects;
  }, [allSubjects]);

  useEffect(() => {
    allEntryModesRef.current = allEntryModes;
  }, [allEntryModes]);

  useEffect(() => {
    allStartTimesRef.current = allStartTimes;
  }, [allStartTimes]);

  useEffect(() => {
    allSemBatchCountsRef.current = allSemBatchCounts;
  }, [allSemBatchCounts]);

  useEffect(() => {
    divisionsRef.current = divisions;
  }, [divisions]);

  useEffect(() => {
    historicalRankingsRef.current = historicalRankings;
  }, [historicalRankings]);

  useEffect(() => {
    if (fetchRoomsRef.current) {
      fetchRoomsRef.current('UG');
    }
  }, []);

  useEffect(() => {
    if (program && cycle && config.semester && config.branch) {
      fetchSubjects(program);
      fetchFaculties();
      fetchLabs();
      fetchHistoricalRankings(program);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.semester, config.branch, program, cycle]);

  const getGeneratedWorkloadsFromSchedules = (rawSchedules) => {
    const workloads = {};
    if (!rawSchedules || typeof rawSchedules !== 'object') return workloads;
    const seenSlots = new Set();

    const toMins = (t) => {
      if (!t || !String(t).includes(':')) return 0;
      const [h, m] = String(t).split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };

    Object.values(rawSchedules).forEach(entries => {
      if (!Array.isArray(entries)) return;
      entries.forEach(entry => {
        const duration = entry.endTime && entry.startTime
          ? Math.max(1, (toMins(entry.endTime) - toMins(entry.startTime)) / 60)
          : (entry.type === 'lab' || entry.batch ? 2 : 1);

        const facList = (Array.isArray(entry.faculty) && entry.faculty.length > 0)
          ? entry.faculty
          : [entry.labFaculty, ...(Array.isArray(entry.labAssistants) ? entry.labAssistants : [])];

        facList.forEach(f => {
          const fid = f && (typeof f === 'object' ? (f._id || f.id) : f);
          if (!fid) return;
          const fStr = String(fid);
          const dedupKey = `${fStr}_${entry.day}_${entry.startTime}_${duration}`;
          if (seenSlots.has(dedupKey)) return;
          seenSlots.add(dedupKey);
          workloads[fStr] = (workloads[fStr] || 0) + duration;
        });
      });
    });

    return workloads;
  };

  // Compute faculty's actual used working hours ONLY from generated in-memory or saved DB timetables
  const getEffectiveUsedHoursForTeacher = (teacher, currentSem, excludeCurrentSem = false) => {
    if (!teacher) return 0;
    const curSemNum = parseInt(currentSem, 10);
    const isCurrentOdd = !isNaN(curSemNum) ? (curSemNum % 2 !== 0) : true;
    const tId = String(teacher._id);

    const semMap = teacher.semesterWorkloads
      ? (teacher.semesterWorkloads instanceof Map
          ? Object.fromEntries(teacher.semesterWorkloads)
          : teacher.semesterWorkloads)
      : {};

    const semNums = new Set([
      ...Object.keys(semMap).map(k => parseInt(k, 10)),
      ...Object.keys(bySemesterResults || {}).map(k => parseInt(k, 10))
    ]);

    let usedHours = 0;
    semNums.forEach(semNum => {
      if (isNaN(semNum)) return;
      if ((semNum % 2 !== 0) !== isCurrentOdd) return;
      if (excludeCurrentSem && semNum === curSemNum) return;

      const genData = bySemesterResults?.[semNum];
      if (genData && genData.rawSchedules && Object.keys(genData.rawSchedules).length > 0) {
        const genMap = getGeneratedWorkloadsFromSchedules(genData.rawSchedules);
        usedHours += (genMap[tId] || 0);
      } else {
        usedHours += (Number(semMap[String(semNum)]) || 0);
      }
    });

    return usedHours;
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
      const sub = subjects.find(s => s._id === subjectId);
      const requiredHours = sub ? ((sub.lectureHours || 0) + (sub.tutorialHours || 0)) : 0;
      const teacher = faculties.find(f => f._id === teacherId);
      const baseUsed = getEffectiveUsedHoursForTeacher(teacher, config.semester, true);
      const maxAllowed = getFacultyMaxWorkload(teacherId);

      if ((baseUsed + requiredHours) > maxAllowed) {
        const remaining = maxAllowed - baseUsed;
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
        if (entryMode === 'dynamic' && !newLab[1]) {
          const rankInfo = historicalRankings[labSub._id];
          if (rankInfo && Array.isArray(rankInfo.rankings)) {
            const topCandidate = rankInfo.rankings.find(r => r.teacherId !== teacherId);
            if (topCandidate) {
              newLab[1] = topCandidate.teacherId;
            }
          }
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

  // eslint-disable-next-line no-unused-vars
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

      const requiredHours = labSub ? (labSub.practicalHours || 0) : 0;
      const teacher = faculties.find(f => f._id === teacherId);
      const baseUsed = getEffectiveUsedHoursForTeacher(teacher, config.semester, true);
      const maxAllowed = getFacultyMaxWorkload(teacherId);

      if ((baseUsed + requiredHours) > maxAllowed) {
        const remaining = maxAllowed - baseUsed;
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

  const hasTheory = (sub) => (sub.lectureHours || 0) > 0 || (sub.tutorialHours || 0) > 0;
  const hasLab = (sub) => (sub.practicalHours || 0) > 0 || sub.subjectType === 'lab';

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

  const handleSubjectBatchCountChange = async (subjectId, newCount) => {
    const targetSub = subjects.find(s => s._id === subjectId);
    // Optimistically update local subjects & allSubjects state
    setSubjects(prev => prev.map(s => s._id === subjectId ? { ...s, numberOfBatches: newCount } : s));
    if (config.semester) {
      const updatedList = (allSubjectsRef.current[config.semester] || subjects).map(s =>
        s._id === subjectId ? { ...s, numberOfBatches: newCount } : s
      );
      allSubjectsRef.current = { ...allSubjectsRef.current, [config.semester]: updatedList };
      setAllSubjects(prev => ({ ...prev, [config.semester]: updatedList }));
    }
    // Persist to DB with all required schema fields
    if (!targetSub) return;
    try {
      await api.put(`/subjects/${subjectId}`, {
        subjectCode: targetSub.subjectCode,
        subjectName: targetSub.subjectName,
        semester: Number(targetSub.semester),
        department: targetSub.department || 'CSE',
        branch: targetSub.branch || config.branch || 'CSE',
        subjectType: targetSub.subjectType || 'lab',
        credits: Number(targetSub.credits) || 0,
        lectureHours: Number(targetSub.lectureHours) || 0,
        tutorialHours: Number(targetSub.tutorialHours) || 0,
        practicalHours: Number(targetSub.practicalHours) || 0,
        numberOfBatches: Math.max(1, Number(newCount) || 1),
        subjectCategory: targetSub.subjectCategory || 'Compulsory Subject',
        elective: Boolean(targetSub.elective),
        isFullClassLab: Boolean(targetSub.isFullClassLab),
        program: targetSub.program || program || 'UG'
      });
    } catch (err) {
      console.error('Failed to save batch count', err);
    }
  };

  const handleFixedTimingChange = (divName, subjectId, index, field, value, batchName) => {
    setFixedTimings(prev => {
      const updated = { ...prev };
      updated[divName] = { ...(updated[divName] || {}) };
      const current = getFixedTimingSlots(updated, divName, subjectId);
      const newArr = [...current];
      for (let idx = 0; idx <= index; idx++) {
        if (!newArr[idx] || typeof newArr[idx] !== 'object') {
          newArr[idx] = { day: '', time: '' };
        }
      }
      const nextEntry = {
        ...newArr[index],
        ...(batchName ? { batch: batchName } : {}),
        [field]: value
      };
      if (entryMode === 'dynamic' && (field === 'day' || field === 'time')) {
        if (isNaValue(value)) {
          nextEntry.day = 'N/A';
          nextEntry.time = 'N/A';
        } else if (field === 'day' && isNaValue(newArr[index]?.time)) {
          nextEntry.time = '';
        } else if (field === 'time' && isNaValue(newArr[index]?.day)) {
          nextEntry.day = '';
        }
      }
      newArr[index] = nextEntry;
      updated[divName][subjectId] = newArr;
      return updated;
    });
  };

  const handleLabAssistantCountChange = (divName, subjectId, index, newCount, batchName) => {
    const count = Math.max(1, Math.min(5, parseInt(newCount, 10) || 2));
    setFixedTimings(prev => {
      const updated = { ...prev };
      updated[divName] = { ...(updated[divName] || {}) };
      const current = getFixedTimingSlots(updated, divName, subjectId);
      const newArr = [...current];
      for (let idx = 0; idx <= index; idx++) {
        if (!newArr[idx] || typeof newArr[idx] !== 'object') {
          newArr[idx] = { day: '', time: '' };
        }
      }
      const existingAssistants = Array.isArray(newArr[index].labAssistants) ? newArr[index].labAssistants : [];
      const resizedAssistants = Array.from({ length: count }, (_, i) => existingAssistants[i] || '');
      newArr[index] = {
        ...newArr[index],
        ...(batchName ? { batch: batchName } : {}),
        labAssistantCount: count,
        labAssistants: resizedAssistants,
      };
      updated[divName][subjectId] = newArr;
      return updated;
    });
  };

  const checkManualSlotClash = (divName, subId, slotIndex) => {
    const currentSlot = fixedTimings[divName]?.[subId]?.[slotIndex];
    if (!currentSlot?.day || !currentSlot?.time || currentSlot.day === 'N/A' || currentSlot.time === 'N/A') return null;

    const semNum = parseInt(config.semester, 10);
    const currentSub = subjects.find(s => s._id?.toString() === subId?.toString());
    if (![1, 2, 3, 4].includes(semNum) || !isMathematicsChemistryOrPhysics(currentSub, semNum)) return null;

    const currentHourTimes = getOccupiedHourTimesForSlot(currentSlot);
    const curIsBatch = Boolean(currentSlot.batch && currentSlot.batch !== 'Full Class');

    // 1. Division Clash: Check against other theory credits or 2-hour labs in the same division
    for (const [sId, slots] of Object.entries(fixedTimings[divName] || {})) {
      if (!Array.isArray(slots)) continue;
      const otherSub = subjects.find(s => s._id?.toString() === sId?.toString());
      if (!isMathematicsChemistryOrPhysics(otherSub, semNum)) continue;
      for (let idx = 0; idx < slots.length; idx++) {
        if (sId === subId && idx === slotIndex) continue;
        const other = slots[idx];
        if (!other || other.day !== currentSlot.day || !other.time || other.day === 'N/A' || other.time === 'N/A') continue;

        const otherIsBatch = Boolean(other.batch && other.batch !== 'Full Class');
        // Separate subjects running simultaneous different batches (not Full Class) can overlap at division level
        if (sId !== subId && curIsBatch && otherIsBatch && currentSlot.batch !== other.batch) continue;

        const otherHourTimes = getOccupiedHourTimesForSlot(other);
        if (currentHourTimes.some(ht => otherHourTimes.includes(ht))) {
          const otherName = otherSub?.subjectCode || otherSub?.subjectName || 'Credit';
          const slotTag = other.batch ? `Lab (${other.batch})` : `Credit ${idx + 1}`;
          return `Clash with ${otherName} (${slotTag}) in ${divName}`;
        }
      }
    }

    // 2. Faculty Clash: Check if assigned faculty/assistants have an overlapping class/lab in another division
    const curFacIds = new Set(
      [facultyMapping[divName]?.[subId]?.theory, ...(currentSlot.labAssistants || [])].filter(Boolean)
    );
    if (curFacIds.size > 0) {
      for (const [dName, divMap] of Object.entries(facultyMapping || {})) {
        if (dName === divName) continue;
        for (const [otherSubId, facEntry] of Object.entries(divMap || {})) {
          const otherSub = subjects.find(s => s._id?.toString() === otherSubId?.toString());
          if (!isMathematicsChemistryOrPhysics(otherSub, semNum)) continue;
          const otherSlots = fixedTimings[dName]?.[otherSubId] || [];
          for (const os of otherSlots) {
            if (!os || os.day !== currentSlot.day || !os.time || os.day === 'N/A' || os.time === 'N/A') continue;
            const osFacIds = [facEntry?.theory, ...(os.labAssistants || [])].filter(Boolean);
            const matchedFid = osFacIds.find(fid => curFacIds.has(fid));
            if (!matchedFid) continue;
            const osHourTimes = getOccupiedHourTimesForSlot(os);
            if (currentHourTimes.some(ht => osHourTimes.includes(ht))) {
              const facObj = faculties.find(f => f._id === matchedFid);
              return `Faculty ${facObj?.name || 'Faculty'} busy in ${dName}`;
            }
          }
        }
      }
    }

    return null;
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
    setFixedTimings(prev => {
      const updated = { ...prev };
      divisions.forEach(div => {
        if (!updated[div.name]) return;
        const nextDiv = { ...updated[div.name] };
        groupSubs.forEach(sub => {
          const cur = getFixedTimingSlots(updated, div.name, sub._id);
          if (cur.length > validCredits) {
            nextDiv[sub._id] = cur.slice(0, validCredits);
          }
        });
        updated[div.name] = nextDiv;
      });
      return updated;
    });
  };

  const handleElectiveGroupTimingChange = (groupSubs, index, field, value) => {
    setFixedTimings(prev => {
      const updated = { ...prev };
      divisions.forEach(div => {
        updated[div.name] = { ...(updated[div.name] || {}) };
        groupSubs.forEach(sub => {
          const current = getFixedTimingSlots(updated, div.name, sub._id);
          const newArr = [...current];
          for (let idx = 0; idx <= index; idx++) {
            if (!newArr[idx] || typeof newArr[idx] !== 'object') {
              newArr[idx] = { day: '', time: '' };
            }
          }
          const nextEntry = { ...newArr[index], [field]: value };
          if (entryMode === 'dynamic' && (field === 'day' || field === 'time')) {
            if (isNaValue(value)) {
              nextEntry.day = 'N/A';
              nextEntry.time = 'N/A';
            } else if (field === 'day' && isNaValue(newArr[index]?.time)) {
              nextEntry.time = '';
            } else if (field === 'time' && isNaValue(newArr[index]?.day)) {
              nextEntry.day = '';
            }
          }
          newArr[index] = nextEntry;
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
        updated[divName] = { ...(updated[divName] || {}) };
        const current = getFixedTimingSlots(updated, divName, selectedFixSub);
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
    if (!cycle) {
      alert('Please select an academic cycle (Odd Semester or Even Semester) before generating.');
      return;
    }

    const activeProg = program || 'UG';
    const activeBranch = config.branch || 'CSE';
    const targetSems = genMode === 'grouped'
      ? getGroupedSemesters()
      : [cycle === 'odd' ? 1 : 2];

    setLoading(true);
    setProgress(10);
    setResult(null);
    setIsSavedToDb(false);
    setSavedDbIds({});
    setIsPreviewEditing(false);
    setPreviewEditSnapshot(null);
    setPreviewKeep1230Map({});
    setPreviewDragSource(null);
    setPreviewHoverTarget(null);
    setPreviewHoverValidation(null);
    setPreviewEditError(null);
    setPreviewEditFeedback(null);

    const interval = setInterval(() => {
      setProgress(prev => (prev < 90 ? prev + 10 : prev));
    }, 500);

    try {
      setProgress(15);

      // 1. Ensure rooms list is available
      let roomList = rooms;
      if (!Array.isArray(roomList) || roomList.length === 0) {
        roomList = await fetchRooms(activeProg);
      }

      // 2. Fetch all saved SemesterInput records for this branch & program in a single request
      const savedDocsBySem = {};
      try {
        const inputsRes = await api.get('/timetables/inputs', {
          params: { branch: activeBranch, program: activeProg }
        });
        (inputsRes.data?.data || []).forEach(doc => {
          if (doc && doc.semester !== undefined) {
            savedDocsBySem[Number(doc.semester)] = doc;
          }
        });
      } catch (inputFetchErr) {
        console.error('Error loading saved semester inputs prior to generation:', inputFetchErr);
      }

      // 3. Resolve subjects & inputs strictly per semester without falling back across semesters
      const currentSemNum = parseInt(config.semester, 10);
      const isLiveSemSynced = loadedSemesterRef.current === currentSemNum;

      const resolvedSubjects = {};
      const resolvedDivsRaw = {};
      const resolvedMappings = {};
      const resolvedFixed = {};
      const resolvedModes = {};
      const resolvedStartTimes = {};
      const resolvedBatchCounts = {};
      const resolvedHydratedKeys = {};

      for (const semNum of targetSems) {
        let semSubs = [];
        if (isLiveSemSynced && semNum === currentSemNum && Array.isArray(subjects) && subjects.length > 0) {
          semSubs = subjects;
        } else if (Array.isArray(allSubjectsRef.current[semNum]) && allSubjectsRef.current[semNum].length > 0) {
          semSubs = allSubjectsRef.current[semNum];
        } else {
          const subRes = await api.get(`/subjects?semester=${semNum}&branch=${activeBranch}&program=${activeProg}`);
          semSubs = normalizeSemSubjectsList(subRes.data?.data || [], semNum);
        }

        if (!semSubs || semSubs.length === 0) {
          alert(`No subjects found in database for ${activeProg} Semester ${semNum} (${activeBranch}). Please add subjects before generating.`);
          return;
        }

        resolvedSubjects[semNum] = semSubs;
        const validSubIds = new Set(semSubs.map(s => String(s._id)));

        const semCacheKey = `${activeProg}_${activeBranch}_${semNum}`;
        const hasLiveEdits = isLiveSemSynced && semNum === currentSemNum;
        const useInMem = hasLiveEdits || Boolean(hydratedSemestersRef.current[semCacheKey]);
        const savedDoc = savedDocsBySem[Number(semNum)] || null;

        const rawDivs = hasLiveEdits
          ? divisions
          : (useInMem
              ? allDivisionsRef.current[semNum]
              : (Array.isArray(savedDoc?.divisions) && savedDoc.divisions.length > 0
                  ? savedDoc.divisions
                  : allDivisionsRef.current[semNum]));

        resolvedDivsRaw[semNum] = (Array.isArray(rawDivs) && rawDivs.length > 0)
          ? rawDivs
          : (activeProg === 'PG'
              ? [{ name: 'DIV-A', strength: 30 }]
              : [{ name: 'DIV-A', strength: 60 }, { name: 'DIV-B', strength: 60 }]);

        const rawMap = hasLiveEdits
          ? facultyMapping
          : (useInMem ? (allFacultyMappingsRef.current[semNum] || {}) : (savedDoc?.facultyMapping || {}));
        resolvedMappings[semNum] = filterFacultyMappingBySubjects(rawMap, validSubIds);

        const rawFixed = hasLiveEdits
          ? fixedTimings
          : (useInMem ? (allFixedTimingsRef.current[semNum] || {}) : (savedDoc?.fixedTimings || {}));
        resolvedFixed[semNum] = normalizeFixedTimingsMap(rawFixed, validSubIds);

        const rawMode = hasLiveEdits
          ? entryMode
          : (useInMem ? (allEntryModesRef.current[semNum] || 'dynamic') : (savedDoc?.entryMode || 'dynamic'));
        resolvedModes[semNum] = isEntryModeSupported(semNum, activeProg) ? rawMode : 'dynamic';

        const rawStart = hasLiveEdits
          ? startTime
          : (useInMem
              ? (allStartTimesRef.current[semNum] || savedDoc?.startTime || getDefaultStartTime(semNum))
              : (savedDoc?.startTime || getDefaultStartTime(semNum)));
        resolvedStartTimes[semNum] = rawStart;

        const rawBatch = hasLiveEdits
          ? semBatchCount
          : (useInMem
              ? (allSemBatchCountsRef.current[semNum] || savedDoc?.semBatchCount || getDefaultBatchCount(semNum))
              : (savedDoc?.semBatchCount || getDefaultBatchCount(semNum)));
        resolvedBatchCounts[semNum] = rawBatch;
        resolvedHydratedKeys[semCacheKey] = true;
      }

      // 4. Static entry lab timing validation strictly for static semesters
      for (const sem of targetSems) {
        if (resolvedModes[sem] !== 'static') continue;
        const semSubs = resolvedSubjects[sem] || [];
        const semDivs = resolvedDivsRaw[sem] || [];
        const semFixed = resolvedFixed[sem] || {};
        const missingLabAssignments = [];
        semDivs.forEach(div => {
          semSubs
            .filter(sub => (sub.practicalHours || 0) > 0 || sub.subjectType === 'lab')
            .forEach(sub => {
              getLabBatchNames(sub, div.name, sem, activeProg).forEach(batchName => {
                const timings = getFixedTimingSlots(semFixed, div.name, sub._id).filter(slot =>
                  slot && (slot.batch || slot.sourceBatch) === batchName
                );
                const timing = timings[0];
                const hasTiming = timings.length === 1 && timing?.day && timing.day !== 'N/A' &&
                  timing.time && timing.time !== 'N/A';
                if (!hasTiming) {
                  missingLabAssignments.push(`${div.name} · ${sub.subjectCode || sub.subjectName} · ${batchName}`);
                }
              });
            });
        });
        if (missingLabAssignments.length > 0) {
          alert(`Static lab timings are required for every subject and batch in Semester ${sem}:\n${missingLabAssignments.join('\n')}`);
          return;
        }
      }

      // 5. Auto-allocate conflict-free classrooms across the target semesters using their resolved divisions
      const allocatedBySem = autoAllocateRoomsAllSemesters(targetSems, roomList, resolvedDivsRaw, activeProg);
      const missingRooms = [];
      targetSems.forEach(s => {
        const sDivs = allocatedBySem[s] || resolvedDivsRaw[s] || [];
        sDivs.forEach(d => {
          if (!d.assignedRoom) {
            missingRooms.push(`Sem ${s} ${d.name} (Strength: ${d.strength || (activeProg === 'PG' ? 30 : 60)})`);
          }
        });
      });

      if (missingRooms.length > 0) {
        alert(`⚠️ Room Allocation Warning:\n\nCannot generate ${genMode === 'grouped' ? 'timetables' : 'timetable'} because no suitable unassigned ${activeProg} classrooms are available in Infrastructure for:\n${missingRooms.map(m => `• ${m}`).join('\n')}\n\nPlease add or configure classrooms with sufficient capacity in the Infrastructure page (/infrastructure).`);
        return;
      }

      // Keep all* caches/state synced for preview & DB save without cross-polluting active editor
      Object.assign(hydratedSemestersRef.current, resolvedHydratedKeys);
      allSubjectsRef.current = { ...allSubjectsRef.current, ...resolvedSubjects };
      allFacultyMappingsRef.current = { ...allFacultyMappingsRef.current, ...resolvedMappings };
      allFixedTimingsRef.current = { ...allFixedTimingsRef.current, ...resolvedFixed };
      allEntryModesRef.current = { ...allEntryModesRef.current, ...resolvedModes };
      allStartTimesRef.current = { ...allStartTimesRef.current, ...resolvedStartTimes };
      allSemBatchCountsRef.current = { ...allSemBatchCountsRef.current, ...resolvedBatchCounts };
      setAllSubjects(prev => ({ ...prev, ...resolvedSubjects }));
      setAllFacultyMappings(prev => ({ ...prev, ...resolvedMappings }));
      setAllFixedTimings(prev => ({ ...prev, ...resolvedFixed }));
      setAllEntryModes(prev => ({ ...prev, ...resolvedModes }));
      setAllStartTimes(prev => ({ ...prev, ...resolvedStartTimes }));
      setAllSemBatchCounts(prev => ({ ...prev, ...resolvedBatchCounts }));

      setProgress(25);

      const facultyMaxWorkloads = {};
      faculties.forEach(f => facultyMaxWorkloads[f._id] = getFacultyMaxWorkload(f._id));

      const cleanFixedForSem = (rawFixed, sem, semSubs, activeMode) => {
        if (!rawFixed || typeof rawFixed !== 'object') return {};
        const sNum = parseInt(sem, 10);
        const currentSubs = semSubs || [];
        const validIds = new Set(currentSubs.map(sub => String(sub._id)));

        if (activeMode !== 'static') {
          // In Dynamic Entry:
          // - UG Sem 1-4 Mathematics, Chemistry, and Physics: preserve both manual Theory and manual 2-hour Lab timings (including N/A)
          // - Open Elective subjects: preserve configured exact Day/Time slots (including N/A)
          // - All other subjects: clear day/time for automatic scheduling
          const dynamicCleaned = {};
          Object.entries(rawFixed).forEach(([divName, divTimings]) => {
            if (!divTimings || typeof divTimings !== 'object') return;
            dynamicCleaned[divName] = {};
            Object.entries(divTimings).forEach(([subId, slots]) => {
              if (!validIds.has(String(subId)) || !Array.isArray(slots)) return;
              const subObj = currentSubs.find(s => s._id?.toString() === subId?.toString());
              const isManualSub = isOpenElectiveSubject(subObj) || (activeProg !== 'PG' && [1, 2, 3, 4].includes(sNum) && isMathematicsChemistryOrPhysics(subObj, sNum));
              dynamicCleaned[divName][subId] = slots
                .filter(s => s && typeof s === 'object')
                .map(s => {
                  const slotIsNa = isNaValue(s?.day) || isNaValue(s?.time);
                  if (slotIsNa && isManualSub) {
                    return { ...s, day: 'N/A', time: 'N/A' };
                  }
                  const hasValidTiming = s?.day && s?.time && !isNaValue(s.day) && !isNaValue(s.time);
                  if (hasValidTiming && isManualSub) {
                    return { ...s };
                  }
                  return {
                    ...s,
                    day: '',
                    time: ''
                  };
                });
            });
          });
          return dynamicCleaned;
        }
        if (activeProg !== 'PG' && [5, 6, 7].includes(sNum)) {
          const { peGroups } = getElectiveConfig(currentSubs);
          const peSubIds = new Set(peGroups.flatMap(g => g.subjects.map(s => s._id)));
          const labSubIds = new Set(currentSubs
            .filter(sub => sub.subjectType === 'lab' || (sub.practicalHours || 0) > 0)
            .map(sub => sub._id));
          const cleaned = {};
          Object.entries(rawFixed).forEach(([divName, divTimings]) => {
            if (!divTimings || typeof divTimings !== 'object') return;
            cleaned[divName] = {};
            Object.entries(divTimings).forEach(([subId, slots]) => {
              if (!validIds.has(String(subId)) || !Array.isArray(slots)) return;
              if (!peSubIds.has(subId) || labSubIds.has(subId)) {
                cleaned[divName][subId] = slots.filter(s => s && typeof s === 'object');
              }
            });
          });
          return cleaned;
        }
        return normalizeFixedTimingsMap(rawFixed, validIds);
      };

      // 6. Validate manual Theory & 2-hr Lab slots (UG Sem 1-4 Maths/Chem/Phys + Open Elective) across target semesters
      const manualClashes = [];
      const facSlotTracker = {};
      if (activeProg !== 'PG') {
        for (const semNum of targetSems) {
          if (resolvedModes[semNum] !== 'dynamic') continue;
          const semSubs = resolvedSubjects[semNum] || [];
          const semDivs = allocatedBySem[semNum] || resolvedDivsRaw[semNum] || [];
          const semFixed = resolvedFixed[semNum] || {};
          const semMap = resolvedMappings[semNum] || {};
          const semStart = resolvedStartTimes[semNum] || getDefaultStartTime(semNum);
          const allowedTheoryForSem = semStart === '08:00'
            ? new Set(['08:00', '09:00', '10:30', '11:30', '14:30', '15:30'])
            : new Set(['09:00', '10:30', '11:30', '12:30', '14:30', '15:30']);
          const allowedSatForSem = semStart === '08:00'
            ? new Set(['08:00', '09:00', '10:30', '11:30'])
            : new Set(['09:00', '10:30', '11:30', '12:30']);
          const divSlotTracker = {};
          const oeGroupSlotTracker = {};

          semDivs.forEach(div => {
            semSubs.forEach(sub => {
              const isMcPhys = [1, 2, 3, 4].includes(semNum) && isMathematicsChemistryOrPhysics(sub, semNum);
              const isOE = isOpenElectiveSubject(sub);
              if (!isMcPhys && !isOE) return;
              const slots = getFixedTimingSlots(semFixed, div.name, sub._id);
              const theoryFacId = semMap[div.name]?.[sub._id]?.theory;

              slots.forEach((slot, sIdx) => {
                if (!slot?.day || !slot?.time || isNaValue(slot.day) || isNaValue(slot.time)) return;

                const hourTimes = getOccupiedHourTimesForSlot(slot);
                const slotLabel = slot.batch ? `Lab (${slot.batch})` : (isOE ? `Open Elective Slot ${sIdx + 1}` : `Credit ${sIdx + 1}`);
                const subNameDisplay = sub.subjectCode || sub.subjectName;
                const slotFacIds = Array.from(new Set(
                  [theoryFacId, ...(slot.batch ? (slot.labAssistants || []) : [])].filter(Boolean)
                ));

                hourTimes.forEach(hourTime => {
                  const allowedSet = slot.day === 'Saturday' ? allowedSatForSem : allowedTheoryForSem;
                  if (!allowedSet.has(hourTime)) {
                    manualClashes.push(`Sem ${semNum} Timing Error in ${div.name}: ${subNameDisplay} (${slotLabel}) on ${slot.day} at ${hourTime} is outside college timings (start ${semStart}).`);
                  }
                  const slotKey = `${slot.day}_${hourTime}`;
                  const divKey = `${div.name}_${slotKey}`;
                  const existingDivEntries = divSlotTracker[divKey] || [];
                  const curIsBatch = Boolean(slot.batch && slot.batch !== 'Full Class');

                  if (isOE) {
                    const oeKey = `${div.name}_${sIdx}_${slotKey}`;
                    const oeTimeKey = `${div.name}_${slotKey}`;
                    if (oeGroupSlotTracker[oeTimeKey] && oeGroupSlotTracker[oeTimeKey].sIdx !== sIdx && oeGroupSlotTracker[oeTimeKey].subId === sub._id.toString()) {
                      manualClashes.push(`Sem ${semNum} Duplicate Open Elective Slot in ${div.name}: ${subNameDisplay} has multiple credits assigned to ${slot.day} at ${hourTime}.`);
                    }
                    oeGroupSlotTracker[oeTimeKey] = { sIdx, subId: sub._id.toString(), key: oeKey };
                  }

                  existingDivEntries.forEach(prev => {
                    const bothParallelOE = isOE && prev.isOE && prev.sIdx === sIdx && prev.subId !== sub._id.toString();
                    const bothDifferentBatches =
                      prev.subId !== sub._id.toString() && curIsBatch && prev.isBatch && slot.batch !== prev.batch;
                    if (!bothDifferentBatches && !bothParallelOE) {
                      manualClashes.push(`Sem ${semNum} Division Conflict in ${div.name}: ${subNameDisplay} (${slotLabel}) overlaps with ${prev.label} on ${slot.day} at ${hourTime}.`);
                    }
                  });
                  divSlotTracker[divKey] = [
                    ...existingDivEntries,
                    { subId: sub._id.toString(), batch: slot.batch || '', isBatch: curIsBatch, isOE, sIdx, label: `${subNameDisplay} ${slotLabel}` }
                  ];

                  slotFacIds.forEach(fid => {
                    const facKey = `${fid}_${slotKey}`;
                    const facObj = faculties.find(f => f._id === fid);
                    const holderLabel = `Sem ${semNum} ${div.name}`;
                    const prevHolder = facSlotTracker[facKey];
                    const sameCombinedOE = prevHolder && isOE && prevHolder.isOE && prevHolder.semNum === semNum && prevHolder.subId === sub._id.toString();
                    if (prevHolder && prevHolder.holder !== holderLabel && !sameCombinedOE) {
                      manualClashes.push(`Faculty Conflict: ${facObj?.name || 'Faculty'} is assigned on ${slot.day} at ${hourTime} in both ${prevHolder.holder} and ${holderLabel}.`);
                    } else if (!prevHolder) {
                      facSlotTracker[facKey] = { holder: holderLabel, semNum, subId: sub._id.toString(), isOE };
                    }
                  });
                });
              });
            });
          });
        }

        if (manualClashes.length > 0) {
          alert("Cannot generate timetable. Please resolve manual slot conflicts:\n\n• " + manualClashes.join("\n• "));
          return;
        }
      }

      if (genMode === 'priority') {
        const prioritySem = targetSems[0];
        const semDivs = allocatedBySem[prioritySem] || resolvedDivsRaw[prioritySem] || [];
        const semMapping = resolvedMappings[prioritySem] || {};
        const priorityMode = resolvedModes[prioritySem] || 'dynamic';
        const semFixed = cleanFixedForSem(resolvedFixed[prioritySem], prioritySem, resolvedSubjects[prioritySem], priorityMode);
        const semStartTime = resolvedStartTimes[prioritySem] || getDefaultStartTime(prioritySem);

        const res = await api.post('/timetables/generate-ml', {
          branch: activeBranch,
          semester: prioritySem,
          facultyMapping: semMapping,
          divisions: semDivs,
          facultyMaxWorkloads,
          fixedTimings: semFixed,
          entryMode: priorityMode,
          program: activeProg,
          startTime: semStartTime
        });

        // Timetable is NOT automatically saved to MongoDB. User can preview and click "Save to Database".
        setProgress(100);
        setResult(res.data);
        setBySemesterResults({ [prioritySem]: res.data.data });
        setPreviewSemester(prioritySem);
        setShowPreview(true);
        setActiveTab('division');
        setShowViewModal(true);
      } else {
        // Grouped Generation
        const combinedMatrix = {};
        const combinedRawSchedules = {};
        const newBySemesterResults = {};
        let lastMessage = '';

        for (let i = 0; i < targetSems.length; i++) {
          const semNum = targetSems[i];
          setProgress(30 + Math.floor((i / targetSems.length) * 60));

          const semDivs = allocatedBySem[semNum] || resolvedDivsRaw[semNum] || [];
          const semMapping = resolvedMappings[semNum] || {};
          const sMode = resolvedModes[semNum] || 'dynamic';
          const semFixed = cleanFixedForSem(resolvedFixed[semNum], semNum, resolvedSubjects[semNum], sMode);
          const semStartTime = resolvedStartTimes[semNum] || getDefaultStartTime(semNum);

          // Provide previously generated in-memory schedules to backend for conflict & workload calculation
          const inMem = Object.entries(newBySemesterResults).map(([s, data]) => ({
            semester: parseInt(s, 10),
            program: activeProg,
            rawSchedules: data.rawSchedules
          }));

          const res = await api.post('/timetables/generate-ml', {
            branch: activeBranch,
            semester: semNum,
            facultyMapping: semMapping,
            divisions: semDivs,
            facultyMaxWorkloads,
            fixedTimings: semFixed,
            entryMode: sMode,
            program: activeProg,
            startTime: semStartTime,
            inMemoryTimetables: inMem
          });

          // In-memory collection only, not saved to MongoDB automatically
          if (res.data && res.data.data) {
            Object.entries(res.data.data.matrix || {}).forEach(([divKey, divVal]) => {
              combinedMatrix[`Sem ${semNum} ${divKey}`] = divVal;
            });
            Object.entries(res.data.data.rawSchedules || {}).forEach(([divKey, sched]) => {
              combinedRawSchedules[`Sem ${semNum} ${divKey}`] = sched;
            });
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
        setPreviewSemester(targetSems[0]);
        setShowPreview(true);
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

  const handleExportPDF = async () => {
    if (!showPreview) {
      setShowPreview(true);
      setActiveTab('division');
      await new Promise(resolve => setTimeout(resolve, 150));
    }

    const container = document.getElementById('timetable-preview-container') || document.getElementById('timetable-preview');
    if (!container) {
      alert('No timetable preview found to export. Please click "Show Preview" first.');
      return;
    }

    const filename = `Timetable_${program || 'UG'}_Sem${previewSemester || config.semester}_${config.branch || 'CSE'}.pdf`;
    const divisionBlocks = Array.from(container.querySelectorAll('[data-pdf-division]'));
    const targets = divisionBlocks.length > 0 ? divisionBlocks : [container];

    const overlay = document.createElement('div');
    overlay.style.position = 'fixed';
    overlay.style.inset = '0';
    overlay.style.background = 'rgba(255, 255, 255, 0.94)';
    overlay.style.zIndex = '99999';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';
    overlay.style.fontSize = '15px';
    overlay.style.fontWeight = '800';
    overlay.style.color = '#312e81';
    overlay.textContent = 'Generating single-page PDF, please wait...';
    document.body.appendChild(overlay);

    const stage = document.createElement('div');
    stage.style.position = 'fixed';
    stage.style.left = '0';
    stage.style.top = '0';
    stage.style.width = '1260px';
    stage.style.background = '#ffffff';
    stage.style.zIndex = '99998';
    stage.style.pointerEvents = 'none';
    document.body.appendChild(stage);

    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      const prepareDivisionClone = (node) => {
        const clone = node.cloneNode(true);
        clone.style.width = '1228px';
        clone.style.background = '#ffffff';
        clone.style.padding = '10px 14px';
        clone.style.margin = '0';
        clone.style.border = 'none';
        clone.style.boxShadow = 'none';
        clone.style.overflow = 'visible';
        clone.classList.remove('animate-fade-in', 'animate-slide-up');

        clone.querySelectorAll('.overflow-x-auto').forEach(el => {
          el.style.overflow = 'visible';
        });
        clone.querySelectorAll('table').forEach(tbl => {
          tbl.style.width = '100%';
          tbl.style.minWidth = '0';
          tbl.style.tableLayout = 'auto';
        });

        // Optimize spacing and table cell dimensions so timetable grid + Course Details stay large and crisp on 1 landscape A3 page
        const headerEl = clone.querySelector('[data-pdf-header]');
        if (headerEl) {
          headerEl.style.marginBottom = '8px';
          headerEl.style.paddingBottom = '6px';
        }
        const coursesEl = clone.querySelector('[data-pdf-courses-page]');
        if (coursesEl) {
          coursesEl.style.marginTop = '10px';
          coursesEl.style.paddingTop = '8px';
          const courseHeading = coursesEl.querySelector('h3');
          if (courseHeading) {
            courseHeading.style.marginBottom = '5px';
            courseHeading.style.fontSize = '13px';
          }
          coursesEl.querySelectorAll('th, td').forEach(cell => {
            cell.style.padding = '4px 7px';
            cell.style.fontSize = '11px';
            cell.style.lineHeight = '1.25';
          });
        }
        const gridEl = clone.querySelector('[data-pdf-grid-page]');
        if (gridEl) {
          gridEl.querySelectorAll('th, td').forEach(cell => {
            cell.style.padding = '4px 5px';
            cell.style.lineHeight = '1.22';
          });
          gridEl.querySelectorAll('.pdf-break-col, td[rowspan]').forEach(cell => {
            cell.style.width = '30px';
            cell.style.minWidth = '30px';
            cell.style.maxWidth = '30px';
            cell.style.padding = '2px';
          });
        }

        return clone;
      };

      const pdfDoc = new jsPDF({ unit: 'in', format: 'a3', orientation: 'landscape' });
      const pageW = pdfDoc.internal.pageSize.getWidth();
      const pageH = pdfDoc.internal.pageSize.getHeight();
      const margin = 0.14;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;

      for (let idx = 0; idx < targets.length; idx++) {
        const clone = prepareDivisionClone(targets[idx]);
        stage.innerHTML = '';
        stage.appendChild(clone);

        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

        const captureW = Math.max(clone.scrollWidth, clone.offsetWidth, 1228);
        const captureH = Math.max(clone.scrollHeight, clone.offsetHeight, 300);

        const canvas = await html2canvas(clone, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          scrollX: 0,
          scrollY: 0,
          x: 0,
          y: 0,
          width: captureW,
          height: captureH,
          windowWidth: Math.max(window.innerWidth, captureW + 64),
          windowHeight: Math.max(window.innerHeight, captureH + 64)
        });

        if (idx > 0) {
          pdfDoc.addPage('a3', 'landscape');
        }

        const scale = Math.min(maxW / canvas.width, maxH / canvas.height);
        const drawW = canvas.width * scale;
        const drawH = canvas.height * scale;
        const offsetX = margin + (maxW - drawW) / 2;
        const offsetY = margin + (maxH - drawH) / 2;
        const imgData = canvas.toDataURL('image/png');
        pdfDoc.addImage(imgData, 'PNG', offsetX, offsetY, drawW, drawH);
      }

      pdfDoc.save(filename);
    } catch (err) {
      console.error('PDF export failed:', err);
      alert('Failed to export PDF: ' + (err.message || 'Unknown error'));
    } finally {
      if (stage.parentNode) stage.parentNode.removeChild(stage);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }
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
    const sessions = getAllSessions().filter(s => {
      const matchesFac = (s.faculty || []).some(f => f?._id === facultyId);
      const matchesLabFac = s.labFaculty?._id === facultyId || s.labFaculty === facultyId;
      const matchesLabAsst = (s.labAssistants || []).some(a => (a?._id || a) === facultyId);
      return matchesFac || matchesLabFac || matchesLabAsst;
    });
    const grid = {
      Monday: {}, Tuesday: {}, Wednesday: {}, Thursday: {}, Friday: {}, Saturday: {}
    };
    sessions.forEach(s => {
      if (!s || !s.day || !grid[s.day] || !s.startTime || !s.subject) return;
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


  const getFacultyOptionsForSubject = (divName, subjectId, type, labIndex, selectedTeacherId = null, excludeTeacherId = null) => {
     const sub = subjects.find(s => s._id === subjectId);
     const requiredHours = type === 'theory' 
         ? ((sub.lectureHours || 0) + (sub.tutorialHours || 0))
         : (sub.practicalHours || (isMinorProject1Subject(sub, config.semester, program || 'UG') ? 2 : 0));
         
     // Filter faculties by department/name for Physical Education/Yoga, Maths, Physics, Chemistry and Computer Science
     let filteredFaculties = faculties;
     if (sub) {
       const subNameLower = (sub.subjectName || '').toLowerCase();
       const subCodeLower = (sub.subjectCode || '').toLowerCase();
       const subDeptLower = (sub.department || '').toLowerCase();

       const isPhysEdOrYoga = isPhysicalEducationOrYogaSubject(sub);
       const isNSS = !isPhysEdOrYoga && (subNameLower.includes('national service scheme') || subCodeLower.includes('unsk') || /\bnss\b/.test(subNameLower));
       const isMath = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('math') || subNameLower.includes('mats') || subCodeLower.includes('mat') || subCodeLower.includes('mac') || subDeptLower.includes('math'));
       const isPhysics = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('physics') || (/\bphys/.test(subNameLower) && !subNameLower.includes('physical')) || subCodeLower.includes('phy') || ((subDeptLower.includes('physics') || subDeptLower.includes('phys')) && !subDeptLower.includes('physical')));
       const isChemistry = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('chemistry') || /\bchem/.test(subNameLower) || /\bche\b/.test(subCodeLower) || /^2\d*che/i.test(subCodeLower) || subDeptLower.includes('chemistry') || /\bchem/.test(subDeptLower));
       const isElectrical = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('electrical') || subNameLower.includes('electronics') || subCodeLower.includes('ee1') || subCodeLower.includes('esc142') || subCodeLower.includes('esc243') || subCodeLower.includes('eee') || subCodeLower.includes('ece') || subDeptLower.includes('elect') || subDeptLower.includes('eee'));

       if (isPhysEdOrYoga) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('physical education'));
       } else if (isNSS) {
         filteredFaculties = faculties.filter(f => {
           const dept = (f.department || '').toLowerCase();
           return dept.includes('cse') || dept.includes('computer');
         });
       } else if (isMath) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('math'));
       } else if (isPhysics) {
         filteredFaculties = faculties.filter(f => {
           const dept = (f.department || '').toLowerCase();
           return dept.includes('phys') && !dept.includes('physical');
         });
       } else if (isChemistry) {
         filteredFaculties = faculties.filter(f => /\bchem/.test((f.department || '').toLowerCase()) || (f.department || '').toLowerCase().includes('chemistry'));
       } else if (isElectrical) {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('elect') || (f.department || '').toLowerCase().includes('eee'));
       } else {
         filteredFaculties = faculties.filter(f => (f.department || '').toLowerCase().includes('cse') || (f.department || '').toLowerCase().includes('computer') || (f.department || '').toLowerCase().includes('other'));
       }
     }

     if (excludeTeacherId) {
       filteredFaculties = filteredFaculties.filter(f => f._id !== excludeTeacherId);
     }

     const seenFacultyNames = new Set();
     filteredFaculties = filteredFaculties.filter(f => {
       const normName = (f.name || '').trim().toLowerCase();
       if (!normName || seenFacultyNames.has(normName)) return false;
       seenFacultyNames.add(normName);
       return true;
     });
         
     return filteredFaculties.map(f => {
        const totalUsed = getEffectiveUsedHoursForTeacher(f, config.semester, false);
       const max = getFacultyMaxWorkload(f._id);
       
       const isCurrentlySelected = (selectedTeacherId !== null && selectedTeacherId !== undefined)
            ? selectedTeacherId === f._id
            : (type === 'theory' 
                ? facultyMapping[divName]?.[subjectId]?.theory === f._id
                : facultyMapping[divName]?.[subjectId]?.lab?.[labIndex] === f._id);
            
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

  const getLabAssistantOptions = (roleIndex, divName, subjectId, explicitLabAsst1IdOrArray = null, explicitLabAsst2Id = null) => {
    const sub = subjects.find(s => s._id === subjectId);
    if (!sub) return [];

    const requiredHours = sub.practicalHours || (isMinorProject1Subject(sub, config.semester, program || 'UG') ? 2 : 0);

    const theorySub = findCorrespondingTheorySubject(sub, subjects);
    const autoTheoryTeacherId = (!isManualLabAssistant1Subject(sub) && theorySub)
      ? (facultyMapping[divName]?.[theorySub._id]?.theory || null)
      : (!isManualLabAssistant1Subject(sub) ? (facultyMapping[divName]?.[subjectId]?.theory || null) : null);

    const assistantsArray = Array.isArray(explicitLabAsst1IdOrArray)
      ? explicitLabAsst1IdOrArray
      : [
          (explicitLabAsst1IdOrArray !== null && explicitLabAsst1IdOrArray !== undefined)
            ? explicitLabAsst1IdOrArray
            : (facultyMapping[divName]?.[subjectId]?.lab?.[0] || ''),
          (explicitLabAsst2Id !== null && explicitLabAsst2Id !== undefined)
            ? explicitLabAsst2Id
            : (facultyMapping[divName]?.[subjectId]?.lab?.[1] || '')
        ];

    const selectedId = assistantsArray[roleIndex - 1] || null;

    const excludeIds = new Set();
    const excludeNormNames = new Set();
    const addExclusion = (tid) => {
      if (!tid) return;
      excludeIds.add(String(tid));
      const obj = faculties.find(fac => fac._id === tid);
      if (obj?.name) excludeNormNames.add(obj.name.trim().toLowerCase());
    };

    if (roleIndex > 1 && autoTheoryTeacherId) {
      addExclusion(autoTheoryTeacherId);
    }
    assistantsArray.forEach((aid, idx) => {
      if (idx + 1 !== roleIndex && aid) {
        addExclusion(aid);
      }
    });

    const rankingInfo = historicalRankings[subjectId];
    const hasHistorical = rankingInfo && rankingInfo.hasHistoricalRecords && Array.isArray(rankingInfo.rankings) && rankingInfo.rankings.length > 0;

    const seenIds = new Set();
    const seenNames = new Set();
    const experiencedList = [];

    const isExcludedAssistant = (f) => {
      if (!f) return true;
      if (excludeIds.has(String(f._id))) return true;
      const normName = (f.name || '').trim().toLowerCase();
      return Boolean(normName && excludeNormNames.has(normName));
    };

    const buildOption = (f, hasExperience, count = 0) => {
      const totalUsed = getEffectiveUsedHoursForTeacher(f, config.semester, false);
      const max = getFacultyMaxWorkload(f._id);
      const isCurrentlySelected = selectedId === f._id;
      const isFull = !isCurrentlySelected && (totalUsed + requiredHours > max);
      const expSuffix = hasExperience ? ' (Has Experience)' : '';
      const fullSuffix = isFull && !isCurrentlySelected ? ' - NO HOURS LEFT' : '';
      return {
        value: f._id,
        label: `${f.name}${expSuffix} (${totalUsed}/${max} hrs)${fullSuffix}`,
        name: f.name,
        usedHours: totalUsed,
        maxHours: max,
        hasExperience,
        isFull: isFull && !isCurrentlySelected,
        isDisabled: isFull && !isCurrentlySelected,
        count
      };
    };

    // 1. Display teachers with experience in this exact subject first
    if (hasHistorical) {
      rankingInfo.rankings
        .filter(r => r.hasHistoricalRecord !== false && (r.allotmentCount || 0) > 0)
        .forEach(r => {
          const f = faculties.find(fac => fac._id === r.teacherId);
          if (!f || isExcludedAssistant(f)) return;
          const normName = (f.name || '').trim().toLowerCase();
          if (seenIds.has(f._id) || seenNames.has(normName)) return;
          seenIds.add(f._id);
          seenNames.add(normName);
          experiencedList.push(buildOption(f, true, r.allotmentCount));
        });
    }

    // 2. Display all remaining eligible teachers after them without any experience label (deduplicated)
    let eligibleFaculties = faculties.filter(f => !isExcludedAssistant(f));
    const subNameLower = (sub.subjectName || '').toLowerCase();
    const subCodeLower = (sub.subjectCode || '').toLowerCase();
    const subDeptLower = (sub.department || '').toLowerCase();
    const isPhysEdOrYoga = isPhysicalEducationOrYogaSubject(sub);
    const isNSS = !isPhysEdOrYoga && (subNameLower.includes('national service scheme') || subCodeLower.includes('unsk') || /\bnss\b/.test(subNameLower));
    const isMath = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('math') || subDeptLower.includes('math'));
    const isPhysics = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('physics') || (/\bphys/.test(subNameLower) && !subNameLower.includes('physical')) || ((subDeptLower.includes('physics') || subDeptLower.includes('phys')) && !subDeptLower.includes('physical')));
    const isChemistry = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('chemistry') || /\bchem/.test(subNameLower) || /\bche\b/.test(subCodeLower) || /^2\d*che/i.test(subCodeLower) || subDeptLower.includes('chemistry') || /\bchem/.test(subDeptLower));
    const isElectrical = !isPhysEdOrYoga && !isNSS && (subNameLower.includes('elect') || subDeptLower.includes('eee'));

    if (isPhysEdOrYoga) {
      eligibleFaculties = eligibleFaculties.filter(f => (f.department || '').toLowerCase().includes('physical education'));
    } else if (isNSS) {
      eligibleFaculties = eligibleFaculties.filter(f => {
        const dept = (f.department || '').toLowerCase();
        return dept.includes('cse') || dept.includes('computer');
      });
    } else if (isMath) {
      eligibleFaculties = eligibleFaculties.filter(f => (f.department || '').toLowerCase().includes('math'));
    } else if (isPhysics) {
      eligibleFaculties = eligibleFaculties.filter(f => {
        const dept = (f.department || '').toLowerCase();
        return dept.includes('phys') && !dept.includes('physical');
      });
    } else if (isChemistry) {
      eligibleFaculties = eligibleFaculties.filter(f => /\bchem/.test((f.department || '').toLowerCase()) || (f.department || '').toLowerCase().includes('chemistry'));
    } else if (isElectrical) {
      eligibleFaculties = eligibleFaculties.filter(f => (f.department || '').toLowerCase().includes('elect'));
    } else {
      eligibleFaculties = eligibleFaculties.filter(f => {
        const dept = (f.department || '').toLowerCase();
        return dept.includes('cse') || dept.includes('computer') || dept.includes('other');
      });
    }

    if (eligibleFaculties.length === 0 && !isPhysEdOrYoga) {
      eligibleFaculties = faculties.filter(f => !isExcludedAssistant(f));
    }

    const remainingList = [];
    eligibleFaculties.forEach(f => {
      const normName = (f.name || '').trim().toLowerCase();
      if (seenIds.has(f._id) || seenNames.has(normName)) return;
      seenIds.add(f._id);
      seenNames.add(normName);
      remainingList.push(buildOption(f, false, 0));
    });

    return [...experiencedList, ...remainingList];
  };

  // Removed duplicate functions handleFixedTimingChange and addFixedTiming

  const handleSaveTimetables = async () => {
    if (!result?.data) {
      alert('No generated timetable data available to save. Please generate a timetable first.');
      return;
    }
    try {
      setSavingToDb(true);
      const newSavedIds = { ...savedDbIds };
      const semKeys = bySemesterResults ? Object.keys(bySemesterResults) : [];
      if (semKeys.length > 0) {
        for (const semStr of semKeys) {
          const semNum = parseInt(semStr, 10);
          const semData = bySemesterResults[semStr];
          if (semData && semData.rawSchedules && Object.keys(semData.rawSchedules).length > 0) {
            const semStartTime = allStartTimes[semNum] || (semNum === parseInt(config.semester) ? startTime : getDefaultStartTime(semNum));
            const saveRes = await api.post('/timetables/save-ml', {
              semester: semNum,
              branch: config.branch || 'CSE',
              rawSchedules: semData.rawSchedules,
              divisions: allDivisions[semNum] || divisions,
              program: program || 'UG',
              startTime: semStartTime
            });
            (saveRes.data?.data || []).forEach((savedDoc) => {
              const dName = savedDoc?.roomAllocations?.divisionName;
              if (savedDoc?._id && dName) {
                newSavedIds[`${semNum}_${dName}`] = savedDoc._id;
              }
            });
            await api.post('/timetables/inputs', {
              semester: semNum,
              branch: config.branch || 'CSE',
              program: program || 'UG',
              entryMode: allEntryModes[semNum] || entryMode,
              startTime: semStartTime,
              semBatchCount: allSemBatchCounts[semNum] || semBatchCount,
              divisions: allDivisions[semNum] || divisions,
              facultyMapping: allFacultyMappings[semNum] || facultyMapping,
              fixedTimings: allFixedTimings[semNum] || fixedTimings
            });
          }
        }
      } else if (result.data.rawSchedules) {
        const targetSem = previewSemester || (cycle === 'odd' ? 1 : 2) || config.semester;
        const semStartTime = allStartTimes[targetSem] || (targetSem === parseInt(config.semester) ? startTime : getDefaultStartTime(targetSem));
        const saveRes = await api.post('/timetables/save-ml', {
          semester: targetSem,
          branch: config.branch || 'CSE',
          rawSchedules: result.data.rawSchedules,
          divisions: allDivisions[targetSem] || divisions,
          program: program || 'UG',
          startTime: semStartTime
        });
        (saveRes.data?.data || []).forEach((savedDoc) => {
          const dName = savedDoc?.roomAllocations?.divisionName;
          if (savedDoc?._id && dName) {
            newSavedIds[`${targetSem}_${dName}`] = savedDoc._id;
          }
        });
        await api.post('/timetables/inputs', {
          semester: targetSem,
          branch: config.branch || 'CSE',
          program: program || 'UG',
          entryMode: allEntryModes[targetSem] || entryMode,
          startTime: semStartTime,
          semBatchCount: allSemBatchCounts[targetSem] || semBatchCount,
          divisions: allDivisions[targetSem] || divisions,
          facultyMapping: allFacultyMappings[targetSem] || facultyMapping,
          fixedTimings: allFixedTimings[targetSem] || fixedTimings
        });
      }
      setSavedDbIds(newSavedIds);
      setIsSavedToDb(true);
      setShowPreview(true);
      await fetchFaculties();
    } catch (error) {
      console.error('Failed to save timetables:', error);
      alert('Failed to save timetables: ' + (error.response?.data?.error || error.message));
    } finally {
      setSavingToDb(false);
    }
  };

  const handleStartPreviewEdit = async () => {
    const activeData = bySemesterResults[previewSemester] || result?.data;
    if (!activeData?.matrix) return;

    const keepMap = {};
    const collectKeep = (semKey, mat) => {
      if (!mat) return;
      keepMap[semKey] = {};
      Object.entries(mat).forEach(([divKey, divObj]) => {
        keepMap[semKey][divKey] = Object.values(divObj?.days || {}).some(
          (dayObj) => dayObj && dayObj['12:30'] && dayObj['12:30'].type !== 'busy'
        );
      });
    };

    if (bySemesterResults && Object.keys(bySemesterResults).length > 0) {
      Object.entries(bySemesterResults).forEach(([sKey, sData]) => collectKeep(sKey, sData?.matrix));
    } else {
      collectKeep(String(previewSemester), result?.data?.matrix);
    }

    setPreviewEditSnapshot({
      bySemesterResults: JSON.parse(JSON.stringify(bySemesterResults || {})),
      result: JSON.parse(JSON.stringify(result || null)),
    });
    setPreviewKeep1230Map(keepMap);
    setPreviewDragSource(null);
    setPreviewHoverTarget(null);
    setPreviewHoverValidation(null);
    setPreviewEditError(null);
    setPreviewEditFeedback(null);
    setShowPreview(true);
    setIsPreviewEditing(true);

    try {
      const res = await api.get('/timetables?includeRefs=true');
      setSavedDbTimetablesForEdit(res.data?.data || []);
    } catch (_) {
      setSavedDbTimetablesForEdit([]);
    }
  };

  const handleCancelPreviewEdit = () => {
    if (previewEditSnapshot) {
      setBySemesterResults(previewEditSnapshot.bySemesterResults || {});
      setResult(previewEditSnapshot.result || null);
    }
    setIsPreviewEditing(false);
    setPreviewEditSnapshot(null);
    setPreviewDragSource(null);
    setPreviewHoverTarget(null);
    setPreviewHoverValidation(null);
    setPreviewEditError(null);
    setPreviewEditFeedback(null);
  };

  const handleSavePreviewEdit = async () => {
    try {
      setSavingPreviewEdit(true);
      setPreviewEditError(null);

      if (isSavedToDb) {
        const semKeys = bySemesterResults && Object.keys(bySemesterResults).length > 0
          ? Object.keys(bySemesterResults)
          : [String(previewSemester)];

        for (const sKey of semKeys) {
          const semNum = parseInt(sKey, 10);
          const semData = bySemesterResults[sKey] || result?.data;
          if (!semData?.rawSchedules) continue;

          const updatedEntries = Object.entries(semData.rawSchedules);
          const hasAllIds = updatedEntries.every(([dName]) => {
            const stripped = dName.replace(/^Sem\s*\d+\s*/i, '').trim();
            return Boolean(savedDbIds[`${semNum}_${stripped}`] || savedDbIds[`${semNum}_${dName}`]);
          });

          if (hasAllIds) {
            for (const [dName, sched] of updatedEntries) {
              const stripped = dName.replace(/^Sem\s*\d+\s*/i, '').trim();
              const docId = savedDbIds[`${semNum}_${stripped}`] || savedDbIds[`${semNum}_${dName}`];
              if (docId) {
                await api.put(`/timetables/${docId}`, { generatedSchedule: sched });
              }
            }
          } else {
            const semStartTime = allStartTimes[semNum] || (semNum === parseInt(config.semester, 10) ? startTime : getDefaultStartTime(semNum));
            const saveRes = await api.post('/timetables/save-ml', {
              semester: semNum,
              branch: config.branch || 'CSE',
              rawSchedules: semData.rawSchedules,
              divisions: allDivisions[semNum] || divisions,
              program: program || 'UG',
              startTime: semStartTime,
            });
            const refreshedIds = { ...savedDbIds };
            (saveRes.data?.data || []).forEach((savedDoc) => {
              const dName = savedDoc?.roomAllocations?.divisionName;
              if (savedDoc?._id && dName) {
                refreshedIds[`${semNum}_${dName}`] = savedDoc._id;
              }
            });
            setSavedDbIds(refreshedIds);
          }
        }
        await fetchFaculties();
        setPreviewEditFeedback('Edited timetable updated in MongoDB (existing record updated, no duplicates).');
      } else {
        setPreviewEditFeedback('Schedule edits saved to preview. Click "Save to Database" to store in MongoDB.');
      }

      setIsPreviewEditing(false);
      setPreviewEditSnapshot(null);
      setPreviewDragSource(null);
      setPreviewHoverTarget(null);
      setPreviewHoverValidation(null);
      setTimeout(() => setPreviewEditFeedback(null), 5000);
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Failed to save edited timetable.';
      setPreviewEditError(msg);
    } finally {
      setSavingPreviewEdit(false);
    }
  };

  const evaluatePreviewDrop = (divId, division, is8amStart, divHas1230, sourceObj, targetDay, targetTime) => {
    const semData = bySemesterResults[previewSemester] || result?.data;
    const rawSched = semData?.rawSchedules?.[divId]
      || semData?.rawSchedules?.[division?.divisionName]
      || semData?.rawSchedules?.[`Sem ${previewSemester} ${divId}`]
      || [];

    const otherTimetables = buildComparableTimetablesFromPreview({
      bySemesterResults,
      fallbackResultData: result?.data,
      excludeSem: previewSemester,
      excludeDivKey: divId,
      savedDbTimetables: savedDbTimetablesForEdit,
    });

    return tryMoveGeneratorCell({
      divisionMatrix: division,
      rawSchedule: rawSched,
      source: sourceObj,
      target: { day: targetDay, startTime: targetTime },
      semester: previewSemester,
      program: program || 'UG',
      is8amStart,
      has1230Slot: divHas1230,
      divKey: divId,
      otherTimetables,
    });
  };

  const commitPreviewMove = (divId, division, is8amStart, divHas1230, sourceObj, targetDay, targetTime) => {
    if (!isPreviewEditing || !sourceObj) return;
    if (sourceObj.divId && sourceObj.divId !== divId) {
      setPreviewEditError('Drag and drop slots within the same division timetable grid.');
      setPreviewDragSource(null);
      setPreviewHoverTarget(null);
      setPreviewHoverValidation(null);
      return;
    }

    if (sourceObj.day === targetDay && sourceObj.startTime === targetTime && !sourceObj.batchName && !sourceObj.batchKey) {
      setPreviewDragSource(null);
      setPreviewHoverTarget(null);
      setPreviewHoverValidation(null);
      return;
    }

    const moveRes = evaluatePreviewDrop(divId, division, is8amStart, divHas1230, sourceObj, targetDay, targetTime);
    setPreviewDragSource(null);
    setPreviewHoverTarget(null);
    setPreviewHoverValidation(null);

    if (!moveRes.valid) {
      setPreviewEditError(moveRes.reason || 'Cannot drop class here due to a scheduling conflict.');
      return;
    }

    setPreviewEditError(null);
    const feedbackMsg =
      moveRes.swapMode === 'lab_theory_swap' || moveRes.swapMode === 'theory_lab_swap'
        ? `Swapped combined lab block and theory slots (${sourceObj.day} ↔ ${targetDay})`
        : moveRes.swapped
          ? `Swapped with ${targetDay} ${targetTime}`
          : `Moved to ${targetDay} ${targetTime}`;
    setPreviewEditFeedback(feedbackMsg);

    setBySemesterResults((prev) => {
      if (!prev || !prev[previewSemester]) return prev;
      const semEntry = prev[previewSemester];
      return {
        ...prev,
        [previewSemester]: {
          ...semEntry,
          matrix: {
            ...(semEntry.matrix || {}),
            [divId]: moveRes.nextMatrixDivision,
          },
          rawSchedules: {
            ...(semEntry.rawSchedules || {}),
            [divId]: moveRes.nextRawSchedule,
          },
        },
      };
    });

    setResult((prev) => {
      if (!prev?.data) return prev;
      const d = prev.data;
      const nextMatrix = { ...(d.matrix || {}) };
      const nextRaw = { ...(d.rawSchedules || {}) };

      if (Object.prototype.hasOwnProperty.call(nextMatrix, divId)) {
        nextMatrix[divId] = moveRes.nextMatrixDivision;
      }
      const groupedMatrixKey = `Sem ${previewSemester} ${divId}`;
      if (Object.prototype.hasOwnProperty.call(nextMatrix, groupedMatrixKey)) {
        nextMatrix[groupedMatrixKey] = moveRes.nextMatrixDivision;
      }

      if (Object.prototype.hasOwnProperty.call(nextRaw, divId)) {
        nextRaw[divId] = moveRes.nextRawSchedule;
      }
      if (Object.prototype.hasOwnProperty.call(nextRaw, groupedMatrixKey)) {
        nextRaw[groupedMatrixKey] = moveRes.nextRawSchedule;
      }

      return {
        ...prev,
        data: {
          ...d,
          matrix: nextMatrix,
          rawSchedules: nextRaw,
        },
      };
    });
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

      {/* Lab Assistant Selection Modal (supports Lab Assistant 1, 2, 3, 4, ...) */}
      {labAsstModal && (() => {
        const currentSelectedId = labAsstModal.currentAssistants?.[labAsstModal.roleIndex - 1] || '';
        const modalOptions = getLabAssistantOptions(
          labAsstModal.roleIndex,
          labAsstModal.divName,
          labAsstModal.subjectId,
          labAsstModal.currentAssistants || ['', '']
        );
        const searchTerm = labAsstSearch.trim().toLowerCase();
        const filteredOptions = searchTerm
          ? modalOptions.filter(o => (o.name || o.label || '').toLowerCase().includes(searchTerm))
          : modalOptions;

        return (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in"
            onClick={() => setLabAsstModal(null)}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl border border-gray-200 max-w-lg w-full max-h-[82vh] flex flex-col overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-gray-100 bg-gradient-to-r from-purple-50 to-indigo-50 flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                      {labAsstModal.divName} • {labAsstModal.batchName}
                    </span>
                    {labAsstModal.subjectCode && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                        {labAsstModal.subjectCode}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-extrabold text-gray-900 mt-1.5">
                    Select Lab Assistant {labAsstModal.roleIndex}
                  </h3>
                  <p className="text-xs text-gray-600 font-medium">{labAsstModal.subjectName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setLabAsstModal(null)}
                  className="text-gray-400 hover:text-gray-700 p-1.5 rounded-lg hover:bg-white/80 font-bold text-sm transition-colors cursor-pointer"
                  aria-label="Close modal"
                >
                  ✕
                </button>
              </div>

              <div className="px-5 py-3 border-b border-gray-100 bg-gray-50/70">
                <input
                  type="text"
                  autoFocus
                  value={labAsstSearch}
                  onChange={e => setLabAsstSearch(e.target.value)}
                  placeholder="Search teacher by name..."
                  className="w-full px-3.5 py-2 bg-white border border-gray-200 rounded-xl text-sm text-gray-800 outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-400"
                />
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {filteredOptions.length === 0 ? (
                  <div className="py-8 text-center text-sm text-gray-400">
                    No matching teachers found.
                  </div>
                ) : (
                  filteredOptions.map(opt => {
                    const isSelected = opt.value === currentSelectedId;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={opt.isDisabled}
                        onClick={() => {
                          const targetLen = Math.max(labAsstModal.assistantCount || 2, labAsstModal.roleIndex, (labAsstModal.currentAssistants || []).length);
                          const assistants = Array.from({ length: targetLen }, (_, idx) => labAsstModal.currentAssistants?.[idx] || '');
                          for (let i = 0; i < assistants.length; i++) {
                            if (i !== labAsstModal.roleIndex - 1 && assistants[i] === opt.value) {
                              assistants[i] = '';
                            }
                          }
                          assistants[labAsstModal.roleIndex - 1] = opt.value;
                          handleFixedTimingChange(
                            labAsstModal.divName,
                            labAsstModal.subjectId,
                            labAsstModal.slotIndex,
                            'labAssistants',
                            assistants,
                            labAsstModal.targetBatchKey
                          );
                          setLabAsstModal(null);
                        }}
                        className={`w-full px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-all ${
                          opt.isDisabled
                            ? 'bg-gray-50 border-gray-200 opacity-55 cursor-not-allowed'
                            : isSelected
                              ? 'bg-purple-50 border-purple-500 ring-2 ring-purple-200 cursor-pointer'
                              : 'bg-white border-gray-200 hover:border-purple-400 hover:bg-purple-50/40 cursor-pointer'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-gray-900">
                              {opt.name}
                            </span>
                            {opt.hasExperience && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                                (Has Experience)
                              </span>
                            )}
                            {isSelected && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                Selected
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${
                            opt.isFull
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-gray-50 text-gray-600 border-gray-200'
                          }`}>
                            {opt.usedHours}/{opt.maxHours} hrs
                          </span>
                          {opt.isFull && (
                            <span className="text-[10px] font-extrabold text-red-600 uppercase">
                              No Hours
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="px-5 py-3 border-t border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
                {currentSelectedId ? (
                  <button
                    type="button"
                    onClick={() => {
                      const targetLen = Math.max(labAsstModal.assistantCount || 2, labAsstModal.roleIndex, (labAsstModal.currentAssistants || []).length);
                      const assistants = Array.from({ length: targetLen }, (_, idx) => labAsstModal.currentAssistants?.[idx] || '');
                      assistants[labAsstModal.roleIndex - 1] = '';
                      handleFixedTimingChange(
                        labAsstModal.divName,
                        labAsstModal.subjectId,
                        labAsstModal.slotIndex,
                        'labAssistants',
                        assistants,
                        labAsstModal.targetBatchKey
                      );
                      setLabAsstModal(null);
                    }}
                    className="px-3.5 py-2 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors cursor-pointer"
                  >
                    Clear Selection
                  </button>
                ) : (
                  <span className="text-[11px] text-gray-400 font-medium">
                    Experienced faculty for this subject are listed first.
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setLabAsstModal(null)}
                  className="px-4 py-2 text-xs font-bold text-gray-700 bg-white hover:bg-gray-100 border border-gray-200 rounded-lg transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Header */}
      <div className="flex items-center justify-between bg-white p-6 rounded-2xl shadow-sm border border-gray-100 print:hidden">
        <div>
          <h1 className="text-3xl font-extrabold text-gray-800 flex items-center tracking-tight">
            <FiCpu className="mr-3 text-indigo-600" /> AI Generator
          </h1>
          <p className="text-gray-500 text-sm mt-1">Configure subjects, map faculties, and generate conflict-free timetables.</p>
        </div>
        <button 
          onClick={handleGenerate}
          disabled={loading || !program || !cycle || subjects.length === 0}
          className={`flex items-center px-8 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl shadow-lg hover:shadow-indigo-300 transition-all font-bold ${
            loading || !program || !cycle || subjects.length === 0 ? 'opacity-70 cursor-not-allowed' : 'hover:-translate-y-1'
          }`}
        >
          {loading ? (
            <><FiRefreshCw className="mr-2 animate-spin" /> Generating...</>
          ) : !program ? (
            <><FiZap className="mr-2" /> Select Program &amp; Cycle</>
          ) : !cycle ? (
            <><FiZap className="mr-2" /> Select Academic Cycle</>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 print:block">
        {/* Left Col: Config & Subjects */}
        <div className="lg:col-span-4 space-y-6 print:hidden">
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
              {program && cycle ? (
                <>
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
                    <span>🏢 Auto-Allocate Rooms ({getGroupedSemesters().map(semester => `Sem ${semester}`).join(', ')})</span>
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
                </>
              ) : (
                <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200/80 text-center">
                  <p className="text-[11px] text-amber-800 font-semibold">
                    {program
                      ? 'Please select Odd Semester or Even Semester above before proceeding to semester selection or generation.'
                      : 'Please select UG or PG above, then choose Odd or Even Semester.'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Subjects Summary */}
          {program && cycle && (
          <>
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
                        ? "Dynamic Entry: Subjects and labs are scheduled automatically by AI. Configure custom slots below if needed."
                        : [1, 2, 3, 4].includes(parseInt(config.semester))
                          ? "Dynamic Entry: Day & Time slots are active for Mathematics, Chemistry & Physics (Semesters 1–4). All other subjects and lab rooms are automatically scheduled by AI."
                          : "Dynamic Entry: All subjects, labs and lab rooms are scheduled automatically by AI.")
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
                            <option value="N/A">{entryMode === 'dynamic' ? 'NA' : 'N/A'}</option>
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
                            <option value="N/A">{entryMode === 'dynamic' ? 'NA' : 'N/A'}</option>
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
                  const validSlots = getFixedTimingSlots(fixedTimings, div.name, subId)
                    .filter(t => t && t.day && t.day !== 'N/A' && t.time && t.time !== 'N/A');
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
          </>
          )}
        </div>

        {/* Middle/Right Col: Faculty Mapping & Results */}
        <div className="lg:col-span-8 space-y-6 print:w-full print:space-y-0">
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
             <div id="engine-processing-results" className="space-y-6 animate-slide-up print:space-y-0">
              <div className="bg-green-50 border border-green-200 p-6 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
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
                    disabled={savingToDb || isSavedToDb || isPreviewEditing}
                    className={`${
                      isSavedToDb 
                        ? 'bg-green-700 text-white cursor-default' 
                        : 'bg-blue-600 hover:bg-blue-700 text-white shadow-md'
                    } px-4 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 ${
                      (savingToDb || isPreviewEditing) ? 'opacity-60 cursor-not-allowed' : ''
                    }`}
                  >
                    <FiCheckCircle /> {savingToDb ? 'Saving to Database...' : isSavedToDb ? 'Saved to Database' : 'Save to Database'}
                  </button>
                  {!isPreviewEditing ? (
                    <button
                      type="button"
                      onClick={handleStartPreviewEdit}
                      className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md hover:shadow-lg active:scale-[0.98] transition-all duration-150 flex items-center gap-2"
                      title="Manually rearrange classes via Drag & Drop"
                    >
                      <FiEdit3 className="w-4 h-4" /> Edit
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleSavePreviewEdit}
                        disabled={savingPreviewEdit}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-colors flex items-center gap-2 disabled:opacity-60"
                      >
                        <FiCheck /> {savingPreviewEdit ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelPreviewEdit}
                        disabled={savingPreviewEdit}
                        className="bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 px-4 py-2 rounded-lg font-bold text-sm transition-colors flex items-center gap-2 disabled:opacity-60"
                      >
                        <FiX /> Cancel
                      </button>
                    </>
                  )}
                  <button 
                    onClick={handleExportPDF} 
                    disabled={isPreviewEditing}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-colors flex items-center gap-2 disabled:opacity-60"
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

              {isPreviewEditing && (
                <div className="bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-xl text-xs font-semibold flex flex-wrap items-center justify-between gap-2 shadow-2xs print:hidden">
                  <div className="flex items-center gap-2">
                    <FiMove className="text-amber-700 shrink-0" />
                    <span>
                      <strong>Edit Mode Active:</strong> Drag any class or combined parallel lab block onto an empty slot, another lab, or theory slots to move or swap cleanly. Click a slot then click a target slot as an alternative. Mathematics, Chemistry, Physics, and associated labs remain locked.
                    </span>
                  </div>
                  {previewDragSource && (
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewDragSource(null);
                        setPreviewHoverTarget(null);
                        setPreviewHoverValidation(null);
                      }}
                      className="px-2.5 py-1 bg-amber-200 hover:bg-amber-300 text-amber-900 rounded font-bold text-[11px]"
                    >
                      Clear Selection
                    </button>
                  )}
                </div>
              )}

              {previewEditError && (
                <div className="bg-red-50 border border-red-300 text-red-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FiAlertCircle className="text-red-600 shrink-0" />
                    <span>{previewEditError}</span>
                  </div>
                  <button type="button" onClick={() => setPreviewEditError(null)} className="text-red-600 hover:text-red-800 p-1">
                    <FiX />
                  </button>
                </div>
              )}

              {previewEditFeedback && !previewEditError && (
                <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FiCheck className="text-emerald-600 shrink-0" />
                    <span>{previewEditFeedback}</span>
                  </div>
                  <button type="button" onClick={() => setPreviewEditFeedback(null)} className="text-emerald-600 hover:text-emerald-800 p-1">
                    <FiX />
                  </button>
                </div>
              )}

              {/* View Selection: Division View Only */}
              <div className="flex bg-gray-100 p-1.5 rounded-xl border border-gray-200 print:hidden">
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
                <div className="bg-white p-4 rounded-xl border border-indigo-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-3 print:hidden">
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
                  <div id="timetable-preview-container" className="space-y-8 print:space-y-0">
                    {Object.keys(currentMatrix).map(divId => {
                  const division = currentMatrix[divId];
                  const semDivs = allDivisions[previewSemester] || divisions;
                  const divInfo = semDivs.find(d => d.name === division.divisionName || d.name === divId) || division;
                  const displayStrength = divInfo.strength || division.strength || (program === 'PG' ? 30 : 60);
                  const displayRoom = divInfo.assignedRoom || division.assignedRoom || 'Room Assigned';
                  const roomCap = divInfo.roomCapacity || division.roomCapacity;

                  return (
                  <div key={divId} id="timetable-preview" data-pdf-division={divId} className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 overflow-x-auto mb-8 last:mb-0 print:overflow-visible print:border-none print:shadow-none print:p-0 pdf-single-page">
                      {(() => {
                        const divHas1230 = Object.values(division.days || {}).some(dayObj => dayObj && dayObj["12:30"] && dayObj["12:30"].type !== "busy") || (isPreviewEditing && Boolean(previewKeep1230Map[String(previewSemester)]?.[divId]));
                        const divHas0800 = Object.values(division.days || {}).some(dayObj => dayObj && dayObj["08:00"] && dayObj["08:00"].type !== "busy");
                        const effectiveDivStartTime = division.collegeStartTime || allStartTimes[previewSemester] || (previewSemester === parseInt(config.semester) ? startTime : getDefaultStartTime(previewSemester));
                        const is8amStart = effectiveDivStartTime === '08:00' || divHas0800;
                        const divLockedLabKeys = collectLockedLabKeysFromMatrix(division, previewSemester, program || 'UG');

                        return (
                          <>
                    <div data-pdf-grid-page="true" className="pdf-grid-section">
                      {/* Timetable Header with Division & Student Count in the Left Corner */}
                      <div data-pdf-header="true" className="mb-5 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/90 pb-4 print:mb-2 print:pb-2">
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

                            <table className="w-full text-left border-collapse min-w-[800px] text-xs timetable-grid-table print:min-w-0">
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
                                  <th className="pdf-break-col border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>10:00 AM</span><span>10:30 AM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>10:30 to</span><span>11:30 AM</span></div></th>
                                  <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>11:30 to</span><span>12:30 PM</span></div></th>
                                  {divHas1230 ? (
                                    <>
                                      <th className="border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>12:30 to</span><span>1:30 PM</span></div></th>
                                      <th className="pdf-break-col border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>1:30 to</span><span>2:30 PM</span></div></th>
                                    </>
                                  ) : (
                                    <th className="pdf-break-col border border-gray-400 p-2 bg-white font-bold text-center"><div className="flex flex-col"><span>12:30 to</span><span>2:30 PM</span></div></th>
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
                                        return <td key={index} rowSpan="6" className="pdf-break-col border border-gray-400 bg-white text-center text-[10px] font-bold tracking-[0.2em]" style={{ writingMode: 'vertical-rl', textOrientation: 'upright' }}>{slot.label}</td>;
                                      }
                                      return null;
                                    }

                                    if (skipNext) {
                                      skipNext = false;
                                      return null;
                                    }

                                    const cell = division.days[day][slot.time];
                                    
                                    if (cell?.type === 'busy') return null;

                                    const hoveredWin = isPreviewEditing && previewDragSource?.divId === divId && previewDragSource?.isLab && previewHoverTarget?.divId === divId && previewHoverTarget?.day === day
                                      ? resolveTwoHourWindow(previewHoverTarget.day, previewHoverTarget.time, is8amStart)
                                      : null;
                                    const isHoveredCell = isPreviewEditing && (
                                      (previewHoverTarget?.divId === divId && previewHoverTarget?.day === day && previewHoverTarget?.time === slot.time) ||
                                      Boolean(hoveredWin && (hoveredWin.start === slot.time || hoveredWin.second === slot.time))
                                    );
                                    const isSelectedCell = isPreviewEditing && previewDragSource?.divId === divId && previewDragSource?.day === day && previewDragSource?.time === slot.time;
                                    const canDropActive = isPreviewEditing && previewDragSource && previewDragSource.divId === divId;
                                    const slotAllowedEmpty = canDropActive && !isHoveredCell
                                      ? (previewDragSource.isLab
                                          ? Boolean(resolveTwoHourWindow(day, slot.time, is8amStart))
                                          : isValidSlotForDay({
                                              day,
                                              startTime: slot.time,
                                              isLab: false,
                                              is8amStart,
                                              has1230Slot: divHas1230,
                                            }).valid)
                                      : false;

                                    const onEmptyDragOver = (e) => {
                                      if (!isPreviewEditing || !previewDragSource) return;
                                      e.preventDefault();
                                      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
                                      if (!previewHoverTarget || previewHoverTarget.divId !== divId || previewHoverTarget.day !== day || previewHoverTarget.time !== slot.time) {
                                        setPreviewHoverTarget({ divId, day, time: slot.time });
                                        if (previewDragSource.divId !== divId) {
                                          setPreviewHoverValidation({ valid: false, reason: 'Drop inside the same division grid.' });
                                        } else {
                                          setPreviewHoverValidation(
                                            evaluatePreviewDrop(divId, division, is8amStart, divHas1230, previewDragSource, day, slot.time)
                                          );
                                        }
                                      }
                                    };

                                    const onEmptyDrop = (e) => {
                                      if (!isPreviewEditing) return;
                                      e.preventDefault();
                                      let src = previewDragSource;
                                      if (!src && e.dataTransfer) {
                                        try { src = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (_) { src = null; }
                                      }
                                      if (!src) return;
                                      commitPreviewMove(divId, division, is8amStart, divHas1230, src, day, slot.time);
                                    };

                                    if (!cell) {
                                      let emptyClass = 'bg-white text-gray-300';
                                      if (isPreviewEditing) {
                                        if (isHoveredCell && previewHoverValidation) {
                                          emptyClass = previewHoverValidation.valid
                                            ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-50/80 text-emerald-700'
                                            : 'ring-2 ring-inset ring-red-400 bg-red-50/80 cursor-not-allowed text-red-500';
                                        } else if (slotAllowedEmpty) {
                                          emptyClass = 'bg-indigo-50/20 border-dashed hover:bg-indigo-50/60 cursor-pointer text-indigo-400';
                                        } else {
                                          emptyClass = 'bg-white hover:bg-gray-50 text-gray-300';
                                        }
                                      }
                                      return (
                                        <td
                                          key={index}
                                          onDragOver={onEmptyDragOver}
                                          onDrop={onEmptyDrop}
                                          onClick={() => {
                                            if (isPreviewEditing && previewDragSource) {
                                              commitPreviewMove(divId, division, is8amStart, divHas1230, previewDragSource, day, slot.time);
                                            }
                                          }}
                                          className={`border border-gray-400 p-1 text-center transition-all ${emptyClass}`}
                                        >
                                          {isPreviewEditing && slotAllowedEmpty && (
                                            <span className="text-[10px] font-semibold select-none pointer-events-none">Drop here</span>
                                          )}
                                        </td>
                                      );
                                    }

                                    const isLab = cell.type === 'lab';
                                    const isTwoHourBlock = isLab || isLabSession(cell);
                                    const colSpan = isTwoHourBlock ? 2 : 1;
                                    if (isTwoHourBlock) skipNext = true;
                                    
                                    const facNames = isLab
                                      ? (() => {
                                          if (Array.isArray(cell.batches) && cell.batches.length > 0) {
                                            return cell.batches
                                              .flatMap(batch => getUniqueFacultyAndAssistantNames(batch))
                                              .filter(Boolean)
                                              .join(' / ');
                                          }
                                          return getUniqueFacultyAndAssistantNames(cell).join(' / ');
                                        })()
                                      : getUniqueFacultyAndAssistantNames(cell).join(' / ');
                                    const roomString = Array.isArray(cell.room)
                                      ? cell.room.filter(Boolean).map(r => r.labName || r.roomNumber || '').join(' / ')
                                      : (cell.room?.labName || cell.room?.roomNumber || '').replace('R', '');
                                    const labBatchLabel = (cell.batches && cell.batches.length > 0)
                                      ? cell.batches
                                          .map(b => {
                                            const code = b.subject?.subjectCode || b.subject?.subjectName || "Lab";
                                            return b.batchName ? `${code} (${b.batchName})` : code;
                                          })
                                          .filter(Boolean)
                                          .join(" / ")
                                      : (cell.displayLabel || (cell.batch?.batchName ? `${cell.subject?.subjectCode || ""} (${cell.batch.batchName})` : cell.subject?.subjectCode || ""));

                                    const isLockedCell = isMatrixCellLocked(cell, previewSemester, program || 'UG', divLockedLabKeys);

                                    let filledClass = isLab ? 'bg-indigo-50' : 'bg-white';
                                    if (isPreviewEditing) {
                                      if (isSelectedCell) {
                                        filledClass = `${isLab ? 'bg-indigo-100/80' : 'bg-indigo-50/70'} opacity-65 ring-2 ring-inset ring-indigo-500 cursor-grabbing`;
                                      } else if (isHoveredCell && previewHoverValidation) {
                                        filledClass = previewHoverValidation.valid
                                          ? 'ring-2 ring-inset ring-emerald-500 bg-emerald-50/80 cursor-copy'
                                          : 'ring-2 ring-inset ring-red-500 bg-red-50/80 cursor-not-allowed';
                                      } else if (isLockedCell) {
                                        filledClass = `${isLab ? 'bg-indigo-50/70' : 'bg-slate-50/90'} cursor-not-allowed`;
                                      } else {
                                        filledClass = `${isLab ? 'bg-indigo-50' : 'bg-white'} cursor-grab hover:ring-1 hover:ring-inset hover:ring-indigo-400`;
                                      }
                                    }

                                    return (
                                      <td
                                        key={index}
                                        colSpan={colSpan}
                                        draggable={isPreviewEditing && !isLockedCell}
                                        onDragStart={(e) => {
                                          if (!isPreviewEditing) return;
                                          if (isLockedCell) {
                                            e.preventDefault();
                                            setPreviewEditError(buildLockedSlotMessage(cell || 'This subject'));
                                            return;
                                          }
                                          const payload = { divId, day, startTime: slot.time, time: slot.time, isLab: isTwoHourBlock };
                                          setPreviewDragSource(payload);
                                          setPreviewEditError(null);
                                          if (e.dataTransfer) {
                                            e.dataTransfer.effectAllowed = 'move';
                                            e.dataTransfer.setData('text/plain', JSON.stringify(payload));
                                          }
                                        }}
                                        onDragOver={onEmptyDragOver}
                                        onDrop={onEmptyDrop}
                                        onDragEnd={() => {
                                          setPreviewDragSource(null);
                                          setPreviewHoverTarget(null);
                                          setPreviewHoverValidation(null);
                                        }}
                                        onClick={() => {
                                          if (!isPreviewEditing) return;
                                          if (previewDragSource) {
                                            commitPreviewMove(divId, division, is8amStart, divHas1230, previewDragSource, day, slot.time);
                                          } else if (isLockedCell) {
                                            setPreviewEditError(buildLockedSlotMessage(cell || 'This subject'));
                                          } else {
                                            setPreviewDragSource({ divId, day, startTime: slot.time, time: slot.time, isLab: isTwoHourBlock });
                                            setPreviewEditError(null);
                                          }
                                        }}
                                        className={`border border-gray-400 p-1 text-center align-middle transition-all ${filledClass}`}
                                      >
                                        {isPreviewEditing && (
                                          <div className="flex justify-end mb-0.5 print:hidden">
                                            {isLockedCell ? (
                                              <span
                                                className="inline-flex items-center gap-0.5 text-[9px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded"
                                                title={
                                                  isOpenElectiveSubject(cell?.subject) || String(cell?.groupName || '').trim().toLowerCase() === 'open elective'
                                                    ? 'Open Elective — Locked from moving or swapping'
                                                    : 'Configured via Dynamic Input — Locked from moving or swapping'
                                                }
                                              >
                                                <FiLock className="w-2.5 h-2.5" /> Locked
                                              </span>
                                            ) : (
                                              <span className="inline-flex items-center text-[9px] text-indigo-500 bg-indigo-50/80 px-1 rounded">
                                                <FiMove className="w-2.5 h-2.5" />
                                              </span>
                                            )}
                                          </div>
                                        )}
                                        {isLab && cell.subject?.subjectName && (
                                          <div className="font-semibold text-[10px] text-gray-700 print:text-[10.5px]">{cell.subject.subjectName}</div>
                                        )}
                                        <div className="font-bold text-[11px] text-gray-800 print:text-[12px]">
                                          {isLab ? labBatchLabel : (cell.subject?.subjectCode || '')}
                                          {roomString ? ` (${isLab ? roomString : `R N ${roomString}`})` : ''}
                                        </div>
                                        {isLab && cell.pairLabel && (
                                          <div className="text-[9px] font-bold text-indigo-700 print:text-[9.5px]">Batches: {cell.pairLabel}</div>
                                        )}
                                        {isLab && cell.startTime && cell.endTime && (
                                          <div className="text-[9px] font-semibold text-gray-600 print:text-[9.5px]">{cell.startTime}–{cell.endTime}</div>
                                        )}
                                        <div className="text-[10px] text-gray-600 mt-1 print:text-[10.5px] print:mt-0.5">{facNames}</div>
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                              </tbody>
                            </table>
                    </div>

                        {/* Faculty-Course-Credit Table (Same Page below Timetable) */}
                        <div data-pdf-courses-page="true" className="mt-8 border-t border-gray-200 pt-6 pdf-courses-section print:mt-3 print:pt-2">
                          <h3 className="text-base font-black text-gray-800 mb-3 text-center print:text-xs print:mb-1.5">Faculty - Course - Credit Mapping (Sem {previewSemester})</h3>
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
                                const previewFixedSlots = (allFixedTimings[previewSemester]?.[division.divisionName] || fixedTimings[division.divisionName] || {})[sub._id] || [];
                                const isPreviewDynMinor1 = (allEntryModes[previewSemester] || entryMode) === 'dynamic' && isMinorProject1Subject(sub, previewSemester, program || 'UG');
                                if (map.theory && !isPreviewDynMinor1) {
                                  const fac = faculties.find(f => f._id === map.theory);
                                  if (fac) instructors.push(fac.name);
                                }
                                if (Array.isArray(previewFixedSlots) && previewFixedSlots.length > 0) {
                                  previewFixedSlots.forEach(sl => {
                                    (sl?.labAssistants || []).forEach(id => {
                                      if (id) {
                                        const fac = faculties.find(f => f._id === id);
                                        if (fac && !instructors.includes(fac.name)) instructors.push(fac.name);
                                      }
                                    });
                                  });
                                }
                                if (map.lab && map.lab.length > 0) {
                                  map.lab.forEach(id => {
                                    if (id) {
                                      const fac = faculties.find(f => f._id === id);
                                      if (fac && !instructors.includes(fac.name)) instructors.push(fac.name);
                                    }
                                  });
                                }
                                const rawSchedForDiv = currentData?.rawSchedules?.[divId] || currentData?.rawSchedules?.[division.divisionName] || [];
                                rawSchedForDiv
                                  .filter(entry => String(entry?.subject?._id || entry?.subject) === String(sub._id))
                                  .forEach(entry => {
                                    getUniqueFacultyAndAssistantNames(entry).forEach(name => {
                                      if (name && !instructors.includes(name)) instructors.push(name);
                                    });
                                  });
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
          ) : (!program || !cycle) ? (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-12 text-center space-y-3">
              <div className="w-16 h-16 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto">
                <FiSettings size={28} />
              </div>
              <h3 className="text-lg font-extrabold text-gray-800">
                {!program ? 'Select Program Level (UG or PG)' : `Select ${program} Academic Cycle`}
              </h3>
              <p className="text-xs text-gray-500 max-w-md mx-auto leading-relaxed">
                {!program
                  ? 'Choose UG or PG in Setup & Cycle Control on the left to view Odd and Even academic cycles.'
                  : 'Manually select Odd Semester or Even Semester on the left before configuring semesters, mapping faculty, or generating timetables.'}
              </p>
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
                  {/* Timetable Entry Mode Toggle */}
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
                                : [1, 2, 3, 4].includes(parseInt(config.semester))
                                  ? 'Dynamic Entry: Day and Time dropdowns enabled for Mathematics, Chemistry and Physics (Semesters 1–4). All other subjects and lab rooms are scheduled automatically.'
                                  : 'Dynamic Entry: All subjects, labs and lab rooms are scheduled automatically by AI. Switch to Static Entry for manual scheduling.')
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
                          const semNum = parseInt(config.semester, 10);
                          const isDynMinorProj1 = entryMode === 'dynamic' && isMinorProject1Subject(sub, semNum, program || 'UG');
                          const isMajorProjSub = (program || 'UG') !== 'PG' && semNum === 7 && ((sub.subjectCode || '').toUpperCase().includes('22UCSL702') || (sub.subjectName || '').toLowerCase().includes('major project'));
                          const isMixed = !isDynMinorProj1 && hasTheory(sub) && hasLab(sub);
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
                                  {hasLab(sub) && !sub.isFullClassLab && !isMathsSubject(sub, semNum, program || 'UG') && !isMajorProjSub && !isDynMinorProj1 && (
                                    <div className="flex items-center gap-1.5 mt-2">
                                      <span className="text-[9px] text-gray-400 font-semibold uppercase tracking-wider">Batches:</span>
                                      <select
                                        className="p-0.5 bg-gray-50 border border-gray-200 rounded text-[10px] font-bold text-indigo-700 outline-none focus:border-indigo-400"
                                        value={sub.numberOfBatches || 1}
                                        onChange={e => handleSubjectBatchCountChange(sub._id, parseInt(e.target.value))}
                                      >
                                        {[1,2,3,4,5,6].map(n => <option key={n} value={n}>{n}</option>)}
                                      </select>
                                    </div>
                                  )}
                                </div>

                                {/* Faculty Selectors */}
                                <div className="md:w-2/3 grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {/* Theory */}
                                  {(sub.lectureHours > 0 || sub.tutorialHours > 0) && !isDynMinorProj1 && (
                                    <div className="md:col-span-2">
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
                                  
                                </div>
                              </div>

                              {/* Day + Time Dropdowns for Supported Semesters */}
                              {isEntryModeSupported(config.semester, program) && (() => {
                                const hasLabSlot = (sub.practicalHours || 0) > 0 || sub.subjectType === 'lab' || isDynMinorProj1;
                                const isManualSub = (program || 'UG') !== 'PG' && [1, 2, 3, 4].includes(semNum) && isMathematicsChemistryOrPhysics(sub, semNum);
                                const isSpecialDynamic = entryMode === 'dynamic' && isManualSub;
                                const theorySlotCount = getTheorySlotCountForSubject(sub, semNum, entryMode, program);
                                const showTheorySlots = theorySlotCount > 0 && (entryMode === 'static' || isSpecialDynamic);
                                const showLabSlot = hasLabSlot;
                                if (!showTheorySlots && !showLabSlot) return null;
                                const getLabTimeOptions = (semStart, day) => {
                                  if (day === 'Saturday') {
                                    return semStart === '08:00' ? ['08:00', '10:30'] : ['10:30'];
                                  }
                                  return semStart === '08:00'
                                    ? ['08:00', '10:30', '14:30']
                                    : ['10:30', '14:30'];
                                };
                                const addTwoHours = (t) => { const [h, m] = t.split(':').map(Number); const total = h * 60 + m + 120; return `${String(Math.floor(total / 60)).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`; };
                                const labSlotIndex = theorySlotCount; // Lab slot stored after theory slots
                                const labBatchNames = showLabSlot
                                  ? getLabBatchNames(sub, div.name, semNum, program, entryMode)
                                  : [];
                                const labSessionsPerBatch = isSpecialDynamic && showLabSlot
                                  ? Math.max(1, Math.ceil((Number(sub.practicalHours) || 0) / 2))
                                  : (showLabSlot ? 1 : 0);
                                const numTheorySessions = theorySlotCount;
                                const totalSlots = (showTheorySlots ? numTheorySessions : 0) + (labBatchNames.length * labSessionsPerBatch);
                                const hasBatchDetails = labBatchNames.some(b => b !== 'Full Class');

                                const renderTheorySlotCard = (i) => {
                                  const clashMsg = isSpecialDynamic ? checkManualSlotClash(div.name, sub._id, i) : null;
                                  return (
                                    <div key={`theory-${i}`} className={`bg-white p-2.5 rounded-lg border shadow-xs flex flex-col gap-1.5 ${clashMsg ? 'border-red-300 bg-red-50/20' : (isSpecialDynamic ? 'border-indigo-200' : 'border-indigo-100')}`}>
                                      <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-bold text-gray-700 flex items-center gap-1">
                                          {isSpecialDynamic ? `Credit ${i + 1}` : (hasLabSlot ? `Theory Slot ${i + 1}` : `Slot ${i + 1}`)}
                                          {isSpecialDynamic && (
                                            <span className="text-[9px] bg-indigo-50 text-indigo-600 px-1.5 py-0.2 rounded border border-indigo-200 font-bold">1 hr</span>
                                          )}
                                        </span>
                                        {clashMsg && (
                                          <span className="text-[9px] text-red-600 font-semibold bg-red-100/80 px-1 rounded flex items-center gap-0.5" title={clashMsg}>
                                            <FiAlertTriangle className="text-[10px]" /> Clash
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex gap-1.5">
                                        <select
                                          className={`w-1/2 p-1.5 bg-gray-50 border rounded text-xs font-medium outline-none text-gray-800 ${clashMsg ? 'border-red-400 focus:border-red-500' : 'border-gray-200 focus:border-indigo-500'}`}
                                          value={fixedTimings[div.name]?.[sub._id]?.[i]?.day || ''}
                                          onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'day', e.target.value)}
                                        >
                                          <option value="">Day</option>
                                          <option value="N/A">{entryMode === 'dynamic' ? 'NA' : 'N/A'}</option>
                                          <option value="Monday">Mon</option>
                                          <option value="Tuesday">Tue</option>
                                          <option value="Wednesday">Wed</option>
                                          <option value="Thursday">Thu</option>
                                          <option value="Friday">Fri</option>
                                          <option value="Saturday">Sat</option>
                                        </select>
                                        <select
                                          className={`w-1/2 p-1.5 bg-gray-50 border rounded text-xs font-medium outline-none text-gray-800 ${clashMsg ? 'border-red-400 focus:border-red-500' : 'border-gray-200 focus:border-indigo-500'}`}
                                          value={fixedTimings[div.name]?.[sub._id]?.[i]?.time || ''}
                                          onChange={e => handleFixedTimingChange(div.name, sub._id, i, 'time', e.target.value)}
                                        >
                                          <option value="">Time</option>
                                          <option value="N/A">{entryMode === 'dynamic' ? 'NA' : 'N/A'}</option>
                                          {Array.from(new Set([
                                            ...(startTime === '08:00'
                                              ? ["08:00", "09:00", "10:30", "11:30", "14:30", "15:30"]
                                              : ["09:00", "10:30", "11:30", "12:30", "14:30", "15:30"]),
                                            ...(fixedTimings[div.name]?.[sub._id]?.[i]?.time ? [fixedTimings[div.name][sub._id][i].time] : [])
                                          ])).sort().map(t => (
                                            <option key={t} value={t}>{isSpecialDynamic ? formatSlotLabel(t) : t}</option>
                                          ))}
                                        </select>
                                      </div>
                                      {clashMsg && (
                                        <span className="text-[9px] text-red-600 font-medium leading-tight">
                                          {clashMsg}
                                        </span>
                                      )}
                                    </div>
                                  );
                                };

                                const pairwiseMeta = getSem56PairwiseLabMeta(subjects, semNum, entryMode, program);
                                const isPairwiseSem56 = showLabSlot && pairwiseMeta.isActive && pairwiseMeta.labIds.has(String(sub._id));
                                const pairwiseCombos = isPairwiseSem56 ? pairwiseMeta.getLabOrderForSubject(sub._id, div.name) : null;

                                const renderLabBatchCard = (batchName, batchIndex, sessIdx = 0, pairInfo = null) => {
                                  const slotIndex = labSlotIndex + (batchIndex * labSessionsPerBatch) + sessIdx;
                                  const batchTiming = fixedTimings[div.name]?.[sub._id]?.[slotIndex] || {};
                                  const labTimeOptions = getLabTimeOptions(startTime, batchTiming.day);
                                  const allowManualLabDropdowns = entryMode === 'static' || isSpecialDynamic;
                                  const labClashMsg = isSpecialDynamic ? checkManualSlotClash(div.name, sub._id, slotIndex) : null;
                                  return (
                                    <div key={`lab-${batchName}-${sessIdx}`} className={`bg-white p-2.5 rounded-lg border shadow-xs flex flex-col gap-1.5 ${labClashMsg ? 'border-red-300 bg-red-50/20' : 'border-purple-200'}`}>
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-[10px] font-bold text-purple-700 flex items-center gap-1">
                                          {pairInfo
                                            ? `Lab Slot ${pairInfo.slotNum}: ${pairInfo.pairLabel} (${sub.subjectName} · ${pairInfo.batch})`
                                            : `${sub.subjectName} · ${batchName === 'Full Class' ? 'Full Class' : batchName}${labSessionsPerBatch > 1 ? ` (Lab ${sessIdx + 1})` : ''}`}
                                          <span className="text-[9px] bg-purple-50 text-purple-600 px-1 rounded border border-purple-200 font-semibold">2 hrs</span>
                                        </span>
                                        {labClashMsg && (
                                          <span className="text-[9px] text-red-600 font-semibold bg-red-100/80 px-1 rounded flex items-center gap-0.5" title={labClashMsg}>
                                            <FiAlertTriangle className="text-[10px]" /> Clash
                                          </span>
                                        )}
                                      </div>
                                      {allowManualLabDropdowns ? (
                                        <div className="flex gap-1.5">
                                          <select
                                            className={`w-1/2 p-1.5 bg-gray-50 border rounded text-xs font-medium outline-none text-gray-800 ${labClashMsg ? 'border-red-400 focus:border-red-500' : 'border-purple-200 focus:border-purple-500'}`}
                                            value={batchTiming.day || ''}
                                            onChange={e => handleFixedTimingChange(div.name, sub._id, slotIndex, 'day', e.target.value, batchName)}
                                          >
                                            <option value="">Day</option>
                                            {entryMode === 'dynamic' && <option value="N/A">NA</option>}
                                            <option value="Monday">Mon</option>
                                            <option value="Tuesday">Tue</option>
                                            <option value="Wednesday">Wed</option>
                                            <option value="Thursday">Thu</option>
                                            <option value="Friday">Fri</option>
                                            <option value="Saturday">Sat</option>
                                          </select>
                                          <select
                                            className={`w-1/2 p-1.5 bg-gray-50 border rounded text-xs font-medium outline-none text-gray-800 ${labClashMsg ? 'border-red-400 focus:border-red-500' : 'border-purple-200 focus:border-purple-500'}`}
                                            value={batchTiming.time || ''}
                                            onChange={e => handleFixedTimingChange(div.name, sub._id, slotIndex, 'time', e.target.value, batchName)}
                                          >
                                            <option value="">Time (2-hr slot)</option>
                                            {entryMode === 'dynamic' && <option value="N/A">NA</option>}
                                            {Array.from(new Set([
                                              ...labTimeOptions,
                                              ...(batchTiming.time ? [batchTiming.time] : [])
                                            ])).sort().map(t => (
                                              <option key={t} value={t}>{t} – {addTwoHours(t)}</option>
                                            ))}
                                          </select>
                                        </div>
                                      ) : (
                                        <div className="flex items-center justify-between px-2.5 py-1.5 bg-indigo-50/70 border border-indigo-200/60 rounded-md text-[10px] text-indigo-800 font-semibold mb-1">
                                          <span className="flex items-center gap-1.5">
                                            <FiClock className="text-indigo-600" /> Auto-Scheduled Day & Time
                                          </span>
                                          <span className="text-[9px] bg-indigo-200/80 text-indigo-900 px-1.5 py-0.5 rounded font-bold">2 Consecutive Hours</span>
                                        </div>
                                      )}
                                      {labClashMsg && (
                                        <span className="text-[9px] text-red-600 font-medium leading-tight">
                                          {labClashMsg}
                                        </span>
                                      )}
                                      {(batchName !== 'Full Class' || isManualLabAssistant1Subject(sub)) && (() => {
                                        const rawSavedAssts = Array.isArray(batchTiming.labAssistants) ? batchTiming.labAssistants : [];
                                        const nonEmptyAsstsCount = rawSavedAssts.filter(Boolean).length;
                                        const assistantCount = Math.max(
                                          1,
                                          Math.min(5, Number(batchTiming.labAssistantCount) || Math.max(2, nonEmptyAsstsCount))
                                        );
                                        const normalizedAssistants = Array.from({ length: assistantCount }, (_, idx) => rawSavedAssts[idx] || '');

                                        const renderAssistantTrigger = (roleIndex, badgeText) => {
                                          const selectedId = normalizedAssistants[roleIndex - 1] || '';
                                          const asstOptions = getLabAssistantOptions(
                                            roleIndex,
                                            div.name,
                                            sub._id,
                                            normalizedAssistants
                                          );
                                          const selectedOpt = asstOptions.find(o => o.value === selectedId) || null;
                                          const selectedFac = selectedId ? faculties.find(f => f._id === selectedId) : null;
                                          const displayName = selectedOpt?.name || selectedFac?.name || '';
                                          return (
                                            <div key={`asst-${roleIndex}`} className="block text-[9px] font-semibold text-gray-500">
                                              <div className="flex items-center gap-1">
                                                <span>Lab Assistant {roleIndex}</span>
                                                <span className="text-[8px] bg-purple-50 text-purple-600 px-1 rounded border border-purple-200 font-semibold">{badgeText}</span>
                                              </div>
                                              <div className="mt-0.5 flex items-center gap-1">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setLabAsstSearch('');
                                                    setLabAsstModal({
                                                      roleIndex,
                                                      divName: div.name,
                                                      subjectId: sub._id,
                                                      subjectCode: sub.subjectCode,
                                                      subjectName: sub.subjectName,
                                                      batchName: pairInfo ? pairInfo.pairLabel : batchName,
                                                      targetBatchKey: batchName,
                                                      slotIndex,
                                                      assistantCount,
                                                      currentAssistants: [...normalizedAssistants]
                                                    });
                                                  }}
                                                  className={`flex-1 min-w-0 min-h-[28px] px-2 py-1 rounded border text-left text-[10px] flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                                                    displayName
                                                      ? 'bg-purple-50/50 border-purple-300 text-gray-800 hover:bg-purple-50 font-semibold'
                                                      : 'bg-white border-gray-300 text-gray-400 hover:border-purple-400 hover:text-gray-600 font-medium'
                                                  }`}
                                                  title={displayName ? `${displayName}${selectedOpt?.hasExperience ? ' (Has Experience)' : ''}` : `Click to select Lab Assistant ${roleIndex}`}
                                                >
                                                  <span className="truncate">
                                                    {displayName || `Select Asst ${roleIndex}...`}
                                                  </span>
                                                  <span className="text-[9px] text-purple-600 font-bold shrink-0">Choose</span>
                                                </button>
                                                {selectedId && (
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      const assistants = [...normalizedAssistants];
                                                      assistants[roleIndex - 1] = '';
                                                      handleFixedTimingChange(div.name, sub._id, slotIndex, 'labAssistants', assistants, batchName);
                                                    }}
                                                    className="min-h-[28px] px-1.5 bg-gray-100 hover:bg-red-50 text-gray-500 hover:text-red-600 border border-gray-200 hover:border-red-200 rounded text-[10px] font-bold transition-colors cursor-pointer"
                                                    title={`Clear Lab Assistant ${roleIndex}`}
                                                  >
                                                    ✕
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                          );
                                        };

                                        return (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
                                          <label className="block text-[9px] font-semibold text-gray-500 sm:col-span-2">
                                            <span>Number of Lab Assistants</span>
                                            <select
                                              className="mt-0.5 w-full p-1.5 bg-gray-50 border border-purple-200 rounded text-[10px] font-bold outline-none focus:border-purple-500 text-gray-800"
                                              value={assistantCount}
                                              onChange={e => handleLabAssistantCountChange(div.name, sub._id, slotIndex, e.target.value, batchName)}
                                            >
                                              {[1, 2, 3, 4, 5].map(num => (
                                                <option key={num} value={num}>
                                                  {num} {num === 1 ? 'Lab Assistant' : 'Lab Assistants'}
                                                </option>
                                              ))}
                                            </select>
                                          </label>
                                          {/* Lab Assistant 1 - same modal selector for standalone labs/projects, auto from theory faculty otherwise */}
                                          {isManualLabAssistant1Subject(sub) ? (
                                            renderAssistantTrigger(1, 'Manual')
                                          ) : (
                                            <label className="block text-[9px] font-semibold text-gray-500">
                                              Lab Assistant 1
                                              <span className="ml-1 text-[8px] bg-blue-50 text-blue-600 px-1 rounded border border-blue-200 font-semibold">Auto</span>
                                              {(() => {
                                                const theorySub2 = findCorrespondingTheorySubject(sub, subjects);
                                                const theoryId2 = theorySub2 ? facultyMapping[div.name]?.[theorySub2._id]?.theory : facultyMapping[div.name]?.[sub._id]?.theory;
                                                const theoryT2 = faculties.find(f => f._id === theoryId2);
                                                return (
                                                  <div className="mt-0.5 w-full px-2 py-1 bg-blue-50 border border-blue-200 rounded text-[10px] font-semibold text-blue-900 min-h-[28px] flex items-center">
                                                    {theoryT2 ? theoryT2.name : <span className="text-gray-400 italic font-normal">Theory not assigned</span>}
                                                  </div>
                                                );
                                              })()}
                                            </label>
                                          )}
                                          {/* Dynamically render Lab Assistant 2, 3, 4, 5 based on selected Number of Lab Assistants */}
                                          {Array.from({ length: Math.max(0, assistantCount - 1) }, (_, idx) => {
                                            const roleNum = idx + 2;
                                            return renderAssistantTrigger(roleNum, roleNum === 2 ? 'Ranked' : 'Additional');
                                          })}
                                          {entryMode === 'static' ? (
                                            <label className="block text-[9px] font-semibold text-gray-500">
                                              Lab Room
                                              <select
                                                className="mt-0.5 w-full p-1.5 bg-gray-50 border border-purple-200 rounded text-[10px] font-medium outline-none focus:border-purple-500 text-gray-800"
                                                value={batchTiming.labRoom || ''}
                                                onChange={e => handleFixedTimingChange(div.name, sub._id, slotIndex, 'labRoom', e.target.value, batchName)}
                                              >
                                                <option value="">— select room —</option>
                                                {labs.map(lab => (
                                                  <option key={lab._id} value={lab._id}>{lab.labName}</option>
                                                ))}
                                              </select>
                                            </label>
                                          ) : (
                                            <div className="flex flex-col justify-center sm:col-span-2">
                                              <span className="block text-[9px] font-semibold text-gray-500">
                                                Lab Room
                                                <span className="ml-1 text-[8px] bg-emerald-50 text-emerald-600 px-1 rounded border border-emerald-200 font-semibold">Auto</span>
                                              </span>
                                              <div className="mt-0.5 px-2 py-1 bg-emerald-50/70 border border-emerald-200/80 rounded text-[10px] font-bold text-emerald-900 min-h-[28px] flex items-center justify-between gap-2">
                                                <span className="truncate">Auto-Allocated Room</span>
                                                <span className="text-[8px] bg-emerald-200/80 text-emerald-950 px-1.5 py-0.5 rounded font-semibold shrink-0">MongoDB Verified</span>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                        );
                                      })()}
                                    </div>
                                  );
                                };

                                return (
                                  <div className="mt-4 pt-3 border-t border-gray-200/80 bg-white/60 -mx-5 -mb-5 p-4 rounded-b-xl">
                                    {isSpecialDynamic ? (
                                      <>
                                        {showTheorySlots && (
                                          <div>
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                              <label className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
                                                <FiClock className="text-indigo-600" /> Theory Input • Manual Credit Scheduling ({numTheorySessions} Hour{numTheorySessions > 1 ? 's' : ''} • 1 hr each)
                                              </label>
                                              <span className="text-[10px] text-gray-500 font-medium">
                                                • L:{sub.lectureHours || 0} T:{sub.tutorialHours || 0} P:{sub.practicalHours || 0} (Cr:{sub.credits || 0}) • Select independent Day & Time per hour
                                              </span>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 items-start">
                                              {Array.from({ length: numTheorySessions }).map((_, i) => renderTheorySlotCard(i))}
                                            </div>
                                          </div>
                                        )}
                                        {showLabSlot && (
                                          <div className={showTheorySlots ? 'mt-3 pt-3 border-t border-purple-200/70' : ''}>
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                              <label className="text-[11px] font-extrabold text-purple-900 uppercase tracking-wider flex items-center gap-1.5">
                                                <FiClock className="text-purple-600" /> Lab Input • Lab Scheduling ({labBatchNames.length * labSessionsPerBatch} Session{labBatchNames.length * labSessionsPerBatch > 1 ? 's' : ''} • 2 hrs each)
                                              </label>
                                              <span className="text-[10px] text-gray-500 font-medium">
                                                • P:{sub.practicalHours || 0} • Select Day & Starting Time (2 Consecutive Hours)
                                              </span>
                                            </div>
                                            <div className={`grid grid-cols-1 ${hasBatchDetails ? 'md:grid-cols-2 gap-3' : 'sm:grid-cols-2 lg:grid-cols-3 gap-2.5'} items-start`}>
                                              {labBatchNames.map((batchName, batchIndex) =>
                                                Array.from({ length: labSessionsPerBatch }).map((_, sessIdx) =>
                                                  renderLabBatchCard(batchName, batchIndex, sessIdx)
                                                )
                                              )}
                                            </div>
                                          </div>
                                        )}
                                      </>
                                    ) : (
                                      <>
                                        {showTheorySlots && (
                                          <div>
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                              <label className="text-[11px] font-extrabold text-indigo-900 uppercase tracking-wider flex items-center gap-1.5">
                                                <FiClock className="text-indigo-600" /> {entryMode === 'static' ? `Theory Slots (${numTheorySessions} slot${numTheorySessions > 1 ? 's' : ''})` : `Day & Time Slots (${totalSlots} slot${totalSlots > 1 ? 's' : ''} • ${sub.credits || totalSlots} Credit${totalSlots > 1 ? 's' : ''})`}
                                              </label>
                                              <span className="text-[10px] text-gray-500 font-medium">
                                                {entryMode === 'static'
                                                  ? `• L:${sub.lectureHours || 0} T:${sub.tutorialHours || 0} P:${sub.practicalHours || 0} (Cr:${sub.credits || 0}) • Fixed timings for Static Entry`
                                                  : '• Automatic Day & Time Scheduling Active (1 Theory Credit = 1 Hour Slot)'}
                                              </span>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 items-start">
                                              {Array.from({ length: numTheorySessions }).map((_, i) => renderTheorySlotCard(i))}
                                            </div>
                                          </div>
                                        )}
                                        {showLabSlot && (
                                          <div className={showTheorySlots ? 'mt-3 pt-3 border-t border-purple-200/70' : ''}>
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
                                              <label className="text-[11px] font-extrabold text-purple-900 uppercase tracking-wider flex items-center gap-1.5">
                                                <FiClock className="text-purple-600" /> {entryMode === 'static' ? 'Lab Slots & Assistants' : (isPairwiseSem56 ? 'Pairwise 3-Batch Lab Scheduling & Assistants' : 'Lab Configuration & Assistants')}
                                              </label>
                                              <span className="text-[10px] text-gray-500 font-medium">
                                                {entryMode === 'static'
                                                  ? `• P:${sub.practicalHours || 0} • Fixed timings for Static Entry`
                                                  : (isPairwiseSem56
                                                      ? `• ${pairwiseCombos.map(c => `Slot ${c.slotNum}: ${c.pairLabel}`).join(' • ')}`
                                                      : '• Automatic Day & Time Scheduling Active')}
                                              </span>
                                            </div>
                                            <div className={`grid grid-cols-1 ${hasBatchDetails ? 'md:grid-cols-2 gap-3' : 'sm:grid-cols-2 lg:grid-cols-3 gap-2.5'} items-start`}>
                                              {isPairwiseSem56
                                                ? pairwiseCombos.map((pairInfo, batchIndex) => renderLabBatchCard(pairInfo.batch, batchIndex, 0, pairInfo))
                                                : labBatchNames.map((batchName, batchIndex) => renderLabBatchCard(batchName, batchIndex, 0))}
                                            </div>
                                          </div>
                                        )}
                                      </>
                                    )}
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
