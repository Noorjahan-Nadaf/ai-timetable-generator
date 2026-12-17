# /*
# *Examples:
#  *- Faculty double booking
#  *- Room double booking
#  *- Student batch overlap
#  *- Lab duration (2 hours)
#  *- Faculty workload limits
#  *- Unnecessary gaps
#  *- Valid time slots 
# */
import random
import time
import math
import re
import functools
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import List, Dict, Any, Optional

app = FastAPI(title="AI Timetable ML Engine")

class GenerationRequest(BaseModel):
    subjects: List[Dict[str, Any]]
    teachers: List[Dict[str, Any]]
    rooms: List[Dict[str, Any]]
    constraints: Dict[str, Any]
    facultyMapping: Dict[str, Any]
    divisions: Optional[List[Dict[str, Any]]] = [{"name": "DIV-A", "strength": 72}]
    facultyMaxWorkloads: Dict[str, float] = {}
    fixedTimings: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    entryMode: Optional[str] = "dynamic"
    semester: int = 1
    branch: str = "CSE"
    labsConfig: List[Dict[str, Any]] = [{"id": 1, "name": "Lab 1", "capacity": 30}, {"id": 2, "name": "Lab 2", "capacity": 30}]
    timetableRules: Optional[Dict[str, Any]] = None
    program: Optional[str] = "UG"
    startTime: Optional[str] = None
    inMemoryTimetables: Optional[List[Dict[str, Any]]] = None

DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
SLOTS = ["08:00", "09:00", "10:30", "11:30", "12:30", "14:30", "15:30"]

MAX_DAILY_WORKING_HOURS = 5

@functools.lru_cache(maxsize=2048)
def normalize_room_identifier(val):
    if not val:
        return ""
    s = str(val).lower()
    for word in ['room', 'hall']:
        s = s.replace(word, '')
    return s.replace('-', '').replace('_', '').replace(' ', '').strip()

def match_room_for_division(d, rooms, idx=0):
    assigned = d.get('assignedRoom') or d.get('rawRoomNumber')
    room_id = d.get('roomId')
    matched = None
    if room_id:
        matched = next((r for r in rooms if str(r.get('_id')) == str(room_id)), None)
    if not matched and assigned:
        norm_assigned = normalize_room_identifier(assigned)
        matched = next((r for r in rooms if normalize_room_identifier(r.get('roomNumber', '')) == norm_assigned), None)
        if not matched and 'seminar' in norm_assigned:
            matched = next((r for r in rooms if 'seminar' in normalize_room_identifier(r.get('roomNumber', ''))), None)
    if not matched and rooms:
        div_str = d.get('strength', 60)
        suitable = [r for r in rooms if r.get('capacity', 60) >= div_str]
        if suitable:
            matched = suitable[idx % len(suitable)]
    return matched

def format_room_display_name(rm):
    if not rm:
        return "No Room Assigned"
    rm_num = str(rm.get('roomNumber', '')).strip()
    if not rm_num:
        return "No Room Assigned"
    if 'seminar' in rm_num.lower():
        return "CSE Seminar Hall"
    if rm_num.lower().startswith('room') or rm_num.upper().startswith('pg') or rm_num.upper().startswith('r'):
        return rm_num
    return f"Room {rm_num}"

THEORY_END_TIMES = {
    0: "09:00",
    1: "10:00",
    2: "11:30",
    3: "12:30",
    4: "13:30",
    5: "15:30",
    6: "16:30"
}

LAB_END_TIMES = {
    0: "10:00",
    2: "12:30",
    3: "13:30",
    5: "16:30"
}

@functools.lru_cache(maxsize=64)
def _cached_semester_timing_config(semester: int = 1, start_time: Optional[str] = None):
    if start_time is not None and str(start_time).strip() != "":
        is_8am_start = ("8" in str(start_time))
    else:
        is_8am_start = int(semester) in [1, 2, 5]

    if is_8am_start:
        return (0, (0, 1, 2, 3, 5, 6), (0, 2, 5), (0, 1, 2, 3))
    return (1, (1, 2, 3, 4, 5, 6), (2, 5), (1, 2, 3, 4))

def get_semester_timing_config(semester: int = 1, start_time: Optional[str] = None):
    return _cached_semester_timing_config(int(semester) if semester is not None else 1, str(start_time) if start_time is not None else None)

def is_audit_extra_subject(sub):
    name = (sub.get('subjectName') or '').lower()
    code = str(sub.get('subjectCode') or '').upper()
    return any(k in name for k in ['uhv', 'human', 'universal', 'environment', 'evs', 'constitution', 'audit', 'value', 'kannada', 'cip']) or any(k in code for k in ['UHV', 'AECC', 'HS', 'EVS', 'CIP', 'KAN'])

def is_minor_or_major_project(subject):
    if not isinstance(subject, dict):
        return False
    name = (subject.get('subjectName') or '').lower()
    code = str(subject.get('subjectCode') or '').upper()
    return (
        'minor project' in name
        or 'major project' in name
        or '22UCSL505' in code
        or '22UCSL605' in code
        or '22UCSL702' in code
        or bool(re.search(r'\bminor\b', name))
    )

def is_minor_project_1(subject, semester, program="UG"):
    if not isinstance(subject, dict) or (program or "UG") == "PG":
        return False
    sem_num = int(semester) if str(semester).isdigit() else 0
    if sem_num != 5:
        return False
    name = (subject.get('subjectName') or '').lower()
    code = str(subject.get('subjectCode') or '').upper()
    return (
        '22UCSL505' in code
        or bool(re.search(r'minor\s*project\s*[–—-]?\s*i\b', name))
        or name.strip() == 'minor project'
    )

def is_physical_education_or_yoga_subject(subject):
    if not isinstance(subject, dict):
        return False
    name = (subject.get('subjectName') or subject.get('name') or '').lower()
    code = str(subject.get('subjectCode') or '').lower()
    dept = str(subject.get('department') or '').lower()
    return (
        'physical education' in name
        or 'yoga' in name
        or 'pyk' in code
        or 'physical education' in dept
    )

def get_subject_category(sub):
    cat = sub.get('subjectCategory')
    code = str(sub.get('subjectCode') or '').upper()
    name = str(sub.get('subjectName') or '').lower()

    if 'UCSO' in code or 'open elective' in name:
        return 'Open Elective'

    if cat and str(cat).strip() and str(cat).strip() != 'Compulsory Subject':
        return str(cat).strip()

    if sub.get('elective') or sub.get('subjectType') == 'elective' or 'UCSE' in code or 'PCSE' in code or 'program elective' in name or 'elective' in name:
        if 'elective 2' in name or 'pe-2' in name or 'pe 2' in name or 'e2' in code:
            return 'Program Elective 2'
        if 'elective 3' in name or 'pe-3' in name or 'pe 3' in name or 'e3' in code:
            return 'Program Elective 3'
        return 'Program Elective 1'

    return 'Compulsory Subject'

def normalize_batch_identifier(val):
    if not val:
        return ""
    return str(val).replace("-", "").replace("_", "").replace(" ", "").upper()

def get_lab_batch_count(subject):
    try:
        configured = int(subject.get('numberOfBatches'))
    except (TypeError, ValueError):
        configured = 0
    return max(1, configured)

def get_lab_supported_identifiers(lab):
    ids = set()
    for x in (lab.get('supportedSubjects') or []):
        if isinstance(x, dict):
            if x.get('_id'):
                ids.add(str(x.get('_id')).upper())
            if x.get('id'):
                ids.add(str(x.get('id')).upper())
            if x.get('subjectCode'):
                ids.add(str(x.get('subjectCode')).upper())
        elif x:
            ids.add(str(x).upper())
    for c in (lab.get('supportedSubjectCodes') or []):
        if c:
            ids.add(str(c).upper())
    return ids

def classify_subject_domain(subject):
    subj_n = (subject.get('subjectName') or subject.get('name') or '').lower()
    subj_c = str(subject.get('subjectCode') or '').lower()

    if is_physical_education_or_yoga_subject(subject):
        return 'physical_education'

    # Check domain-specific sciences and branches first using word boundaries/prefixes
    if re.search(r'\bchem', subj_n) or re.search(r'(?:^|[^a-z])ches?\d*', subj_c):
        return 'chemistry'
    if not re.search(r'\bphysical\b', subj_n) and (re.search(r'\bphys', subj_n) or re.search(r'(?:^|[^a-z])phys?\d*', subj_c)):
        return 'physics'
    if re.search(r'\bmath', subj_n) or re.search(r'^(?:ma|mat|umac)\d*|mats', subj_c):
        return 'math'
    if re.search(r'\bmech|\bcaed\b|\bdrawing\b', subj_n) or re.search(r'(?:^|[^a-z])(ced|me\d)', subj_c):
        return 'mechanical'
    if re.search(r'\bcivil', subj_n) or re.search(r'(?:^|[^a-z])cv\d', subj_c):
        return 'civil'
    if re.search(r'\b(electrical|electronics|circuit|eee|ece)\b', subj_n) or re.search(r'(?:^|[^a-z])(ee\d|eee|ece|esc142|esc243)', subj_c):
        return 'electrical'
    if (
        re.search(r'\b(c\s*prog|comput|programming|data\s*struct|digital\s*system|unix|shell|dbms|database|python|java|cloud|web\s*tech|algorithm|software|network|security|cns|aiml|iot|operating|compiler|oop|object\s*oriented|software\s*test|deep\s*learning|blockchain|cs|cse|it)\b', subj_n)
        or re.search(r'(?:^|[^a-z0-9])(?:22)?(?:ucs|pcs|pop|plc|cp|cs|it)[a-z]*\d*', subj_c)
    ):
        return 'computer'
    return None

def classify_lab_room_domain(lab):
    l_type = (lab.get('labType') or '').lower().strip()
    l_name = (lab.get('labName') or lab.get('name') or lab.get('roomNumber') or '').lower()

    if l_type:
        if 'chem' in l_type:
            return 'chemistry'
        if 'phys' in l_type:
            return 'physics'
        if 'math' in l_type:
            return 'math'
        if any(k in l_type for k in ['computer', 'cse', 'it', 'software', 'network', 'prog']):
            return 'computer'
        if any(k in l_type for k in ['elec', 'eee', 'ece']):
            return 'electrical'
        if 'mech' in l_type:
            return 'mechanical'
        if 'civil' in l_type:
            return 'civil'

    if re.search(r'\bchem', l_name):
        return 'chemistry'
    if re.search(r'\bphys', l_name):
        return 'physics'
    if re.search(r'\bmath', l_name):
        return 'math'
    if re.search(r'\bmech', l_name):
        return 'mechanical'
    if re.search(r'\bcivil', l_name):
        return 'civil'
    if re.search(r'\b(electr|eee|ece|circuit)', l_name):
        return 'electrical'
    if re.search(r'\b(cs|cse|comput|prog|cp|cc|ccf|it|software|network|iot|pg\s*comput)', l_name):
        return 'computer'
    return None

def get_candidate_lab_rooms(subject, labs_config, used_room_ids=None, required_capacity=30):
    if used_room_ids is None:
        used_room_ids = set()
    subj_id = str(subject.get('_id') or '').upper()
    subj_c = str(subject.get('subjectCode') or '').upper()
    subj_domain = classify_subject_domain(subject)

    def is_available_and_fits(lab):
        l_id = str(lab.get('_id') or lab.get('id') or '')
        l_name = (lab.get('labName') or lab.get('name') or lab.get('roomNumber') or '')
        l_cap = int(lab.get('capacity') or 30)
        if l_cap < required_capacity:
            return False
        norm_name = normalize_room_identifier(l_name or l_id)
        norm_id = normalize_room_identifier(l_id)
        if l_id in used_room_ids or norm_name in used_room_ids or (norm_id and norm_id in used_room_ids):
            return False
        return True

    avail_labs = [lab for lab in (labs_config or []) if is_available_and_fits(lab)]
    if not avail_labs:
        return []

    # 1. Primary priority: explicit domain / labType match
    matching = []
    if subj_domain:
        for lab in avail_labs:
            lab_domain = classify_lab_room_domain(lab)
            if lab_domain == subj_domain:
                matching.append(lab)
        # Math labs can fall back to computing/CCF labs if no dedicated Math lab is free
        if not matching and subj_domain == 'math':
            for lab in avail_labs:
                if classify_lab_room_domain(lab) == 'computer':
                    matching.append(lab)

    # 2. Second priority: supportedSubjects check
    if not matching:
        for lab in avail_labs:
            supp = get_lab_supported_identifiers(lab)
            if (subj_id and subj_id in supp) or (subj_c and subj_c in supp):
                matching.append(lab)

    # 3. Third priority: any available lab with capacity
    if not matching:
        matching = avail_labs

    return matching

def is_na_timing(timing):
    if not isinstance(timing, dict):
        return False
    d = str(timing.get('day') or '').strip().upper()
    t = str(timing.get('time') or '').strip().upper()
    return d in ('NA', 'N/A') or t in ('NA', 'N/A')

def is_open_elective_subject(subject):
    if not isinstance(subject, dict):
        return False
    return get_subject_category(subject) == 'Open Elective'

def is_lab_session_na(div_name, subject, batch_name, sess_idx=0, fixed_timings=None):
    sub_id = str(subject.get('_id') or subject.get('id') or '')
    subject_timings = (fixed_timings or {}).get(div_name, {}).get(sub_id, [])
    matching = [
        t for t in subject_timings
        if isinstance(t, dict) and normalize_batch_identifier(t.get('batch')) == normalize_batch_identifier(batch_name)
    ]
    if sess_idx < len(matching):
        return is_na_timing(matching[sess_idx])
    return False

def build_lab_group_sessions(division_name, division_letter, subject, semester, program, labs_config, fixed_timings=None, entry_mode="static"):
    subject_name = (subject.get('subjectName') or '').lower()
    subject_code = str(subject.get('subjectCode') or '').upper()
    is_math_lab = (program != 'PG') and (int(semester) in [1, 2, 3, 4]) and (
        'math' in subject_name or 'mathematic' in subject_name or 'umac' in subject_code or bool(re.match(r'^ma\d', subject_code, re.I))
    )
    is_major_project = int(semester) == 7 and ('22UCSL702' in subject_code or 'major project' in subject_name)
    is_minor_proj_1 = (entry_mode == "dynamic") and is_minor_project_1(subject, semester, program)
    is_full_class = subject.get('isFullClassLab', False) or is_math_lab or is_major_project or is_minor_proj_1
    batch_names = ['Full Class'] if is_full_class else [
        f"{division_letter}{index + 1}"
        for index in range(get_lab_batch_count(subject))
    ]
    prac_val = int(subject.get('practicalHours') or 0)
    sessions_per_batch = max(1, math.ceil(prac_val / 2)) if is_math_lab else 1
    div_offset_base = 0 if division_letter == 'A' else 2
    sub_offset = sum(ord(c) for c in str(subject.get('_id') or subject_code)) % max(1, len(labs_config or [1]))
    groups = []
    for batch_index, batch_name in enumerate(batch_names):
        subject_timings = (fixed_timings or {}).get(division_name, {}).get(str(subject.get('_id')), [])
        matching_batch_timings = [
            timing for timing in subject_timings
            if isinstance(timing, dict) and normalize_batch_identifier(timing.get('batch')) == normalize_batch_identifier(batch_name)
        ]
        for sess_idx in range(sessions_per_batch):
            if entry_mode == "dynamic" and is_lab_session_na(division_name, subject, batch_name, sess_idx, fixed_timings):
                continue
            batch_timing = matching_batch_timings[sess_idx] if sess_idx < len(matching_batch_timings) else (matching_batch_timings[0] if matching_batch_timings else {})
            selected_room_id = str(batch_timing.get('labRoom') or '')
            selected_norm = normalize_room_identifier(selected_room_id)
            lab_room = next((
                lab for lab in (labs_config or [])
                if selected_room_id and (
                    selected_room_id in {str(lab.get('_id') or ''), str(lab.get('id') or '')}
                    or (selected_norm and selected_norm in {
                        normalize_room_identifier(lab.get('_id')),
                        normalize_room_identifier(lab.get('id')),
                        normalize_room_identifier(lab.get('labName')),
                        normalize_room_identifier(lab.get('name')),
                        normalize_room_identifier(lab.get('roomNumber')),
                    })
                )
            ), None)
            explicit_room_locked = lab_room is not None
            if lab_room is None:
                candidates = get_candidate_lab_rooms(
                    subject, labs_config, used_room_ids=set(),
                    required_capacity=(60 if is_full_class else 30)
                )
                if not candidates and is_full_class:
                    candidates = get_candidate_lab_rooms(subject, labs_config, used_room_ids=set(), required_capacity=30)
                if candidates:
                    lab_room = candidates[(batch_index + div_offset_base + sub_offset + sess_idx) % len(candidates)]
                else:
                    lab_room = {
                        "id": batch_index + 1,
                        "name": f"Lab {batch_index + 1}",
                        "capacity": 30
                    }
            raw_asst_count = batch_timing.get('labAssistantCount') if isinstance(batch_timing, dict) else None
            explicit_assistants_static = [str(a) for a in (batch_timing.get('labAssistants') or []) if a]
            desired_asst_count = int(raw_asst_count) if raw_asst_count is not None and str(raw_asst_count).isdigit() and int(raw_asst_count) >= 1 else 2
            desired_asst_count = max(desired_asst_count, len(explicit_assistants_static))

            sess_suffix = f"_{sess_idx}" if sess_idx > 0 else ""
            lab_session = {
                "id": f"{division_name}_{subject.get('_id')}_{batch_name}{sess_suffix}",
                "subject": subject,
                "type": "lab",
                "duration": 2,
                "division": division_name,
                "batch": batch_name,
                "lab_session_index": sess_idx,
                "num_batches": len(batch_names),
                "assigned_lab": lab_room,
                "explicit_room_locked": explicit_room_locked,
                "desired_faculty_count": desired_asst_count,
                "assigned_faculty": list(dict.fromkeys(
                    ([batch_timing.get('labFaculty')] if batch_timing.get('labFaculty') else [])
                    + explicit_assistants_static
                )),
                "assigned_lab_faculty": batch_timing.get('labFaculty'),
                "assigned_lab_assistants": explicit_assistants_static,
                "explicit_assistants_locked": len(explicit_assistants_static) > 0
            }
            groups.append({
                "id": f"{division_name}_lab_{subject.get('_id')}_{batch_name}{sess_suffix}",
                "type": "lab_group",
                "duration": 2,
                "division": division_name,
                "sessions": [lab_session]
            })
    return groups

def is_math_chem_phys(sub, semester):
    sem_num = int(semester) if str(semester).isdigit() else 1
    if sem_num not in [1, 2, 3, 4]:
        return False
    if is_physical_education_or_yoga_subject(sub):
        return False
    name = ((sub.get('subjectName') or sub.get('name')) or '').lower()
    code = str(sub.get('subjectCode') or '').upper()
    return (
        'math' in name or
        code.startswith('MA') or
        'UMAC' in code or
        'chemistry' in name or
        'CHE' in code or
        'physics' in name or
        (bool(re.search(r'\bphys', name)) and 'physical' not in name) or
        'PHY' in code
    )

def select_lab_room_for_subsession(subject, labs_config, used_room_ids=None, required_capacity=30, div_offset=0):
    if used_room_ids is None:
        used_room_ids = set()
    matching = get_candidate_lab_rooms(subject, labs_config, used_room_ids=used_room_ids, required_capacity=required_capacity)

    if not matching:
        sub_title = subject.get('subjectName') or subject.get('name') or subject.get('subjectCode') or 'Lab'
        raise ValueError(f"No suitable lab room available for subject '{sub_title}' (Code: {subject.get('subjectCode', '')}, Required Capacity: {required_capacity}). Please configure available lab rooms in Infrastructure.")

    picked = matching[div_offset % len(matching)]
    p_id = str(picked.get('_id') or picked.get('id') or '')
    p_norm = normalize_room_identifier(picked.get('labName') or picked.get('name') or p_id)
    if p_id:
        used_room_ids.add(p_id)
        if normalize_room_identifier(p_id):
            used_room_ids.add(normalize_room_identifier(p_id))
    if p_norm:
        used_room_ids.add(p_norm)
    return picked

def make_sub_session(div_name, batch_name, subject, num_batches, lab_room, fixed_timings=None, faculty_mapping=None):
    sub_id = str(subject.get('_id') or subject.get('id') or '')
    subject_timings = (fixed_timings or {}).get(div_name, {}).get(sub_id, [])
    batch_timing = next((
        timing for timing in subject_timings
        if isinstance(timing, dict) and normalize_batch_identifier(timing.get('batch')) == normalize_batch_identifier(batch_name)
    ), {})

    fac_map = (faculty_mapping or {}).get(div_name, {}).get(sub_id, (faculty_mapping or {}).get(sub_id, {}))
    th_fac = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
    lab_facs = fac_map.get('lab', []) if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, list) else [])

    raw_asst_count = batch_timing.get('labAssistantCount') if isinstance(batch_timing, dict) else None
    explicit_assistants = [str(a) for a in (batch_timing.get('labAssistants') or []) if a]
    desired_count = int(raw_asst_count) if raw_asst_count is not None and str(raw_asst_count).isdigit() and int(raw_asst_count) >= 1 else 2

    assigned_faculty = []
    if batch_timing.get('labFaculty'):
        assigned_faculty.append(str(batch_timing.get('labFaculty')))
    elif th_fac:
        assigned_faculty.append(str(th_fac))

    if explicit_assistants:
        for aid in explicit_assistants:
            if aid not in assigned_faculty:
                assigned_faculty.append(aid)
    desired_count = max(desired_count, len(assigned_faculty))
    if lab_facs:
        for aid in lab_facs:
            if aid and str(aid) not in assigned_faculty and len(assigned_faculty) < desired_count:
                assigned_faculty.append(str(aid))

    return {
        "id": f"{div_name}_{sub_id}_{batch_name}",
        "subject": subject,
        "type": "lab",
        "duration": 2,
        "division": div_name,
        "batch": batch_name,
        "num_batches": num_batches,
        "assigned_lab": lab_room,
        "explicit_room_locked": bool(batch_timing.get('labRoom')),
        "desired_faculty_count": desired_count,
        "assigned_faculty": assigned_faculty,
        "assigned_lab_faculty": batch_timing.get('labFaculty') or (th_fac if th_fac else None),
        "assigned_lab_assistants": explicit_assistants or [aid for aid in assigned_faculty if aid != th_fac],
        "explicit_assistants_locked": len(explicit_assistants) > 0,
        "explicit_assistant_ids": explicit_assistants
    }

def build_dynamic_rotating_lab_groups(
    div_name,
    div_letter,
    semester,
    program,
    labs_config,
    full_class_labs,
    regular_labs,
    fixed_timings=None,
    faculty_mapping=None,
    teachers=None
):
    groups = []
    sem_num = int(semester) if str(semester).isdigit() else 1

    # 1. Full-class labs (e.g. Maths in Sem 1, Major Project in Sem 7)
    for sub in full_class_labs:
        groups.extend(build_lab_group_sessions(
            div_name,
            div_letter,
            sub,
            semester,
            program,
            labs_config,
            fixed_timings,
            entry_mode="dynamic"
        ))

    def matches_keywords(s, keywords):
        s_name = (s.get('subjectName') or '').lower()
        s_code = str(s.get('subjectCode') or '').upper()
        return any(k.lower() in s_name or k.upper() in s_code for k in keywords)

    # 2. Semester-specific dynamic rotating lab scheduling
    if sem_num == 1 and program != 'PG':
        chem_sub = next((s for s in regular_labs if matches_keywords(s, ['chem', 'ches'])), None)
        pop_sub = next((s for s in regular_labs if matches_keywords(s, ['c prog', 'pop', 'plc', 'cp'])), None)

        div_offset = 0 if div_letter == 'A' else 2
        if chem_sub and pop_sub:
            batches = [f"{div_letter}1", f"{div_letter}2"]
            # Slot Session 0: A1 gets Chem, A2 gets POP
            used_rooms_0 = set()
            chem_room_0 = select_lab_room_for_subsession(chem_sub, labs_config, used_rooms_0, div_offset=div_offset)
            pop_room_0 = select_lab_room_for_subsession(pop_sub, labs_config, used_rooms_0, div_offset=div_offset)

            s0_a1 = make_sub_session(div_name, batches[0], chem_sub, 2, chem_room_0, fixed_timings, faculty_mapping)
            s0_a2 = make_sub_session(div_name, batches[1], pop_sub, 2, pop_room_0, fixed_timings, faculty_mapping)
            slot0_sessions = []
            if not is_lab_session_na(div_name, chem_sub, batches[0], 0, fixed_timings):
                slot0_sessions.append(s0_a1)
            if not is_lab_session_na(div_name, pop_sub, batches[1], 0, fixed_timings):
                slot0_sessions.append(s0_a2)
            if slot0_sessions:
                groups.append({
                    "id": f"{div_name}_lab_rotating_sem1_slot0",
                    "type": "lab_group",
                    "duration": 2,
                    "division": div_name,
                    "sessions": slot0_sessions
                })

            # Slot Session 1: A1 gets POP, A2 gets Chem
            used_rooms_1 = set()
            pop_room_1 = select_lab_room_for_subsession(pop_sub, labs_config, used_rooms_1, div_offset=div_offset)
            chem_room_1 = select_lab_room_for_subsession(chem_sub, labs_config, used_rooms_1, div_offset=div_offset)

            s1_a1 = make_sub_session(div_name, batches[0], pop_sub, 2, pop_room_1, fixed_timings, faculty_mapping)
            s1_a2 = make_sub_session(div_name, batches[1], chem_sub, 2, chem_room_1, fixed_timings, faculty_mapping)
            slot1_sessions = []
            if not is_lab_session_na(div_name, pop_sub, batches[0], 0, fixed_timings):
                slot1_sessions.append(s1_a1)
            if not is_lab_session_na(div_name, chem_sub, batches[1], 0, fixed_timings):
                slot1_sessions.append(s1_a2)
            if slot1_sessions:
                groups.append({
                    "id": f"{div_name}_lab_rotating_sem1_slot1",
                    "type": "lab_group",
                    "duration": 2,
                    "division": div_name,
                    "sessions": slot1_sessions
                })

            for other_sub in regular_labs:
                if other_sub not in [chem_sub, pop_sub]:
                    groups.extend(build_lab_group_sessions(
                        div_name, div_letter, other_sub, semester, program, labs_config, fixed_timings, entry_mode="dynamic"
                    ))
            return groups

    elif sem_num == 3 and program != 'PG':
        ds_sub = next((s for s in regular_labs if matches_keywords(s, ['data struct', '300', '303'])), None)
        dsys_sub = next((s for s in regular_labs if matches_keywords(s, ['digital system', '301', '304'])), None)
        unix_sub = next((s for s in regular_labs if matches_keywords(s, ['unix', 'shell', '321'])), None)

        div_offset = 0 if div_letter == 'A' else 2
        if ds_sub and dsys_sub and unix_sub:
            rot_subs = [ds_sub, dsys_sub, unix_sub]
            batches = [f"{div_letter}1", f"{div_letter}2", f"{div_letter}3"]
            K = 3

            for slot_i in range(K):
                used_rooms = set()
                slot_sub_sessions = []
                for b_i in range(K):
                    sub_for_batch = rot_subs[(b_i + slot_i) % K]
                    room_for_sub = select_lab_room_for_subsession(sub_for_batch, labs_config, used_rooms, div_offset=div_offset)
                    slot_sub_sessions.append(
                        make_sub_session(div_name, batches[b_i], sub_for_batch, K, room_for_sub, fixed_timings, faculty_mapping)
                    )

                groups.append({
                    "id": f"{div_name}_lab_rotating_sem3_slot{slot_i}",
                    "type": "lab_group",
                    "duration": 2,
                    "division": div_name,
                    "sessions": slot_sub_sessions
                })

            for other_sub in regular_labs:
                if other_sub not in rot_subs:
                    groups.extend(build_lab_group_sessions(
                        div_name, div_letter, other_sub, semester, program, labs_config, fixed_timings, entry_mode="dynamic"
                    ))
            return groups

    elif sem_num in (5, 6) and program != 'PG':
        if sem_num == 5:
            active_regular = [s for s in regular_labs if not matches_keywords(s, ['digital image', 'image processing', '523'])]
            dbms_sub = next((s for s in active_regular if matches_keywords(s, ['dbms', 'database', '501', '504'])), None)
            python_sub = next((s for s in active_regular if matches_keywords(s, ['python', '503'])), None)
            pair_subs = [dbms_sub, python_sub] if (dbms_sub and python_sub) else active_regular[:2]
        else:
            active_regular = list(regular_labs)
            compulsory_labs = [s for s in active_regular if not s.get('elective')]
            pair_subs = compulsory_labs[:2] if len(compulsory_labs) >= 2 else active_regular[:2]

        div_offset = 0 if div_letter == 'A' else 2
        if len(pair_subs) == 2 and all(s is not None for s in pair_subs):
            batch_counts = [get_lab_batch_count(s) for s in pair_subs]
            if 3 in batch_counts:
                # Special pairwise 3-batch lab scheduling for UG Sem 5 & Sem 6 Dynamic Entry:
                # Slot 1: A1 + A2 (or B1 + B2), Slot 2: A2 + A3 (or B2 + B3), Slot 3: A3 + A1 (or B3 + B1)
                sub1, sub2 = pair_subs[0], pair_subs[1]
                pairwise_combos = [
                    (f"{div_letter}1", f"{div_letter}2"),
                    (f"{div_letter}2", f"{div_letter}3"),
                    (f"{div_letter}3", f"{div_letter}1"),
                ]
                for slot_i, (b_left, b_right) in enumerate(pairwise_combos):
                    used_rooms = set()
                    r_left = select_lab_room_for_subsession(sub1, labs_config, used_rooms, div_offset=div_offset + slot_i)
                    r_right = select_lab_room_for_subsession(sub2, labs_config, used_rooms, div_offset=div_offset + slot_i)
                    s_left = make_sub_session(div_name, b_left, sub1, 3, r_left, fixed_timings, faculty_mapping)
                    s_right = make_sub_session(div_name, b_right, sub2, 3, r_right, fixed_timings, faculty_mapping)
                    groups.append({
                        "id": f"{div_name}_lab_pairwise_sem{sem_num}_slot{slot_i}",
                        "type": "lab_group",
                        "duration": 2,
                        "division": div_name,
                        "pair_label": f"{b_left} + {b_right}",
                        "sessions": [s_left, s_right]
                    })
                for other_sub in active_regular:
                    if other_sub not in pair_subs:
                        groups.extend(build_lab_group_sessions(
                            div_name, div_letter, other_sub, semester, program, labs_config, fixed_timings, entry_mode="dynamic"
                        ))
                return groups

            if sem_num == 5:
                sub1, sub2 = pair_subs[0], pair_subs[1]
                batches = [f"{div_letter}1", f"{div_letter}2"]
                used_rooms_0 = set()
                r0_1 = select_lab_room_for_subsession(sub1, labs_config, used_rooms_0, div_offset=div_offset)
                r0_2 = select_lab_room_for_subsession(sub2, labs_config, used_rooms_0, div_offset=div_offset)
                s0_a1 = make_sub_session(div_name, batches[0], sub1, 2, r0_1, fixed_timings, faculty_mapping)
                s0_a2 = make_sub_session(div_name, batches[1], sub2, 2, r0_2, fixed_timings, faculty_mapping)
                groups.append({
                    "id": f"{div_name}_lab_rotating_sem5_slot0",
                    "type": "lab_group",
                    "duration": 2,
                    "division": div_name,
                    "sessions": [s0_a1, s0_a2]
                })

                used_rooms_1 = set()
                r1_1 = select_lab_room_for_subsession(sub2, labs_config, used_rooms_1, div_offset=div_offset)
                r1_2 = select_lab_room_for_subsession(sub1, labs_config, used_rooms_1, div_offset=div_offset)
                s1_a1 = make_sub_session(div_name, batches[0], sub2, 2, r1_1, fixed_timings, faculty_mapping)
                s1_a2 = make_sub_session(div_name, batches[1], sub1, 2, r1_2, fixed_timings, faculty_mapping)
                groups.append({
                    "id": f"{div_name}_lab_rotating_sem5_slot1",
                    "type": "lab_group",
                    "duration": 2,
                    "division": div_name,
                    "sessions": [s1_a1, s1_a2]
                })

                for other_sub in active_regular:
                    if other_sub not in pair_subs:
                        groups.extend(build_lab_group_sessions(
                            div_name, div_letter, other_sub, semester, program, labs_config, fixed_timings, entry_mode="dynamic"
                        ))
                return groups

    elif sem_num == 7 and program != 'PG':
        cns_sub = next((s for s in regular_labs if matches_keywords(s, ['cns', 'network security', '700', '701'])), None)
        div_offset = 0 if div_letter == 'A' else 2
        if cns_sub:
            cns_batches = [f"{div_letter}1", f"{div_letter}2", f"{div_letter}3"]
            used_cns_rooms = set()
            for b_idx, b_name in enumerate(cns_batches):
                try:
                    r = select_lab_room_for_subsession(cns_sub, labs_config, used_room_ids=used_cns_rooms, div_offset=div_offset + b_idx)
                except ValueError:
                    used_cns_rooms.clear()
                    r = select_lab_room_for_subsession(cns_sub, labs_config, used_room_ids=used_cns_rooms, div_offset=div_offset + b_idx)
                sess = make_sub_session(div_name, b_name, cns_sub, len(cns_batches), r, fixed_timings, faculty_mapping)
                groups.append({
                    "id": f"{div_name}_lab_{cns_sub.get('_id')}_{b_name}",
                    "type": "lab_group",
                    "duration": 2,
                    "division": div_name,
                    "sessions": [sess]
                })

            for other_sub in regular_labs:
                if other_sub != cns_sub:
                    groups.extend(build_lab_group_sessions(
                        div_name, div_letter, other_sub, semester, program, labs_config, fixed_timings, entry_mode="dynamic"
                    ))
            return groups

    for sub in regular_labs:
        groups.extend(build_lab_group_sessions(
            div_name, div_letter, sub, semester, program, labs_config, fixed_timings, entry_mode="dynamic"
        ))
    return groups

def pick_eligible_free_faculty(teachers, subject, busy_ids, faculty_hours_assigned, faculty_max_workloads, hours_needed=2):
    subj_domain = classify_subject_domain(subject)

    def get_t_id(t):
        return str(t.get('_id') or t.get('id') or '')

    def dept_matches(t):
        dept = (t.get('department') or '').lower()
        if subj_domain == 'physical_education':
            return 'physical education' in dept or 'physical_education' in dept
        if subj_domain == 'math':
            return 'math' in dept
        if subj_domain == 'physics':
            return 'phys' in dept and 'physical' not in dept
        if subj_domain == 'chemistry':
            return 'chem' in dept
        if subj_domain == 'electrical':
            return 'elec' in dept or 'eee' in dept
        if subj_domain == 'computer':
            return 'cse' in dept or 'comp' in dept or 'other' in dept or dept == ''
        return True

    candidates = [
        t for t in teachers
        if get_t_id(t)
        and get_t_id(t) not in busy_ids
        and (faculty_hours_assigned.get(get_t_id(t), 0) + hours_needed <= faculty_max_workloads.get(get_t_id(t), 16.0))
    ]
    dept_candidates = [t for t in candidates if dept_matches(t)]
    if dept_candidates:
        dept_candidates.sort(key=lambda t: (faculty_hours_assigned.get(get_t_id(t), 0), random.random()))
        return dept_candidates[0]
    if candidates:
        candidates.sort(key=lambda t: (faculty_hours_assigned.get(get_t_id(t), 0), random.random()))
        return candidates[0]
    # Fallback respecting slot availability first, even if workload near cap
    slot_free = [t for t in teachers if get_t_id(t) and get_t_id(t) not in busy_ids]
    dept_free = [t for t in slot_free if dept_matches(t)]
    pool = dept_free or slot_free
    return random.choice(pool) if pool else None

def _entry_is_project(entry):
    if not isinstance(entry, dict):
        return False
    sess = entry.get('session') or {}
    if sess.get('type') == 'lab_group':
        return any(is_minor_or_major_project(ss.get('subject')) for ss in sess.get('sessions', []))
    return is_minor_or_major_project(sess.get('subject'))

def score_project_slot(div_day_occ, day, slot_idx, duration, global_start_idx, allowed_theory_indices, saturday_valid_indices, repeat_day=False):
    classes_after = sum(1 for s in div_day_occ if s >= slot_idx + duration)
    classes_before = sum(1 for s in div_day_occ if s < slot_idx)
    is_8am = (global_start_idx == 0)
    day_allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if day == 'Saturday' else allowed_theory_indices
    if div_day_occ:
        b_mn, b_mx = min(div_day_occ), max(div_day_occ)
        before_gaps = len({s for s in day_allowed if b_mn <= s <= b_mx and (not is_8am or s != 4)} - div_day_occ)
    else:
        before_gaps = 0
    combined = div_day_occ | {slot_idx + off for off in range(duration)}
    a_mn, a_mx = min(combined), max(combined)
    after_gaps = len({s for s in day_allowed if a_mn <= s <= a_mx and (not is_8am or s != 4)} - combined)
    gaps_added = max(0, after_gaps - before_gaps)
    no_prior_penalty = 0 if classes_before > 0 else 1
    sat_penalty = 0 if day != 'Saturday' else 1
    return (classes_after, gaps_added, no_prior_penalty, sat_penalty, -slot_idx, 1 if repeat_day else 0)

def create_individual(sessions, teachers, faculty_mapping, rooms, fixed_timings, global_start_idx=0, semester=1, entry_mode="dynamic", divisions_info=None, start_time=None, program="UG", in_memory_bookings=None, faculty_max_workloads=None, labs_config=None):
    if faculty_max_workloads is None:
        faculty_max_workloads = {}
    timetable = []
    
    div_names = list(set(s.get('division', 'DIV-A') for s in sessions))
    divisions = [{'name': d} for d in div_names]
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    div_start_indices = {d: global_start_idx for d in div_names}

    # Map each division to an appropriate classroom
    div_info_list = divisions_info or divisions
    div_room_map = {}
    for idx, d in enumerate(div_info_list):
        d_name = d.get('name', f'DIV-{idx}')
        div_room_map[d_name] = match_room_for_division(d, rooms, idx)
    
    full_days_per_div = {}
    for div in div_names:
        num_full = random.choice([1, 2, 3])
        full_days_per_div[div] = set(random.sample(DAYS[:-1], num_full))
        
    occupied = {div['name']: set() for div in divisions}
    used_fixed = {div['name']: {} for div in divisions}
    reserved_fixed = {div['name']: set() for div in divisions}
    batch_occupied = set()
    full_class_occupied = set()

    # Track faculty and room bookings across all divisions and batches
    faculty_occupied = set()
    room_occupied = set()
    faculty_hours_assigned = {}

    # Pre-account for mapped theory/elective hours so unmapped lab selection respects teacher workload budgets
    for s in sessions:
        if s.get('type') == 'theory' and s.get('subject'):
            d_n = s.get('division', 'DIV-A')
            s_id = str(s['subject'].get('_id'))
            fm = faculty_mapping.get(d_n, {}).get(s_id, faculty_mapping.get(s_id, {}))
            th_f = fm.get('theory', '') if isinstance(fm, dict) else (fm if isinstance(fm, str) else '')
            if th_f:
                faculty_hours_assigned[str(th_f)] = faculty_hours_assigned.get(str(th_f), 0) + s.get('duration', 1)
        elif s.get('type') == 'elective_group':
            d_n = s.get('division', 'DIV-A')
            for sub in s.get('subjects', []):
                s_id = str(sub.get('_id'))
                fm = faculty_mapping.get(d_n, {}).get(s_id, faculty_mapping.get(s_id, {}))
                th_f = fm.get('theory', '') if isinstance(fm, dict) else (fm if isinstance(fm, str) else '')
                if th_f:
                    faculty_hours_assigned[str(th_f)] = faculty_hours_assigned.get(str(th_f), 0) + s.get('duration', 1)

    if in_memory_bookings:
        for (day, slot, t_id) in in_memory_bookings.get('teachers', set()):
            faculty_occupied.add((day, slot, t_id))
        for (day, slot, r_id) in in_memory_bookings.get('rooms', set()):
            room_occupied.add((day, slot, r_id))

    lab_subject_ids = {
        str(sub_session['subject'].get('_id'))
        for session in sessions
        if session.get('type') == 'lab_group'
        for sub_session in session.get('sessions', [])
    }
    
    for div_name, sub_timings in fixed_timings.items():
        if div_name not in reserved_fixed: continue
        for sub_id, slots in sub_timings.items():
            theory_slots = [
                f_slot for f_slot in slots
                if isinstance(f_slot, dict) and not (sub_id in lab_subject_ids and f_slot.get('batch'))
            ]
            is_minor = False
            for s in sessions:
                if s.get('type') == 'theory' and 'subject' in s:
                    if str(s['subject'].get('_id')) == sub_id:
                        if 'minor' in s['subject'].get('subjectName', '').lower():
                            is_minor = True
                            break
            fm = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
            fixed_th_f = fm.get('theory', '') if isinstance(fm, dict) else (fm if isinstance(fm, str) else '')
            for f_slot in theory_slots:
                f_day = f_slot.get('day', '')
                f_time = f_slot.get('time', '')
                if f_day in DAYS and f_time in SLOTS:
                    f_idx = SLOTS.index(f_time)
                    if f_day == 'Saturday' and f_idx not in saturday_valid_indices: continue
                    reserved_fixed[div_name].add((f_day, f_idx))
                    if fixed_th_f:
                        faculty_occupied.add((f_day, f_idx, str(fixed_th_f)))
                    if is_minor:
                        reserved_fixed[div_name].add((f_day, f_idx + 1))
                        if fixed_th_f:
                            faculty_occupied.add((f_day, f_idx + 1, str(fixed_th_f)))

    theories = [s for s in sessions if s['type'] == 'theory']
    labs = [s for s in sessions if s['type'] == 'lab_group']
    electives = [s for s in sessions if s['type'] == 'elective_group']

    def get_t_id(t):
        return str(t.get('_id') or t.get('id') or '')

    def is_room_busy_at_slots(rm_dict, occupied_slots, group_used_room_ids):
        if not rm_dict:
            return True
        r_id = str(rm_dict.get('_id') or rm_dict.get('id') or '')
        r_name = rm_dict.get('labName') or rm_dict.get('name') or rm_dict.get('roomNumber') or ''
        r_norm_name = normalize_room_identifier(r_name)
        r_norm_id = normalize_room_identifier(r_id)
        if (r_id and r_id in group_used_room_ids) or (r_norm_name and r_norm_name in group_used_room_ids) or (r_norm_id and r_norm_id in group_used_room_ids):
            return True
        for s_day, s_num in occupied_slots:
            if r_norm_id and (s_day, s_num, r_norm_id) in room_occupied:
                return True
            if r_norm_name and (s_day, s_num, r_norm_name) in room_occupied:
                return True
        return False

    def collect_slot_busy_room_ids(occupied_slots, group_used_room_ids):
        busy = set(group_used_room_ids)
        for s_day, s_num in occupied_slots:
            for (b_day, b_slot, b_rid) in room_occupied:
                if b_day == s_day and b_slot == s_num:
                    busy.add(b_rid)
        return busy

    def resolve_lab_resources_for_slot(session, div_name, occupied_slots=None, require_free=True, strict_assistants=True):
        group_teachers = []
        group_rooms = []
        used_fac_ids = set()
        used_room_ids = set()

        for sub_session in session['sessions']:
            sub_id = str(sub_session['subject'].get('_id'))
            is_full_class = (sub_session.get('batch') == 'Full Class')

            fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
            th_fac = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
            raw_assigned = [str(fid) for fid in sub_session.get('assigned_faculty', []) if fid]
            if th_fac and str(th_fac) not in raw_assigned:
                raw_assigned.insert(0, str(th_fac))
            mapped_ids = raw_assigned or (
                fac_map.get('lab', []) if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, list) else [])
            )
            desired_facs = int(sub_session.get('desired_faculty_count') or 2)
            needed_facs = max(desired_facs, len(dict.fromkeys([str(m) for m in raw_assigned if m])))

            slot_busy_facs = set(used_fac_ids)
            if occupied_slots and require_free:
                for s_day, s_num in occupied_slots:
                    for (f_day, f_slot, f_tid) in faculty_occupied:
                        if f_day == s_day and f_slot == s_num:
                            slot_busy_facs.add(f_tid)

            explicit_asst_set = {str(a) for a in (sub_session.get('assigned_lab_assistants') or []) if a}
            has_explicit_assts = bool(sub_session.get('explicit_assistants_locked')) and len(explicit_asst_set) > 0
            batch_faculty = []
            for m_idx, f_id in enumerate(mapped_ids):
                if len(batch_faculty) >= needed_facs:
                    break
                teacher = next((t for t in teachers if get_t_id(t) == str(f_id)), None)
                if not teacher:
                    continue
                tid = get_t_id(teacher)
                is_primary_or_explicit = (m_idx == 0) or (tid in explicit_asst_set) if has_explicit_assts else (m_idx == 0 or bool(sub_session.get('explicit_assistants_locked')))
                if tid in used_fac_ids:
                    if require_free and (strict_assistants or is_primary_or_explicit):
                        return None, None
                    continue
                if require_free and tid in slot_busy_facs:
                    if strict_assistants or is_primary_or_explicit:
                        return None, None
                    continue
                if not strict_assistants and not is_primary_or_explicit:
                    max_w = faculty_max_workloads.get(tid, 16.0)
                    if faculty_hours_assigned.get(tid, 0) + 2 > max_w:
                        continue
                batch_faculty.append(teacher)
                used_fac_ids.add(tid)
                slot_busy_facs.add(tid)

            while len(batch_faculty) < needed_facs:
                picked = pick_eligible_free_faculty(
                    teachers,
                    sub_session['subject'],
                    slot_busy_facs if require_free else used_fac_ids,
                    faculty_hours_assigned,
                    faculty_max_workloads,
                    hours_needed=2
                )
                if not picked:
                    if require_free:
                        return None, None
                    break
                tid = get_t_id(picked)
                batch_faculty.append(picked)
                used_fac_ids.add(tid)
                slot_busy_facs.add(tid)

            group_teachers.append(batch_faculty)

            # Room selection respecting availability, capacity, domain, and explicit locks
            assigned_lab = sub_session.get('assigned_lab')
            explicit_locked = bool(sub_session.get('explicit_room_locked'))
            lab_room = None

            if assigned_lab and isinstance(assigned_lab, dict):
                candidate_rm = {
                    "_id": str(assigned_lab.get('_id') or assigned_lab.get('id') or ''),
                    "labName": assigned_lab.get('labName') or assigned_lab.get('name') or assigned_lab.get('roomNumber') or 'Lab',
                    "roomNumber": assigned_lab.get('labName') or assigned_lab.get('name') or assigned_lab.get('roomNumber') or 'Lab',
                    "labType": assigned_lab.get('labType') or '',
                    "capacity": assigned_lab.get('capacity', 30)
                }
                if explicit_locked or not require_free or not occupied_slots:
                    if require_free and occupied_slots and is_room_busy_at_slots(candidate_rm, occupied_slots, used_room_ids):
                        return None, None
                    lab_room = candidate_rm
                else:
                    if not is_room_busy_at_slots(candidate_rm, occupied_slots, used_room_ids):
                        lab_room = candidate_rm

            if lab_room is None and labs_config:
                busy_here = collect_slot_busy_room_ids(occupied_slots or [], used_room_ids) if (require_free and occupied_slots) else set(used_room_ids)
                pref_cap = 60 if is_full_class else 30
                candidates = get_candidate_lab_rooms(sub_session['subject'], labs_config, used_room_ids=busy_here, required_capacity=pref_cap)
                if not candidates and is_full_class:
                    candidates = get_candidate_lab_rooms(sub_session['subject'], labs_config, used_room_ids=busy_here, required_capacity=30)
                if not candidates and not require_free:
                    candidates = get_candidate_lab_rooms(sub_session['subject'], labs_config, used_room_ids=used_room_ids, required_capacity=30)
                if candidates:
                    picked_lab = candidates[0]
                    lab_room = {
                        "_id": str(picked_lab.get('_id') or picked_lab.get('id') or ''),
                        "labName": picked_lab.get('labName') or picked_lab.get('name') or 'Lab',
                        "roomNumber": picked_lab.get('labName') or picked_lab.get('name') or 'Lab',
                        "labType": picked_lab.get('labType') or '',
                        "capacity": picked_lab.get('capacity', 30)
                    }

            if lab_room is None:
                busy_here = collect_slot_busy_room_ids(occupied_slots or [], used_room_ids) if (require_free and occupied_slots) else set(used_room_ids)
                avail_rooms = [
                    r for r in rooms
                    if str(r.get('_id')) not in busy_here
                    and normalize_room_identifier(r.get('roomNumber') or r.get('labName')) not in busy_here
                    and normalize_room_identifier(r.get('_id')) not in busy_here
                ]
                if avail_rooms:
                    lab_room = avail_rooms[0]
                elif not require_free:
                    lab_room = assigned_lab or (rooms[0] if rooms else {"_id": "r_default", "roomNumber": "Lab 101"})
                else:
                    return None, None

            r_id_str = str(lab_room.get('_id') or '')
            r_norm_str = normalize_room_identifier(lab_room.get('labName') or lab_room.get('roomNumber'))
            if r_id_str:
                used_room_ids.add(r_id_str)
                if normalize_room_identifier(r_id_str):
                    used_room_ids.add(normalize_room_identifier(r_id_str))
            if r_norm_str:
                used_room_ids.add(r_norm_str)
            group_rooms.append(lab_room)

        return group_teachers, group_rooms

    def mark_lab_booked(occupied_slots, div_name, is_full_class, batch_names, group_teachers, group_rooms, session_sub_ids):
        for slot in occupied_slots:
            if is_full_class:
                occupied[div_name].add(slot)
                full_class_occupied.add((div_name, slot))
            else:
                for b_name in batch_names:
                    batch_occupied.add((div_name, b_name, slot))
            for t_group in group_teachers:
                for t in (t_group if isinstance(t_group, list) else [t_group]):
                    t_id = get_t_id(t)
                    if t_id:
                        faculty_occupied.add((slot[0], slot[1], t_id))
            for r in group_rooms:
                r_id = str(r.get('_id') or r.get('roomNumber') or '')
                r_name = r.get('labName') or r.get('roomNumber') or ''
                if r_id:
                    room_occupied.add((slot[0], slot[1], normalize_room_identifier(r_id)))
                if r_name:
                    room_occupied.add((slot[0], slot[1], normalize_room_identifier(r_name)))
        for t_group in group_teachers:
            for t in (t_group if isinstance(t_group, list) else [t_group]):
                t_id = get_t_id(t)
                if t_id:
                    faculty_hours_assigned[t_id] = faculty_hours_assigned.get(t_id, 0) + 2

    # Separate Fixed Labs, Regular Dynamic Labs, and Deferred Project Labs (lowest priority)
    def _is_project_lab_group(sess):
        return any(is_minor_or_major_project(ss.get('subject')) for ss in sess.get('sessions', []))

    labs_fixed = []
    labs_dynamic = []
    project_labs_dynamic = []
    for session in labs:
        div_name = session.get('division', 'DIV-A')
        div_fixed_timings = fixed_timings.get(div_name, {})
        matching_lab_config = None
        for sub_session in session.get('sessions', []):
            sub_id = str(sub_session['subject'].get('_id'))
            batch_name = sub_session.get('batch')
            sess_idx = int(sub_session.get('lab_session_index', 0) or 0)
            matching_list = [
                timing for timing in div_fixed_timings.get(sub_id, [])
                if isinstance(timing, dict)
                and normalize_batch_identifier(timing.get('batch')) == normalize_batch_identifier(batch_name)
                and timing.get('day') in DAYS and timing.get('time') in SLOTS
            ]
            if sess_idx < len(matching_list):
                matching_lab_config = matching_list[sess_idx]
                break
        if matching_lab_config:
            labs_fixed.append((session, matching_lab_config))
        elif _is_project_lab_group(session):
            project_labs_dynamic.append(session)
        else:
            labs_dynamic.append(session)

    div_lab_slot_counts = {d: {ls: 0 for ls in valid_lab_start_indices} for d in div_names}
    div_day_lab_counts = {d: {day: 0 for day in DAYS} for d in div_names}

    # 1. Place Fixed Labs
    for session, matching_lab_config in labs_fixed:
        div_name = session.get('division', 'DIV-A')
        sub_sessions = session.get('sessions', [])
        is_full_class = any(s.get('batch') == 'Full Class' for s in sub_sessions)
        batch_names = [s.get('batch') for s in sub_sessions if s.get('batch') and s.get('batch') != 'Full Class']
        day = matching_lab_config['day']
        slot_idx = SLOTS.index(matching_lab_config['time'])
        occupied_slots = [(day, slot_idx), (day, slot_idx + 1)]
        group_teachers, group_rooms = resolve_lab_resources_for_slot(session, div_name, occupied_slots, require_free=True, strict_assistants=False)
        if group_teachers is None or group_rooms is None:
            group_teachers, group_rooms = resolve_lab_resources_for_slot(session, div_name, occupied_slots, require_free=False)
        mark_lab_booked(occupied_slots, div_name, is_full_class, batch_names, group_teachers, group_rooms, None)
        if not _is_project_lab_group(session):
            div_lab_slot_counts.setdefault(div_name, {})[slot_idx] = div_lab_slot_counts.get(div_name, {}).get(slot_idx, 0) + 1
            div_day_lab_counts.setdefault(div_name, {})[day] = div_day_lab_counts.get(div_name, {}).get(day, 0) + 1

        timetable.append({
            "session": session,
            "day": day,
            "slot_idx": slot_idx,
            "teacher": group_teachers,
            "room": group_rooms,
            "faculty": group_teachers,
            "fixed": True
        })

    # 2. Place Dynamic Labs (with varied timing preference across morning, mid-morning & afternoon)
    for session in labs_dynamic:
        div_name = session.get('division', 'DIV-A')
        sub_sessions = session.get('sessions', [])
        is_full_class = any(s.get('batch') == 'Full Class' for s in sub_sessions)
        batch_names = [s.get('batch') for s in sub_sessions if s.get('batch') and s.get('batch') != 'Full Class']

        lab_slots = []
        for d in DAYS:
            for idx in valid_lab_start_indices:
                start_idx = div_start_indices.get(div_name, 0)
                saturday_ok = d != 'Saturday' or (idx in saturday_valid_indices and idx + 1 in saturday_valid_indices)
                if saturday_ok and idx >= start_idx:
                    lab_slots.append((d, idx))
        slot_counts = div_lab_slot_counts.get(div_name, {})
        day_counts = div_day_lab_counts.get(div_name, {})
        # Soft preference: distribute labs across distinct 2-hr time windows and weekdays (morning/mid-morning before afternoon)
        lab_slots.sort(key=lambda x: (
            1 if x[0] == 'Saturday' else 0,
            slot_counts.get(x[1], 0),
            day_counts.get(x[0], 0),
            1 if x[1] >= 5 else 0,
            x[1],
            random.random()
        ))

        placed = False
        for strict_mode in (True, False):
            if placed:
                break
            for (day, slot_idx) in lab_slots:
                occupied_slots = [(day, slot_idx), (day, slot_idx + 1)]
                if day == 'Saturday' and any(slot not in saturday_valid_indices for _, slot in occupied_slots):
                    continue
                conflicts_with_fixed = any(slot in reserved_fixed[div_name] for slot in occupied_slots)
                conflicts_with_batch = not is_full_class and any(
                    (div_name, b_name, slot) in batch_occupied
                    for b_name in batch_names
                    for slot in occupied_slots
                )
                conflicts_with_full_class = any(
                    (div_name, slot) in full_class_occupied for slot in occupied_slots
                )
                conflicts_with_division = is_full_class and any(
                    slot in occupied[div_name] for slot in occupied_slots
                )
                if conflicts_with_fixed or conflicts_with_batch or conflicts_with_full_class or conflicts_with_division:
                    continue

                group_teachers, group_rooms = resolve_lab_resources_for_slot(
                    session, div_name, occupied_slots, require_free=True, strict_assistants=strict_mode
                )
                if group_teachers is None or group_rooms is None:
                    continue

                mark_lab_booked(occupied_slots, div_name, is_full_class, batch_names, group_teachers, group_rooms, None)
                div_lab_slot_counts.setdefault(div_name, {})[slot_idx] = div_lab_slot_counts.get(div_name, {}).get(slot_idx, 0) + 1
                div_day_lab_counts.setdefault(div_name, {})[day] = div_day_lab_counts.get(div_name, {}).get(day, 0) + 1
                timetable.append({
                    "session": session,
                    "day": day,
                    "slot_idx": slot_idx,
                    "teacher": group_teachers,
                    "room": group_rooms,
                    "faculty": group_teachers,
                    "fixed": False
                })
                placed = True
                break

        if not placed:
            safe_lab_slots = [
                (d, si) for (d, si) in lab_slots
                if (d, si) not in reserved_fixed[div_name] and (d, si + 1) not in reserved_fixed[div_name]
            ]
            fallback_day, fallback_idx = safe_lab_slots[0] if safe_lab_slots else (lab_slots[0] if lab_slots else ('Monday', 0))
            fallback_slots = [(fallback_day, fallback_idx), (fallback_day, fallback_idx + 1)]
            group_teachers, group_rooms = resolve_lab_resources_for_slot(
                session, div_name, fallback_slots, require_free=False
            )
            timetable.append({
                "session": session,
                "day": fallback_day,
                "slot_idx": fallback_idx,
                "teacher": group_teachers,
                "room": group_rooms,
                "faculty": group_teachers,
                "fixed": False
            })

    elective_assignment_cache = {}
    used_elective_rooms_per_slot = {}
    used_elective_teachers_per_slot = {}
    all_div_classroom_ids = {str(r.get('_id')) for r in div_room_map.values() if r and r.get('_id')}

    def assign_elective_teachers_and_rooms(session, div_name, slot_key=None):
        grp_name = session.get('group_name', '')
        cache_key = (div_name, grp_name, slot_key)
        if slot_key and cache_key in elective_assignment_cache:
            return elective_assignment_cache[cache_key]

        group_teachers = []
        group_rooms = []
        used_t_ids = set()
        used_r_ids = set()
        slot_used_rooms = used_elective_rooms_per_slot.setdefault(slot_key, set()) if slot_key else set()
        slot_used_teachers = used_elective_teachers_per_slot.setdefault(slot_key, set()) if slot_key else set()
        div_rm = div_room_map.get(div_name)

        for idx, sub in enumerate(session.get('subjects', [])):
            sub_id = str(sub.get('_id'))
            fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
            th_fac = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
            
            t_obj = next((t for t in teachers if get_t_id(t) == str(th_fac) and get_t_id(t) not in used_t_ids), None)
            if not t_obj:
                avail_t = [
                    t for t in teachers
                    if get_t_id(t)
                    and get_t_id(t) not in used_t_ids
                    and get_t_id(t) not in slot_used_teachers
                    and (not slot_key or (slot_key[0], slot_key[1], get_t_id(t)) not in faculty_occupied)
                    and faculty_max_workloads.get(get_t_id(t), 16.0) >= 3
                ]
                if not avail_t:
                    avail_t = [
                        t for t in teachers
                        if get_t_id(t)
                        and get_t_id(t) not in used_t_ids
                        and (not slot_key or (slot_key[0], slot_key[1], get_t_id(t)) not in faculty_occupied)
                    ]
                if not avail_t:
                    avail_t = [t for t in teachers if get_t_id(t) and get_t_id(t) not in used_t_ids]
                t_obj = random.choice(avail_t) if avail_t else (random.choice(teachers) if teachers else {"_id": f"t_{sub_id}", "name": "Faculty"})
            tid = get_t_id(t_obj)
            used_t_ids.add(tid)
            slot_used_teachers.add(tid)
            group_teachers.append(t_obj)

            div_rm_id = str(div_rm.get('_id')) if div_rm else ''
            if idx == 0 and div_rm and div_rm_id not in used_r_ids and div_rm_id not in slot_used_rooms:
                r_obj = div_rm
            else:
                avail_r = [
                    r for r in rooms
                    if str(r.get('_id')) not in used_r_ids
                    and str(r.get('_id')) not in slot_used_rooms
                    and str(r.get('_id')) not in (all_div_classroom_ids - ({div_rm_id} if idx == 0 and div_rm_id else set()))
                    and (not slot_key or (slot_key[0], slot_key[1], normalize_room_identifier(str(r.get('_id') or r.get('roomNumber') or ''))) not in room_occupied)
                ]
                if not avail_r:
                    avail_r = [
                        r for r in rooms
                        if str(r.get('_id')) not in used_r_ids
                        and str(r.get('_id')) not in slot_used_rooms
                    ]
                r_obj = avail_r[0] if avail_r else (div_rm or (rooms[0] if rooms else {"_id": "r_default", "roomNumber": "101"}))
            rid = str(r_obj.get('_id'))
            used_r_ids.add(rid)
            slot_used_rooms.add(rid)
            group_rooms.append(r_obj)

        if slot_key:
            elective_assignment_cache[cache_key] = (group_teachers, group_rooms)

        return group_teachers, group_rooms

    used_group_slots = {div['name']: {} for div in divisions}
    non_fixed_electives = []
    for session in electives:
        div_name = session.get('division', 'DIV-A')
        grp_name = session.get('group_name', 'Elective')
        div_fixed_timings = fixed_timings.get(div_name, {})
        
        group_fixed_slots = []
        seen_grp_slots = set()
        for sub in session.get('subjects', []):
            sub_id = str(sub.get('_id'))
            for t in div_fixed_timings.get(sub_id, []):
                if not isinstance(t, dict) or t.get('batch') or is_na_timing(t):
                    continue
                d = t.get('day')
                tm = t.get('time')
                if d in DAYS and tm in SLOTS and (d, tm) not in seen_grp_slots:
                    seen_grp_slots.add((d, tm))
                    group_fixed_slots.append((d, tm))

        used_idx = used_group_slots[div_name].get(grp_name, 0)
        placed = False
        is_dynamic_oe = (entry_mode == "dynamic" and grp_name == "Open Elective" and len(group_fixed_slots) > 0)
        while used_idx < len(group_fixed_slots):
            f_day, f_time = group_fixed_slots[used_idx]
            used_idx += 1
            used_group_slots[div_name][grp_name] = used_idx
            f_idx = SLOTS.index(f_time)
            if is_dynamic_oe or (f_day, f_idx) not in occupied[div_name]:
                if f_day != 'Saturday' or f_idx in saturday_valid_indices:
                    occupied[div_name].add((f_day, f_idx))
                    g_teachers, g_rooms = assign_elective_teachers_and_rooms(session, div_name, (f_day, f_idx))
                    for t in g_teachers:
                        tid = get_t_id(t)
                        if tid:
                            faculty_occupied.add((f_day, f_idx, tid))
                    for rm in g_rooms:
                        rid = str(rm.get('_id') or rm.get('roomNumber') or '')
                        if rid:
                            room_occupied.add((f_day, f_idx, normalize_room_identifier(rid)))
                    timetable.append({
                        "session": session,
                        "day": f_day,
                        "slot_idx": f_idx,
                        "teacher": g_teachers,
                        "room": g_rooms,
                        "fixed": True
                    })
                    placed = True
                    break
        if not placed:
            non_fixed_electives.append(session)

    for session in non_fixed_electives:
        div_name = session.get('division', 'DIV-A')
        available_slots = []
        for slot_idx in allowed_theory_indices:
            if slot_idx >= len(SLOTS): continue
            for day in DAYS:
                if day == 'Saturday' and slot_idx not in saturday_valid_indices:
                    continue
                if day != 'Saturday' and slot_idx > 5 and day not in full_days_per_div[div_name]:
                    continue
                available_slots.append((day, slot_idx))
        available_slots.sort(
            key=lambda x: (1 if x[0] == 'Saturday' else 0, 1 if x[1] >= 5 else 0, x[1], random.random())
        )

        for (day, slot_idx) in available_slots:
            if (day, slot_idx) not in occupied[div_name] and (day, slot_idx) not in reserved_fixed[div_name]:
                occupied[div_name].add((day, slot_idx))
                g_teachers, g_rooms = assign_elective_teachers_and_rooms(session, div_name, (day, slot_idx))
                for t in g_teachers:
                    tid = get_t_id(t)
                    if tid:
                        faculty_occupied.add((day, slot_idx, tid))
                for rm in g_rooms:
                    rid = str(rm.get('_id') or rm.get('roomNumber') or '')
                    if rid:
                        room_occupied.add((day, slot_idx, normalize_room_identifier(rid)))
                timetable.append({
                    "session": session,
                    "day": day,
                    "slot_idx": slot_idx,
                    "teacher": g_teachers,
                    "room": g_rooms
                })
                break

    non_fixed_theories = []
    project_theories_dynamic = []
    for session in theories:
        div_name = session.get('division', 'DIV-A')
        sub_name = session['subject'].get('subjectName', '').lower()
        sub_id = str(session['subject'].get('_id'))
        
        placed = False
        div_fixed_timings = fixed_timings.get(div_name, {})
        valid_sub_fixed = [
            t for t in div_fixed_timings.get(sub_id, [])
            if isinstance(t, dict) and t.get('day') in DAYS and t.get('time') in SLOTS and not t.get('batch')
        ]
        
        if sub_id in div_fixed_timings and used_fixed[div_name].get(sub_id, 0) < len(valid_sub_fixed):
            f_slot = valid_sub_fixed[used_fixed[div_name].get(sub_id, 0)]
            used_fixed[div_name][sub_id] = used_fixed[div_name].get(sub_id, 0) + 1
            f_day = f_slot.get('day', '')
            f_time = f_slot.get('time', '')
            if f_day in DAYS and f_time in SLOTS:
                f_idx = SLOTS.index(f_time)
                duration = session.get('duration', 1)
                
                can_place = True
                for offset in range(duration):
                    chk_idx = f_idx + offset
                    if chk_idx >= len(SLOTS):
                        can_place = False
                        break
                    if f_day == 'Saturday' and chk_idx not in saturday_valid_indices:
                        can_place = False
                        break
                    if (f_day, chk_idx) in occupied[div_name]:
                        can_place = False
                        break
                
                if can_place:
                    fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
                    th_fac = fac_map.get('theory', '')
                    facs = [t for t in teachers if str(t.get('_id') or t.get('id')) == str(th_fac)]
                    if len(facs) == 0:
                        picked = pick_eligible_free_faculty(
                            teachers,
                            session['subject'],
                            {f_tid for (fd, fs, f_tid) in faculty_occupied if fd == f_day and fs in range(f_idx, f_idx + duration)},
                            faculty_hours_assigned,
                            faculty_max_workloads,
                            hours_needed=duration
                        )
                        facs = [picked] if picked else ([random.choice(teachers)] if teachers else [{"_id": f"t_{sub_id}", "name": "Faculty"}])

                    sess_copy = dict(session)
                    th_room = div_room_map.get(div_name) or (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
                    for offset in range(duration):
                        occupied[div_name].add((f_day, f_idx + offset))
                        tid = get_t_id(facs[0])
                        if tid:
                            faculty_occupied.add((f_day, f_idx + offset, tid))
                        rid = str(th_room.get('_id') or th_room.get('roomNumber') or '')
                        if rid:
                            room_occupied.add((f_day, f_idx + offset, normalize_room_identifier(rid)))
                    timetable.append({"session": sess_copy, "day": f_day, "slot_idx": f_idx, "teacher": facs[0], "room": th_room, "fixed": True})
                    placed = True
            
            if placed:
                continue

        if is_minor_or_major_project(session['subject']):
            project_theories_dynamic.append(session)
        elif not placed:
            non_fixed_theories.append(session)

    # Audit/extra subjects have least priority (placed last)
    non_fixed_theories.sort(key=lambda s: 1 if is_audit_extra_subject(s['subject']) else 0)

    div_batch_slots = set()
    for (b_div, _, b_slot) in batch_occupied:
        div_batch_slots.add((b_div, b_slot))

    subject_days_used = {div['name']: {} for div in divisions}
    for session in non_fixed_theories:
        div_name = session.get('division', 'DIV-A')
        sub_id = str(session['subject'].get('_id'))
        is_audit = is_audit_extra_subject(session['subject'])
        sub_name = (session['subject'].get('subjectName') or '').lower()
        sub_code = str(session['subject'].get('subjectCode') or '').lower()
        is_math = any(k in sub_name for k in ['math', 'mathematic']) or 'mat' in sub_code or 'mac' in sub_code
        
        available_slots = []
        for slot_idx in allowed_theory_indices:
            if slot_idx >= len(SLOTS): continue
            for day in DAYS:
                if day == 'Saturday' and slot_idx not in saturday_valid_indices:
                    continue
                if day != 'Saturday' and slot_idx > 5 and day not in full_days_per_div[div_name]:
                    continue
                available_slots.append((day, slot_idx))
                
        # Distribute across days without conflicts: prefer days not yet used for this subject
        used_days = subject_days_used[div_name].setdefault(sub_id, set())

        # Precompute per-day occupied slot state once for this division before sorting candidates
        is_8am_q = (global_start_idx == 0)
        occ_by_day = {d_k: set() for d_k in DAYS}
        for (dd, s) in occupied.get(div_name, set()):
            if dd in occ_by_day: occ_by_day[dd].add(s)
        for (dd, s) in reserved_fixed.get(div_name, set()):
            if dd in occ_by_day: occ_by_day[dd].add(s)
        for (b_div, _, b_slot) in batch_occupied:
            if b_div == div_name and b_slot[0] in occ_by_day:
                occ_by_day[b_slot[0]].add(b_slot[1])

        base_day_stats = {}
        for d_k in DAYS:
            occ_q = occ_by_day[d_k]
            if not occ_q:
                base_day_stats[d_k] = None
                continue
            day_allowed_q = [s for s in allowed_theory_indices if s in saturday_valid_indices] if d_k == 'Saturday' else allowed_theory_indices
            b_mn, b_mx = min(occ_q), max(occ_q)
            b_gaps = sum(1 for s in day_allowed_q if b_mn <= s <= b_mx and (not is_8am_q or s != 4) and s not in occ_q)
            base_day_stats[d_k] = (occ_q, day_allowed_q, b_gaps)

        def _theory_gap_rank(d_q, s_q):
            is_evening = 1 if s_q >= 5 else 0
            day_allowed_full = [s for s in allowed_theory_indices if s in saturday_valid_indices] if d_q == 'Saturday' else allowed_theory_indices
            eff_start = day_allowed_full[0] if day_allowed_full else global_start_idx
            st_q = base_day_stats.get(d_q)
            if not st_q:
                leading_empty = sum(1 for s in day_allowed_full if s < s_q)
                return (0, leading_empty, is_evening, 0, s_q)
            occ_q, day_allowed_q, b_gaps = st_q
            a_mn = min(occ_q) if s_q >= min(occ_q) else s_q
            a_mx = max(occ_q) if s_q <= max(occ_q) else s_q
            a_gaps = sum(1 for s in day_allowed_q if a_mn <= s <= a_mx and (not is_8am_q or s != 4) and s != s_q and s not in occ_q)
            leading_empty = sum(1 for s in day_allowed_q if s < a_mn and s != s_q)
            adj_pen = 0 if ((s_q - 1) in occ_q or (s_q + 1) in occ_q or (is_8am_q and ((s_q == 5 and 3 in occ_q) or (s_q == 3 and 5 in occ_q)))) else 1
            return (max(0, a_gaps - b_gaps), leading_empty, is_evening, adj_pen, s_q)

        if is_audit:
            after_lunch = [(d, s) for (d, s) in available_slots if s in [6, 5]]
            after_lunch.sort(key=lambda x: (1 if x[0] in used_days else 0, _theory_gap_rank(x[0], x[1]) if entry_mode == "dynamic" else (0, 0, 0, 0, 0), 0 if x[1] == 6 else 1, random.random()))
            before_lunch = [sl for sl in available_slots if sl[1] not in [6, 5]]
            before_lunch.sort(key=lambda x: (1 if x[0] in used_days else 0, _theory_gap_rank(x[0], x[1]) if entry_mode == "dynamic" else (0, 0, 0, 0, 0), random.random()))
            shuffled_slots = after_lunch + before_lunch
        elif is_math and int(semester) in [1, 2, 3, 4]:
            morning = [(d, s) for (d, s) in available_slots if s in [global_start_idx, global_start_idx + 1, global_start_idx + 2]]
            morning.sort(key=lambda x: (1 if x[0] in used_days else 0, _theory_gap_rank(x[0], x[1]) if entry_mode == "dynamic" else (0, 0, 0, 0, 0), random.random()))
            rest = [(d, s) for (d, s) in available_slots if s not in [global_start_idx, global_start_idx + 1, global_start_idx + 2]]
            rest.sort(key=lambda x: (1 if x[0] in used_days else 0, _theory_gap_rank(x[0], x[1]) if entry_mode == "dynamic" else (0, 0, 0, 0, 0), random.random()))
            shuffled_slots = morning + rest
        elif entry_mode == "dynamic":
            rank_cache = {(d, s): _theory_gap_rank(d, s) for (d, s) in available_slots}
            shuffled_slots = sorted(
                available_slots,
                key=lambda x: (
                    1 if x[0] in used_days else 0,
                    rank_cache[x][0],
                    rank_cache[x][1],
                    rank_cache[x][2],
                    rank_cache[x][3],
                    1 if x[0] == 'Saturday' else 0,
                    len(occ_by_day.get(x[0], set())),
                    x[1],
                    random.random()
                )
            )
        else:
            shuffled_slots = sorted(
                available_slots,
                key=lambda x: (1 if x[0] in used_days else 0, 1 if x[1] >= 5 else 0, x[1], random.random())
            )

        fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
        th_fac = fac_map.get('theory', '')
        mapped_facs = [t for t in teachers if str(t.get('_id') or t.get('id')) == str(th_fac)]
        th_room = div_room_map.get(div_name) or (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
        th_room_id = normalize_room_identifier(str(th_room.get('_id') or th_room.get('roomNumber') or ''))

        dur = session.get('duration', 1)
        placed_theory = False
        for require_no_batch_lab, require_free_fac in ((True, True), (False, True), (False, False)):
            if placed_theory:
                break
            for (day, slot_idx) in shuffled_slots:
                can_place = True
                for offset in range(dur):
                    chk_idx = slot_idx + offset
                    if chk_idx >= len(SLOTS):
                        can_place = False
                        break
                    if day == 'Saturday' and chk_idx not in saturday_valid_indices:
                        can_place = False
                        break
                    if (day, chk_idx) in occupied[div_name] or (day, chk_idx) in reserved_fixed[div_name]:
                        can_place = False
                        break
                    if require_no_batch_lab and (div_name, (day, chk_idx)) in div_batch_slots:
                        can_place = False
                        break
                    if require_free_fac and mapped_facs:
                        tid = get_t_id(mapped_facs[0])
                        if tid and (day, chk_idx, tid) in faculty_occupied:
                            can_place = False
                            break
                    if require_free_fac and th_room_id and (day, chk_idx, th_room_id) in room_occupied:
                        can_place = False
                        break
                if can_place:
                    if mapped_facs:
                        chosen_fac = mapped_facs[0]
                    else:
                        busy_tids = {f_tid for (fd, fs, f_tid) in faculty_occupied if fd == day and fs in range(slot_idx, slot_idx + dur)}
                        chosen_fac = pick_eligible_free_faculty(teachers, session['subject'], busy_tids, faculty_hours_assigned, faculty_max_workloads, hours_needed=dur)
                        if not chosen_fac:
                            avail_t = [t for t in teachers if faculty_max_workloads.get(get_t_id(t), 16.0) >= 3]
                            chosen_fac = random.choice(avail_t) if avail_t else (random.choice(teachers) if teachers else {"_id": f"t_{sub_id}", "name": "Faculty"})
                        tid_c = get_t_id(chosen_fac)
                        if tid_c:
                            faculty_hours_assigned[tid_c] = faculty_hours_assigned.get(tid_c, 0) + dur
                    for offset in range(dur):
                        occupied[div_name].add((day, slot_idx + offset))
                        tid_c = get_t_id(chosen_fac)
                        if tid_c:
                            faculty_occupied.add((day, slot_idx + offset, tid_c))
                        if th_room_id:
                            room_occupied.add((day, slot_idx + offset, th_room_id))
                    used_days.add(day)
                    timetable.append({"session": session, "day": day, "slot_idx": slot_idx, "teacher": chosen_fac, "room": th_room})
                    placed_theory = True
                    break

    # Stage 6 (Lowest Scheduling Priority): Place Minor Project & Major Project after all regular classes
    # Prefer the last available periods of the day after regular classes, without creating gaps or breaking constraints.
    def _current_div_day_occ(div_name_q, day_q):
        occ_slots = {s for (d_q, s) in occupied.get(div_name_q, set()) if d_q == day_q}
        occ_slots.update(s for (d_q, s) in reserved_fixed.get(div_name_q, set()) if d_q == day_q)
        for (b_div, _, b_slot) in batch_occupied:
            if b_div == div_name_q and b_slot[0] == day_q:
                occ_slots.add(b_slot[1])
        return occ_slots

    for session in project_labs_dynamic:
        div_name = session.get('division', 'DIV-A')
        sub_sessions = session.get('sessions', [])
        is_full_class = any(s.get('batch') == 'Full Class' for s in sub_sessions)
        batch_names = [s.get('batch') for s in sub_sessions if s.get('batch') and s.get('batch') != 'Full Class']

        lab_slots = []
        for d in DAYS:
            for idx in valid_lab_start_indices:
                start_idx = div_start_indices.get(div_name, 0)
                saturday_ok = d != 'Saturday' or (idx in saturday_valid_indices and idx + 1 in saturday_valid_indices)
                if saturday_ok and idx >= start_idx:
                    lab_slots.append((d, idx))

        lab_slots.sort(
            key=lambda x: score_project_slot(
                _current_div_day_occ(div_name, x[0]),
                x[0],
                x[1],
                2,
                global_start_idx,
                allowed_theory_indices,
                saturday_valid_indices,
            ) + (random.random(),)
        )

        placed = False
        for strict_mode in (True, False):
            if placed:
                break
            for (day, slot_idx) in lab_slots:
                occupied_slots = [(day, slot_idx), (day, slot_idx + 1)]
                if day == 'Saturday' and any(slot not in saturday_valid_indices for _, slot in occupied_slots):
                    continue
                conflicts_with_fixed = any(slot in reserved_fixed[div_name] for slot in occupied_slots)
                conflicts_with_batch = (
                    any((b_div == div_name and b_slot in occupied_slots) for (b_div, _, b_slot) in batch_occupied)
                    if is_full_class
                    else any((div_name, b_name, slot) in batch_occupied for b_name in batch_names for slot in occupied_slots)
                )
                conflicts_with_full_class = any((div_name, slot) in full_class_occupied for slot in occupied_slots)
                conflicts_with_division = is_full_class and any(slot in occupied[div_name] for slot in occupied_slots)
                if conflicts_with_fixed or conflicts_with_batch or conflicts_with_full_class or conflicts_with_division:
                    continue

                group_teachers, group_rooms = resolve_lab_resources_for_slot(
                    session, div_name, occupied_slots, require_free=True, strict_assistants=strict_mode
                )
                if group_teachers is None or group_rooms is None:
                    continue

                mark_lab_booked(occupied_slots, div_name, is_full_class, batch_names, group_teachers, group_rooms, None)
                timetable.append({
                    "session": session,
                    "day": day,
                    "slot_idx": slot_idx,
                    "teacher": group_teachers,
                    "room": group_rooms,
                    "faculty": group_teachers,
                    "fixed": False
                })
                placed = True
                break

        if not placed:
            safe_lab_slots = [
                (d, si) for (d, si) in lab_slots
                if (d, si) not in reserved_fixed[div_name] and (d, si + 1) not in reserved_fixed[div_name]
            ]
            fallback_day, fallback_idx = safe_lab_slots[0] if safe_lab_slots else (lab_slots[0] if lab_slots else ('Monday', valid_lab_start_indices[-1]))
            fallback_slots = [(fallback_day, fallback_idx), (fallback_day, fallback_idx + 1)]
            group_teachers, group_rooms = resolve_lab_resources_for_slot(
                session, div_name, fallback_slots, require_free=False
            )
            timetable.append({
                "session": session,
                "day": fallback_day,
                "slot_idx": fallback_idx,
                "teacher": group_teachers,
                "room": group_rooms,
                "faculty": group_teachers,
                "fixed": False
            })

    for session in project_theories_dynamic:
        div_name = session.get('division', 'DIV-A')
        sub_id = str(session['subject'].get('_id'))
        dur = session.get('duration', 2)
        used_days = subject_days_used[div_name].setdefault(sub_id, set())

        fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
        th_fac = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
        mapped_facs = [t for t in teachers if get_t_id(t) == str(th_fac)] if th_fac else []
        if not mapped_facs:
            asst_ids = []
            for ft_slot in (fixed_timings.get(div_name, {}).get(sub_id, []) or []):
                if isinstance(ft_slot, dict):
                    for aid in (ft_slot.get('labAssistants') or []):
                        if aid and str(aid) not in asst_ids:
                            asst_ids.append(str(aid))
            if not asst_ids and isinstance(fac_map, dict):
                for aid in (fac_map.get('lab') or []):
                    if aid and str(aid) not in asst_ids:
                        asst_ids.append(str(aid))
            for aid in asst_ids:
                t_obj = next((t for t in teachers if get_t_id(t) == aid), None)
                if t_obj:
                    mapped_facs.append(t_obj)

        th_room = div_room_map.get(div_name) or (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
        th_room_id = normalize_room_identifier(str(th_room.get('_id') or th_room.get('roomNumber') or ''))

        cand_slots = []
        valid_starts = valid_lab_start_indices if dur > 1 else allowed_theory_indices
        for day in DAYS:
            for slot_idx in valid_starts:
                if slot_idx + dur - 1 >= len(SLOTS):
                    continue
                if day == 'Saturday' and any((slot_idx + off) not in saturday_valid_indices for off in range(dur)):
                    continue
                if day != 'Saturday' and slot_idx + dur - 1 > 5 and day not in full_days_per_div[div_name]:
                    # Keep weekday 14:30-16:30 available for late projects
                    if slot_idx != 5:
                        continue
                cand_slots.append((day, slot_idx))

        cand_slots.sort(
            key=lambda x: score_project_slot(
                _current_div_day_occ(div_name, x[0]),
                x[0],
                x[1],
                dur,
                global_start_idx,
                allowed_theory_indices,
                saturday_valid_indices,
                repeat_day=(x[0] in used_days)
            ) + (random.random(),)
        )

        placed_proj = False
        for require_no_batch_lab, require_free_fac in ((True, True), (False, True), (False, False)):
            if placed_proj:
                break
            for (day, slot_idx) in cand_slots:
                can_place = True
                for offset in range(dur):
                    chk_idx = slot_idx + offset
                    if chk_idx >= len(SLOTS):
                        can_place = False
                        break
                    if day == 'Saturday' and chk_idx not in saturday_valid_indices:
                        can_place = False
                        break
                    if (day, chk_idx) in occupied[div_name] or (day, chk_idx) in reserved_fixed[div_name]:
                        can_place = False
                        break
                    if any(b_div == div_name and b_slot == (day, chk_idx) for (b_div, _, b_slot) in batch_occupied):
                        if require_no_batch_lab:
                            can_place = False
                            break
                    if require_free_fac and mapped_facs:
                        for mf in mapped_facs:
                            tid = get_t_id(mf)
                            if tid and (day, chk_idx, tid) in faculty_occupied:
                                can_place = False
                                break
                        if not can_place:
                            break
                    if require_free_fac and th_room_id and (day, chk_idx, th_room_id) in room_occupied:
                        can_place = False
                        break
                if can_place:
                    if mapped_facs:
                        chosen_fac_val = mapped_facs if len(mapped_facs) > 1 else mapped_facs[0]
                        chosen_fac_list = mapped_facs
                    else:
                        busy_tids = {f_tid for (fd, fs, f_tid) in faculty_occupied if fd == day and fs in range(slot_idx, slot_idx + dur)}
                        picked = pick_eligible_free_faculty(teachers, session['subject'], busy_tids, faculty_hours_assigned, faculty_max_workloads, hours_needed=dur)
                        if not picked:
                            avail_t = [t for t in teachers if faculty_max_workloads.get(get_t_id(t), 16.0) >= 3]
                            picked = random.choice(avail_t) if avail_t else (random.choice(teachers) if teachers else {"_id": f"t_{sub_id}", "name": "Faculty"})
                        chosen_fac_val = picked
                        chosen_fac_list = [picked]
                        tid_c = get_t_id(picked)
                        if tid_c:
                            faculty_hours_assigned[tid_c] = faculty_hours_assigned.get(tid_c, 0) + dur
                    for offset in range(dur):
                        occupied[div_name].add((day, slot_idx + offset))
                        for cf in chosen_fac_list:
                            tid_c = get_t_id(cf)
                            if tid_c:
                                faculty_occupied.add((day, slot_idx + offset, tid_c))
                        if th_room_id:
                            room_occupied.add((day, slot_idx + offset, th_room_id))
                    used_days.add(day)
                    timetable.append({"session": session, "day": day, "slot_idx": slot_idx, "teacher": chosen_fac_val, "room": th_room, "fixed": False})
                    placed_proj = True
                    break

    timetable.sort(key=lambda x: x['session']['id'])
    return timetable

def copy_individual(individual):
    return [dict(entry) for entry in individual]

def pack_individual(individual, global_start_idx=0, semester=1, start_time=None, in_memory_bookings=None):
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    by_div_day = {}
    for entry in individual:
        div = entry['session'].get('division', 'DIV-A')
        day = entry['day']
        key = (div, day)
        if key not in by_div_day: by_div_day[key] = []
        by_div_day[key].append(entry)

    def entry_faculty_ids(e):
        t_val = e.get('teacher')
        facs = t_val if isinstance(t_val, list) else [t_val]
        ids = []
        for f in facs:
            if isinstance(f, list):
                for sub_f in f:
                    if isinstance(sub_f, dict):
                        fid = str(sub_f.get('_id') or sub_f.get('id') or '')
                        if fid: ids.append(fid)
            elif isinstance(f, dict):
                fid = str(f.get('_id') or f.get('id') or '')
                if fid: ids.append(fid)
        return ids

    def entry_room_norms(e):
        r_val = e.get('room')
        rms = r_val if isinstance(r_val, list) else [r_val]
        norms = []
        for r in rms:
            if isinstance(r, dict):
                rid = str(r.get('_id') or r.get('id') or r.get('roomNumber') or r.get('labName') or '')
                if rid: norms.append(normalize_room_identifier(rid))
        return norms

    # Pre-index external bookings and per-day entries once in O(N) instead of scanning per division/day
    mem_fac_by_day = {}
    mem_room_by_day = {}
    if in_memory_bookings:
        for (b_day, b_slot, b_tid) in in_memory_bookings.get('teachers', set()):
            mem_fac_by_day.setdefault(b_day, set()).add((b_slot, b_tid))
        for (b_day, b_slot, b_rid) in in_memory_bookings.get('rooms', set()):
            mem_room_by_day.setdefault(b_day, set()).add((b_slot, b_rid))

    # Map (day, s_num, fac_id/room_norm) -> list of (div, grp_if_elec_else_none, is_fixed_or_lab)
    day_fac_users = {}
    day_room_users = {}
    entry_meta = {}
    for entry in individual:
        eid = id(entry)
        fids = entry_faculty_ids(entry)
        rnorms = entry_room_norms(entry)
        entry_meta[eid] = (fids, rnorms)
        day = entry['day']
        dur = entry['session'].get('duration', 1)
        s0 = entry['slot_idx']
        e_div = entry['session'].get('division', 'DIV-A')
        is_fixed_or_lab = bool(entry.get('fixed') or entry['session'].get('type') == 'lab_group')
        elec_grp = entry['session'].get('group_name', '') if entry['session'].get('type') == 'elective_group' else None
        # For same-day packing, fixed/lab entries are fixed at s0..s0+dur-1; non-fixed entries from other divs sit at their current slot_idx
        f_map = day_fac_users.setdefault(day, {})
        r_map = day_room_users.setdefault(day, {})
        for off in range(dur):
            sn = s0 + off
            for fid in fids:
                f_map.setdefault((sn, fid), []).append((e_div, elec_grp, is_fixed_or_lab))
            for rn in rnorms:
                r_map.setdefault((sn, rn), []).append((e_div, elec_grp, is_fixed_or_lab))

    for (div, day), entries in by_div_day.items():
        fixed_entries = [
            e for e in entries
            if e.get('fixed') or e['session'].get('type') == 'lab_group' or e['session'].get('duration', 1) > 1
        ]
        non_fixed_entries = [
            e for e in entries
            if not e.get('fixed') and e['session'].get('type') != 'lab_group' and e['session'].get('duration', 1) <= 1
        ]
        
        reserved_slots = set()
        for e in fixed_entries:
            duration = e['session'].get('duration', 1)
            for i in range(duration):
                reserved_slots.add(e['slot_idx'] + i)

        mem_fac_day = mem_fac_by_day.get(day, set())
        mem_room_day = mem_room_by_day.get(day, set())
        f_map_day = day_fac_users.get(day, {})
        r_map_day = day_room_users.get(day, {})

        def slot_ok_for_entry(entry, s_idx):
            fids, rnorms = entry_meta[id(entry)]
            e_is_elec = entry['session'].get('type') == 'elective_group'
            e_grp = entry['session'].get('group_name', '')
            for fid in fids:
                if (s_idx, fid) in mem_fac_day:
                    return False
                users = f_map_day.get((s_idx, fid))
                if users:
                    for o_div, o_grp, o_fixed in users:
                        if o_div == div and not o_fixed:
                            continue
                        if not (e_is_elec and o_grp == e_grp):
                            return False
            for rn in rnorms:
                if (s_idx, rn) in mem_room_day:
                    return False
                users = r_map_day.get((s_idx, rn))
                if users:
                    for o_div, o_grp, o_fixed in users:
                        if o_div == div and not o_fixed:
                            continue
                        if not (e_is_elec and o_grp == e_grp):
                            return False
            return True
                
        def sort_key(e):
            t = 0 if (e['session'].get('type') == 'lab_group' or e['session'].get('type') == 'lab') else 1
            return (t, e.get('slot_idx', 0))
            
        non_fixed_entries.sort(key=sort_key)
        
        day_allowed_indices = [idx for idx in allowed_theory_indices if idx in saturday_valid_indices] if day == 'Saturday' else allowed_theory_indices
        
        if non_fixed_entries:
            k = len(non_fixed_entries)
            available = [s for s in day_allowed_indices if s not in reserved_slots]
            if len(available) >= k:
                import itertools
                best_comb = None
                best_perm = None
                best_score = (float('inf'), float('inf'), float('inf'), float('inf'), 999, 999)
                is_8am = (global_start_idx == 0)

                # Precompute slot compatibility table once per (division, day)
                slot_ok_map = {
                    (ei, s): slot_ok_for_entry(non_fixed_entries[ei], s)
                    for ei in range(k)
                    for s in available
                }

                def _match_entries_to_slots(slots_tuple):
                    if k <= 5:
                        ok_mat = [[slot_ok_map[(ei, slots_tuple[si])] for si in range(k)] for ei in range(k)]
                        best_c = [k + 1]
                        best_assign = [list(range(k))]
                        used_e = [False] * k
                        cur_assign = [0] * k
                        def _dfs(si, clashes_so_far):
                            if clashes_so_far >= best_c[0]:
                                return
                            if si == k:
                                best_c[0] = clashes_so_far
                                best_assign[0] = list(cur_assign)
                                return
                            for ei in range(k):
                                if not used_e[ei]:
                                    used_e[ei] = True
                                    cur_assign[si] = ei
                                    _dfs(si + 1, clashes_so_far + (0 if ok_mat[ei][si] else 1))
                                    used_e[ei] = False
                                    if best_c[0] == 0:
                                        return
                        _dfs(0, 0)
                        return best_c[0], [non_fixed_entries[ei] for ei in best_assign[0]]
                    cl = sum(1 for idx, _ in enumerate(non_fixed_entries) if not slot_ok_map[(idx, slots_tuple[idx])])
                    return cl, non_fixed_entries

                first_allowed_slot = day_allowed_indices[0] if day_allowed_indices else global_start_idx
                for comb in itertools.combinations(available, k):
                    comb_sorted = sorted(comb)
                    comb_set = set(comb_sorted)
                    combined = reserved_slots | comb_set
                    if not combined:
                        continue
                    min_s, max_s = min(combined), max(combined)
                    if is_8am:
                        gaps = sum(1 for s in day_allowed_indices if min_s <= s <= max_s and s != 4 and s not in combined)
                    else:
                        gaps = sum(1 for s in day_allowed_indices if min_s <= s <= max_s and s not in combined)
                    leading_empty = sum(1 for s in day_allowed_indices if s < min_s and (not is_8am or s != 4))
                    evening_non_fixed = sum(1 for s in comb_set if s >= 5)

                    # Prune early if best_score already achieved 0 clashes and this morning-first profile cannot improve
                    if best_score[0] == 0 and (0, evening_non_fixed, gaps + leading_empty, gaps, max_s, min_s) >= best_score:
                        continue

                    comb_clashes, matched_entries = _match_entries_to_slots(comb_sorted)
                    score = (comb_clashes, evening_non_fixed, gaps + leading_empty, gaps, max_s, min_s)
                    if score < best_score:
                        best_score = score
                        best_comb = comb_sorted
                        best_perm = matched_entries
                        if comb_clashes == 0 and evening_non_fixed == 0 and leading_empty == 0 and gaps == 0 and min_s == first_allowed_slot:
                            break
                            
                if best_comb:
                    assigned_entries = best_perm or non_fixed_entries
                    for idx, entry in enumerate(assigned_entries):
                        entry['slot_idx'] = best_comb[idx]
                        reserved_slots.add(best_comb[idx])
            else:
                for entry in non_fixed_entries:
                    free_opts = [s for s in available if s not in reserved_slots and slot_ok_for_entry(entry, s)]
                    if not free_opts:
                        free_opts = [s for s in available if s not in reserved_slots]
                    if free_opts:
                        entry['slot_idx'] = free_opts[0]
                        reserved_slots.add(free_opts[0])
            
    return individual

def extract_in_memory_bookings(in_memory_timetables):
    booked_rooms = set()
    booked_teachers = set()
    if not in_memory_timetables or not isinstance(in_memory_timetables, list):
        return {"rooms": booked_rooms, "teachers": booked_teachers}

    for mem in in_memory_timetables:
        raw = mem.get('rawSchedules')
        if not raw or not isinstance(raw, dict):
            continue
        for div_name, sched in raw.items():
            if not isinstance(sched, list):
                continue
            for entry in sched:
                day = entry.get('day')
                start_time = entry.get('startTime')
                if not day or not start_time or start_time not in SLOTS:
                    continue
                slot_idx = SLOTS.index(start_time)
                end_time = entry.get('endTime')
                duration = 1
                if end_time and ':' in end_time:
                    start_hour, start_minute = map(int, start_time.split(':'))
                    end_hour, end_minute = map(int, end_time.split(':'))
                    duration = max(1, math.ceil(
                        ((end_hour * 60 + end_minute) - (start_hour * 60 + start_minute)) / 60
                    ))
                
                for rm_key in ('room', 'labRoom'):
                    rm = entry.get(rm_key)
                    if rm and isinstance(rm, dict):
                        for field in ('_id', 'roomNumber', 'labName', 'name'):
                            r_val = str(rm.get(field) or '')
                            if r_val:
                                norm_v = normalize_room_identifier(r_val)
                                if norm_v:
                                    for offset in range(duration):
                                        booked_rooms.add((day, slot_idx + offset, norm_v))
                fac_list = entry.get('faculty')
                if not fac_list:
                    continue
                facs = fac_list if isinstance(fac_list, list) else [fac_list]
                for fac in facs:
                    if isinstance(fac, dict):
                        f_id = str(fac.get('_id') or fac.get('id') or '')
                        if f_id:
                            for offset in range(duration):
                                booked_teachers.add((day, slot_idx + offset, f_id))

    return {"rooms": booked_rooms, "teachers": booked_teachers}

def repair_individual_labs(
    individual,
    in_mem_bookings=None,
    semester=1,
    start_time=None,
    fixed_timings=None,
    labs_config=None,
    teachers=None,
    faculty_max_workloads=None
):
    _, _, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    
    lab_entries = [e for e in individual if e['session'].get('type') == 'lab_group']
    if not lab_entries:
        return individual

    # Build reserved fixed theory/elective slots per division
    reserved_fixed = {}
    if fixed_timings:
        lab_sub_ids = {
            str(ss['subject'].get('_id'))
            for e in lab_entries
            for ss in e['session'].get('sessions', [])
        }
        for d_name, sub_map in fixed_timings.items():
            reserved_fixed.setdefault(d_name, set())
            for s_id, s_slots in (sub_map or {}).items():
                for f_slot in (s_slots or []):
                    if s_id in lab_sub_ids and f_slot.get('batch'):
                        continue
                    fd = f_slot.get('day', '')
                    ft = f_slot.get('time', '')
                    if fd in DAYS and ft in SLOTS:
                        fi = SLOTS.index(ft)
                        if fd == 'Saturday' and fi not in saturday_valid_indices:
                            continue
                        reserved_fixed[d_name].add((fd, fi))

    # Track current teacher hour assignments for safe full-class/unmapped substitution
    teacher_hours = {}
    for e in individual:
        e_dur = e['session'].get('duration', 1)
        t_val = e.get('teacher')
        if e['session'].get('type') == 'lab_group':
            for grp in (t_val or []):
                for t in (grp if isinstance(grp, list) else [grp]):
                    if isinstance(t, dict):
                        tid = str(t.get('_id') or t.get('id') or '')
                        if tid:
                            teacher_hours[tid] = teacher_hours.get(tid, 0) + e_dur
        else:
            for t in (t_val if isinstance(t_val, list) else [t_val]):
                if isinstance(t, dict):
                    tid = str(t.get('_id') or t.get('id') or '')
                    if tid:
                        teacher_hours[tid] = teacher_hours.get(tid, 0) + e_dur

    for entry in lab_entries:
        if entry.get('fixed'):
            continue
        
        div_name = entry['session'].get('division', 'DIV-A')
        duration = entry['session'].get('duration', 2)
        sub_sessions = entry['session'].get('sessions', [])
        entry_batches = [s.get('batch') for s in sub_sessions if s.get('batch') and s.get('batch') != 'Full Class']
        is_full_class = any(s.get('batch') == 'Full Class' for s in sub_sessions)

        other_faculty_time = set()
        other_nonfixed_faculty_time = set()
        other_room_time = set()
        other_batch_time = set()
        other_full_class_slots = set()
        other_fixed_division_slots = set((div_name, fd, fs) for (fd, fs) in reserved_fixed.get(div_name, set()))
        other_nonfixed_division_slots = set()

        if in_mem_bookings:
            for (day, slot, t_id) in in_mem_bookings.get('teachers', set()):
                other_faculty_time.add((day, slot, t_id))
            for (day, slot, r_id) in in_mem_bookings.get('rooms', set()):
                other_room_time.add((day, slot, r_id))

        for other in individual:
            if other is entry:
                continue
            o_day = other['day']
            o_slot = other['slot_idx']
            o_dur = other['session'].get('duration', 1)
            o_div = other['session'].get('division', 'DIV-A')
            o_is_lab = other['session'].get('type') == 'lab_group'
            o_is_fixed_or_elec = bool(other.get('fixed') or other['session'].get('type') == 'elective_group')

            for off in range(o_dur):
                s_num = o_slot + off
                if not o_is_lab:
                    o_teachers = other.get('teacher', [])
                    o_teachers = o_teachers if isinstance(o_teachers, list) else [o_teachers]
                    for t in o_teachers:
                        t_id = str(t.get('_id') or t.get('id') or '') if isinstance(t, dict) else ''
                        if t_id:
                            if o_is_fixed_or_elec:
                                other_faculty_time.add((o_day, s_num, t_id))
                            else:
                                other_nonfixed_faculty_time.add((o_day, s_num, t_id))
                    o_rooms = other.get('room', [])
                    o_rooms = o_rooms if isinstance(o_rooms, list) else [o_rooms]
                    for r in o_rooms:
                        if isinstance(r, dict):
                            for rf in ('_id', 'id', 'roomNumber', 'labName'):
                                rv = str(r.get(rf) or '')
                                if rv: other_room_time.add((o_day, s_num, normalize_room_identifier(rv)))
                    if o_is_fixed_or_elec:
                        other_fixed_division_slots.add((o_div, o_day, s_num))
                    else:
                        other_nonfixed_division_slots.add((o_div, o_day, s_num))
                else:
                    o_sessions = other['session'].get('sessions', [])
                    o_teachers = other.get('teacher', [])
                    o_rooms = other.get('room', [])
                    for idx, s_sess in enumerate(o_sessions):
                        b = s_sess.get('batch')
                        if b == 'Full Class':
                            other_full_class_slots.add((o_div, o_day, s_num))
                        elif b:
                            other_batch_time.add((o_div, b, o_day, s_num))

                        t_grp = o_teachers[idx] if idx < len(o_teachers) else []
                        t_grp = t_grp if isinstance(t_grp, list) else [t_grp]
                        for t in t_grp:
                            t_id = str(t.get('_id') or t.get('id') or '') if isinstance(t, dict) else ''
                            if t_id: other_faculty_time.add((o_day, s_num, t_id))

                        rm = o_rooms[idx] if idx < len(o_rooms) else None
                        if isinstance(rm, dict):
                            for rf in ('_id', 'id', 'roomNumber', 'labName'):
                                rv = str(rm.get(rf) or '')
                                if rv: other_room_time.add((o_day, s_num, normalize_room_identifier(rv)))

        def try_resolve_resources_for_repair(d, s_idx, allow_room_swap=False, allow_unmapped_fac_swap=False, ignore_nonfixed_theory=False):
            slots = [(d, s_idx + off) for off in range(duration)]
            new_rooms = []
            new_teachers = []
            local_used_rooms = set()
            local_used_facs = set()

            cur_rooms = entry.get('room', [])
            cur_teachers = entry.get('teacher', [])

            for idx, sub_sess in enumerate(sub_sessions):
                # 1. Room check / re-selection
                rm = cur_rooms[idx] if idx < len(cur_rooms) else None
                explicit_locked = bool(sub_sess.get('explicit_room_locked'))
                rm_conflict = False
                if isinstance(rm, dict):
                    r_id = str(rm.get('_id') or rm.get('id') or '')
                    r_name = rm.get('labName') or rm.get('name') or rm.get('roomNumber') or ''
                    rn_id = normalize_room_identifier(r_id)
                    rn_name = normalize_room_identifier(r_name)
                    if (rn_id and rn_id in local_used_rooms) or (rn_name and rn_name in local_used_rooms):
                        rm_conflict = True
                    for day, slot_num in slots:
                        if (rn_id and (day, slot_num, rn_id) in other_room_time) or (rn_name and (day, slot_num, rn_name) in other_room_time):
                            rm_conflict = True
                            break
                else:
                    rm_conflict = True

                chosen_rm = rm
                if rm_conflict:
                    if not allow_room_swap or explicit_locked or not labs_config:
                        return None, None
                    busy_rooms_here = set(local_used_rooms)
                    for day, slot_num in slots:
                        for (od, os_num, or_id) in other_room_time:
                            if od == day and os_num == slot_num:
                                busy_rooms_here.add(or_id)
                    cands = get_candidate_lab_rooms(sub_sess['subject'], labs_config, used_room_ids=busy_rooms_here, required_capacity=30)
                    if not cands:
                        return None, None
                    picked_lab = cands[0]
                    chosen_rm = {
                        "_id": str(picked_lab.get('_id') or picked_lab.get('id') or ''),
                        "labName": picked_lab.get('labName') or picked_lab.get('name') or 'Lab',
                        "roomNumber": picked_lab.get('labName') or picked_lab.get('name') or 'Lab',
                        "labType": picked_lab.get('labType') or '',
                        "capacity": picked_lab.get('capacity', 30)
                    }
                if isinstance(chosen_rm, dict):
                    for rf in ('_id', 'id', 'roomNumber', 'labName'):
                        rv = str(chosen_rm.get(rf) or '')
                        if rv: local_used_rooms.add(normalize_room_identifier(rv))
                new_rooms.append(chosen_rm)

                # 2. Faculty check / unmapped or Full-Class re-selection
                t_grp = cur_teachers[idx] if idx < len(cur_teachers) else []
                t_grp = list(t_grp if isinstance(t_grp, list) else [t_grp])
                resolved_t_grp = []
                is_full = (sub_sess.get('batch') == 'Full Class')
                locked_fac_ids = set()
                if sub_sess.get('assigned_lab_faculty'):
                    locked_fac_ids.add(str(sub_sess.get('assigned_lab_faculty')))
                if sub_sess.get('explicit_assistants_locked'):
                    for aid in (sub_sess.get('assigned_lab_assistants') or []):
                        if aid:
                            locked_fac_ids.add(str(aid))

                slot_busy_facs = set(local_used_facs)
                for day, slot_num in slots:
                    for (fd, fs, f_tid) in other_faculty_time:
                        if fd == day and fs == slot_num:
                            slot_busy_facs.add(f_tid)
                    if not ignore_nonfixed_theory:
                        for (fd, fs, f_tid) in other_nonfixed_faculty_time:
                            if fd == day and fs == slot_num:
                                slot_busy_facs.add(f_tid)

                for t_pos, t in enumerate(t_grp):
                    t_id = str(t.get('_id') or t.get('id') or '') if isinstance(t, dict) else ''
                    t_busy = bool(t_id and t_id in slot_busy_facs)
                    if not t_busy and t_id:
                        resolved_t_grp.append(t)
                        local_used_facs.add(t_id)
                        slot_busy_facs.add(t_id)
                    else:
                        can_swap_t = allow_unmapped_fac_swap and teachers and (
                            (is_full and not locked_fac_ids)
                            or (t_pos > 0 and not sub_sess.get('explicit_assistants_locked'))
                        )
                        if not can_swap_t:
                            return None, None
                        replacement = pick_eligible_free_faculty(
                            teachers,
                            sub_sess['subject'],
                            slot_busy_facs,
                            teacher_hours,
                            faculty_max_workloads or {},
                            hours_needed=duration
                        )
                        if not replacement:
                            return None, None
                        rep_id = str(replacement.get('_id') or replacement.get('id') or '')
                        resolved_t_grp.append(replacement)
                        if rep_id:
                            local_used_facs.add(rep_id)
                            slot_busy_facs.add(rep_id)
                new_teachers.append(resolved_t_grp)

            return new_teachers, new_rooms

        def slot_has_conflict(d, s_idx, ignore_nonfixed_theory=False, allow_room_swap=False, allow_unmapped_fac_swap=False):
            if s_idx not in valid_lab_start_indices:
                return True, None, None
            slots = [(d, s_idx + off) for off in range(duration)]
            if d == 'Saturday' and any(s not in saturday_valid_indices for _, s in slots):
                return True, None, None
            for day, slot_num in slots:
                if (div_name, day, slot_num) in other_fixed_division_slots:
                    return True, None, None
                if is_full_class:
                    if (div_name, day, slot_num) in other_full_class_slots:
                        return True, None, None
                    if not ignore_nonfixed_theory and (div_name, day, slot_num) in other_nonfixed_division_slots:
                        return True, None, None
                else:
                    if any((div_name, b_name, day, slot_num) in other_batch_time for b_name in entry_batches):
                        return True, None, None
                    if (div_name, day, slot_num) in other_full_class_slots:
                        return True, None, None
                    if not ignore_nonfixed_theory and (div_name, day, slot_num) in other_nonfixed_division_slots:
                        return True, None, None

            res_teachers, res_rooms = try_resolve_resources_for_repair(
                d, s_idx, allow_room_swap, allow_unmapped_fac_swap, ignore_nonfixed_theory=ignore_nonfixed_theory
            )
            if res_teachers is None or res_rooms is None:
                return True, None, None
            return False, res_teachers, res_rooms

        cur_day = entry['day']
        cur_slot = entry['slot_idx']
        cur_conflict, _, _ = slot_has_conflict(cur_day, cur_slot, ignore_nonfixed_theory=False, allow_room_swap=False, allow_unmapped_fac_swap=False)
        # Note: for non-full-class batch labs that currently pass hard conflict check without overlapping full-class or fixed theory, still prefer repairing if colliding
        if cur_conflict:
            ordered_candidates = [(d, s_idx) for d in DAYS for s_idx in valid_lab_start_indices]
            if any(is_minor_or_major_project(ss.get('subject')) for ss in sub_sessions):
                ordered_candidates.sort(key=lambda x: (1 if x[0] == 'Saturday' else 0, -x[1]))
            else:
                ordered_candidates.sort(key=lambda x: (1 if x[0] == 'Saturday' else 0, x[1]))

            repaired = False
            # Escalate cleanly without weakening any hard constraint:
            # Tier 1: Keep existing rooms/teachers, free of all theory (even non-fixed)
            # Tier 2: Re-select free domain-matched room / unmapped faculty, free of all theory
            # Tier 3: Re-select free room / unmapped faculty, allowing non-fixed theory displacement (packed later!)
            tiers = [
                (False, False, False),
                (False, True, False),
                (False, True, True),
                (True, True, True),
            ]
            for ignore_nf, allow_rm, allow_fac in tiers:
                if repaired:
                    break
                for d, s_idx in ordered_candidates:
                    has_c, res_t, res_r = slot_has_conflict(d, s_idx, ignore_nonfixed_theory=ignore_nf, allow_room_swap=allow_rm, allow_unmapped_fac_swap=allow_fac)
                    if not has_c:
                        entry['day'] = d
                        entry['slot_idx'] = s_idx
                        if res_t is not None:
                            entry['teacher'] = res_t
                            entry['faculty'] = res_t
                        if res_r is not None:
                            entry['room'] = res_r
                        repaired = True
                        break

    return individual

def get_hard_lab_conflict_detail(individual, in_memory_bookings=None, semester=1, start_time=None):
    lab_faculty_time = set()
    lab_room_time = set()
    lab_batch_time = set()
    lab_batch_meta = {}
    lab_faculty_meta = {}
    lab_room_meta = {}
    _, _, _, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    lab_slots_by_division = {}
    lab_count_by_division = {}
    full_class_slots = set()
    full_class_lab_slots_by_division = {}

    lab_entries = [e for e in individual if e['session'].get('type') == 'lab_group']

    # 1. Validate all lab entries
    for entry in lab_entries:
        div_name = entry['session'].get('division', 'DIV-A')
        duration = entry['session'].get('duration', 1)
        if duration != 2:
            return f"Lab duration {duration} != 2 in session {entry['session'].get('id')}"
        if entry['day'] == 'Saturday' and any(
            entry['slot_idx'] + offset not in saturday_valid_indices for offset in range(duration)
        ):
            return f"Lab exceeds Saturday timing limits in session {entry['session'].get('id')}"
        
        has_full_class = any(
            sub_session.get('batch') == 'Full Class'
            for sub_session in entry['session'].get('sessions', [])
        )
        lab_slots_by_division.setdefault(div_name, set())
        lab_count_by_division.setdefault(div_name, {})
        for offset in range(duration):
            slot = (entry['day'], entry['slot_idx'] + offset)
            lab_slots_by_division[div_name].add(slot)
            lab_count_by_division[div_name][slot] = lab_count_by_division[div_name].get(slot, 0) + 1
            if has_full_class:
                full_class_slots.add((div_name, slot[0], slot[1]))
                full_class_lab_slots_by_division.setdefault(div_name, set()).add(slot)

    # 2. Check lab vs lab clashes (same batch, lab faculty double-booking, lab room double-booking, full-class lab count)
    for entry in lab_entries:
        day = entry['day']
        slot_idx = entry['slot_idx']
        duration = entry['session'].get('duration', 1)
        div_name = entry['session'].get('division', 'DIV-A')
        is_fixed = entry.get('fixed', False)

        for offset in range(duration):
            slot_number = slot_idx + offset
            if lab_count_by_division[div_name][(day, slot_number)] > 1 and (
                any(sub.get('batch') == 'Full Class' for sub in entry['session'].get('sessions', []))
            ):
                return f"Multiple labs scheduled during full-class lab in {div_name} at {day} slot {slot_number}"

        sessions = entry['session'].get('sessions', [])
        teachers = entry.get('teacher', [])
        rooms = entry.get('room', [])
        for index, sub_session in enumerate(sessions):
            batch = sub_session.get('batch')
            sub_obj = sub_session.get('subject') or {}
            sub_code = str(sub_obj.get('subjectCode') or sub_obj.get('code') or 'Lab')
            sub_name = str(sub_obj.get('subjectName') or sub_code)

            for offset in range(duration):
                slot_number = slot_idx + offset
                if batch and batch != 'Full Class':
                    key = (div_name, batch, day, slot_number)
                    if key in lab_batch_time:
                        prev = lab_batch_meta.get(key, {})
                        return f"Batch {batch} in {div_name} double-booked at {day} slot {slot_number} between Session 1 [{prev.get('subjectCode', '')}] and Session 2 [{sub_code}]"
                    lab_batch_time.add(key)
                    lab_batch_meta[key] = {'subjectCode': sub_code}
                    if (div_name, day, slot_number) in full_class_slots:
                        return f"Batch {batch} in {div_name} overlaps with full-class lab at {day} slot {slot_number}"

                teacher_group = teachers[index] if index < len(teachers) else []
                teacher_group = teacher_group if isinstance(teacher_group, list) else [teacher_group]
                for teacher in teacher_group:
                    teacher_id = str(teacher.get('_id') or teacher.get('id') or '') if isinstance(teacher, dict) else ''
                    if not teacher_id:
                        continue
                    key = (day, slot_number, teacher_id)
                    t_name = teacher.get('name') or teacher_id
                    curr_desc = f"{div_name} {sub_code} {batch}"
                    if key in lab_faculty_time:
                        prev = lab_faculty_meta.get(key, {})
                        prev_desc = f"{prev.get('division', '')} {prev.get('subjectCode', '')} {prev.get('batch', '')}"
                        return f"Lab faculty {t_name} double-booked at {day} slot {slot_number} between Session 1 [{prev_desc}] and Session 2 [{curr_desc}]"
                    if in_memory_bookings and (day, slot_number, teacher_id) in in_memory_bookings.get('teachers', set()):
                        return f"Lab faculty {t_name} double-booked at {day} slot {slot_number} between Session [{curr_desc}] and external in-memory schedule from another semester/division"
                    lab_faculty_time.add(key)
                    lab_faculty_meta[key] = {
                        'division': div_name,
                        'subjectCode': sub_code,
                        'batch': batch
                    }

                room = rooms[index] if index < len(rooms) else None
                room_id = str(room.get('_id') or room.get('id') or room.get('roomNumber') or room.get('labName') or '') if isinstance(room, dict) else ''
                if room_id:
                    norm_r = normalize_room_identifier(room_id)
                    key = (day, slot_number, norm_r)
                    r_name = (room.get('labName') or room.get('name') or room.get('roomNumber') or room_id) if isinstance(room, dict) else room_id
                    curr_desc = f"{div_name} {sub_code} {batch} (fixed={is_fixed})"
                    if key in lab_room_time:
                        prev = lab_room_meta.get(key, {})
                        prev_desc = f"{prev.get('division', '')} {prev.get('subjectCode', '')} {prev.get('batch', '')} (fixed={prev.get('fixed', False)})"
                        return f"Lab room {r_name} double-booked at {day} slot {slot_number} between Session 1 [{prev_desc}] and Session 2 [{curr_desc}]"
                    if in_memory_bookings and (day, slot_number, norm_r) in in_memory_bookings.get('rooms', set()):
                        return f"Lab room {r_name} double-booked at {day} slot {slot_number} between Session [{curr_desc}] and external in-memory schedule from another semester/division"
                    lab_room_time.add(key)
                    lab_room_meta[key] = {
                        'division': div_name,
                        'subjectCode': sub_code,
                        'subjectName': sub_name,
                        'batch': batch,
                        'fixed': is_fixed,
                        'roomName': r_name
                    }

    # 3. Check lab vs theory clashes (full-class lab overlap with theory, or theory teacher/room double-booked with a lab)
    for entry in individual:
        if entry['session'].get('type') == 'lab_group':
            continue
        day = entry['day']
        slot_idx = entry['slot_idx']
        duration = entry['session'].get('duration', 1)
        div_name = entry['session'].get('division', 'DIV-A')

        if any(
            (day, slot_idx + offset) in full_class_lab_slots_by_division.get(div_name, set())
            for offset in range(duration)
        ):
            return f"Theory session in {div_name} overlaps with full-class lab at ({day}, slot {slot_idx})"

        teachers = entry.get('teacher', [])
        teachers = teachers if isinstance(teachers, list) else [teachers]
        rooms = entry.get('room', [])
        rooms = rooms if isinstance(rooms, list) else [rooms]
        for offset in range(duration):
            slot_number = slot_idx + offset
            for teacher in teachers:
                teacher_id = str(teacher.get('_id') or teacher.get('id') or '') if isinstance(teacher, dict) else ''
                if not teacher_id:
                    continue
                key = (day, slot_number, teacher_id)
                if key in lab_faculty_time:
                    t_name = teacher.get('name') or teacher_id
                    return f"Faculty {t_name} double-booked between theory and lab at {day} slot {slot_number}"
            for room in rooms:
                room_id = str(room.get('_id') or room.get('id') or room.get('roomNumber') or '') if isinstance(room, dict) else ''
                if not room_id:
                    continue
                key = (day, slot_number, normalize_room_identifier(room_id))
                if key in lab_room_time:
                    r_name = room.get('roomNumber') or room_id
                    return f"Room {r_name} double-booked between theory and lab at {day} slot {slot_number}"

    return None

def has_hard_lab_conflicts(individual, in_memory_bookings=None, semester=1, start_time=None, quiet=False):
    detail = get_hard_lab_conflict_detail(individual, in_memory_bookings, semester, start_time)
    if detail:
        if not quiet:
            print(f"[LAB_CONFLICT_CHECK] {detail}")
        return True
    return False

def calculate_fitness(individual, teachers, faculty_max_workloads, global_start_idx=0, semester=1, start_time=None, in_memory_bookings=None, include_soft_prefs=True):
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    pack_individual(individual, global_start_idx, semester, start_time, in_memory_bookings)
    conflicts = 0
    faculty_time = {}
    room_time = {}
    division_time = {}
    day_slots = {}
    theory_evening_slots = {}
    div_lab_slot_usage = {}
    batch_time = {}
    division_lab_slots = {}
    division_lab_counts = {}
    division_full_class_slots = {}
    for entry in individual:
        if entry['session'].get('type') != 'lab_group':
            continue
        div = entry['session'].get('division', 'DIV-A')
        duration = entry['session'].get('duration', 1)
        if not _entry_is_project(entry):
            s_start = entry['slot_idx']
            div_lab_slot_usage.setdefault(div, {})[s_start] = div_lab_slot_usage.get(div, {}).get(s_start, 0) + 1
        if div not in division_lab_slots:
            division_lab_slots[div] = set()
        division_lab_counts.setdefault(div, {})
        for offset in range(duration):
            slot_key = (entry['day'], entry['slot_idx'] + offset)
            division_lab_slots[div].add(slot_key)
            division_lab_counts[div][slot_key] = division_lab_counts[div].get(slot_key, 0) + 1
            if any(
                sub_session.get('batch') == 'Full Class'
                for sub_session in entry['session'].get('sessions', [])
            ):
                division_full_class_slots.setdefault(div, set()).add(slot_key)
    
    for entry in individual:
        day, slot_idx = entry['day'], entry['slot_idx']
        div = entry['session'].get('division', 'DIV-A')
        duration = entry['session'].get('duration', 1)
        
        if div not in day_slots: day_slots[div] = {d: [] for d in DAYS}
        for i in range(duration):
            day_slots[div][day].append(slot_idx + i)
            if entry['session'].get('type') != 'lab_group' and not _entry_is_project(entry) and (slot_idx + i) >= 5:
                theory_evening_slots.setdefault(div, {}).setdefault(day, set()).add(slot_idx + i)
            
        # Check out of bounds or disallowed slot index
        for i in range(duration):
            if (slot_idx + i) not in allowed_theory_indices and entry['session']['type'] != 'lab_group':
                conflicts += 100000
            
        # Check Saturday limit
        if day == 'Saturday' and (slot_idx not in saturday_valid_indices or (slot_idx + duration - 1) not in saturday_valid_indices):
            conflicts += 100000
            
        # Check Lab start index limit strictly
        if entry['session']['type'] == 'lab_group':
            if slot_idx not in valid_lab_start_indices:
                conflicts += 100000
            # Batch double booking check & daily lab tracking per batch
            if 'sessions' in entry['session']:
                for sub_session in entry['session']['sessions']:
                    b_name = sub_session.get('batch')
                    if b_name and b_name != "Full Class" and any(
                        (day, slot_idx + offset) in division_full_class_slots.get(div, set())
                        for offset in range(duration)
                    ):
                        conflicts += 50000
                    if b_name and b_name != "Full Class":
                        full_batch_key = f"{div}_{b_name}"
                        for i in range(duration):
                            slot_key = f"{day}_{slot_idx + i}"
                            if full_batch_key not in batch_time: batch_time[full_batch_key] = set()
                            if slot_key in batch_time[full_batch_key]:
                                conflicts += 50000
                            batch_time[full_batch_key].add(slot_key)
                    elif b_name == "Full Class":
                        for offset in range(duration):
                            if division_lab_counts.get(div, {}).get((day, slot_idx + offset), 0) > 1:
                                conflicts += 50000

        # Faculty & Room double booking check
        if entry['session']['type'] == 'lab_group':
            for batch_fac_list in entry['teacher']:
                facs = batch_fac_list if isinstance(batch_fac_list, list) else [batch_fac_list]
                for fac in facs:
                    if fac and isinstance(fac, dict):
                        t_id = str(fac.get('_id') or fac.get('id') or 'unknown')
                        if t_id != 'unknown':
                            for i in range(duration):
                                slot_key = f"{day}_{slot_idx + i}"
                                if t_id not in faculty_time: faculty_time[t_id] = {}
                                if slot_key in faculty_time[t_id]: conflicts += 50000
                                faculty_time[t_id][slot_key] = 'lab'
                                if in_memory_bookings and (day, slot_idx + i, t_id) in in_memory_bookings.get('teachers', set()):
                                    conflicts += 50000
            for rm in (entry['room'] if isinstance(entry['room'], list) else [entry['room']]):
                if rm and isinstance(rm, dict):
                    r_id = str(rm.get('_id') or rm.get('id') or rm.get('roomNumber') or rm.get('labName') or '')
                    if r_id:
                        norm_r = normalize_room_identifier(r_id)
                        for i in range(duration):
                            slot_key = f"{day}_{slot_idx + i}"
                            if norm_r not in room_time: room_time[norm_r] = {}
                            if slot_key in room_time[norm_r]: conflicts += 50000
                            room_time[norm_r][slot_key] = 'lab'
                            if in_memory_bookings and (day, slot_idx + i, norm_r) in in_memory_bookings.get('rooms', set()):
                                conflicts += 50000
        else:
            faculties = entry['teacher'] if isinstance(entry['teacher'], list) else [entry['teacher']]
            rooms_assigned = entry['room'] if isinstance(entry['room'], list) else [entry['room']]
            is_elec = entry['session'].get('type') == 'elective_group'
            grp_name = entry['session'].get('group_name', '')
            
            for i in range(duration):
                slot_key = f"{day}_{slot_idx + i}"
                if div not in division_time: division_time[div] = set()
                if slot_key in division_time[div]:
                    conflicts += 10000
                # Batch labs allow theory for other batches; only penalize full-class lab overlap
                if (day, slot_idx + i) in division_full_class_slots.get(div, set()):
                    conflicts += 10000
                division_time[div].add(slot_key)
                
                for fac in faculties:
                    if fac and isinstance(fac, dict):
                        t_id = str(fac.get('_id') or fac.get('id') or 'unknown')
                        if t_id != 'unknown':
                            if t_id not in faculty_time: faculty_time[t_id] = {}
                            if slot_key in faculty_time[t_id]:
                                prev_source = faculty_time[t_id][slot_key]
                                if not (is_elec and prev_source == grp_name):
                                    conflicts += 2000
                            faculty_time[t_id][slot_key] = grp_name if is_elec else 'theory'
                            if in_memory_bookings and (day, slot_idx + i, t_id) in in_memory_bookings.get('teachers', set()):
                                conflicts += 20000
                for rm in rooms_assigned:
                    if rm and isinstance(rm, dict):
                        r_id = str(rm.get('_id') or rm.get('id') or rm.get('roomNumber') or '')
                        if r_id:
                            if r_id not in room_time: room_time[r_id] = {}
                            if slot_key in room_time[r_id]:
                                prev_source = room_time[r_id][slot_key]
                                if not (is_elec and prev_source == grp_name):
                                    conflicts += 20000
                            room_time[r_id][slot_key] = grp_name if is_elec else 'theory'
                            if in_memory_bookings and (day, slot_idx + i, normalize_room_identifier(r_id)) in in_memory_bookings.get('rooms', set()):
                                conflicts += 30000
                
    for div, days in day_slots.items():
        for day, slots in days.items():
            if len(slots) > 0:
                present_slots = set(slots)
                min_s, max_s = min(slots), max(slots)
                if min_s < global_start_idx:
                    conflicts += 100000
                is_8am = (global_start_idx == 0)
                if is_8am:
                    range_allowed = [s for s in allowed_theory_indices if min_s <= s <= max_s and s != 4]
                else:
                    range_allowed = [s for s in allowed_theory_indices if min_s <= s <= max_s]
                gaps = len(set(range_allowed) - present_slots)
                conflicts += gaps * 50000
                day_allowed_all = [s for s in allowed_theory_indices if s in saturday_valid_indices] if day == 'Saturday' else allowed_theory_indices
                leading_empty = len([s for s in day_allowed_all if s < min_s and (not is_8am or s != 4)])
                if include_soft_prefs and leading_empty > 0:
                    conflicts += leading_empty * 30000
                evening_theory_hours = len(theory_evening_slots.get(div, {}).get(day, set()))
                if include_soft_prefs and evening_theory_hours > 0:
                    conflicts += evening_theory_hours * 1500
                if len(set(slots)) > MAX_DAILY_WORKING_HOURS + 2:
                    conflicts += 10

    # Soft constraint: distribute non-project lab blocks across distinct 2-hour time windows
    if include_soft_prefs and len(valid_lab_start_indices) >= 2:
        for div, slot_map in div_lab_slot_usage.items():
            total_labs = sum(slot_map.values())
            if total_labs < 2:
                continue
            counts = [slot_map.get(ls, 0) for ls in valid_lab_start_indices]
            repeat_pairs = sum(c * (c - 1) // 2 for c in counts)
            if repeat_pairs > 0:
                conflicts += repeat_pairs * 8000

    # Faculty Workload Excess Penalty Check
    for t_id, slots in faculty_time.items():
        max_allowed = faculty_max_workloads.get(t_id, 16.0)
        assigned_hours = len(slots)
        if assigned_hours > max_allowed:
            conflicts += int((assigned_hours - max_allowed) * 50000)
    
    return conflicts

def crossover(parent1, parent2):
    split = len(parent1) // 2
    return [dict(e) for e in parent1[:split]] + [dict(e) for e in parent2[split:]]

def mutate(
    individual,
    teachers,
    rooms,
    global_start_idx=0,
    mutation_rate=0.1,
    semester=1,
    div_room_map=None,
    start_time=None,
    fixed_timings=None,
    in_memory_bookings=None,
    labs_config=None
):
    if random.random() > mutation_rate: return individual
    idx1 = random.randrange(len(individual))
    if individual[idx1].get('fixed'): return individual
    
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    
    target = individual[idx1]
    div_name = target['session'].get('division', 'DIV-A')
    sess_type = target['session'].get('type')
    duration = target['session'].get('duration', 1)
    sub_id = str(target['session'].get('subject', {}).get('_id', ''))

    # Collect fixed slots for this division so mutate never moves into fixed theory/electives
    reserved_fixed_slots = set()
    if fixed_timings and div_name in fixed_timings:
        lab_sub_ids = {
            str(ss['subject'].get('_id'))
            for e in individual
            if e['session'].get('type') == 'lab_group'
            for ss in e['session'].get('sessions', [])
        }
        for s_id, s_slots in (fixed_timings.get(div_name) or {}).items():
            for sl in (s_slots or []):
                if s_id in lab_sub_ids and sl.get('batch'):
                    continue
                fd = sl.get('day', '')
                ft = sl.get('time', '')
                if fd in DAYS and ft in SLOTS:
                    fi = SLOTS.index(ft)
                    if fd != 'Saturday' or fi in saturday_valid_indices:
                        reserved_fixed_slots.add((fd, fi))

    other_div_slots = set()
    other_full_class_slots = set()
    other_batch_slots = set()
    other_fac_slots = set()
    other_room_slots = set()

    if in_memory_bookings:
        for (bd, bs, btid) in in_memory_bookings.get('teachers', set()):
            other_fac_slots.add((bd, bs, btid))
        for (bd, bs, brid) in in_memory_bookings.get('rooms', set()):
            other_room_slots.add((bd, bs, brid))

    for idx, other in enumerate(individual):
        if idx == idx1:
            continue
        o_day = other['day']
        o_slot = other['slot_idx']
        o_dur = other['session'].get('duration', 1)
        o_div = other['session'].get('division', 'DIV-A')
        o_type = other['session'].get('type')
        for off in range(o_dur):
            sn = o_slot + off
            if o_type != 'lab_group':
                other_div_slots.add((o_div, o_day, sn))
                o_ts = other.get('teacher', [])
                for t in (o_ts if isinstance(o_ts, list) else [o_ts]):
                    if isinstance(t, dict):
                        tid = str(t.get('_id') or t.get('id') or '')
                        if tid: other_fac_slots.add((o_day, sn, tid))
                o_rms = other.get('room', [])
                for r in (o_rms if isinstance(o_rms, list) else [o_rms]):
                    if isinstance(r, dict):
                        for rf in ('_id', 'id', 'roomNumber', 'labName'):
                            rv = str(r.get(rf) or '')
                            if rv: other_room_slots.add((o_day, sn, normalize_room_identifier(rv)))
            else:
                for ss_idx, ss in enumerate(other['session'].get('sessions', [])):
                    b = ss.get('batch')
                    if b == 'Full Class':
                        other_full_class_slots.add((o_div, o_day, sn))
                    elif b:
                        other_batch_slots.add((o_div, b, o_day, sn))
                        other_div_slots.add((o_div, o_day, sn))
                for t_grp in (other.get('teacher') or []):
                    for t in (t_grp if isinstance(t_grp, list) else [t_grp]):
                        if isinstance(t, dict):
                            tid = str(t.get('_id') or t.get('id') or '')
                            if tid: other_fac_slots.add((o_day, sn, tid))
                for rm in (other.get('room') if isinstance(other.get('room'), list) else [other.get('room')]):
                    if isinstance(rm, dict):
                        for rf in ('_id', 'id', 'roomNumber', 'labName'):
                            rv = str(rm.get(rf) or '')
                            if rv: other_room_slots.add((o_day, sn, normalize_room_identifier(rv)))

    raw_candidates = [(d, s) for d in DAYS for s in allowed_theory_indices if not (d == 'Saturday' and s not in saturday_valid_indices)]
    if sess_type == 'lab_group' or duration > 1:
        raw_candidates = [(d, s) for d, s in raw_candidates if s in valid_lab_start_indices]

    # Filter strictly by hard constraints
    target_sub_sessions = target['session'].get('sessions', []) if sess_type == 'lab_group' else []
    target_batches = [ss.get('batch') for ss in target_sub_sessions if ss.get('batch') and ss.get('batch') != 'Full Class']
    target_is_full = any(ss.get('batch') == 'Full Class' for ss in target_sub_sessions)

    target_fac_ids = set()
    if sess_type == 'lab_group':
        for t_grp in (target.get('teacher') or []):
            for t in (t_grp if isinstance(t_grp, list) else [t_grp]):
                if isinstance(t, dict):
                    tid = str(t.get('_id') or t.get('id') or '')
                    if tid: target_fac_ids.add(tid)
    else:
        t_val = target.get('teacher')
        for t in (t_val if isinstance(t_val, list) else [t_val]):
            if isinstance(t, dict):
                tid = str(t.get('_id') or t.get('id') or '')
                if tid: target_fac_ids.add(tid)

    valid_candidates = []
    for (d, s_idx) in raw_candidates:
        slots = [(d, s_idx + off) for off in range(duration)]
        if any(sn >= len(SLOTS) for _, sn in slots):
            continue
        if d == 'Saturday' and any(sn not in saturday_valid_indices for _, sn in slots):
            continue
        if any((day, sn) in reserved_fixed_slots for day, sn in slots):
            continue
        if any((day, sn, tid) in other_fac_slots for day, sn in slots for tid in target_fac_ids):
            continue

        if sess_type == 'lab_group':
            if any((div_name, day, sn) in other_full_class_slots or (div_name, day, sn) in other_div_slots for day, sn in slots):
                continue
            if not target_is_full and any((div_name, b, day, sn) in other_batch_slots for b in target_batches for day, sn in slots):
                continue
            # Check or dynamically resolve rooms at this slot
            cur_rms = target.get('room', [])
            rm_ok = True
            resolved_rms = []
            local_rms = set()
            for idx_s, ss in enumerate(target_sub_sessions):
                rm = cur_rms[idx_s] if idx_s < len(cur_rms) else None
                rm_busy = False
                if isinstance(rm, dict):
                    rn_ids = {normalize_room_identifier(str(rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber', 'labName') if rm.get(rf)}
                    if rn_ids & local_rms:
                        rm_busy = True
                    elif any((day, sn, rn) in other_room_slots for day, sn in slots for rn in rn_ids):
                        rm_busy = True
                else:
                    rm_busy = True
                if rm_busy:
                    if ss.get('explicit_room_locked') or not labs_config:
                        rm_ok = False
                        break
                    busy_here = set(local_rms)
                    for day, sn in slots:
                        for (od, os_n, or_n) in other_room_slots:
                            if od == day and os_n == sn:
                                busy_here.add(or_n)
                    cands = get_candidate_lab_rooms(ss['subject'], labs_config, used_room_ids=busy_here, required_capacity=30)
                    if not cands:
                        rm_ok = False
                        break
                    picked = cands[0]
                    rm = {
                        "_id": str(picked.get('_id') or picked.get('id') or ''),
                        "labName": picked.get('labName') or picked.get('name') or 'Lab',
                        "roomNumber": picked.get('labName') or picked.get('name') or 'Lab',
                        "labType": picked.get('labType') or '',
                        "capacity": picked.get('capacity', 30)
                    }
                if isinstance(rm, dict):
                    for rf in ('_id', 'id', 'roomNumber', 'labName'):
                        rv = str(rm.get(rf) or '')
                        if rv: local_rms.add(normalize_room_identifier(rv))
                resolved_rms.append(rm)
            if not rm_ok:
                continue
            valid_candidates.append((d, s_idx, resolved_rms))
        else:
            if any((div_name, day, sn) in other_full_class_slots or (div_name, day, sn) in other_div_slots for day, sn in slots):
                continue
            t_rm = div_room_map.get(div_name) if (div_room_map and sess_type != 'elective_group') else target.get('room')
            if isinstance(t_rm, dict):
                rn_ids = {normalize_room_identifier(str(t_rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber') if t_rm.get(rf)}
                if any((day, sn, rn) in other_room_slots for day, sn in slots for rn in rn_ids):
                    continue
            valid_candidates.append((d, s_idx, None))

    if sess_type != 'lab_group' and sess_type != 'elective_group' and sub_id and valid_candidates:
        used_subject_days = set()
        for idx, entry in enumerate(individual):
            if idx != idx1:
                e_sess = entry['session']
                if e_sess.get('division') == div_name and str(e_sess.get('subject', {}).get('_id', '')) == sub_id:
                    used_subject_days.add(entry['day'])
        unused = [c for c in valid_candidates if c[0] not in used_subject_days]
        if unused:
            valid_candidates = unused

    if valid_candidates:
        if _entry_is_project(target):
            div_day_occ = {}
            for idx, other in enumerate(individual):
                if idx == idx1 or other['session'].get('division', 'DIV-A') != div_name:
                    continue
                od = other['day']
                os0 = other['slot_idx']
                odur = other['session'].get('duration', 1)
                s_set = div_day_occ.setdefault(od, set())
                for off in range(odur):
                    s_set.add(os0 + off)
            scored_cands = [
                (
                    score_project_slot(
                        div_day_occ.get(d, set()),
                        d,
                        s_idx,
                        duration,
                        global_start_idx,
                        allowed_theory_indices,
                        saturday_valid_indices,
                    ),
                    (d, s_idx, rms)
                )
                for (d, s_idx, rms) in valid_candidates
            ]
            best_sc = min(item[0] for item in scored_cands)
            top_cands = [item[1] for item in scored_cands if item[0] == best_sc]
            new_day, new_slot_idx, new_rms = random.choice(top_cands)
        else:
            new_day, new_slot_idx, new_rms = random.choice(valid_candidates)
        individual[idx1]['day'], individual[idx1]['slot_idx'] = new_day, new_slot_idx
        if sess_type == 'lab_group' and new_rms is not None:
            individual[idx1]['room'] = new_rms
        elif sess_type != 'lab_group' and sess_type != 'elective_group':
            if div_room_map and div_room_map.get(div_name):
                individual[idx1]['room'] = div_room_map.get(div_name)
            elif rooms:
                individual[idx1]['room'] = random.choice(rooms)
            
    return individual

def run_genetic_algorithm(sessions, teachers, faculty_mapping, rooms, fixed_timings, faculty_max_workloads, global_start_idx=0, semester=1, entry_mode="dynamic", divisions_info=None, start_time=None, in_memory_bookings=None, program="UG", labs_config=None):
    POPULATION_SIZE = 70
    GENERATIONS = 160
    MAX_GA_SECONDS = 40.0

    div_names = list(set(s.get('division', 'DIV-A') for s in sessions))
    div_info_list = divisions_info or [{'name': d} for d in div_names]
    div_room_map = {}
    for idx, d in enumerate(div_info_list):
        d_name = d.get('name', f'DIV-{idx}')
        div_room_map[d_name] = match_room_for_division(d, rooms, idx)

    ga_start_ts = time.time()
    population = [create_individual(sessions, teachers, faculty_mapping, rooms, fixed_timings, global_start_idx, semester, entry_mode, divisions_info, start_time, program, in_memory_bookings, faculty_max_workloads, labs_config=labs_config) for _ in range(POPULATION_SIZE)]
    best_individual = None
    best_fitness = float('inf')
    stagnant_gens = 0
    elite_scored = []

    for generation in range(GENERATIONS):
        if elite_scored and generation > 0:
            scored = elite_scored + [
                (calculate_fitness(x, teachers, faculty_max_workloads, global_start_idx, semester, start_time, in_memory_bookings), x)
                for x in population[len(elite_scored):]
            ]
        else:
            scored = [
                (calculate_fitness(x, teachers, faculty_max_workloads, global_start_idx, semester, start_time, in_memory_bookings), x)
                for x in population
            ]
        scored.sort(key=lambda pair: pair[0])
        population = [pair[1] for pair in scored]
        current_best = scored[0][0]
        if current_best < best_fitness:
            best_individual = copy_individual(population[0])
            best_fitness = current_best
            stagnant_gens = 0
        else:
            stagnant_gens += 1

        if best_fitness == 0:
            break
        if generation >= 25 and stagnant_gens >= 25:
            if not has_hard_lab_conflicts(best_individual, in_memory_bookings, semester, start_time, quiet=True):
                break
        if generation >= 10 and (time.time() - ga_start_ts) >= MAX_GA_SECONDS:
            break

        elite_scored = [(scored[i][0], copy_individual(scored[i][1])) for i in range(min(2, len(scored)))]
        next_generation = [pair[1] for pair in elite_scored]
        while len(next_generation) < POPULATION_SIZE:
            parent1, parent2 = random.choice(population[:10]), random.choice(population[:10])
            child = crossover(parent1, parent2)
            child = mutate(child, teachers, rooms, global_start_idx, 0.15, semester, div_room_map, start_time, fixed_timings=fixed_timings, in_memory_bookings=in_memory_bookings, labs_config=labs_config)
            next_generation.append(child)
        population = next_generation
    if best_individual:
        best_individual = repair_individual_labs(
            best_individual,
            in_memory_bookings,
            semester,
            start_time,
            fixed_timings=fixed_timings,
            labs_config=labs_config,
            teachers=teachers,
            faculty_max_workloads=faculty_max_workloads
        )
    return best_individual

def auto_schedule_electives(elective_groups, request, divs, global_start_idx, allowed_theory_indices, saturday_valid_indices, in_mem_bookings):
    if not elective_groups:
        return
    if request.fixedTimings is None:
        request.fixedTimings = {}

    DAYS_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    has_labs_in_sem = any(
        (s.get("practicalHours", 0) > 0 or s.get("subjectType") == "lab")
        and 'minor' not in (s.get('subjectName') or '').lower()
        for s in request.subjects
    )
    _, _, valid_lab_starts_for_sem, _ = get_semester_timing_config(request.semester, request.startTime)

    # Track slots occupied by existing manual fixed timings
    reserved_slots_per_div = {d['name']: set() for d in divs}
    for d_name, sub_timings in request.fixedTimings.items():
        if d_name not in reserved_slots_per_div:
            reserved_slots_per_div[d_name] = set()
        for s_id, s_slots in sub_timings.items():
            for sl in s_slots:
                if sl.get('batch'):
                    continue
                day = sl.get('day')
                time_str = sl.get('time')
                if day in DAYS_ORDER and time_str in SLOTS:
                    reserved_slots_per_div[d_name].add((day, SLOTS.index(time_str)))

    assigned_elective_slots_overall = set()

    is_sem7_ug = (int(getattr(request, 'semester', 0) or 0) == 7 and getattr(request, 'program', 'UG') != 'PG')
    sem7_manual_occupied = set()
    sem7_late_reserved_days = set()
    sem7_target_reserved_lab_days = 0
    if is_sem7_ug:
        for _d_name, _sub_timings in request.fixedTimings.items():
            for _s_id, _s_slots in _sub_timings.items():
                for _sl in _s_slots:
                    if not isinstance(_sl, dict) or is_na_timing(_sl):
                        continue
                    _dy = _sl.get('day')
                    _tm = _sl.get('time')
                    if _dy in DAYS_ORDER and _tm in SLOTS:
                        _si = SLOTS.index(_tm)
                        sem7_manual_occupied.add((_dy, _si))
                        if _sl.get('batch'):
                            sem7_manual_occupied.add((_dy, _si + 1))
                        if _si >= 5 and _dy != 'Saturday':
                            sem7_late_reserved_days.add(_dy)
        non_proj_lab_blocks = 0
        for _s in request.subjects:
            if (_s.get("practicalHours", 0) > 0 or _s.get("subjectType") == "lab") and not is_minor_or_major_project(_s):
                _bat = len((getattr(request, 'divisions', None) or [{}])[0].get('batches') or ['A1', 'A2', 'A3']) if hasattr(request, 'divisions') else 3
                non_proj_lab_blocks += max(1, _bat)
        sem7_target_reserved_lab_days = 2 if non_proj_lab_blocks >= 3 else (1 if non_proj_lab_blocks >= 1 else 0)

    # Preference ranking for slots:
    # Prefer morning/afternoon non-lab theory windows when labs exist so 2-hour lab blocks stay available
    is_dynamic_mode = (getattr(request, 'entryMode', 'dynamic') == 'dynamic')
    def get_slot_priority(day, s_idx):
        day_penalty = 0 if day != 'Saturday' else 30
        lab_block_penalty = 0
        if has_labs_in_sem and day != 'Saturday':
            if any(s_idx in (ls, ls + 1) for ls in valid_lab_starts_for_sem):
                lab_block_penalty = 40
        if day != 'Saturday':
            if s_idx == global_start_idx:
                return 10 + day_penalty + lab_block_penalty
            elif is_dynamic_mode and s_idx == global_start_idx + 1:
                return 12 + day_penalty + lab_block_penalty
            elif not is_dynamic_mode and s_idx == 6:  # Late afternoon (4th non-lab hour or 2nd afternoon hour)
                return 14 + day_penalty + (10 if lab_block_penalty > 0 else 0)
            elif s_idx == 4 and global_start_idx > 0:  # 12:30 for 9 AM start (single 1-hr before lunch)
                return 18 + day_penalty
            elif s_idx == 5:  # Immediately after lunch
                return 20 + day_penalty + lab_block_penalty
            elif s_idx == 6:
                return 28 + day_penalty + (10 if lab_block_penalty > 0 else 0)
            elif s_idx == global_start_idx + 1:
                return 22 + day_penalty + lab_block_penalty
            else:
                return 50 + day_penalty + lab_block_penalty
        else:
            max_sat = max(saturday_valid_indices) if saturday_valid_indices else 3
            if s_idx == global_start_idx:
                return 15 + day_penalty
            elif s_idx == max_sat:  # Last period on Saturday
                return 18 + day_penalty
            elif s_idx == global_start_idx + 1:
                return 25 + day_penalty
            else:
                return 120 + day_penalty

    candidate_slots = []
    for day in DAYS_ORDER:
        allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if day == 'Saturday' else allowed_theory_indices
        for s_idx in allowed:
            candidate_slots.append((day, s_idx, get_slot_priority(day, s_idx)))

    candidate_slots.sort(key=lambda x: x[2])

    def _sem7_slot_priority(day, s_idx, occupied_union):
        day_occ = {s for (dy, s) in occupied_union if dy == day}
        day_allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if day == 'Saturday' else allowed_theory_indices
        is_8am = (global_start_idx == 0)
        gaps_before = sum(1 for k in day_allowed if global_start_idx <= k < s_idx and k not in day_occ and (not is_8am or k != 4))
        gap_pen = gaps_before * 250

        if day == 'Saturday':
            sat_pos = day_allowed.index(s_idx) if s_idx in day_allowed else 3
            return 140 + gap_pen + sat_pos * 15

        # Prefer packing mornings cleanly on days that already have fixed late slots (e.g. OE at 14:30)
        late_bonus = -5 if day in sem7_late_reserved_days else 0

        if s_idx == global_start_idx:
            return 10 + late_bonus + gap_pen

        if s_idx < 5:
            morning_lab_starts = [ls for ls in valid_lab_starts_for_sem if ls < 5]
            in_morn_lab = any(s_idx in (ls, ls + 1) for ls in morning_lab_starts)
            if in_morn_lab:
                # Check if this day's morning lab block is ALREADY used by an elective/fixed slot
                matching_ls = next(ls for ls in morning_lab_starts if s_idx in (ls, ls + 1))
                day_already_opened_lab = any(s in day_occ for s in (matching_ls, matching_ls + 1))
                if day_already_opened_lab:
                    # Continuing vertically on an already-opened morning keeps other days pristine for 2-hr labs
                    return 14 + (s_idx - global_start_idx) + late_bonus + gap_pen
                free_lab_days = sum(
                    1 for wd in DAYS_ORDER[:-1]
                    if all(
                        not any(s in {os for (ody, os) in occupied_union if ody == wd} for s in (ls, ls + 1))
                        for ls in morning_lab_starts
                    )
                )
                lab_break_pen = 45 if free_lab_days <= sem7_target_reserved_lab_days else 18
                return 12 + (s_idx - global_start_idx) + lab_break_pen + late_bonus + gap_pen
            # Non-lab morning slot (e.g. 12:30 for 9 AM start) when gaps_before == 0
            return 16 + (s_idx - global_start_idx) + late_bonus + gap_pen

        # Weekday afternoon/evening (>= 5): heavily disfavored unless weekday mornings are exhausted
        return 120 + (s_idx - 5) * 15 + gap_pen

    def _group_slot_order():
        if is_sem7_ug:
            occupied_union = sem7_manual_occupied | assigned_elective_slots_overall
            scored = [(day, s_idx, _sem7_slot_priority(day, s_idx, occupied_union)) for (day, s_idx, _) in candidate_slots]
            scored.sort(key=lambda x: (x[2], DAYS_ORDER.index(x[0]), x[1]))
            return scored
        if not is_dynamic_mode:
            return candidate_slots
        def _dyn_key(item):
            d_q, s_q, base_sc = item
            existing_on_day = [es for (ed, es) in assigned_elective_slots_overall if ed == d_q]
            adj_adj = 0
            if existing_on_day:
                if any(abs(s_q - es) == 1 for es in existing_on_day):
                    adj_adj -= 15
                elif any(abs(s_q - es) >= 2 for es in existing_on_day):
                    adj_adj += 30
            if d_q != 'Saturday' and s_q == 6 and (d_q, 5) not in assigned_elective_slots_overall:
                adj_adj += 20
            return base_sc + adj_adj
        return sorted(candidate_slots, key=_dyn_key)

    booked_teachers = set(in_mem_bookings.get('teachers', set()))
    booked_rooms = set(in_mem_bookings.get('rooms', set()))

    for group_name, group_subs in elective_groups.items():
        # Check if already manually fixed
        has_manual = False
        first_div = divs[0]['name'] if divs else 'DIV-A'
        first_div_fixed = request.fixedTimings.get(first_div, {})
        for s in group_subs:
            s_id = str(s.get('_id'))
            if any(
                isinstance(timing, dict)
                and not timing.get('batch')
                and ((timing.get('day') in DAYS and timing.get('time') in SLOTS) or is_na_timing(timing))
                for timing in first_div_fixed.get(s_id, [])
            ):
                has_manual = True
                break

        if has_manual:
            continue

        hours_needed = 1
        for s in group_subs:
            hrs = s.get("lectureHours", 0) + s.get("tutorialHours", 0)
            if hrs == 0 and s.get("practicalHours", 0) == 0:
                hrs = s.get("credits", 3)
            if hrs > hours_needed:
                hours_needed = hrs

        chosen_slots = []
        chosen_days = set()

        def check_elective_slot_feasible(day, s_idx):
            teacher_conflict = False
            slot_teacher_subject = {}
            for s in group_subs:
                s_id = str(s.get('_id'))
                for d in divs:
                    fac_map = request.facultyMapping.get(d['name'], {}).get(s_id, request.facultyMapping.get(s_id, {}))
                    mapped_th = None
                    if isinstance(fac_map, dict) and fac_map.get('theory'):
                        mapped_th = str(fac_map['theory'])
                    elif isinstance(fac_map, str) and fac_map:
                        mapped_th = fac_map
                    if mapped_th:
                        if (day, s_idx, mapped_th) in booked_teachers:
                            teacher_conflict = True
                            break
                        prev_sub = slot_teacher_subject.get(mapped_th)
                        if prev_sub is not None and prev_sub != s_id:
                            teacher_conflict = True
                            break
                        slot_teacher_subject[mapped_th] = s_id
                if teacher_conflict:
                    break
            if teacher_conflict:
                return False, set()
            free_rooms = 0
            for r in request.rooms:
                r_id = str(r.get('_id') or r.get('roomNumber') or '')
                norm_r = normalize_room_identifier(r_id)
                if (day, s_idx, norm_r) not in booked_rooms:
                    free_rooms += 1
            if free_rooms < len(group_subs):
                return False, set()
            return True, set(slot_teacher_subject.keys())

        if is_sem7_ug:
            def _pick_sem7_slot(require_diff_day, max_score=None):
                dyn_occ = sem7_manual_occupied | assigned_elective_slots_overall | set(chosen_slots)
                scored_cands = [
                    (day, s_idx, _sem7_slot_priority(day, s_idx, dyn_occ))
                    for (day, s_idx, _) in candidate_slots
                ]
                scored_cands.sort(key=lambda x: (x[2], DAYS_ORDER.index(x[0]), x[1]))
                for day, s_idx, sc in scored_cands:
                    if max_score is not None and sc >= max_score:
                        continue
                    if require_diff_day and day in chosen_days:
                        continue
                    if (day, s_idx) in chosen_slots or (day, s_idx) in assigned_elective_slots_overall:
                        continue
                    if any((day, s_idx) in reserved_slots_per_div[d['name']] for d in divs):
                        continue
                    ok, slot_teachers = check_elective_slot_feasible(day, s_idx)
                    if not ok:
                        continue
                    chosen_slots.append((day, s_idx))
                    chosen_days.add(day)
                    for t_id in slot_teachers:
                        booked_teachers.add((day, s_idx, t_id))
                    return True
                return False

            # Stage 1: Prefer different weekday mornings with zero gaps (score < 110)
            while len(chosen_slots) < hours_needed:
                if not _pick_sem7_slot(require_diff_day=True, max_score=110):
                    break
            # Stage 2: Allow stacking on already-chosen weekdays if it keeps zero gaps & morning (< 110)
            while len(chosen_slots) < hours_needed:
                if not _pick_sem7_slot(require_diff_day=False, max_score=110):
                    break
            # Stage 3: Fallback (still prefers non-gapping afternoon/Saturday before gapping slots)
            while len(chosen_slots) < hours_needed:
                if not _pick_sem7_slot(require_diff_day=True, max_score=None):
                    break
            while len(chosen_slots) < hours_needed:
                if not _pick_sem7_slot(require_diff_day=False, max_score=None):
                    break
        else:
            ordered_group_slots = _group_slot_order()
            # Pass 1: Try to pick slots on different days
            for day, s_idx, score in ordered_group_slots:
                if len(chosen_slots) >= hours_needed:
                    break
                if day in chosen_days:
                    continue
                if (day, s_idx) in assigned_elective_slots_overall:
                    continue

                div_conflict = any((day, s_idx) in reserved_slots_per_div[d['name']] for d in divs)
                if div_conflict:
                    continue

                ok, slot_teachers = check_elective_slot_feasible(day, s_idx)
                if not ok:
                    continue

                chosen_slots.append((day, s_idx))
                chosen_days.add(day)
                for t_id in slot_teachers:
                    booked_teachers.add((day, s_idx, t_id))

            # Pass 2: If needed more slots, allow multiple slots on the same day if necessary
            if len(chosen_slots) < hours_needed:
                for day, s_idx, score in ordered_group_slots:
                    if len(chosen_slots) >= hours_needed:
                        break
                    if (day, s_idx) in chosen_slots or (day, s_idx) in assigned_elective_slots_overall:
                        continue
                    div_conflict = any((day, s_idx) in reserved_slots_per_div[d['name']] for d in divs)
                    if div_conflict:
                        continue
                    ok, slot_teachers = check_elective_slot_feasible(day, s_idx)
                    if not ok:
                        continue

                    chosen_slots.append((day, s_idx))
                    for t_id in slot_teachers:
                        booked_teachers.add((day, s_idx, t_id))

        # Register chosen slots across ALL divisions in request.fixedTimings
        for day, s_idx in chosen_slots:
            assigned_elective_slots_overall.add((day, s_idx))
            for d in divs:
                d_name = d['name']
                reserved_slots_per_div[d_name].add((day, s_idx))
                if d_name not in request.fixedTimings:
                    request.fixedTimings[d_name] = {}
                for s in group_subs:
                    s_id = str(s.get('_id'))
                    if s_id not in request.fixedTimings[d_name]:
                        request.fixedTimings[d_name][s_id] = []
                    request.fixedTimings[d_name][s_id].append({
                        "day": day,
                        "time": SLOTS[s_idx]
                    })
        print(f"[AUTO_SCHEDULE_ELECTIVES] Group '{group_name}' ({len(group_subs)} subjects, {hours_needed} hrs) scheduled at: {[(day, SLOTS[s_idx]) for day, s_idx in chosen_slots]}")

@app.get("/")
def read_root(): return {"status": "ML Engine is running"}

@app.post("/api/ml/generate")
def generate_timetable(request: GenerationRequest):
    try:
        return _generate_timetable_internal(request)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))

def _generate_timetable_internal(request: GenerationRequest):
    print("DEBUG_SOLVER request.teachers count:", len(request.teachers))
    sessions = []
    divs = request.divisions if request.divisions else [{"name": "DIV-A", "strength": 60}]
    req_start_time = request.startTime
    if not req_start_time and request.timetableRules:
        req_start_time = request.timetableRules.get('college_start_time')

    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(request.semester, req_start_time)
    in_mem_bookings = extract_in_memory_bookings(request.inMemoryTimetables)
    
    req_prog = getattr(request, 'program', 'UG')
    for div in divs:
        div_name = div['name']
        div_lab_subs = [
            sub for sub in request.subjects
            if (
                ((sub.get("practicalHours", 0) > 0 or sub.get("subjectType") == "lab") and 'minor' not in sub.get('subjectName', '').lower())
                or (request.entryMode == "dynamic" and is_minor_project_1(sub, request.semester, req_prog))
            )
        ]
        
        full_class_labs = []
        regular_labs = []
        
        for sub in div_lab_subs:
            sub_id = str(sub.get('_id'))
            sub_name = sub.get('subjectName', '').lower()
            sub_code = str(sub.get('subjectCode', '')).upper()
            is_math_lab = (req_prog != 'PG') and (request.semester in [1, 2, 3, 4]) and (
                'mathematic' in sub_name or 'math' in sub_name or 'umac' in sub_code or bool(re.match(r'^ma\d', sub_code, re.I))
            )
            is_major_project = (request.semester == 7) and ('22UCSL702' in sub_code or 'major project' in sub_name)
            is_minor_proj_1_dyn = (request.entryMode == "dynamic") and is_minor_project_1(sub, request.semester, req_prog)
            is_full_class = sub.get('isFullClassLab', False) or is_math_lab or is_major_project or is_minor_proj_1_dyn
            
            if is_full_class:
                full_class_labs.append(sub)
            else:
                regular_labs.append(sub)
                
        div_match = re.search(r'([A-Za-z])', str(div_name).replace('DIV', '').replace('div', '').replace('Section', '').replace('section', ''))
        div_letter = div_match.group(1).upper() if div_match else ('B' if 'B' in str(div_name).upper() else 'A')
        if request.entryMode == "dynamic":
            sessions.extend(build_dynamic_rotating_lab_groups(
                div_name,
                div_letter,
                request.semester,
                getattr(request, 'program', 'UG'),
                request.labsConfig,
                full_class_labs,
                regular_labs,
                request.fixedTimings,
                request.facultyMapping,
                request.teachers
            ))
        else:
            for lab_subject in full_class_labs + regular_labs:
                sessions.extend(build_lab_group_sessions(
                    div_name,
                    div_letter,
                    lab_subject,
                    request.semester,
                    getattr(request, 'program', 'UG'),
                    request.labsConfig,
                    request.fixedTimings
                ))

        # Theory and Elective subjects
        theory_subs = [
            s for s in request.subjects 
            if not (request.entryMode == "dynamic" and is_minor_project_1(s, request.semester, req_prog))
            and (
                (s.get("lectureHours", 0) + s.get("tutorialHours", 0) > 0) 
                or ('minor' in s.get('subjectName', '').lower()) 
                or (s.get("practicalHours", 0) == 0 and s.get("subjectType") != "lab")
            )
        ]
        
        compulsory_subs = []
        elective_groups = {}

        for sub in theory_subs:
            cat = get_subject_category(sub)
            if cat == 'Compulsory Subject':
                compulsory_subs.append(sub)
            else:
                if cat not in elective_groups:
                    elective_groups[cat] = []
                elective_groups[cat].append(sub)

        for sub in compulsory_subs:
            is_minor = 'minor' in sub.get('subjectName', '').lower()
            if is_minor:
                sessions.append({"id": f"{div_name}_{sub.get('_id')}_minor", "subject": sub, "type": "theory", "duration": 2, "division": div_name})
            else:
                # 1 theory credit = 1 hour = 1 separate Day & Time slot
                th_count = sub.get("lectureHours", 0) + sub.get("tutorialHours", 0)
                if th_count == 0 and sub.get("practicalHours", 0) == 0:
                    th_count = sub.get("credits", 3)
                if request.entryMode == "dynamic" and is_math_chem_phys(sub, request.semester):
                    sub_fixed = (request.fixedTimings or {}).get(div_name, {}).get(str(sub.get('_id')), [])
                    na_slots = sum(1 for t in sub_fixed if is_na_timing(t) and not t.get('batch'))
                    th_count = max(0, th_count - na_slots)
                for i in range(th_count):
                    sessions.append({
                        "id": f"{div_name}_{sub.get('_id')}_th_{i}",
                        "subject": sub,
                        "type": "theory",
                        "duration": 1,
                        "division": div_name
                    })

        for group_name, group_subs in elective_groups.items():
            max_hrs = 1
            for s in group_subs:
                hrs = s.get("lectureHours", 0) + s.get("tutorialHours", 0)
                if hrs == 0 and s.get("practicalHours", 0) == 0:
                    hrs = s.get("credits", 3)
                if hrs > max_hrs:
                    max_hrs = hrs

            if request.entryMode == "dynamic" and group_name == "Open Elective":
                div_fixed = (request.fixedTimings or {}).get(div_name, {})
                oe_sub_ids = {str(s.get('_id')) for s in group_subs}
                configured_valid = []
                configured_na_count = 0
                seen_oe_keys = set()

                for s in group_subs:
                    s_id = str(s.get('_id'))
                    s_slots = [t for t in (div_fixed.get(s_id, []) or []) if isinstance(t, dict) and not t.get('batch')]
                    sub_na = 0
                    for idx_slot, t in enumerate(s_slots):
                        if is_na_timing(t):
                            sub_na += 1
                            continue
                        d = t.get('day') or ''
                        tm = t.get('time') or ''
                        if (d and not tm) or (tm and not d):
                            raise ValueError(f"Open Elective Slot {idx_slot + 1} in {div_name} has an incomplete Day/Time selection ({d or '?'} {tm or '?'}).")
                        if not d and not tm:
                            continue
                        if d not in DAYS or tm not in SLOTS:
                            raise ValueError(f"Open Elective Slot {idx_slot + 1} in {div_name} has invalid Day/Time ({d} {tm}).")
                        s_idx = SLOTS.index(tm)
                        if s_idx not in allowed_theory_indices or (d == 'Saturday' and s_idx not in saturday_valid_indices):
                            raise ValueError(f"Configured Open Elective slot {d} {tm} in {div_name} is outside allowed timings for Semester {request.semester}.")
                        if (d, s_idx) in seen_oe_keys:
                            # Duplicate within same subject vs parallel OE subjects in same slot index
                            if any(prev_d == d and prev_si == s_idx and prev_sub == s_id for (prev_d, prev_si, prev_sub, _) in configured_valid):
                                raise ValueError(f"Duplicate Open Elective timing ({d} {tm}) configured in {div_name}.")
                        else:
                            seen_oe_keys.add((d, s_idx))
                        configured_valid.append((d, s_idx, s_id, tm))
                    configured_na_count = max(configured_na_count, sub_na)

                if configured_valid or configured_na_count > 0:
                    # Validate configured Open Elective slots against other fixed division slots, booked faculty, and rooms
                    unique_oe_slots = list(dict.fromkeys((d, s_idx, tm) for (d, s_idx, _, tm) in configured_valid))
                    for other_id, other_slots in div_fixed.items():
                        if str(other_id) in oe_sub_ids or not isinstance(other_slots, list):
                            continue
                        for os in other_slots:
                            if not isinstance(os, dict) or is_na_timing(os):
                                continue
                            od, ot = os.get('day'), os.get('time')
                            if od in DAYS and ot in SLOTS:
                                osi = SLOTS.index(ot)
                                occ = [osi, osi + 1] if os.get('batch') else [osi]
                                for (oe_d, oe_si, oe_tm) in unique_oe_slots:
                                    if od == oe_d and oe_si in occ:
                                        raise ValueError(f"Open Elective slot ({oe_d} {oe_tm}) in {div_name} conflicts with another fixed class/lab slot.")

                    booked_teachers = in_mem_bookings.get('teachers', set())
                    booked_rooms = in_mem_bookings.get('rooms', set())
                    for (oe_d, oe_si, oe_tm) in unique_oe_slots:
                        slot_sub_facs = {}
                        for s in group_subs:
                            s_id = str(s.get('_id'))
                            fac_map = (request.facultyMapping or {}).get(div_name, {}).get(s_id, (request.facultyMapping or {}).get(s_id, {}))
                            th_f = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
                            if th_f:
                                th_str = str(th_f)
                                if (oe_d, oe_si, th_str) in booked_teachers:
                                    raise ValueError(f"Open Elective slot ({oe_d} {oe_tm}) in {div_name} conflicts with faculty's existing schedule.")
                                if th_str in slot_sub_facs and slot_sub_facs[th_str] != s_id:
                                    raise ValueError(f"Open Elective slot ({oe_d} {oe_tm}) in {div_name} assigns the same faculty to multiple Open Elective subjects.")
                                slot_sub_facs[th_str] = s_id
                        if len(group_subs) > 1:
                            free_extra_rooms = sum(
                                1 for r in request.rooms
                                if (oe_d, oe_si, normalize_room_identifier(str(r.get('_id') or r.get('roomNumber') or ''))) not in booked_rooms
                            )
                            if free_extra_rooms < len(group_subs):
                                raise ValueError(f"Insufficient classrooms available for Open Elective slot ({oe_d} {oe_tm}).")

                    max_hrs = len(unique_oe_slots)

            clean_grp = group_name.replace(' ', '_').lower()
            for h in range(max_hrs):
                sessions.append({
                    "id": f"{div_name}_{clean_grp}_slot_{h}",
                    "group_name": group_name,
                    "subject": group_subs[0],
                    "subjects": group_subs,
                    "type": "elective_group",
                    "duration": 1,
                    "division": div_name
                })
                    
    # Auto-schedule electives (e.g. Program Electives in Sem 5 & 6, or unpinned electives)
    all_elective_groups = {}
    for sub in request.subjects:
        has_theory_sessions = (
            sub.get("lectureHours", 0) + sub.get("tutorialHours", 0) > 0
            or (
                sub.get("practicalHours", 0) == 0
                and sub.get("subjectType") != "lab"
            )
            or 'minor' in sub.get('subjectName', '').lower()
        )
        if not has_theory_sessions:
            continue
        cat = get_subject_category(sub)
        if cat != 'Compulsory Subject':
            if cat not in all_elective_groups:
                all_elective_groups[cat] = []
            all_elective_groups[cat].append(sub)

    auto_schedule_electives(all_elective_groups, request, divs, global_start_idx, allowed_theory_indices, saturday_valid_indices, in_mem_bookings)

    best_individual = run_genetic_algorithm(
        sessions,
        request.teachers,
        request.facultyMapping,
        request.rooms,
        request.fixedTimings,
        request.facultyMaxWorkloads,
        global_start_idx,
        request.semester,
        request.entryMode,
        divs,
        req_start_time,
        in_mem_bookings,
        getattr(request, 'program', 'UG'),
        labs_config=request.labsConfig
    )

    def _entry_fac_ids(e):
        t_val = e.get('teacher')
        res = []
        for item in (t_val if isinstance(t_val, list) else [t_val]):
            if isinstance(item, list):
                for sub_f in item:
                    if isinstance(sub_f, dict):
                        fid = str(sub_f.get('_id') or sub_f.get('id') or '')
                        if fid: res.append(fid)
            elif isinstance(item, dict):
                fid = str(item.get('_id') or item.get('id') or '')
                if fid: res.append(fid)
        return res

    def _entry_room_norms(e):
        r_val = e.get('room')
        res = []
        for rm in (r_val if isinstance(r_val, list) else [r_val]):
            if isinstance(rm, dict):
                for rf in ('_id', 'id', 'roomNumber', 'labName'):
                    rv = str(rm.get(rf) or '')
                    if rv: res.append(normalize_room_identifier(rv))
        return res

    def _is_theory_slot_free(individual, target_entry, cand_day, cand_slot, allow_batch_lab_overlap=False):
        div_n = target_entry['session'].get('division', 'DIV-A')
        dur = target_entry['session'].get('duration', 1)
        fids = _entry_fac_ids(target_entry)
        rnorms = _entry_room_norms(target_entry)
        for off in range(dur):
            sn = cand_slot + off
            if sn not in allowed_theory_indices:
                return False
            if cand_day == 'Saturday' and sn not in saturday_valid_indices:
                return False
            if in_mem_bookings:
                if any((cand_day, sn, fid) in in_mem_bookings.get('teachers', set()) for fid in fids):
                    return False
                if any((cand_day, sn, rn) in in_mem_bookings.get('rooms', set()) for rn in rnorms):
                    return False
            for other in individual:
                if other is target_entry:
                    continue
                o_day = other['day']
                if o_day != cand_day:
                    continue
                o_slot = other['slot_idx']
                o_dur = other['session'].get('duration', 1)
                if not (o_slot <= sn < o_slot + o_dur):
                    continue
                o_div = other['session'].get('division', 'DIV-A')
                o_type = other['session'].get('type')
                if o_div == div_n:
                    if o_type != 'lab_group':
                        return False
                    is_other_full = any(ss.get('batch') == 'Full Class' for ss in other['session'].get('sessions', []))
                    if is_other_full or not allow_batch_lab_overlap:
                        return False
                if any(fid in _entry_fac_ids(other) for fid in fids):
                    return False
                if any(rn in _entry_room_norms(other) for rn in rnorms):
                    return False
        return True

    def relocate_conflicting_nonfixed_theories(individual):
        for entry in individual:
            if entry.get('fixed') or entry['session'].get('type') in ['lab_group', 'elective_group']:
                continue
            if _is_theory_slot_free(individual, entry, entry['day'], entry['slot_idx'], allow_batch_lab_overlap=False):
                continue
            moved = False
            for allow_bl in (False, True):
                if moved:
                    break
                for d in DAYS:
                    for s_idx in allowed_theory_indices:
                        if _is_theory_slot_free(individual, entry, d, s_idx, allow_batch_lab_overlap=allow_bl):
                            entry['day'] = d
                            entry['slot_idx'] = s_idx
                            moved = True
                            break
                    if moved:
                        break
        return individual

    def _count_div_day_gaps(ind, div_n, day_n):
        slots = []
        for e in ind:
            if e['session'].get('division', 'DIV-A') == div_n and e['day'] == day_n:
                dur = e['session'].get('duration', 1)
                for off in range(dur):
                    slots.append(e['slot_idx'] + off)
        if not slots:
            return 0
        present = set(slots)
        mn, mx = min(present), max(present)
        is_8am = (global_start_idx == 0)
        day_allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if day_n == 'Saturday' else allowed_theory_indices
        rng = [s for s in day_allowed if mn <= s <= mx and (not is_8am or s != 4)]
        return len(set(rng) - present)

    def balance_theory_days(individual):
        div_names = list(set(e['session'].get('division', 'DIV-A') for e in individual))
        for d_name in div_names:
            div_entries = [e for e in individual if e['session'].get('division', 'DIV-A') == d_name]
            theory_entries = [e for e in div_entries if not e.get('fixed') and e['session'].get('type') not in ['lab_group', 'elective_group']]
            by_sub = {}
            for e in theory_entries:
                s_id = str(e['session'].get('subject', {}).get('_id', ''))
                if s_id:
                    by_sub.setdefault(s_id, []).append(e)
            for s_id, s_entries in by_sub.items():
                day_counts = {}
                for e in s_entries:
                    day_counts[e['day']] = day_counts.get(e['day'], 0) + 1
                dup_days = [d for d, c in day_counts.items() if c > 1]
                used_days = set(day_counts.keys())
                unused_weekdays = [d for d in ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] if d not in used_days]
                for dup_d in dup_days:
                    dup_entries = [e for e in s_entries if e['day'] == dup_d]
                    for to_move in dup_entries[1:]:
                        for candidate_d in list(unused_weekdays):
                            free_slot = next(
                                (s_idx for s_idx in allowed_theory_indices if _is_theory_slot_free(individual, to_move, candidate_d, s_idx, allow_batch_lab_overlap=False)),
                                None
                            )
                            if free_slot is not None:
                                before_gaps = _count_div_day_gaps(individual, d_name, dup_d) + _count_div_day_gaps(individual, d_name, candidate_d)
                                orig_day, orig_slot = to_move['day'], to_move['slot_idx']
                                to_move['day'] = candidate_d
                                to_move['slot_idx'] = free_slot
                                after_gaps = _count_div_day_gaps(individual, d_name, dup_d) + _count_div_day_gaps(individual, d_name, candidate_d)
                                if after_gaps > before_gaps:
                                    to_move['day'] = orig_day
                                    to_move['slot_idx'] = orig_slot
                                    continue
                                unused_weekdays.remove(candidate_d)
                                used_days.add(candidate_d)
                                break
        return individual

    def reposition_projects_to_last_periods(individual, require_no_src_gaps=False):
        proj_entries = [e for e in individual if _entry_is_project(e) and not e.get('fixed')]
        for entry in proj_entries:
            div_n = entry['session'].get('division', 'DIV-A')
            dur = entry['session'].get('duration', 2)
            sess_type = entry['session'].get('type')
            sub_id = str(entry['session'].get('subject', {}).get('_id', ''))

            # Collect constraints from all other entries & external bookings
            other_div_slots = set()
            other_full_slots = set()
            other_fac_slots = set()
            other_room_slots = set()
            other_div_day_occ = {}
            same_sub_days = set()

            if in_mem_bookings:
                for (bd, bs, btid) in in_mem_bookings.get('teachers', set()):
                    other_fac_slots.add((bd, bs, btid))
                for (bd, bs, brid) in in_mem_bookings.get('rooms', set()):
                    other_room_slots.add((bd, bs, brid))

            for other in individual:
                if other is entry:
                    continue
                o_day = other['day']
                o_slot = other['slot_idx']
                o_dur = other['session'].get('duration', 1)
                o_div = other['session'].get('division', 'DIV-A')
                o_type = other['session'].get('type')
                if o_div == div_n and sub_id and str(other['session'].get('subject', {}).get('_id', '')) == sub_id:
                    same_sub_days.add(o_day)
                for off in range(o_dur):
                    sn = o_slot + off
                    if o_div == div_n:
                        other_div_day_occ.setdefault(o_day, set()).add(sn)
                        other_div_slots.add((o_day, sn))
                    if o_type == 'lab_group':
                        for ss in other['session'].get('sessions', []):
                            if ss.get('batch') == 'Full Class' and o_div == div_n:
                                other_full_slots.add((o_day, sn))
                    for fid in _entry_fac_ids(other):
                        other_fac_slots.add((o_day, sn, fid))
                    for rn in _entry_room_norms(other):
                        other_room_slots.add((o_day, sn, rn))

            cur_day = entry['day']
            cur_slot = entry['slot_idx']
            cur_score = score_project_slot(
                other_div_day_occ.get(cur_day, set()),
                cur_day,
                cur_slot,
                dur,
                global_start_idx,
                allowed_theory_indices,
                saturday_valid_indices,
                repeat_day=(cur_day in same_sub_days)
            )
            before_src_gaps = _count_div_day_gaps(individual, div_n, cur_day) if require_no_src_gaps else 0

            fids = _entry_fac_ids(entry)
            rnorms = _entry_room_norms(entry)
            sub_sessions = entry['session'].get('sessions', []) if sess_type == 'lab_group' else []

            valid_cands = []
            cand_starts = valid_lab_start_indices if dur > 1 else allowed_theory_indices
            for d in DAYS:
                for s_idx in cand_starts:
                    if s_idx + dur - 1 >= len(SLOTS):
                        continue
                    if d == 'Saturday' and any((s_idx + off) not in saturday_valid_indices for off in range(dur)):
                        continue
                    slots = [(d, s_idx + off) for off in range(dur)]
                    if any(sl in other_div_slots or sl in other_full_slots for sl in slots):
                        continue
                    if any((sl[0], sl[1], fid) in other_fac_slots for sl in slots for fid in fids):
                        continue

                    new_rms = None
                    room_ok = True
                    if sess_type == 'lab_group':
                        cur_rms = entry.get('room', [])
                        resolved_rms = []
                        local_rms = set()
                        for r_i, ss in enumerate(sub_sessions):
                            rm = cur_rms[r_i] if r_i < len(cur_rms) else None
                            rm_busy = False
                            if isinstance(rm, dict):
                                rn_set = {normalize_room_identifier(str(rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber', 'labName') if rm.get(rf)}
                                if (rn_set & local_rms) or any((sl[0], sl[1], rn) in other_room_slots for sl in slots for rn in rn_set):
                                    rm_busy = True
                            else:
                                rm_busy = True
                            if rm_busy:
                                if ss.get('explicit_room_locked') or not request.labsConfig:
                                    room_ok = False
                                    break
                                busy_rm = set(local_rms)
                                for (sl_d, sl_s) in slots:
                                    for (od, os_n, or_n) in other_room_slots:
                                        if od == sl_d and os_n == sl_s:
                                            busy_rm.add(or_n)
                                req_cap = 60 if ss.get('batch') == 'Full Class' else 30
                                rcands = get_candidate_lab_rooms(ss['subject'], request.labsConfig, used_room_ids=busy_rm, required_capacity=req_cap)
                                if not rcands and req_cap > 30:
                                    rcands = get_candidate_lab_rooms(ss['subject'], request.labsConfig, used_room_ids=busy_rm, required_capacity=30)
                                if not rcands:
                                    room_ok = False
                                    break
                                pk = rcands[0]
                                rm = {
                                    "_id": str(pk.get('_id') or pk.get('id') or ''),
                                    "labName": pk.get('labName') or pk.get('name') or 'Lab',
                                    "roomNumber": pk.get('labName') or pk.get('name') or 'Lab',
                                    "labType": pk.get('labType') or '',
                                    "capacity": pk.get('capacity', 30)
                                }
                            if isinstance(rm, dict):
                                for rf in ('_id', 'id', 'roomNumber', 'labName'):
                                    rv = str(rm.get(rf) or '')
                                    if rv:
                                        local_rms.add(normalize_room_identifier(rv))
                            resolved_rms.append(rm)
                        new_rms = resolved_rms
                    else:
                        if any((sl[0], sl[1], rn) in other_room_slots for sl in slots for rn in rnorms):
                            room_ok = False

                    if not room_ok:
                        continue

                    cand_score = score_project_slot(
                        other_div_day_occ.get(d, set()),
                        d,
                        s_idx,
                        dur,
                        global_start_idx,
                        allowed_theory_indices,
                        saturday_valid_indices,
                        repeat_day=(d in same_sub_days)
                    )
                    if cand_score < cur_score:
                        valid_cands.append((cand_score, d, s_idx, new_rms))

            if valid_cands:
                valid_cands.sort(key=lambda item: item[0])
                for _, best_d, best_s, best_rms in valid_cands:
                    orig_d, orig_s, orig_rms = entry['day'], entry['slot_idx'], entry.get('room')
                    entry['day'] = best_d
                    entry['slot_idx'] = best_s
                    if sess_type == 'lab_group' and best_rms is not None:
                        entry['room'] = best_rms
                    if require_no_src_gaps and _count_div_day_gaps(individual, div_n, orig_d) > before_src_gaps:
                        entry['day'] = orig_d
                        entry['slot_idx'] = orig_s
                        entry['room'] = orig_rms
                        continue
                    break
        return individual

    expected_lab_sessions = sum(1 for session in sessions if session.get('type') == 'lab_group')
    scheduled_lab_sessions = sum(
        1 for entry in best_individual if entry.get('session', {}).get('type') == 'lab_group'
    )
    if scheduled_lab_sessions != expected_lab_sessions:
        raise HTTPException(
            status_code=422,
            detail='Unable to schedule every lab session with the selected batch, faculty, room, and timing constraints'
        )
    # 1. Repair and secure lab placements FIRST
    best_individual = repair_individual_labs(
        best_individual,
        in_mem_bookings,
        request.semester,
        req_start_time,
        fixed_timings=request.fixedTimings,
        labs_config=request.labsConfig,
        teachers=request.teachers,
        faculty_max_workloads=request.facultyMaxWorkloads
    )
    def _count_div_day_leading_gaps(ind, div_n, day_n):
        slots = []
        for e in ind:
            if e['session'].get('division', 'DIV-A') == div_n and e['day'] == day_n:
                dur = e['session'].get('duration', 1)
                for off in range(dur):
                    slots.append(e['slot_idx'] + off)
        if not slots:
            return 0
        present = set(slots)
        mn = min(present)
        is_8am = (global_start_idx == 0)
        day_allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if day_n == 'Saturday' else allowed_theory_indices
        return len([s for s in day_allowed if s < mn and (not is_8am or s != 4)])

    def _pull_evening_labs_to_morning(individual):
        lab_entries = [
            e for e in individual
            if not e.get('fixed')
            and e.get('session', {}).get('type') == 'lab_group'
            and not _entry_is_project(e)
        ]
        if len(lab_entries) == 0:
            return individual

        def _div_lab_slot_counts(div_name_q):
            counts_q = {ls: 0 for ls in valid_lab_start_indices}
            for e in individual:
                if (
                    e.get('session', {}).get('type') == 'lab_group'
                    and e.get('session', {}).get('division', 'DIV-A') == div_name_q
                    and not _entry_is_project(e)
                ):
                    counts_q[e['slot_idx']] = counts_q.get(e['slot_idx'], 0) + 1
            return counts_q

        # Move evening/Saturday or overly repeated labs to under-used 2-hour windows without creating gaps or conflicts
        def _try_relocate_lab(entry, candidate_slots):
            div_n = entry['session'].get('division', 'DIV-A')
            sub_sessions = entry['session'].get('sessions', [])
            is_full = any(ss.get('batch') == 'Full Class' for ss in sub_sessions)
            batch_names = [ss.get('batch') for ss in sub_sessions if ss.get('batch') and ss.get('batch') != 'Full Class']
            fids = set(_entry_fac_ids(entry))

            for cand_d, cand_s in candidate_slots:
                if cand_d == entry['day'] and cand_s == entry['slot_idx']:
                    continue
                if cand_d == 'Saturday' and (cand_s not in saturday_valid_indices or (cand_s + 1) not in saturday_valid_indices):
                    continue
                slots = [(cand_d, cand_s), (cand_d, cand_s + 1)]
                if any((cand_d, sn, fid) in (in_mem_bookings.get('teachers', set()) if in_mem_bookings else set()) for _, sn in slots for fid in fids):
                    continue

                busy_rooms = set()
                if in_mem_bookings:
                    for (bd, bs, brid) in in_mem_bookings.get('rooms', set()):
                        if bd == cand_d and bs in (cand_s, cand_s + 1):
                            busy_rooms.add(brid)

                slot_blocked = False
                for other in individual:
                    if other is entry or other['day'] != cand_d:
                        continue
                    o_s = other['slot_idx']
                    o_d = other['session'].get('duration', 1)
                    if not any(o_s <= sn < o_s + o_d for _, sn in slots):
                        continue
                    if any(fid in _entry_fac_ids(other) for fid in fids):
                        slot_blocked = True
                        break
                    for rn in _entry_room_norms(other):
                        busy_rooms.add(rn)
                    if other['session'].get('division', 'DIV-A') == div_n:
                        if other['session'].get('type') != 'lab_group':
                            slot_blocked = True
                            break
                        o_ss = other['session'].get('sessions', [])
                        if is_full or any(ss.get('batch') == 'Full Class' for ss in o_ss):
                            slot_blocked = True
                            break
                        if any(ss.get('batch') in batch_names for ss in o_ss):
                            slot_blocked = True
                            break
                if slot_blocked:
                    continue

                cur_rms = entry.get('room', [])
                resolved_rms = []
                local_rms = set()
                room_ok = True
                for r_i, ss in enumerate(sub_sessions):
                    rm = cur_rms[r_i] if r_i < len(cur_rms) else None
                    rn_set = {normalize_room_identifier(str(rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber', 'labName') if isinstance(rm, dict) and rm.get(rf)}
                    if not rn_set or (rn_set & local_rms) or (rn_set & busy_rooms):
                        if ss.get('explicit_room_locked') or not request.labsConfig:
                            room_ok = False
                            break
                        req_cap = 60 if ss.get('batch') == 'Full Class' else 30
                        cands = get_candidate_lab_rooms(ss['subject'], request.labsConfig, used_room_ids=(busy_rooms | local_rms), required_capacity=req_cap)
                        if not cands and req_cap > 30:
                            cands = get_candidate_lab_rooms(ss['subject'], request.labsConfig, used_room_ids=(busy_rooms | local_rms), required_capacity=30)
                        if not cands:
                            room_ok = False
                            break
                        pk = cands[0]
                        rm = {
                            "_id": str(pk.get('_id') or pk.get('id') or ''),
                            "labName": pk.get('labName') or pk.get('name') or 'Lab',
                            "roomNumber": pk.get('labName') or pk.get('name') or 'Lab',
                            "labType": pk.get('labType') or '',
                            "capacity": pk.get('capacity', 30)
                        }
                        rn_set = {normalize_room_identifier(str(rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber', 'labName') if rm.get(rf)}
                    local_rms.update(rn_set)
                    resolved_rms.append(rm)

                if not room_ok:
                    continue

                entry['day'] = cand_d
                entry['slot_idx'] = cand_s
                entry['room'] = resolved_rms
                return True
            return False

        # Step 1: Pull evening/Saturday labs into morning ONLY when it reduces or maintains balanced slot variety
        morning_slots_weekday = [(d, ls) for ls in sorted(s for s in valid_lab_start_indices if s < 5) for d in DAYS[:-1]]
        for entry in lab_entries:
            if entry['day'] != 'Saturday' and entry['slot_idx'] < 5:
                continue
            div_n = entry['session'].get('division', 'DIV-A')
            counts_now = _div_lab_slot_counts(div_n)
            cur_s = entry['slot_idx']
            cands = [
                (d, ls) for (d, ls) in morning_slots_weekday
                if (entry['day'] == 'Saturday') or (counts_now.get(ls, 0) + 1 <= counts_now.get(cur_s, 1) - 1) or (_count_div_day_gaps(individual, div_n, entry['day']) > 0 and counts_now.get(ls, 0) <= counts_now.get(cur_s, 1))
            ]
            if cands:
                _try_relocate_lab(entry, cands)

        # Step 2: Diversify repeated lab timings across morning, mid-morning & afternoon without creating day gaps
        if len(valid_lab_start_indices) >= 2:
            for div_n in sorted(set(e['session'].get('division', 'DIV-A') for e in lab_entries)):
                for _ in range(len(lab_entries)):
                    counts_now = _div_lab_slot_counts(div_n)
                    max_c = max(counts_now.values()) if counts_now else 0
                    min_c = min(counts_now.values()) if counts_now else 0
                    if max_c - min_c <= 1:
                        break
                    over_used = {ls for ls, c in counts_now.items() if c == max_c}
                    under_used = sorted((ls for ls, c in counts_now.items() if c < max_c - 1), key=lambda s: (1 if s >= 5 else 0, counts_now[s], s))
                    moved_any = False
                    for entry in [e for e in lab_entries if e['session'].get('division', 'DIV-A') == div_n and e['slot_idx'] in over_used]:
                        cands = [(d, ls) for ls in under_used for d in DAYS[:-1]]
                        if _try_relocate_lab(entry, cands):
                            moved_any = True
                            break
                    if not moved_any:
                        break

        return individual

    def minimize_timetable_gaps(individual):
        before_labs = [(id(e), e['day'], e['slot_idx']) for e in individual if e.get('session', {}).get('type') == 'lab_group']
        individual = _pull_evening_labs_to_morning(individual)
        after_labs = [(id(e), e['day'], e['slot_idx']) for e in individual if e.get('session', {}).get('type') == 'lab_group']
        div_names_g = list(set(e['session'].get('division', 'DIV-A') for e in individual))
        is_8am = (global_start_idx == 0)
        changed_any = (before_labs != after_labs)
        for _ in range(3):
            progressed = False
            for d_name in div_names_g:
                for gap_day in DAYS:
                    internal_g = _count_div_day_gaps(individual, d_name, gap_day)
                    leading_g = _count_div_day_leading_gaps(individual, d_name, gap_day)
                    if internal_g <= 0 and leading_g <= 0:
                        continue
                    present_here = set()
                    gap_day_subs = set()
                    for e in individual:
                        if e['session'].get('division', 'DIV-A') == d_name and e['day'] == gap_day:
                            dur_e = e['session'].get('duration', 1)
                            for off in range(dur_e):
                                present_here.add(e['slot_idx'] + off)
                            s_id_e = str(e['session'].get('subject', {}).get('_id', ''))
                            if s_id_e:
                                gap_day_subs.add(s_id_e)
                    if not present_here:
                        continue
                    mn, mx = min(present_here), max(present_here)
                    day_allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if gap_day == 'Saturday' else allowed_theory_indices
                    missing_slots = sorted(s for s in day_allowed if s < mx and s not in present_here and (not is_8am or s != 4))
                    if not missing_slots:
                        continue

                    candidates = [
                        e for e in individual
                        if e['session'].get('division', 'DIV-A') == d_name
                        and not e.get('fixed')
                        and e['session'].get('type') not in ['lab_group', 'elective_group']
                        and not _entry_is_project(e)
                        and e['session'].get('duration', 1) == 1
                        and (e['day'] != gap_day or e['slot_idx'] >= 5 or e['slot_idx'] > mx or e['slot_idx'] == mx)
                    ]

                    def _src_day_slot_count(src_d):
                        return sum(1 for e in individual if e['session'].get('division', 'DIV-A') == d_name and e['day'] == src_d)

                    candidates.sort(key=lambda e: (
                        0 if e['slot_idx'] >= 5 else 1,
                        1 if (e['day'] != gap_day and str(e['session'].get('subject', {}).get('_id', '')) in gap_day_subs) else 0,
                        -e['slot_idx'],
                        _src_day_slot_count(e['day'])
                    ))

                    for m_slot in missing_slots:
                        filled = False
                        for cand in candidates:
                            src_day = cand['day']
                            src_slot = cand['slot_idx']
                            if src_day == gap_day and src_slot <= m_slot:
                                continue
                            if not _is_theory_slot_free(individual, cand, gap_day, m_slot, allow_batch_lab_overlap=False):
                                continue
                            before_int = _count_div_day_gaps(individual, d_name, gap_day) + (0 if src_day == gap_day else _count_div_day_gaps(individual, d_name, src_day))
                            before_lead = _count_div_day_leading_gaps(individual, d_name, gap_day) + (0 if src_day == gap_day else _count_div_day_leading_gaps(individual, d_name, src_day))
                            before_eve = (1 if src_slot >= 5 else 0)
                            cand['day'] = gap_day
                            cand['slot_idx'] = m_slot
                            after_int = _count_div_day_gaps(individual, d_name, gap_day) + (0 if src_day == gap_day else _count_div_day_gaps(individual, d_name, src_day))
                            after_lead = _count_div_day_leading_gaps(individual, d_name, gap_day) + (0 if src_day == gap_day else _count_div_day_leading_gaps(individual, d_name, src_day))
                            after_eve = (1 if m_slot >= 5 else 0)
                            if (after_int + after_lead, after_eve, after_int) < (before_int + before_lead, before_eve, before_int) and after_int <= before_int:
                                progressed = True
                                changed_any = True
                                filled = True
                                break
                            cand['day'] = src_day
                            cand['slot_idx'] = src_slot
                        if filled:
                            break
            if not progressed:
                break

        # Pull any remaining evening / late non-fixed theories into earlier free morning slots (including sparse weekdays)
        for _ in range(2):
            moved_morning = False
            for d_name in div_names_g:
                late_theories = sorted(
                    [
                        e for e in individual
                        if e['session'].get('division', 'DIV-A') == d_name
                        and not e.get('fixed')
                        and e['session'].get('type') not in ['lab_group', 'elective_group']
                        and not _entry_is_project(e)
                        and e['session'].get('duration', 1) == 1
                        and e['day'] != 'Saturday'
                        and e['slot_idx'] >= 4
                    ],
                    key=lambda e: -e['slot_idx']
                )
                for cand in late_theories:
                    src_d = cand['day']
                    src_s = cand['slot_idx']
                    sub_id_c = str(cand['session'].get('subject', {}).get('_id', ''))
                    morning_candidates = []
                    for target_d in DAYS[:-1]:
                        day_sub_dup = 1 if (target_d != src_d and any(
                            e['session'].get('division', 'DIV-A') == d_name
                            and e['day'] == target_d
                            and str(e['session'].get('subject', {}).get('_id', '')) == sub_id_c
                            for e in individual
                        )) else 0
                        for target_s in allowed_theory_indices:
                            if target_s >= 5:
                                continue
                            if target_d == src_d and target_s >= src_s:
                                continue
                            if target_d != src_d and src_s < 5 and target_s >= src_s:
                                continue
                            morning_candidates.append((day_sub_dup, target_s, target_d))
                    morning_candidates.sort(key=lambda item: (item[0], item[1]))

                    for _, target_s, target_d in morning_candidates:
                        if not _is_theory_slot_free(individual, cand, target_d, target_s, allow_batch_lab_overlap=False):
                            continue
                        before_score = (
                            1 if src_s >= 5 else 0,
                            _count_div_day_gaps(individual, d_name, src_d) + (0 if target_d == src_d else _count_div_day_gaps(individual, d_name, target_d)),
                            _count_div_day_leading_gaps(individual, d_name, src_d) + (0 if target_d == src_d else _count_div_day_leading_gaps(individual, d_name, target_d)),
                            src_s
                        )
                        cand['day'] = target_d
                        cand['slot_idx'] = target_s
                        after_score = (
                            1 if target_s >= 5 else 0,
                            _count_div_day_gaps(individual, d_name, src_d) + (0 if target_d == src_d else _count_div_day_gaps(individual, d_name, target_d)),
                            _count_div_day_leading_gaps(individual, d_name, src_d) + (0 if target_d == src_d else _count_div_day_leading_gaps(individual, d_name, target_d)),
                            target_s
                        )
                        if after_score < before_score and after_score[1] <= before_score[1]:
                            moved_morning = True
                            changed_any = True
                            break
                        cand['day'] = src_d
                        cand['slot_idx'] = src_s
            if not moved_morning:
                break

        if changed_any:
            individual = pack_individual(individual, global_start_idx, request.semester, req_start_time, in_mem_bookings)
        return individual

    def _optimize_sem7_ug_gaps(individual):
        """Compact Semester 7 UG timetables cleanly from morning without creating gaps or breaking hard constraints."""
        div_names_7 = sorted(set(e['session'].get('division', 'DIV-A') for e in individual))
        is_8am = (global_start_idx == 0)
        booked_teachers_ext = in_mem_bookings.get('teachers', set()) if in_mem_bookings else set()
        booked_rooms_ext = in_mem_bookings.get('rooms', set()) if in_mem_bookings else set()

        def _div_metrics(ind, d_name):
            total_int = 0
            total_lead = 0
            eve_empty_morn = 0
            sat_cnt = 0
            eve_cnt = 0
            slot_sum = 0
            for d in DAYS:
                internal = _count_div_day_gaps(ind, d_name, d)
                leading = _count_div_day_leading_gaps(ind, d_name, d)
                total_int += internal
                total_lead += leading
                occ = set()
                for e in ind:
                    if e['session'].get('division', 'DIV-A') == d_name and e['day'] == d:
                        for off in range(e['session'].get('duration', 1)):
                            occ.add(e['slot_idx'] + off)
                if not occ:
                    continue
                for s in occ:
                    slot_sum += s
                    if d == 'Saturday':
                        sat_cnt += 1
                    elif s >= 5:
                        eve_cnt += 1
                if d != 'Saturday' and any(s >= 5 for s in occ):
                    if any(s < 5 and s not in occ and (not is_8am or s != 4) for s in allowed_theory_indices):
                        eve_empty_morn += 1
            return (total_int, total_lead, eve_empty_morn, sat_cnt, eve_cnt, slot_sum)

        def _day_sub_dups(ind, d_name):
            dups = 0
            seen = {}
            for e in ind:
                if e['session'].get('division', 'DIV-A') != d_name:
                    continue
                if e['session'].get('type') in ('lab_group', 'elective_group') or _entry_is_project(e):
                    continue
                sid = str(e['session'].get('subject', {}).get('_id', ''))
                if not sid:
                    continue
                k = (e['day'], sid)
                seen[k] = seen.get(k, 0) + 1
                if seen[k] > 1:
                    dups += 1
            return dups

        def _can_place_lab(entry, cand_d, cand_s, ind):
            if cand_d == 'Saturday' and (cand_s not in saturday_valid_indices or (cand_s + 1) not in saturday_valid_indices):
                return False, None
            div_n = entry['session'].get('division', 'DIV-A')
            sub_sessions = entry['session'].get('sessions', [])
            batch_names = {ss.get('batch') for ss in sub_sessions}
            is_full = any(ss.get('batch') == 'Full Class' for ss in sub_sessions)
            fids = set(_entry_fac_ids(entry))
            slots = [(cand_d, cand_s), (cand_d, cand_s + 1)]
            if any((cand_d, sn, fid) in booked_teachers_ext for _, sn in slots for fid in fids):
                return False, None
            busy_rooms = {brid for (bd, bs, brid) in booked_rooms_ext if bd == cand_d and bs in (cand_s, cand_s + 1)}
            for other in ind:
                if other is entry or other['day'] != cand_d:
                    continue
                o_s = other['slot_idx']
                o_d = other['session'].get('duration', 1)
                if not any(o_s <= sn < o_s + o_d for _, sn in slots):
                    continue
                if any(fid in _entry_fac_ids(other) for fid in fids):
                    return False, None
                for rn in _entry_room_norms(other):
                    busy_rooms.add(rn)
                if other['session'].get('division', 'DIV-A') == div_n:
                    if other['session'].get('type') != 'lab_group':
                        return False, None
                    o_ss = other['session'].get('sessions', [])
                    if is_full or any(ss.get('batch') == 'Full Class' for ss in o_ss):
                        return False, None
                    if any(ss.get('batch') in batch_names for ss in o_ss):
                        return False, None
            cur_rms = entry.get('room', [])
            resolved_rms = []
            local_rms = set()
            for r_i, ss in enumerate(sub_sessions):
                rm = cur_rms[r_i] if r_i < len(cur_rms) else None
                rn_set = {normalize_room_identifier(str(rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber', 'labName') if isinstance(rm, dict) and rm.get(rf)}
                if not rn_set or (rn_set & local_rms) or (rn_set & busy_rooms):
                    if ss.get('explicit_room_locked') or not request.labsConfig:
                        return False, None
                    req_cap = 60 if ss.get('batch') == 'Full Class' else 30
                    cands = get_candidate_lab_rooms(ss['subject'], request.labsConfig, used_room_ids=(busy_rooms | local_rms), required_capacity=req_cap)
                    if not cands and req_cap > 30:
                        cands = get_candidate_lab_rooms(ss['subject'], request.labsConfig, used_room_ids=(busy_rooms | local_rms), required_capacity=30)
                    if not cands:
                        return False, None
                    pk = cands[0]
                    rm = {
                        "_id": str(pk.get('_id') or pk.get('id') or ''),
                        "labName": pk.get('labName') or pk.get('name') or 'Lab',
                        "roomNumber": pk.get('labName') or pk.get('name') or 'Lab',
                        "labType": pk.get('labType') or '',
                        "capacity": pk.get('capacity', 30)
                    }
                    rn_set = {normalize_room_identifier(str(rm.get(rf) or '')) for rf in ('_id', 'id', 'roomNumber', 'labName') if rm.get(rf)}
                local_rms.update(rn_set)
                resolved_rms.append(rm)
            return True, resolved_rms

        for _ in range(3):
            moved_any = False

            # Step A: Pull non-project labs out of gap-causing, Saturday, or unnecessary afternoon slots
            for d_name in div_names_7:
                lab_cands = [
                    e for e in individual
                    if e['session'].get('division', 'DIV-A') == d_name
                    and not e.get('fixed')
                    and e['session'].get('type') == 'lab_group'
                    and not _entry_is_project(e)
                ]
                for entry in lab_cands:
                    orig_d, orig_s, orig_rms = entry['day'], entry['slot_idx'], entry.get('room')
                    before_m = _div_metrics(individual, d_name)
                    best_choice = None
                    for cand_d in DAYS:
                        for cand_s in valid_lab_start_indices:
                            if cand_d == orig_d and cand_s == orig_s:
                                continue
                            ok, res_rms = _can_place_lab(entry, cand_d, cand_s, individual)
                            if not ok:
                                continue
                            entry['day'], entry['slot_idx'], entry['room'] = cand_d, cand_s, res_rms
                            after_m = _div_metrics(individual, d_name)
                            entry['day'], entry['slot_idx'], entry['room'] = orig_d, orig_s, orig_rms
                            if after_m[:3] < before_m[:3] or (after_m[:2] == before_m[:2] and after_m < before_m and (orig_d == 'Saturday' or orig_s >= 5)):
                                if best_choice is None or after_m < best_choice[0]:
                                    best_choice = (after_m, cand_d, cand_s, res_rms)
                    if best_choice is not None:
                        _, bd, bs, brms = best_choice
                        entry['day'], entry['slot_idx'], entry['room'] = bd, bs, brms
                        moved_any = True

            # Step B: Relocate non-fixed 1-hr theories to fill morning gaps or eliminate unnecessary afternoon/Sat slots
            for d_name in div_names_7:
                theory_cands = sorted(
                    [
                        e for e in individual
                        if e['session'].get('division', 'DIV-A') == d_name
                        and not e.get('fixed')
                        and e['session'].get('type') not in ('lab_group', 'elective_group')
                        and not _entry_is_project(e)
                        and e['session'].get('duration', 1) == 1
                    ],
                    key=lambda e: (-(1 if e['day'] == 'Saturday' else 0), -e['slot_idx'])
                )
                for entry in theory_cands:
                    orig_d, orig_s = entry['day'], entry['slot_idx']
                    before_m = _div_metrics(individual, d_name)
                    before_dups = _day_sub_dups(individual, d_name)
                    best_choice = None
                    for cand_d in DAYS:
                        day_allowed = [s for s in allowed_theory_indices if s in saturday_valid_indices] if cand_d == 'Saturday' else allowed_theory_indices
                        for cand_s in day_allowed:
                            if cand_d == orig_d and cand_s == orig_s:
                                continue
                            if not _is_theory_slot_free(individual, entry, cand_d, cand_s, allow_batch_lab_overlap=False):
                                continue
                            entry['day'], entry['slot_idx'] = cand_d, cand_s
                            after_m = _div_metrics(individual, d_name)
                            after_dups = _day_sub_dups(individual, d_name)
                            entry['day'], entry['slot_idx'] = orig_d, orig_s
                            # Allow subject duplicate on same day ONLY if it strictly reduces internal+leading gaps
                            if after_dups > before_dups and (after_m[0] + after_m[1]) >= (before_m[0] + before_m[1]):
                                continue
                            cand_rank = (after_m[0] + after_m[1], after_dups, after_m)
                            cur_rank = (before_m[0] + before_m[1], before_dups, before_m)
                            if cand_rank < cur_rank:
                                if best_choice is None or cand_rank < best_choice[0]:
                                    best_choice = (cand_rank, cand_d, cand_s)
                    if best_choice is not None:
                        _, bd, bs = best_choice
                        entry['day'], entry['slot_idx'] = bd, bs
                        moved_any = True

            # Step B2: If a Saturday or gap-causing evening lab could fit into a morning [ls, ls+1] blocked by just one non-fixed 1-hr theory, evacuate that theory if net gaps decrease
            for d_name in div_names_7:
                lab_sat_or_gap = [
                    e for e in individual
                    if e['session'].get('division', 'DIV-A') == d_name
                    and not e.get('fixed')
                    and e['session'].get('type') == 'lab_group'
                    and (e['day'] == 'Saturday' or _count_div_day_gaps(individual, d_name, e['day']) > 0 or _count_div_day_leading_gaps(individual, d_name, e['day']) > 0)
                ]
                for lab_e in lab_sat_or_gap:
                    cur_sum_gaps = _div_metrics(individual, d_name)[0] + _div_metrics(individual, d_name)[1]
                    if cur_sum_gaps == 0:
                        continue
                    orig_ld, orig_ls, orig_lrms = lab_e['day'], lab_e['slot_idx'], lab_e.get('room')
                    before_total_m = _div_metrics(individual, d_name)
                    swapped = False
                    for wd in DAYS[:-1]:
                        for ls in [s for s in valid_lab_start_indices if s < 5]:
                            blockers = [
                                o for o in individual
                                if o is not lab_e
                                and o['session'].get('division', 'DIV-A') == d_name
                                and o['day'] == wd
                                and o['slot_idx'] in (ls, ls + 1)
                            ]
                            if len(blockers) != 1:
                                continue
                            blk = blockers[0]
                            if blk.get('fixed') or blk['session'].get('type') in ('lab_group', 'elective_group') or _entry_is_project(blk) or blk['session'].get('duration', 1) != 1:
                                continue
                            orig_bd, orig_bs = blk['day'], blk['slot_idx']
                            # Temporarily try every free theory slot for blk + placing lab_e at (wd, ls)
                            for td in DAYS[:-1]:
                                for ts in allowed_theory_indices:
                                    if td == wd and ts in (ls, ls + 1):
                                        continue
                                    if not _is_theory_slot_free(individual, blk, td, ts, allow_batch_lab_overlap=False):
                                        continue
                                    blk['day'], blk['slot_idx'] = td, ts
                                    ok_l, res_lrms = _can_place_lab(lab_e, wd, ls, individual)
                                    if ok_l:
                                        lab_e['day'], lab_e['slot_idx'], lab_e['room'] = wd, ls, res_lrms
                                        after_total_m = _div_metrics(individual, d_name)
                                        if (after_total_m[0] + after_total_m[1]) < (before_total_m[0] + before_total_m[1]):
                                            swapped = True
                                            moved_any = True
                                            break
                                        lab_e['day'], lab_e['slot_idx'], lab_e['room'] = orig_ld, orig_ls, orig_lrms
                                    blk['day'], blk['slot_idx'] = orig_bd, orig_bs
                                if swapped:
                                    break
                            if swapped:
                                break
                        if swapped:
                            break

            # Step C: Reposition Major Project strictly prioritizing zero division gaps first, then end-of-day
            for d_name in div_names_7:
                proj_cands = [
                    e for e in individual
                    if e['session'].get('division', 'DIV-A') == d_name
                    and not e.get('fixed')
                    and _entry_is_project(e)
                ]
                for entry in proj_cands:
                    orig_d, orig_s, orig_rms = entry['day'], entry['slot_idx'], entry.get('room')
                    dur = entry['session'].get('duration', 2)
                    sess_type = entry['session'].get('type')
                    cand_starts = valid_lab_start_indices if dur > 1 else allowed_theory_indices

                    def _proj_rank(d_val, s_val):
                        m = _div_metrics(individual, d_name)
                        other_occ = set()
                        for o in individual:
                            if o is not entry and o['session'].get('division', 'DIV-A') == d_name and o['day'] == d_val:
                                for off in range(o['session'].get('duration', 1)):
                                    other_occ.add(o['slot_idx'] + off)
                        cls_after = sum(1 for s in other_occ if s >= s_val + dur)
                        no_prior = 0 if any(s < s_val for s in other_occ) else 1
                        return (m[0] + m[1], cls_after, no_prior, 1 if d_val == 'Saturday' else 0, m[2], 1 if s_val >= 5 else 0, s_val)

                    cur_rank = _proj_rank(orig_d, orig_s)
                    best_choice = None
                    for cand_d in DAYS:
                        for cand_s in cand_starts:
                            if cand_d == orig_d and cand_s == orig_s:
                                continue
                            if dur > 1 and sess_type == 'lab_group':
                                ok, res_rms = _can_place_lab(entry, cand_d, cand_s, individual)
                                if not ok:
                                    continue
                            else:
                                if not _is_theory_slot_free(individual, entry, cand_d, cand_s, allow_batch_lab_overlap=False):
                                    continue
                                res_rms = orig_rms
                            entry['day'], entry['slot_idx'] = cand_d, cand_s
                            if res_rms is not None:
                                entry['room'] = res_rms
                            rank = _proj_rank(cand_d, cand_s)
                            entry['day'], entry['slot_idx'], entry['room'] = orig_d, orig_s, orig_rms
                            if rank < cur_rank:
                                if best_choice is None or rank < best_choice[0]:
                                    best_choice = (rank, cand_d, cand_s, res_rms)
                    if best_choice is not None:
                        _, bd, bs, brms = best_choice
                        entry['day'], entry['slot_idx'] = bd, bs
                        if brms is not None:
                            entry['room'] = brms
                        moved_any = True

            if not moved_any:
                break
        return individual

    # 2. Relocate any non-fixed theory sessions displaced by secured labs, then balance, place projects last & pack
    best_individual = relocate_conflicting_nonfixed_theories(best_individual)
    best_individual = balance_theory_days(best_individual)
    best_individual = reposition_projects_to_last_periods(best_individual, require_no_src_gaps=False)
    best_individual = pack_individual(best_individual, global_start_idx, request.semester, req_start_time, in_mem_bookings)
    if request.entryMode == "dynamic":
        best_individual = minimize_timetable_gaps(best_individual)
    best_individual = reposition_projects_to_last_periods(best_individual, require_no_src_gaps=True)
    if int(getattr(request, 'semester', 0) or 0) == 7 and getattr(request, 'program', 'UG') != 'PG':
        best_individual = _optimize_sem7_ug_gaps(best_individual)
    best_fitness = calculate_fitness(best_individual, request.teachers, request.facultyMaxWorkloads, global_start_idx, request.semester, req_start_time, in_mem_bookings, include_soft_prefs=False)
    lab_clash_detail = get_hard_lab_conflict_detail(best_individual, in_mem_bookings, request.semester, req_start_time)
    if lab_clash_detail:
        raise HTTPException(
            status_code=422,
            detail=f'Generated labs contain a faculty, room, batch, or division clash: {lab_clash_detail}'
        )
    
    matrix = {}
    raw_schedules = {div['name']: [] for div in divs}

    div_room_map = {}
    for idx, d in enumerate(divs):
        d_name = d.get('name', f'DIV-{idx}')
        div_room_map[d_name] = match_room_for_division(d, request.rooms, idx)
    
    for div in divs:
        matched_rm = div_room_map.get(div['name'])
        display_rm = div.get('assignedRoom') or format_room_display_name(matched_rm)
        matrix[div['name']] = {
            "divisionName": div['name'],
            "strength": div.get('strength', 60),
            "assignedRoom": display_rm,
            "roomCapacity": div.get('roomCapacity') or (matched_rm.get('capacity', 60) if matched_rm else 60),
            "semester": request.subjects[0].get("semester", 1) if request.subjects else 1,
            "collegeStartTime": "08:00" if global_start_idx == 0 else "09:00",
            "days": {day: {slot: None for slot in SLOTS} for day in DAYS}
        }
    
    for entry in best_individual:
        day = entry['day']
        if entry['slot_idx'] >= len(SLOTS):
            continue
        slot = SLOTS[entry['slot_idx']]
        
        if entry['session']['type'] == 'lab_group':
            div_name = entry['session']['division']
            
            sub_codes = []
            batches = []
            lab_display_parts = []
            batch_details = []
            
            for idx, sub_session in enumerate(entry['session']['sessions']):
                fac_list = entry['teacher'][idx] if isinstance(entry['teacher'][idx], list) else [entry['teacher'][idx]]
                r = entry['room'][idx]
                
                s_code = sub_session['subject'].get('subjectCode') or sub_session['subject'].get('code') or sub_session['subject'].get('subjectName') or sub_session['subject'].get('title', 'Lab')
                s_name = sub_session['subject'].get('subjectName') or sub_session['subject'].get('title') or s_code
                b_name = sub_session['batch']
                sub_codes.append(s_code)
                if b_name and b_name != "Full Class":
                    batches.append(b_name)
                    lab_display_parts.append(f"{s_code} ({b_name})")
                else:
                    lab_display_parts.append(s_code)
                faculty_for_batch = entry.get('faculty', [])[idx]
                selected_assistant_ids = {
                    str(assistant_id)
                    for assistant_id in sub_session.get('assigned_faculty', [])
                    if assistant_id
                }
                raw_lab_assistants = [
                    {"_id": str(f.get('_id') or f.get('id')), "name": f.get('name') or f.get('inst') or 'Faculty'}
                    for f in faculty_for_batch
                    if f and str(f.get('_id') or f.get('id')) in selected_assistant_ids
                ]
                assigned_lab_faculty_id = str(sub_session.get('assigned_lab_faculty') or '')
                raw_lab_faculty = next((
                    {"_id": str(f.get('_id') or f.get('id')), "name": f.get('name') or f.get('inst') or 'Faculty'}
                    for f in faculty_for_batch
                    if f and str(f.get('_id') or f.get('id')) == assigned_lab_faculty_id
                ), None)
                
                batch_details.append({
                    "batchName": b_name if b_name != "Full Class" else None,
                    "subject": sub_session['subject'],
                    "faculty": faculty_for_batch,
                    "room": r,
                    "labFaculty": raw_lab_faculty,
                    "labAssistants": raw_lab_assistants
                })

                end_slot_time = LAB_END_TIMES.get(entry['slot_idx'], "16:30")
                raw_faculty = [
                    {"_id": str(f.get('_id') or f.get('id')), "name": f.get('name') or f.get('inst') or 'Faculty'}
                    for f in faculty_for_batch if f and (f.get('_id') or f.get('id'))
                ]
                raw_schedules[div_name].append({
                    "day": day,
                    "startTime": slot,
                    "endTime": end_slot_time,
                    "type": "lab",
                    "subject": {
                        "_id": str(sub_session['subject'].get('_id') or sub_session['subject'].get('id')),
                        "subjectName": s_name,
                        "subjectCode": s_code
                    },
                    "faculty": raw_faculty,
                    "room": {
                        "_id": str(r.get('_id') or r.get('id', '')),
                        "roomNumber": r.get('roomNumber') or r.get('labName') or r.get('name') or 'Lab',
                        "labName": r.get('labName') or r.get('roomNumber') or r.get('name') or 'Lab'
                    } if r else None,
                    "labRoom": {
                        "_id": str(r.get('_id') or r.get('id', '')),
                        "roomNumber": r.get('roomNumber') or r.get('labName') or r.get('name') or 'Lab'
                    } if r else None,
                    "labAssistants": raw_lab_assistants,
                    "labFaculty": raw_lab_faculty,
                    "batch": {"batchName": b_name} if b_name and b_name != "Full Class" else None
                })
                
            end_slot_time = LAB_END_TIMES.get(entry['slot_idx'], "16:30")

            cell = matrix[div_name]['days'][day][slot]
            if cell is None:
                matrix[div_name]['days'][day][slot] = {
                    "subject": {
                        "subjectCode": " / ".join(sub_codes),
                        "subjectName": " / ".join(
                            batch["subject"].get("subjectName") or batch["subject"].get("subjectCode") or "Lab"
                            for batch in batch_details
                        )
                    },
                    "displayLabel": " / ".join(lab_display_parts),
                    "pairLabel": entry['session'].get('pair_label'),
                    "faculty": entry.get('faculty', []),
                    "room": entry['room'],
                    "type": "lab",
                    "duration": 2,
                    "startTime": slot,
                    "endTime": end_slot_time,
                    "batch": {"batchName": entry['session'].get('pair_label') or (" / ".join(batches) if batches else "Full Class")},
                    "batches": batch_details
                }
            elif cell.get('type') == 'lab':
                # Merge simultaneous lab allocations into the same cell
                existing_codes = cell['subject'].get('subjectCode', '')
                new_codes = [c for c in sub_codes if c and c not in existing_codes]
                if new_codes:
                    cell['subject']['subjectCode'] = f"{existing_codes} / {' / '.join(new_codes)}" if existing_codes else " / ".join(new_codes)

                existing_names = cell['subject'].get('subjectName', '')
                new_names = [
                    batch["subject"].get("subjectName") or batch["subject"].get("subjectCode") or "Lab"
                    for batch in batch_details
                    if (batch["subject"].get("subjectName") or batch["subject"].get("subjectCode") or "Lab") not in existing_names
                ]
                if new_names:
                    cell['subject']['subjectName'] = f"{existing_names} / {' / '.join(new_names)}" if existing_names else " / ".join(new_names)

                existing_batches = cell.get('batch', {}).get('batchName', '')
                new_batches = [b for b in batches if b and b not in existing_batches]
                if new_batches:
                    cell['batch']['batchName'] = f"{existing_batches} / {' / '.join(new_batches)}" if existing_batches else " / ".join(new_batches)

                existing_display = cell.get('displayLabel', '')
                new_display = [d for d in lab_display_parts if d and d not in existing_display]
                if new_display:
                    cell['displayLabel'] = f"{existing_display} / {' / '.join(new_display)}" if existing_display else " / ".join(new_display)

                cell.setdefault('batches', []).extend(batch_details)
                cell.setdefault('faculty', []).extend(entry.get('faculty', []))
                cell.setdefault('room', []).extend(entry['room'] if isinstance(entry['room'], list) else [entry['room']])
            
            if entry['slot_idx'] + 1 < len(SLOTS):
                next_slot = SLOTS[entry['slot_idx'] + 1]
                if matrix[div_name]['days'][day].get(next_slot) is None:
                    matrix[div_name]['days'][day][next_slot] = {"type": "busy", "parent": slot}
        elif entry['session']['type'] == 'elective_group':
            div_name = entry['session'].get('division', 'DIV-A')
            end_slot_time = (LAB_END_TIMES.get(entry['slot_idx'], "16:30") if entry['session'].get('duration', 1) > 1 else THEORY_END_TIMES.get(entry['slot_idx'], "16:30"))
            group_name = entry['session'].get('group_name', 'Elective')
            
            sub_codes = []
            sub_names = []
            faculties = entry['teacher'] if isinstance(entry['teacher'], list) else [entry['teacher']]
            rooms_assigned = entry['room'] if isinstance(entry['room'], list) else [entry['room']]
            
            elective_details = []
            for idx, sub in enumerate(entry['session'].get('subjects', [])):
                s_code = sub.get('subjectCode') or sub.get('code') or sub.get('subjectName') or 'Elective'
                s_name = sub.get('subjectName') or sub.get('title') or s_code
                sub_codes.append(s_code)
                sub_names.append(s_name)
                
                t_obj = faculties[idx] if idx < len(faculties) else faculties[0]
                r_obj = rooms_assigned[idx] if idx < len(rooms_assigned) else rooms_assigned[0]
                
                elective_details.append({
                    "subject": sub,
                    "faculty": [t_obj] if t_obj else [],
                    "room": r_obj
                })
                
                raw_schedules[div_name].append({
                    "day": day,
                    "startTime": slot,
                    "endTime": end_slot_time,
                    "type": "elective",
                    "subject": {
                        "_id": str(sub.get('_id') or sub.get('id')),
                        "subjectName": s_name,
                        "subjectCode": s_code,
                        "subjectCategory": sub.get('subjectCategory') or group_name
                    },
                    "faculty": [{"_id": str(t_obj.get('_id') or t_obj.get('id')), "name": t_obj.get('name')}] if t_obj else [],
                    "room": {"_id": str(r_obj.get('_id', '')), "roomNumber": r_obj.get('roomNumber')} if r_obj else None,
                    "batch": None
                })
                
            if matrix[div_name]['days'][day][slot] is None:
                matrix[div_name]['days'][day][slot] = {
                    "subject": {
                        "subjectCode": " / ".join(sub_codes),
                        "subjectName": f"{group_name}: " + " / ".join(sub_names)
                    },
                    "faculty": faculties,
                    "room": rooms_assigned,
                    "type": "elective",
                    "groupName": group_name,
                    "startTime": slot,
                    "endTime": end_slot_time,
                    "electives": elective_details,
                    "batch": None
                }
        else:
            div_name = entry['session'].get('division', 'DIV-A')
            faculties = entry['teacher'] if isinstance(entry['teacher'], list) else [entry['teacher']]
            
            end_slot_time = (
                LAB_END_TIMES.get(entry['slot_idx'], "16:30")
                if entry['session'].get('duration', 1) > 1
                else THEORY_END_TIMES.get(entry['slot_idx'], "16:30")
            )

            matrix[div_name]['days'][day][slot] = {
                "subject": entry['session']['subject'],
                "faculty": faculties, 
                "room": entry['room'],
                "type": entry['session']['type'],
                "startTime": slot,
                "endTime": end_slot_time,
                "batch": None
            }
            
            raw_schedules[div_name].append({
                "day": day,
                "startTime": slot,
                "endTime": end_slot_time,
                "type": entry['session']['type'],
                "subject": {
                    "_id": str(entry['session']['subject'].get('_id')),
                    "subjectName": entry['session']['subject'].get('subjectName'),
                    "subjectCode": entry['session']['subject'].get('subjectCode')
                },
                "faculty": [{"_id": str(f.get('_id')), "name": f.get('name')} for f in faculties if f],
                "room": {"_id": str(entry['room'].get('_id', '')), "roomNumber": entry['room'].get('roomNumber')} if entry.get('room') else None
            })
            
            if entry['session']['duration'] > 1 and entry['slot_idx'] + 1 < len(SLOTS):
                next_slot = SLOTS[entry['slot_idx'] + 1]
                matrix[div_name]['days'][day][next_slot] = {"type": "busy", "parent": slot}

    return {
        "status": "success",
        "message": f"Conflicts: {best_fitness}",
        "matrix": matrix,
        "slots": SLOTS,
        "rawSchedules": raw_schedules,
        "workload": {},
        "conflicts": {"conflicts": [] if best_fitness == 0 else [{"message": f"{best_fitness} conflicts detected. Auto-repaired."}]}
    }
