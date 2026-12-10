import React, { useState, useEffect, useCallback, useRef } from 'react';
import api from '../services/api';
import toast from 'react-hot-toast';
import { FiPlus, FiEdit2, FiTrash2, FiSearch, FiBookOpen, FiX, FiCheck } from 'react-icons/fi';

const DEPARTMENTS = ['CSE', 'Chemistry', 'Electrical / EEE', 'Mathematics', 'Physics', 'Others'];
const SUBJECT_TYPES = [
  { value: 'theory', label: 'Theory' },
  { value: 'lab', label: 'Laboratory' },
  { value: 'elective', label: 'Elective' },
  { value: 'project', label: 'Project' }
];

const SUBJECT_CATEGORIES = [
  'Compulsory Subject',
  'Elective 1',
  'Elective 2',
  'Elective 3',
  'Open Elective'
];

const Subjects = () => {
  const [activeProgram, setActiveProgram] = useState('UG'); // 'UG' or 'PG'
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSemFilter, setSelectedSemFilter] = useState('All');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('All');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const fetchSeqRef = useRef(0);

  // Form State
  const [formData, setFormData] = useState({
    subjectName: '',
    subjectCode: '',
    semester: 1,
    department: 'CSE',
    branch: 'CSE',
    subjectType: 'theory',
    credits: 3,
    lectureHours: 3,
    tutorialHours: 0,
    practicalHours: 0,
    numberOfBatches: 1,
    elective: false,
    subjectCategory: 'Compulsory Subject',
    isFullClassLab: false,
    program: 'UG'
  });

  const fetchSubjects = useCallback(async (prog = activeProgram, semFilter = selectedSemFilter) => {
    const reqId = ++fetchSeqRef.current;
    setLoading(true);
    try {
      const params = { program: prog };
      if (semFilter && semFilter !== 'All') {
        params.semester = Number(semFilter);
      }
      const res = await api.get('/subjects', { params });
      if (reqId !== fetchSeqRef.current) return;
      setSubjects(res.data.data || []);
    } catch (err) {
      if (reqId !== fetchSeqRef.current) return;
      console.error('Error fetching subjects', err);
      toast.error('Failed to load subjects from server');
    } finally {
      if (reqId === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [activeProgram, selectedSemFilter]);

  useEffect(() => {
    fetchSubjects(activeProgram, selectedSemFilter);
  }, [activeProgram, selectedSemFilter, fetchSubjects]);

  const handleProgramChange = (prog) => {
    if (prog === activeProgram) return;
    setActiveProgram(prog);
    if (prog === 'PG') {
      setSelectedSemFilter('1');
    } else {
      setSelectedSemFilter('All');
    }
    setSelectedDeptFilter('All');
    setSearchTerm('');
  };

  const handleAddClick = () => {
    setEditingSubject(null);
    const selectedSemester = selectedSemFilter !== 'All' ? Number(selectedSemFilter) : 1;
    setFormData({
      subjectName: '',
      subjectCode: '',
      semester: selectedSemester,
      department: 'CSE',
      branch: 'CSE',
      subjectType: 'theory',
      credits: 3,
      lectureHours: 3,
      tutorialHours: 0,
      practicalHours: 0,
      numberOfBatches: 1,
      elective: false,
      subjectCategory: 'Compulsory Subject',
      isFullClassLab: false,
      program: activeProgram
    });
    setIsModalOpen(true);
  };

  const handleEditClick = (sub) => {
    setEditingSubject(sub);
    const resolvedCategory = sub.subjectCategory || (sub.elective ? 'Elective 1' : 'Compulsory Subject');
    setFormData({
      subjectName: sub.subjectName || '',
      subjectCode: sub.subjectCode || '',
      semester: sub.semester || 1,
      department: sub.department || 'CSE',
      branch: sub.branch || 'CSE',
      subjectType: sub.subjectType || 'theory',
      credits: sub.credits !== undefined ? sub.credits : 3,
      lectureHours: sub.lectureHours || 0,
      tutorialHours: sub.tutorialHours || 0,
      practicalHours: sub.practicalHours || 0,
      numberOfBatches: sub.numberOfBatches || 1,
      elective: resolvedCategory !== 'Compulsory Subject',
      subjectCategory: resolvedCategory,
      isFullClassLab: Boolean(sub.isFullClassLab),
      program: sub.program || activeProgram
    });
    setIsModalOpen(true);
  };

  const handleDelete = async (id, name) => {
    if (window.confirm(`Are you sure you want to delete "${name}"? This action cannot be undone.`)) {
      try {
        await api.delete(`/subjects/${id}`);
        setSubjects(prev => prev.filter(s => s._id !== id));
        toast.success('Subject deleted successfully');
      } catch (err) {
        console.error('Delete error:', err);
        toast.error(err.response?.data?.error || 'Failed to delete subject');
      }
    }
  };

  const saveBatchCount = async (subject, count) => {
    try {
      const payload = {
        subjectCode: subject.subjectCode,
        subjectName: subject.subjectName,
        semester: subject.semester,
        department: subject.department,
        branch: subject.branch || 'CSE',
        subjectType: subject.subjectType,
        credits: subject.credits,
        lectureHours: subject.lectureHours || 0,
        tutorialHours: subject.tutorialHours || 0,
        practicalHours: subject.practicalHours || 0,
        numberOfBatches: Math.max(1, Number(count) || 1),
        subjectCategory: subject.subjectCategory || 'Compulsory Subject',
        elective: Boolean(subject.elective),
        isFullClassLab: Boolean(subject.isFullClassLab),
        program: subject.program || activeProgram
      };
      const res = await api.put(`/subjects/${subject._id}`, payload);
      setSubjects(prev => prev.map(item => item._id === subject._id ? res.data.data : item));
      toast.success('Lab batch count updated');
    } catch (err) {
      console.error('Batch count update error:', err);
      toast.error(err.response?.data?.errors?.[0]?.msg || err.response?.data?.error || 'Failed to update batch count');
    }
  };

  const handleCategoryChange = (category) => {
    setFormData(prev => ({
      ...prev,
      subjectCategory: category,
      elective: category !== 'Compulsory Subject'
    }));
  };

  const handleBatchCountChange = (count) => {
    setFormData(prev => ({ ...prev, numberOfBatches: Math.max(1, Number(count) || 1) }));
  };

  const handleTypeChange = (newType) => {
    setFormData(prev => {
      let l = prev.lectureHours;
      let p = prev.practicalHours;
      if (newType === 'lab') {
        if (p === 0) p = 2;
        if (l === 3) l = 0;
      } else if (newType === 'theory') {
        if (l === 0) l = 3;
        p = 0;
      }
      const isElec = newType === 'elective';
      return {
        ...prev,
        subjectType: newType,
        subjectCategory: isElec && prev.subjectCategory === 'Compulsory Subject' ? 'Elective 1' : prev.subjectCategory,
        elective: isElec ? true : prev.elective,
        lectureHours: l,
        practicalHours: p,
        numberOfBatches: newType === 'lab'
          ? ((prev.subjectType === 'lab' || Number(prev.practicalHours) > 0)
            ? prev.numberOfBatches
            : 1)
          : prev.numberOfBatches
      };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.subjectName.trim() || !formData.subjectCode.trim()) {
      return toast.error('Please enter subject name and code');
    }

    setSubmitting(true);
    try {
      const isElective = formData.subjectCategory && formData.subjectCategory !== 'Compulsory Subject';
      const payload = {
        subjectName: formData.subjectName.trim(),
        subjectCode: formData.subjectCode.trim().toUpperCase(),
        semester: Number(formData.semester),
        department: formData.department,
        branch: formData.branch || 'CSE',
        subjectType: formData.subjectType,
        credits: Number(formData.credits) || 0,
        lectureHours: Number(formData.lectureHours) || 0,
        tutorialHours: Number(formData.tutorialHours) || 0,
        practicalHours: Number(formData.practicalHours) || 0,
        ...((formData.subjectType === 'lab' || Number(formData.practicalHours) > 0)
          ? { numberOfBatches: Number(formData.numberOfBatches) || 1 }
          : {}),
        subjectCategory: formData.subjectCategory || (isElective ? 'Elective 1' : 'Compulsory Subject'),
        elective: Boolean(isElective),
        isFullClassLab: Boolean(formData.isFullClassLab),
        program: editingSubject?.program || formData.program || activeProgram
      };

      if (editingSubject) {
        const res = await api.put(`/subjects/${editingSubject._id}`, payload);
        const updated = res.data.data;
        if (selectedSemFilter === 'All' || Number(updated.semester) === Number(selectedSemFilter)) {
          setSubjects(prev => prev.map(s => s._id === editingSubject._id ? updated : s));
        } else {
          setSubjects(prev => prev.filter(s => s._id !== editingSubject._id));
        }
        toast.success('Subject updated successfully!');
      } else {
        const res = await api.post('/subjects', payload);
        const created = res.data.data;
        if (selectedSemFilter === 'All' || Number(created.semester) === Number(selectedSemFilter)) {
          setSubjects(prev => [...prev, created]);
        }
        toast.success('Subject added successfully!');
      }

      setIsModalOpen(false);
      setEditingSubject(null);
      await fetchSubjects(activeProgram, selectedSemFilter);
    } catch (err) {
      console.error('Save error:', err);
      const msg = err.response?.data?.errors?.[0]?.msg || err.response?.data?.error || 'Failed to save subject';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Filter logic
  const filteredSubjects = subjects.filter(s => {
    const term = searchTerm.toLowerCase();
    const matchesSearch = (s.subjectName || '').toLowerCase().includes(term) ||
                          (s.subjectCode || '').toLowerCase().includes(term) ||
                          (s.department || '').toLowerCase().includes(term);
    const matchesSem = selectedSemFilter === 'All' || Number(s.semester) === Number(selectedSemFilter);
    const matchesDept = selectedDeptFilter === 'All' || s.department === selectedDeptFilter;
    return matchesSearch && matchesSem && matchesDept;
  });

  return (
    <div className="space-y-6">
      {/* Header with Title and Add Subject Button, plus UG/PG Toggle at Top-Left */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          {/* UG / PG Toggle at top-left corner */}
          <div className="inline-flex p-1 bg-gray-100 rounded-xl border border-gray-200 self-start shadow-xs">
            <button
              type="button"
              onClick={() => handleProgramChange('UG')}
              className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all ${
                activeProgram === 'UG'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              UG
            </button>
            <button
              type="button"
              onClick={() => handleProgramChange('PG')}
              className={`px-4 py-1.5 rounded-lg text-xs font-black transition-all ${
                activeProgram === 'PG'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              PG
            </button>
          </div>

          <div>
            <h1 className="text-2xl font-bold text-gray-900">
              {activeProgram === 'UG' ? 'Subjects Management' : 'PG Subjects Management'}
            </h1>
            <p className="text-xs text-gray-500 mt-1">
              Configure {activeProgram} subjects, syllabus credit allocations, and departmental hours.
            </p>
          </div>
        </div>

        <button 
          onClick={handleAddClick}
          className="flex items-center justify-center px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-sm shadow-blue-200 transition-colors"
          style={{ backgroundColor: '#2563eb', color: '#ffffff' }}
          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#1d4ed8')}
          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#2563eb')}
        >
          <FiPlus className="mr-2" size={16} /> Add Subject
        </button>
      </div>

      {/* Search & Filters */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 space-y-4">
        <div className="flex items-center bg-gray-50 px-4 py-2.5 rounded-xl border border-gray-200 focus-within:border-blue-500 transition-colors">
          <FiSearch className="text-gray-400 mr-2" size={18} />
          <input
            type="text"
            placeholder={`Search ${activeProgram} subjects by code, name, or department...`}
            className="w-full bg-transparent focus:outline-none text-sm font-medium text-gray-800"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        {/* Filters Row: Semesters & Departments */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
          {/* Semester Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-gray-400 mr-1">Semester:</span>
            {['All', ...Array.from({ length: activeProgram === 'PG' ? 4 : 8 }, (_, index) => index + 1)].map(sem => (
              <button
                key={sem}
                onClick={() => setSelectedSemFilter(sem.toString())}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                  selectedSemFilter === sem.toString()
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {sem === 'All' ? 'All Sems' : `S${sem}`}
              </button>
            ))}
          </div>

          {/* Department Filter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-gray-400">Dept:</span>
            <select
              value={selectedDeptFilter}
              onChange={(e) => setSelectedDeptFilter(e.target.value)}
              className="text-xs font-semibold bg-gray-100 border border-gray-200 rounded-lg px-2.5 py-1 text-gray-700 outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="All">All Departments</option>
              {DEPARTMENTS.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Subjects Table */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/80 border-b border-gray-100">
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider">Subject</th>
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider">Department</th>
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider text-center">Sem</th>
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider text-center">Type</th>
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider text-center">Hours (L-T-P)</th>
                <th className="px-3 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider text-center">Batches</th>
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider text-center">Credits</th>
                <th className="px-6 py-3.5 text-xs font-bold text-gray-500 uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-gray-400 font-medium animate-pulse">
                    Fetching subjects curriculum...
                  </td>
                </tr>
              ) : filteredSubjects.length === 0 ? (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-gray-400 font-medium">
                    No subjects found matching your filter criteria.
                  </td>
                </tr>
              ) : (
                filteredSubjects.map((sub) => (
                  <tr key={sub._id} className="hover:bg-blue-50/30 transition-colors group">
                    <td className="px-6 py-4">
                      <div className="flex items-center">
                        <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mr-3 border border-blue-100">
                          <FiBookOpen size={16} />
                        </div>
                        <div>
                          <div className="font-bold text-gray-900 text-sm flex items-center gap-2">
                            {sub.subjectName}
                            {((sub.subjectCategory && sub.subjectCategory !== 'Compulsory Subject') || sub.elective) && (
                              <span className="bg-amber-100 text-amber-800 text-[10px] font-extrabold px-1.5 py-0.5 rounded uppercase tracking-wide">
                                {sub.subjectCategory && sub.subjectCategory !== 'Compulsory Subject' ? sub.subjectCategory : 'ELECTIVE 1'}
                              </span>
                            )}
                            {sub.isFullClassLab && (
                              <span className="bg-purple-100 text-purple-700 text-[10px] font-extrabold px-1.5 py-0.5 rounded">
                                FULL CLASS LAB
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono font-semibold text-gray-400">{sub.subjectCode}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-xs font-bold text-gray-700 bg-gray-100 px-2 py-0.5 rounded-md">
                        {sub.department || 'CSE'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className="text-xs font-black text-indigo-700 bg-indigo-50 px-2 py-1 rounded-md">
                        Sem {sub.semester}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className={`px-2.5 py-1 text-[11px] font-extrabold rounded-md uppercase border ${
                        sub.subjectType === 'lab' 
                          ? 'bg-amber-50 text-amber-700 border-amber-200' 
                          : sub.subjectType === 'elective'
                          ? 'bg-purple-50 text-purple-700 border-purple-200'
                          : sub.subjectType === 'project'
                          ? 'bg-pink-50 text-pink-700 border-pink-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}>
                        {sub.subjectType}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center text-xs font-semibold text-gray-600">
                      {sub.lectureHours || 0} - {sub.tutorialHours || 0} - {sub.practicalHours || 0}
                    </td>
                    <td className="px-2 py-4 text-center">
                      {(sub.subjectType === 'lab' || (sub.practicalHours || 0) > 0) ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => saveBatchCount(sub, Math.max(1, Number(sub.numberOfBatches || 1) - 1))}
                            disabled={Number(sub.numberOfBatches || 1) <= 1}
                            aria-label={`Remove a batch from ${sub.subjectName}`}
                            className="w-6 h-6 rounded border border-gray-200 text-gray-500 hover:bg-gray-100 disabled:opacity-40"
                          >
                            −
                          </button>
                          <select
                            aria-label={`Number of batches for ${sub.subjectName}`}
                            value={sub.numberOfBatches || 1}
                            onChange={e => saveBatchCount(sub, e.target.value)}
                            className="w-14 p-1 bg-gray-50 border border-gray-200 rounded text-xs font-semibold text-gray-700 outline-none focus:border-blue-500"
                          >
                            {Array.from({ length: Number(sub.numberOfBatches || 1) }, (_, index) => index + 1).map(count => (
                              <option key={count} value={count}>{count}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => saveBatchCount(sub, Number(sub.numberOfBatches || 1) + 1)}
                            aria-label={`Add a batch to ${sub.subjectName}`}
                            className="w-6 h-6 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 font-bold"
                          >
                            +
                          </button>
                        </div>
                      ) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className="text-xs font-extrabold text-blue-900 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
                        {sub.credits}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right space-x-2">
                      <button 
                        onClick={() => handleEditClick(sub)}
                        title="Edit Subject"
                        className="p-1.5 text-blue-600 hover:text-blue-900 hover:bg-blue-50 rounded-lg transition-colors"
                      >
                        <FiEdit2 size={16} />
                      </button>
                      <button 
                        onClick={() => handleDelete(sub._id, sub.subjectName)}
                        title="Delete Subject"
                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <FiTrash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Subject Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-40 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="bg-white p-6 md:p-8 rounded-3xl shadow-2xl border border-gray-100 max-w-xl w-full relative animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-gray-100 mb-5">
              <h2 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                <FiBookOpen className="text-blue-600" />
                {editingSubject ? 'Edit Subject' : 'Add New Subject'}
              </h2>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
              >
                <FiX size={20} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Subject Name */}
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                  Subject Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Data Structures and Applications"
                  className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                  value={formData.subjectName}
                  onChange={(e) => setFormData({ ...formData, subjectName: e.target.value })}
                />
              </div>

              {/* Subject Code & Department */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                    Subject Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 22UCSC300"
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-mono font-medium uppercase outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                    value={formData.subjectCode}
                    onChange={(e) => setFormData({ ...formData, subjectCode: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                    Department <span className="text-red-500">*</span>
                  </label>
                  <select
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                    value={formData.department}
                    onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                  >
                    {DEPARTMENTS.map(dept => (
                      <option key={dept} value={dept}>{dept}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Semester, Subject Type & Credits */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                    Semester <span className="text-red-500">*</span>
                  </label>
                  <select
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                    value={formData.semester}
                    onChange={(e) => setFormData({
                      ...formData,
                      semester: Number(e.target.value),
                      numberOfBatches: formData.numberOfBatches
                    })}
                  >
                    {Array.from({ length: activeProgram === 'PG' ? 4 : 8 }, (_, index) => index + 1).map(s => (
                      <option key={s} value={s}>Semester {s}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                    Type <span className="text-red-500">*</span>
                  </label>
                  <select
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                    value={formData.subjectType}
                    onChange={(e) => handleTypeChange(e.target.value)}
                  >
                    {SUBJECT_TYPES.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                    Credits <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="15"
                    step="0.5"
                    required
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                    value={formData.credits}
                    onChange={(e) => setFormData({ ...formData, credits: e.target.value })}
                  />
                </div>
              </div>

              {/* Weekly Hours Breakdown: Lecture, Tutorial, Practical */}
              <div>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                  Weekly Hours Breakdown
                </label>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <span className="block text-[11px] font-bold text-gray-400 mb-1">Lecture (L)</span>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                      value={formData.lectureHours}
                      onChange={(e) => setFormData({ ...formData, lectureHours: e.target.value })}
                    />
                  </div>
                  <div>
                    <span className="block text-[11px] font-bold text-gray-400 mb-1">Tutorial (T)</span>
                    <input
                      type="number"
                      min="0"
                      max="10"
                      className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                      value={formData.tutorialHours}
                      onChange={(e) => setFormData({ ...formData, tutorialHours: e.target.value })}
                    />
                  </div>
                  <div>
                    <span className="block text-[11px] font-bold text-gray-400 mb-1">Practical (P)</span>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                      value={formData.practicalHours}
                      onChange={(e) => setFormData({ ...formData, practicalHours: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              {(formData.subjectType === 'lab' || Number(formData.practicalHours) > 0) && (
                <div>
                  <label className="block text-xs font-bold text-gray-600 uppercase mb-1.5">
                    Number of Batches
                  </label>
                  <select
                    className="w-full p-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all"
                    value={formData.numberOfBatches}
                    onChange={(e) => setFormData({ ...formData, numberOfBatches: Number(e.target.value) })}
                  >
                    {Array.from({ length: Number(formData.numberOfBatches) || 1 }, (_, index) => index + 1).map(count => (
                      <option key={count} value={count}>{count} {count === 1 ? 'batch' : 'batches'}</option>
                    ))}
                  </select>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-gray-500">
                      {Array.from({ length: Number(formData.numberOfBatches) || 1 }, (_, index) => `A${index + 1}`).join(', ')}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleBatchCountChange(Number(formData.numberOfBatches) + 1)}
                        className="text-[11px] font-bold text-blue-700 hover:text-blue-900"
                      >
                        + Add Batch
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBatchCountChange(Number(formData.numberOfBatches) - 1)}
                        disabled={Number(formData.numberOfBatches) <= 1}
                        className="text-[11px] font-bold text-gray-500 hover:text-gray-700 disabled:opacity-40"
                      >
                        Remove Batch
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Subject Category Dropdown */}
              <div className="pt-2 border-t border-gray-100">
                <label className="block text-xs font-bold text-gray-700 mb-1.5">
                  Subject Category
                </label>
                <select
                  value={formData.subjectCategory || 'Compulsory Subject'}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="w-full p-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-semibold text-gray-800 outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all cursor-pointer"
                >
                  {Array.from(new Set([...SUBJECT_CATEGORIES, formData.subjectCategory].filter(Boolean))).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-400 mt-1">
                  Subjects in the same elective group are scheduled simultaneously at non-overlapping slots.
                </p>
              </div>

              {/* Additional Options */}
              <div className="pt-1 space-y-2">

                {formData.subjectType === 'lab' && (
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={formData.isFullClassLab}
                      onChange={(e) => setFormData({ ...formData, isFullClassLab: e.target.checked })}
                      className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                    />
                    <span className="text-xs font-bold text-gray-700">Full Class Lab (Attended together without batch division)</span>
                  </label>
                )}
              </div>

              {/* Modal Footer Buttons */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex items-center justify-center px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-sm transition-colors disabled:opacity-50"
                  style={{ backgroundColor: '#2563eb', color: '#ffffff' }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#1d4ed8')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#2563eb')}
                >
                  <FiCheck className="mr-1.5" size={16} />
                  {submitting ? 'Saving...' : editingSubject ? 'Update Subject' : 'Save Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Subjects;
