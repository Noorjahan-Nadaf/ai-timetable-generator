import random
import time
import math
import re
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

def get_semester_timing_config(semester: int = 1, start_time: Optional[str] = None):
    # Default based on semester:
    # Odd: 1st & 5th sem -> 8:00 AM; 3rd & 7th sem -> 9:00 AM
    # Even: 2nd sem -> 8:00 AM; 4th & 6th sem -> 9:00 AM (8th sem -> 9:00 AM)
    if start_time is not None and str(start_time).strip() != "":
        is_8am_start = ("8" in str(start_time))
    else:
        is_8am_start = int(semester) in [1, 2, 5]

    if is_8am_start:
        global_start_idx = 0
        allowed_theory_indices = [0, 1, 2, 3, 5, 6]
        valid_lab_start_indices = [0, 2, 5]
        saturday_valid_indices = [0, 1, 2, 3]
    else:
        global_start_idx = 1
        allowed_theory_indices = [1, 2, 3, 4, 5, 6]
        valid_lab_start_indices = [2, 5]
        saturday_valid_indices = [1, 2, 3, 4]
    return global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices

def is_audit_extra_subject(sub):
    name = (sub.get('subjectName') or '').lower()
    code = str(sub.get('subjectCode') or '').upper()
    return any(k in name for k in ['uhv', 'human', 'universal', 'environment', 'evs', 'constitution', 'audit', 'value', 'kannada', 'cip']) or any(k in code for k in ['UHV', 'AECC', 'HS', 'EVS', 'CIP', 'KAN'])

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

def build_lab_group_sessions(division_name, division_letter, subject, semester, program, labs_config, fixed_timings=None):
    subject_name = (subject.get('subjectName') or '').lower()
    subject_code = str(subject.get('subjectCode') or '').upper()
    is_math_lab = int(semester) in [1, 2] and ('math' in subject_name or 'mathematic' in subject_name)
    is_major_project = int(semester) == 7 and ('22UCSL702' in subject_code or 'major project' in subject_name)
    is_full_class = subject.get('isFullClassLab', False) or is_math_lab or is_major_project
    batch_names = ['Full Class'] if is_full_class else [
        f"{division_letter}{index + 1}"
        for index in range(get_lab_batch_count(subject))
    ]
    groups = []
    for batch_index, batch_name in enumerate(batch_names):
        subject_timings = (fixed_timings or {}).get(division_name, {}).get(str(subject.get('_id')), [])
        batch_timing = next((
            timing for timing in subject_timings
            if normalize_batch_identifier(timing.get('batch')) == normalize_batch_identifier(batch_name)
        ), {})
        selected_room_id = str(batch_timing.get('labRoom') or '')
        selected_norm = normalize_room_identifier(selected_room_id)
        lab_room = next((
            lab for lab in labs_config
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
        if lab_room is None:
            # Match lab room based on subject domain keywords first, then supported subjects
            subj_n = (subject.get('subjectName') or '').lower()
            subj_c = str(subject.get('subjectCode') or '').lower()
            matching_domain_labs = []
            for lab in labs_config:
                l_name = (lab.get('name') or lab.get('labName') or lab.get('roomNumber') or '').lower()
                is_match = False
                if ('chem' in subj_n or 'chem' in subj_c) and 'chem' in l_name:
                    is_match = True
                elif any(k in subj_n or k in subj_c for k in ['c prog', 'comput', 'plc', 'pop', 'cp', 'cs', 'data struct', 'algorithm', 'web', 'python', 'java', 'cloud']) and any(k in l_name for k in ['cs', 'comput', 'cp', 'prog', 'cc', 'it', 'software', 'network']):
                    is_match = True
                elif ('math' in subj_n or 'math' in subj_c) and 'math' in l_name:
                    is_match = True
                elif ('physic' in subj_n or 'phy' in subj_c) and 'physic' in l_name:
                    is_match = True
                elif ('mech' in subj_n or 'mech' in subj_c) and 'mech' in l_name:
                    is_match = True
                elif ('civil' in subj_n or 'civil' in subj_c) and 'civil' in l_name:
                    is_match = True
                elif any(k in subj_n or k in subj_c for k in ['elec', 'eee', 'ece']) and any(k in l_name for k in ['elec', 'eee', 'ece', 'circuit']):
                    is_match = True

                if is_match:
                    matching_domain_labs.append(lab)

            if matching_domain_labs:
                lab_room = matching_domain_labs[batch_index % len(matching_domain_labs)]
            else:
                for lab in labs_config:
                    supp = [str(x) for x in lab.get('supportedSubjects', [])]
                    if str(subject.get('_id')) in supp or subj_c.upper() in supp:
                        matching_domain_labs.append(lab)
                if matching_domain_labs:
                    lab_room = matching_domain_labs[batch_index % len(matching_domain_labs)]
                else:
                    lab_room = labs_config[batch_index % len(labs_config)] if labs_config else {
                        "id": batch_index + 1,
                        "name": f"Lab {batch_index + 1}",
                        "capacity": 30
                    }
        lab_session = {
            "id": f"{division_name}_{subject.get('_id')}_{batch_name}",
            "subject": subject,
            "type": "lab",
            "duration": 2,
            "division": division_name,
            "batch": batch_name,
            "num_batches": len(batch_names),
            "assigned_lab": lab_room,
            "assigned_faculty": list(dict.fromkeys(
                ([batch_timing.get('labFaculty')] if batch_timing.get('labFaculty') else [])
                + (batch_timing.get('labAssistants') or [])
            )),
            "assigned_lab_faculty": batch_timing.get('labFaculty'),
            "assigned_lab_assistants": batch_timing.get('labAssistants') or []
        }
        groups.append({
            "id": f"{division_name}_lab_{subject.get('_id')}_{batch_name}",
            "type": "lab_group",
            "duration": 2,
            "division": division_name,
            "sessions": [lab_session]
        })
    return groups

def create_individual(sessions, teachers, faculty_mapping, rooms, fixed_timings, global_start_idx=0, semester=1, entry_mode="dynamic", divisions_info=None, start_time=None, program="UG", in_memory_bookings=None):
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
                if not (sub_id in lab_subject_ids and f_slot.get('batch'))
            ]
            is_minor = False
            for s in sessions:
                if s.get('type') == 'theory' and 'subject' in s:
                    if str(s['subject'].get('_id')) == sub_id:
                        if 'minor' in s['subject'].get('subjectName', '').lower():
                            is_minor = True
                            break
            for f_slot in theory_slots:
                f_day = f_slot.get('day', '')
                f_time = f_slot.get('time', '')
                if f_day in DAYS and f_time in SLOTS:
                    f_idx = SLOTS.index(f_time)
                    if f_day == 'Saturday' and f_idx not in saturday_valid_indices: continue
                    reserved_fixed[div_name].add((f_day, f_idx))
                    if is_minor:
                        reserved_fixed[div_name].add((f_day, f_idx + 1))

    theories = [s for s in sessions if s['type'] == 'theory']
    labs = [s for s in sessions if s['type'] == 'lab_group']
    electives = [s for s in sessions if s['type'] == 'elective_group']
    
    def assign_lab_teachers_and_rooms(session, div_name):
        group_teachers = []
        group_rooms = []
        used_fac_ids = set()
        used_room_ids = set()

        total_sub_sessions = len(session['sessions'])
        for sub_session in session['sessions']:
            sub_id = str(sub_session['subject'].get('_id'))
            b_num_batches = sub_session.get('num_batches', total_sub_sessions)

            # Staffing ratio rule per batch:
            # 2 faculty per batch (Lab Assistant 1 + Lab Assistant 2)
            needed_facs = 2

            fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
            th_fac = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
            raw_assigned = [str(fid) for fid in sub_session.get('assigned_faculty', []) if fid]
            if th_fac and str(th_fac) not in raw_assigned:
                raw_assigned.insert(0, str(th_fac))

            mapped_ids = raw_assigned or (
                fac_map.get('lab', []) if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, list) else [])
            )

            def get_t_id(t):
                return str(t.get('_id') or t.get('id') or '')

            def find_teachers(ids):
                return [
                    teacher for teacher in teachers
                    if get_t_id(teacher) in {str(value) for value in ids if value}
                ]

            batch_faculty = []
            for f_id in mapped_ids:
                if len(batch_faculty) >= needed_facs:
                    break
                teacher = next((t for t in teachers if get_t_id(t) == str(f_id)), None)
                if teacher and get_t_id(teacher) not in used_fac_ids:
                    batch_faculty.append(teacher)
            available_teachers = [
                t for t in teachers
                if get_t_id(t) and get_t_id(t) not in used_fac_ids
                and get_t_id(t) not in {get_t_id(f) for f in batch_faculty}
            ]
            while len(batch_faculty) < needed_facs and available_teachers:
                picked = random.choice(available_teachers)
                batch_faculty.append(picked)
                available_teachers.remove(picked)

            group_teachers.append(batch_faculty)
            used_fac_ids.update(get_t_id(t) for t in batch_faculty)

            # Assign distinct lab room per batch
            assigned_lab = sub_session.get('assigned_lab')
            if assigned_lab and isinstance(assigned_lab, dict):
                lab_room = {
                    "_id": str(assigned_lab.get('_id') or assigned_lab.get('id') or ''),
                    "labName": assigned_lab.get('labName') or assigned_lab.get('name') or 'Lab',
                    "roomNumber": assigned_lab.get('labName') or assigned_lab.get('name') or 'Lab'
                }
            else:
                avail_rooms = [r for r in rooms if str(r.get('_id')) not in used_room_ids]
                if avail_rooms:
                    lab_room = random.choice(avail_rooms)
                    used_room_ids.add(str(lab_room.get('_id')))
                else:
                    lab_room = random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "Lab 101"}

            group_rooms.append(lab_room)

        return group_teachers, group_rooms

    # Separate Fixed Labs and Dynamic Labs
    labs_fixed = []
    labs_dynamic = []
    for session in labs:
        div_name = session.get('division', 'DIV-A')
        sub_session = session['sessions'][0]
        sub_id = str(sub_session['subject'].get('_id'))
        batch_name = sub_session.get('batch')
        div_fixed_timings = fixed_timings.get(div_name, {})
        matching_lab_config = next((
            timing for timing in div_fixed_timings.get(sub_id, [])
            if normalize_batch_identifier(timing.get('batch')) == normalize_batch_identifier(batch_name)
        ), {})
        if matching_lab_config.get('day') in DAYS and matching_lab_config.get('time') in SLOTS:
            labs_fixed.append((session, matching_lab_config))
        else:
            labs_dynamic.append(session)

    # 1. Place Fixed Labs
    for session, matching_lab_config in labs_fixed:
        div_name = session.get('division', 'DIV-A')
        sub_session = session['sessions'][0]
        batch_name = sub_session.get('batch')
        is_full_class = batch_name == 'Full Class'
        day = matching_lab_config['day']
        slot_idx = SLOTS.index(matching_lab_config['time'])
        occupied_slots = [(day, slot_idx), (day, slot_idx + 1)]
        group_teachers, group_rooms = assign_lab_teachers_and_rooms(session, div_name)

        for slot in occupied_slots:
            if is_full_class:
                occupied[div_name].add(slot)
                full_class_occupied.add((div_name, slot))
            else:
                batch_occupied.add((div_name, batch_name, slot))
            for t_group in group_teachers:
                for t in (t_group if isinstance(t_group, list) else [t_group]):
                    t_id = str(t.get('_id') or t.get('id') or '')
                    if t_id: faculty_occupied.add((slot[0], slot[1], t_id))
            for r in group_rooms:
                r_id = str(r.get('_id') or r.get('roomNumber') or '')
                if r_id: room_occupied.add((slot[0], slot[1], normalize_room_identifier(r_id)))

        timetable.append({
            "session": session,
            "day": day,
            "slot_idx": slot_idx,
            "teacher": group_teachers,
            "room": group_rooms,
            "faculty": group_teachers,
            "fixed": True
        })

    # 2. Place Dynamic Labs (ensuring faculty, room, batch and division conflict-free placement)
    for session in labs_dynamic:
        div_name = session.get('division', 'DIV-A')
        sub_session = session['sessions'][0]
        batch_name = sub_session.get('batch')
        is_full_class = batch_name == 'Full Class'
        group_teachers, group_rooms = assign_lab_teachers_and_rooms(session, div_name)

        lab_slots = []
        for d in DAYS:
            for idx in valid_lab_start_indices:
                start_idx = div_start_indices.get(div_name, 0)
                saturday_ok = d != 'Saturday' or (idx in saturday_valid_indices and idx + 1 in saturday_valid_indices)
                if saturday_ok and idx >= start_idx:
                    lab_slots.append((d, idx))
        random.shuffle(lab_slots)

        placed = False
        for (day, slot_idx) in lab_slots:
            occupied_slots = [(day, slot_idx), (day, slot_idx + 1)]
            if day == 'Saturday' and any(slot not in saturday_valid_indices for _, slot in occupied_slots):
                continue
            batch_slots = [(div_name, batch_name, slot) for slot in occupied_slots]
            conflicts_with_fixed = any(slot in reserved_fixed[div_name] for slot in occupied_slots)
            conflicts_with_batch = not is_full_class and any(slot in batch_occupied for slot in batch_slots)
            conflicts_with_full_class = any(
                (div_name, slot) in full_class_occupied for slot in occupied_slots
            )
            conflicts_with_division = is_full_class and any(
                slot in occupied[div_name] for slot in occupied_slots
            )
            if conflicts_with_fixed or conflicts_with_batch or conflicts_with_full_class or conflicts_with_division:
                continue

            # Check faculty conflicts
            fac_conflict = False
            for slot in occupied_slots:
                for t_group in group_teachers:
                    for t in (t_group if isinstance(t_group, list) else [t_group]):
                        t_id = str(t.get('_id') or t.get('id') or '')
                        if t_id and (slot[0], slot[1], t_id) in faculty_occupied:
                            fac_conflict = True
                            break
                    if fac_conflict: break
                if fac_conflict: break
            if fac_conflict:
                continue

            # Check room conflicts
            rm_conflict = False
            for slot in occupied_slots:
                for r in group_rooms:
                    r_id = str(r.get('_id') or r.get('roomNumber') or '')
                    if r_id and (slot[0], slot[1], normalize_room_identifier(r_id)) in room_occupied:
                        rm_conflict = True
                        break
                if rm_conflict: break
            if rm_conflict:
                continue

            for slot in occupied_slots:
                if is_full_class:
                    occupied[div_name].add(slot)
                    full_class_occupied.add((div_name, slot))
                else:
                    batch_occupied.add((div_name, batch_name, slot))
                for t_group in group_teachers:
                    for t in (t_group if isinstance(t_group, list) else [t_group]):
                        t_id = str(t.get('_id') or t.get('id') or '')
                        if t_id: faculty_occupied.add((slot[0], slot[1], t_id))
                for r in group_rooms:
                    r_id = str(r.get('_id') or r.get('roomNumber') or '')
                    if r_id: room_occupied.add((slot[0], slot[1], normalize_room_identifier(r_id)))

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
            # Fallback to any valid slot if completely constrained
            timetable.append({
                "session": session,
                "day": lab_slots[0][0] if lab_slots else 'Monday',
                "slot_idx": lab_slots[0][1] if lab_slots else 0,
                "teacher": group_teachers,
                "room": group_rooms,
                "faculty": group_teachers,
                "fixed": False
            })

    elective_assignment_cache = {}

    def assign_elective_teachers_and_rooms(session, div_name, slot_key=None):
        grp_name = session.get('group_name', '')
        cache_key = (grp_name, slot_key)
        if slot_key and cache_key in elective_assignment_cache:
            return elective_assignment_cache[cache_key]

        group_teachers = []
        group_rooms = []
        used_t_ids = set()
        used_r_ids = set()
        div_rm = div_room_map.get(div_name)

        def get_t_id(t):
            return str(t.get('_id') or t.get('id') or '')

        for idx, sub in enumerate(session.get('subjects', [])):
            sub_id = str(sub.get('_id'))
            fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
            th_fac = fac_map.get('theory', '') if isinstance(fac_map, dict) else (fac_map if isinstance(fac_map, str) else '')
            
            t_obj = next((t for t in teachers if get_t_id(t) == str(th_fac) and get_t_id(t) not in used_t_ids), None)
            if not t_obj:
                avail_t = [t for t in teachers if get_t_id(t) and get_t_id(t) not in used_t_ids]
                t_obj = random.choice(avail_t) if avail_t else (random.choice(teachers) if teachers else {"_id": f"t_{sub_id}", "name": "Faculty"})
            used_t_ids.add(get_t_id(t_obj))
            group_teachers.append(t_obj)

            if idx == 0 and div_rm and str(div_rm.get('_id')) not in used_r_ids:
                r_obj = div_rm
            else:
                avail_r = [r for r in rooms if str(r.get('_id')) not in used_r_ids]
                r_obj = random.choice(avail_r) if avail_r else (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
            used_r_ids.add(str(r_obj.get('_id')))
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
                if t.get('batch'):
                    continue
                d = t.get('day')
                tm = t.get('time')
                if d in DAYS and tm in SLOTS and (d, tm) not in seen_grp_slots:
                    seen_grp_slots.add((d, tm))
                    group_fixed_slots.append((d, tm))

        used_idx = used_group_slots[div_name].get(grp_name, 0)
        placed = False
        while used_idx < len(group_fixed_slots):
            f_day, f_time = group_fixed_slots[used_idx]
            used_idx += 1
            used_group_slots[div_name][grp_name] = used_idx
            f_idx = SLOTS.index(f_time)
            if (f_day, f_idx) not in occupied[div_name]:
                if f_day != 'Saturday' or f_idx in saturday_valid_indices:
                    occupied[div_name].add((f_day, f_idx))
                    g_teachers, g_rooms = assign_elective_teachers_and_rooms(session, div_name, (f_day, f_idx))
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
        random.shuffle(available_slots)

        for (day, slot_idx) in available_slots:
            if (day, slot_idx) not in occupied[div_name] and (day, slot_idx) not in reserved_fixed[div_name]:
                occupied[div_name].add((day, slot_idx))
                g_teachers, g_rooms = assign_elective_teachers_and_rooms(session, div_name, (day, slot_idx))
                timetable.append({
                    "session": session,
                    "day": day,
                    "slot_idx": slot_idx,
                    "teacher": g_teachers,
                    "room": g_rooms
                })
                break

    non_fixed_theories = []
    for session in theories:
        div_name = session.get('division', 'DIV-A')
        sub_name = session['subject'].get('subjectName', '').lower()
        sub_id = str(session['subject'].get('_id'))
        
        placed = False
        div_fixed_timings = fixed_timings.get(div_name, {})
        valid_sub_fixed = [
            t for t in div_fixed_timings.get(sub_id, [])
            if t.get('day') in DAYS and t.get('time') in SLOTS and not t.get('batch')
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
                    for offset in range(duration):
                        occupied[div_name].add((f_day, f_idx + offset))
                    
                    fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
                    th_fac = fac_map.get('theory', '')
                    facs = [t for t in teachers if str(t.get('_id')) == th_fac]
                    if len(facs) == 0: facs = [random.choice(teachers)]
                    
                    sess_copy = dict(session)
                    th_room = div_room_map.get(div_name) or (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
                    timetable.append({"session": sess_copy, "day": f_day, "slot_idx": f_idx, "teacher": facs[0], "room": th_room, "fixed": True})
                    placed = True
            
            if placed:
                continue

        # Dynamic placement for minor subjects
        if 'minor' in sub_name:
            placed = False
            minor_slots = []
            for d in DAYS:
                if d == 'Saturday': continue
                if d in full_days_per_div[div_name]:
                    minor_slots.append((d, 5))
            random.shuffle(minor_slots)
            
            for (day, slot_idx) in minor_slots:
                if (day, slot_idx) not in occupied[div_name] and (day, slot_idx + 1) not in occupied[div_name]:
                    occupied[div_name].add((day, slot_idx))
                    occupied[div_name].add((day, slot_idx + 1))
                    fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
                    th_fac = fac_map.get('theory', '')
                    facs = [t for t in teachers if str(t.get('_id')) == th_fac]
                    if len(facs) == 0: facs = [random.choice(teachers)]
                    sess_copy = dict(session)
                    sess_copy['duration'] = 2
                    th_room = div_room_map.get(div_name) or (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
                    timetable.append({"session": sess_copy, "day": day, "slot_idx": slot_idx, "teacher": facs[0], "room": th_room, "fixed": True})
                    placed = True
                    break
            if placed:
                continue
        
        if not placed:
            non_fixed_theories.append(session)

    # Audit/extra subjects have least priority (placed last)
    non_fixed_theories.sort(key=lambda s: 1 if is_audit_extra_subject(s['subject']) else 0)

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
                
        if is_audit:
            # Prefer last available slots after lunch: slot 6 (15:30) first, then slot 5 (14:30)
            after_lunch = [(d, s) for (d, s) in available_slots if s in [6, 5]]
            after_lunch.sort(key=lambda x: (0 if x[1] == 6 else 1, random.random()))
            before_lunch = [sl for sl in available_slots if sl[1] not in [6, 5]]
            random.shuffle(before_lunch)
            shuffled_slots = after_lunch + before_lunch
        elif is_math and int(semester) in [1, 2, 3, 4]:
            # Prefer morning slots for Mathematics in Sem 1, 2, 3, 4
            morning = [(d, s) for (d, s) in available_slots if s in [global_start_idx, global_start_idx + 1, global_start_idx + 2]]
            rest = [(d, s) for (d, s) in available_slots if s not in [global_start_idx, global_start_idx + 1, global_start_idx + 2]]
            random.shuffle(morning)
            random.shuffle(rest)
            shuffled_slots = morning + rest
        else:
            shuffled_slots = sorted(available_slots, key=lambda x: random.random())

        for (day, slot_idx) in shuffled_slots:
            if (day, slot_idx) not in occupied[div_name] and (day, slot_idx) not in reserved_fixed[div_name]:
                occupied[div_name].add((day, slot_idx))
                fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))
                th_fac = fac_map.get('theory', '')
                facs = [t for t in teachers if str(t.get('_id')) == th_fac]
                if len(facs) == 0: facs = [random.choice(teachers)]
                th_room = div_room_map.get(div_name) or (random.choice(rooms) if rooms else {"_id": "r_default", "roomNumber": "101"})
                timetable.append({"session": session, "day": day, "slot_idx": slot_idx, "teacher": facs[0], "room": th_room})
                break
                
    timetable.sort(key=lambda x: x['session']['id'])
    return timetable

def copy_individual(individual):
    return [dict(entry) for entry in individual]

def pack_individual(individual, global_start_idx=0, semester=1, start_time=None):
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    by_div_day = {}
    for entry in individual:
        div = entry['session'].get('division', 'DIV-A')
        day = entry['day']
        key = (div, day)
        if key not in by_div_day: by_div_day[key] = []
        by_div_day[key].append(entry)
        
    for (div, day), entries in by_div_day.items():
        fixed_entries = [
            e for e in entries
            if e.get('fixed') or e['session'].get('type') == 'lab_group'
        ]
        non_fixed_entries = [
            e for e in entries
            if not e.get('fixed') and e['session'].get('type') != 'lab_group'
        ]
        
        reserved_slots = set()
        for e in fixed_entries:
            duration = e['session'].get('duration', 1)
            for i in range(duration):
                reserved_slots.add(e['slot_idx'] + i)
                
        def sort_key(e):
            t = 0 if (e['session'].get('type') == 'lab_group' or e['session'].get('type') == 'lab') else 1
            return (t, e.get('slot_idx', 0))
            
        non_fixed_entries.sort(key=sort_key)
        
        day_allowed_indices = [idx for idx in allowed_theory_indices if idx in saturday_valid_indices] if day == 'Saturday' else allowed_theory_indices
        
        current_allowed_pos = 0
        for entry in non_fixed_entries:
            duration = entry['session'].get('duration', 1)
            is_lab = entry['session'].get('type') in ['lab_group', 'lab']
            
            while True:
                if current_allowed_pos >= len(day_allowed_indices):
                    break
                current_idx = day_allowed_indices[current_allowed_pos]
                
                if is_lab and current_idx not in valid_lab_start_indices:
                    current_allowed_pos += 1
                    continue
                    
                fits = True
                for offset in range(duration):
                    chk_idx = current_idx + offset
                    if chk_idx not in day_allowed_indices or chk_idx in reserved_slots:
                        fits = False
                        break
                if fits:
                    break
                current_allowed_pos += 1
            
            if current_allowed_pos < len(day_allowed_indices):
                entry['slot_idx'] = day_allowed_indices[current_allowed_pos]
                current_allowed_pos += duration
                for offset in range(duration):
                    reserved_slots.add(entry['slot_idx'] + offset)
            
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
                
                rm = entry.get('room') or entry.get('labRoom')
                if rm and isinstance(rm, dict):
                    r_id = str(rm.get('_id') or rm.get('roomNumber') or rm.get('labName') or '')
                    if r_id:
                        for offset in range(duration):
                            booked_rooms.add((day, slot_idx + offset, normalize_room_identifier(r_id)))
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

def repair_individual_labs(individual, in_mem_bookings=None, semester=1, start_time=None):
    _, _, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    
    lab_entries = [e for e in individual if e['session'].get('type') == 'lab_group']
    if not lab_entries:
        return individual

    for entry in lab_entries:
        if entry.get('fixed'):
            continue
        
        div_name = entry['session'].get('division', 'DIV-A')
        duration = entry['session'].get('duration', 2)
        sub_session = entry['session'].get('sessions', [{}])[0]
        batch_name = sub_session.get('batch')
        is_full_class = batch_name == 'Full Class'

        other_faculty_time = set()
        other_room_time = set()
        other_batch_time = set()
        other_full_class_slots = set()
        other_division_slots = set()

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

            for off in range(o_dur):
                s_num = o_slot + off
                if not o_is_lab:
                    o_teachers = other.get('teacher', [])
                    o_teachers = o_teachers if isinstance(o_teachers, list) else [o_teachers]
                    for t in o_teachers:
                        t_id = str(t.get('_id') or t.get('id') or '') if isinstance(t, dict) else ''
                        if t_id: other_faculty_time.add((o_day, s_num, t_id))
                    o_rooms = other.get('room', [])
                    o_rooms = o_rooms if isinstance(o_rooms, list) else [o_rooms]
                    for r in o_rooms:
                        r_id = str(r.get('_id') or r.get('id') or r.get('roomNumber') or '') if isinstance(r, dict) else ''
                        if r_id: other_room_time.add((o_day, s_num, normalize_room_identifier(r_id)))
                    other_division_slots.add((o_div, o_day, s_num))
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
                        r_id = str(rm.get('_id') or rm.get('id') or rm.get('roomNumber') or rm.get('labName') or '') if isinstance(rm, dict) else ''
                        if r_id: other_room_time.add((o_day, s_num, normalize_room_identifier(r_id)))

        cur_day = entry['day']
        cur_slot = entry['slot_idx']

        def slot_has_conflict(d, s_idx):
            slots = [(d, s_idx + off) for off in range(duration)]
            if d == 'Saturday' and any(s not in saturday_valid_indices for _, s in slots):
                return True
            for day, slot_num in slots:
                if is_full_class:
                    if (div_name, day, slot_num) in other_full_class_slots or (div_name, day, slot_num) in other_division_slots:
                        return True
                else:
                    if (div_name, batch_name, day, slot_num) in other_batch_time:
                        return True
                    if (div_name, day, slot_num) in other_full_class_slots:
                        return True

                teachers = entry.get('teacher', [])
                for t_grp in teachers:
                    for t in (t_grp if isinstance(t_grp, list) else [t_grp]):
                        t_id = str(t.get('_id') or t.get('id') or '') if isinstance(t, dict) else ''
                        if t_id and (day, slot_num, t_id) in other_faculty_time:
                            return True

                rooms = entry.get('room', [])
                for rm in rooms:
                    r_id = str(rm.get('_id') or rm.get('id') or rm.get('roomNumber') or rm.get('labName') or '') if isinstance(rm, dict) else ''
                    if r_id and (day, slot_num, normalize_room_identifier(r_id)) in other_room_time:
                        return True
            return False

        if slot_has_conflict(cur_day, cur_slot):
            candidate_slots = []
            for d in DAYS:
                for s_idx in valid_lab_start_indices:
                    if not slot_has_conflict(d, s_idx):
                        candidate_slots.append((d, s_idx))
            if candidate_slots:
                candidate_slots.sort(key=lambda x: (1 if x[0] == 'Saturday' else 0, x[1]))
                best_new_slot = candidate_slots[0]
                entry['day'] = best_new_slot[0]
                entry['slot_idx'] = best_new_slot[1]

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

def has_hard_lab_conflicts(individual, in_memory_bookings=None, semester=1, start_time=None):
    detail = get_hard_lab_conflict_detail(individual, in_memory_bookings, semester, start_time)
    if detail:
        print(f"[LAB_CONFLICT_CHECK] {detail}")
        return True
    return False

def calculate_fitness(individual, teachers, faculty_max_workloads, global_start_idx=0, semester=1, start_time=None, in_memory_bookings=None):
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    pack_individual(individual, global_start_idx, semester, start_time)
    conflicts = 0
    faculty_time = {}
    room_time = {}
    division_time = {}
    day_slots = {}
    batch_time = {}
    division_lab_slots = {}
    division_lab_counts = {}
    division_full_class_slots = {}
    for entry in individual:
        if entry['session'].get('type') != 'lab_group':
            continue
        div = entry['session'].get('division', 'DIV-A')
        duration = entry['session'].get('duration', 1)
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
                range_allowed = [s for s in allowed_theory_indices if min_s <= s <= max_s and s != 4]
                gaps = len(set(range_allowed) - present_slots)
                conflicts += gaps * 50000
                if len(set(slots)) > MAX_DAILY_WORKING_HOURS + 2:
                    conflicts += 10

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

def mutate(individual, teachers, rooms, global_start_idx=0, mutation_rate=0.1, semester=1, div_room_map=None, start_time=None):
    if random.random() > mutation_rate: return individual
    idx1 = random.randrange(len(individual))
    if individual[idx1].get('fixed'): return individual
    
    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(semester, start_time)
    
    div_name = individual[idx1]['session'].get('division', 'DIV-A')
    available_slots = [(d, s) for d in DAYS for s in allowed_theory_indices if not (d == 'Saturday' and s not in saturday_valid_indices)]
    if individual[idx1]['session']['type'] == 'lab_group':
        available_slots = [(d, s) for d, s in available_slots if s in valid_lab_start_indices]
    
    if available_slots:
        new_slot = random.choice(available_slots)
        individual[idx1]['day'], individual[idx1]['slot_idx'] = new_slot[0], new_slot[1]
        if individual[idx1]['session']['type'] != 'lab_group' and individual[idx1]['session']['type'] != 'elective_group':
            if div_room_map and div_room_map.get(div_name):
                individual[idx1]['room'] = div_room_map.get(div_name)
            elif rooms:
                individual[idx1]['room'] = random.choice(rooms)
            
    return individual

def run_genetic_algorithm(sessions, teachers, faculty_mapping, rooms, fixed_timings, faculty_max_workloads, global_start_idx=0, semester=1, entry_mode="dynamic", divisions_info=None, start_time=None, in_memory_bookings=None, program="UG"):
    POPULATION_SIZE = 100 
    GENERATIONS = 300

    div_names = list(set(s.get('division', 'DIV-A') for s in sessions))
    div_info_list = divisions_info or [{'name': d} for d in div_names]
    div_room_map = {}
    for idx, d in enumerate(div_info_list):
        d_name = d.get('name', f'DIV-{idx}')
        div_room_map[d_name] = match_room_for_division(d, rooms, idx)

    population = [create_individual(sessions, teachers, faculty_mapping, rooms, fixed_timings, global_start_idx, semester, entry_mode, divisions_info, start_time, program, in_memory_bookings) for _ in range(POPULATION_SIZE)]
    best_individual = None
    best_fitness = float('inf')
    for generation in range(GENERATIONS):
        population.sort(key=lambda x: calculate_fitness(x, teachers, faculty_max_workloads, global_start_idx, semester, start_time, in_memory_bookings))
        current_best = calculate_fitness(population[0], teachers, faculty_max_workloads, global_start_idx, semester, start_time, in_memory_bookings)
        if current_best < best_fitness:
            best_individual = copy_individual(population[0])
            best_fitness = current_best
        if best_fitness == 0: break
        next_generation = [copy_individual(ind) for ind in population[:2]]
        while len(next_generation) < POPULATION_SIZE:
            parent1, parent2 = random.choice(population[:10]), random.choice(population[:10])
            child = crossover(parent1, parent2)
            child = mutate(child, teachers, rooms, global_start_idx, 0.1, semester, div_room_map, start_time)
            next_generation.append(child)
        population = next_generation
    if best_individual:
        best_individual = repair_individual_labs(best_individual, in_memory_bookings, semester, start_time)
    return best_individual

def auto_schedule_electives(elective_groups, request, divs, global_start_idx, allowed_theory_indices, saturday_valid_indices, in_mem_bookings):
    if not elective_groups:
        return
    if request.fixedTimings is None:
        request.fixedTimings = {}

    DAYS_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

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

    # Preference ranking for slots:
    # "preferably in the morning slots or the last available period of the same day"
    def get_slot_priority(day, s_idx):
        day_penalty = 0 if day != 'Saturday' else 15
        if day != 'Saturday':
            if s_idx == global_start_idx:
                return 10 + day_penalty
            elif s_idx == 6:  # Last period on weekday
                return 12 + day_penalty
            elif s_idx == global_start_idx + 1:
                return 20 + day_penalty
            elif s_idx == 5:
                return 30 + day_penalty
            else:
                return 100 + day_penalty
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

    booked_teachers = in_mem_bookings.get('teachers', set())
    booked_rooms = in_mem_bookings.get('rooms', set())

    for group_name, group_subs in elective_groups.items():
        # Check if already manually fixed
        has_manual = False
        first_div = divs[0]['name'] if divs else 'DIV-A'
        first_div_fixed = request.fixedTimings.get(first_div, {})
        for s in group_subs:
            s_id = str(s.get('_id'))
            if any(not timing.get('batch') for timing in first_div_fixed.get(s_id, [])):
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

        # Pass 1: Try to pick slots on different days
        for day, s_idx, score in candidate_slots:
            if len(chosen_slots) >= hours_needed:
                break
            if day in chosen_days:
                continue
            if (day, s_idx) in assigned_elective_slots_overall:
                continue

            div_conflict = any((day, s_idx) in reserved_slots_per_div[d['name']] for d in divs)
            if div_conflict:
                continue

            teacher_conflict = False
            slot_teachers = set()
            for s in group_subs:
                s_id = str(s.get('_id'))
                mapped_th = None
                for d in divs:
                    fac_map = request.facultyMapping.get(d['name'], {}).get(s_id, request.facultyMapping.get(s_id, {}))
                    if isinstance(fac_map, dict) and fac_map.get('theory'):
                        mapped_th = str(fac_map['theory'])
                        break
                    elif isinstance(fac_map, str) and fac_map:
                        mapped_th = fac_map
                        break
                if mapped_th:
                    if (day, s_idx, mapped_th) in booked_teachers or mapped_th in slot_teachers:
                        teacher_conflict = True
                        break
                    slot_teachers.add(mapped_th)
            if teacher_conflict:
                continue

            free_rooms = 0
            for r in request.rooms:
                r_id = str(r.get('_id') or r.get('roomNumber') or '')
                norm_r = normalize_room_identifier(r_id)
                if (day, s_idx, norm_r) not in booked_rooms:
                    free_rooms += 1
            if free_rooms < len(group_subs):
                continue

            chosen_slots.append((day, s_idx))
            chosen_days.add(day)
            for t_id in slot_teachers:
                booked_teachers.add((day, s_idx, t_id))

        # Pass 2: If needed more slots, allow multiple slots on the same day if necessary
        if len(chosen_slots) < hours_needed:
            for day, s_idx, score in candidate_slots:
                if len(chosen_slots) >= hours_needed:
                    break
                if (day, s_idx) in chosen_slots or (day, s_idx) in assigned_elective_slots_overall:
                    continue
                div_conflict = any((day, s_idx) in reserved_slots_per_div[d['name']] for d in divs)
                if div_conflict:
                    continue
                teacher_conflict = False
                slot_teachers = set()
                for s in group_subs:
                    s_id = str(s.get('_id'))
                    mapped_th = None
                    for d in divs:
                        fac_map = request.facultyMapping.get(d['name'], {}).get(s_id, request.facultyMapping.get(s_id, {}))
                        if isinstance(fac_map, dict) and fac_map.get('theory'):
                            mapped_th = str(fac_map['theory'])
                            break
                        elif isinstance(fac_map, str) and fac_map:
                            mapped_th = fac_map
                            break
                    if mapped_th:
                        if (day, s_idx, mapped_th) in booked_teachers or mapped_th in slot_teachers:
                            teacher_conflict = True
                            break
                        slot_teachers.add(mapped_th)
                if teacher_conflict:
                    continue

                free_rooms = 0
                for r in request.rooms:
                    r_id = str(r.get('_id') or r.get('roomNumber') or '')
                    norm_r = normalize_room_identifier(r_id)
                    if (day, s_idx, norm_r) not in booked_rooms:
                        free_rooms += 1
                if free_rooms < len(group_subs):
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
    print("DEBUG_SOLVER request.teachers count:", len(request.teachers))
    sessions = []
    divs = request.divisions if request.divisions else [{"name": "DIV-A", "strength": 60}]
    
    for div in divs:
        div_name = div['name']
        div_lab_subs = [
            sub for sub in request.subjects
            if (sub.get("practicalHours", 0) > 0 or sub.get("subjectType") == "lab")
            and 'minor' not in sub.get('subjectName', '').lower()
        ]
        
        full_class_labs = []
        regular_labs = []
        
        for sub in div_lab_subs:
            sub_id = str(sub.get('_id'))
            sub_name = sub.get('subjectName', '').lower()
            sub_code = str(sub.get('subjectCode', '')).upper()
            is_math_lab = (request.semester in [1, 2]) and ('mathematic' in sub_name or 'math' in sub_name)
            is_major_project = (request.semester == 7) and ('22UCSL702' in sub_code or 'major project' in sub_name)
            is_full_class = sub.get('isFullClassLab', False) or is_math_lab or is_major_project
            
            if is_full_class:
                full_class_labs.append(sub)
            else:
                regular_labs.append(sub)
                
        div_match = re.search(r'([A-Za-z])', str(div_name).replace('DIV', '').replace('div', '').replace('Section', '').replace('section', ''))
        div_letter = div_match.group(1).upper() if div_match else ('B' if 'B' in str(div_name).upper() else 'A')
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
            if (s.get("lectureHours", 0) + s.get("tutorialHours", 0) > 0) 
            or ('minor' in s.get('subjectName', '').lower()) 
            or (s.get("practicalHours", 0) == 0 and s.get("subjectType") != "lab")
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
                th_count = sub.get("lectureHours", 0) + sub.get("tutorialHours", 0)
                if th_count == 0 and sub.get("practicalHours", 0) == 0:
                    th_count = sub.get("credits", 3)
                for i in range(th_count):
                    sessions.append({"id": f"{div_name}_{sub.get('_id')}_th_{i}", "subject": sub, "type": "theory", "duration": 1, "division": div_name})

        for group_name, group_subs in elective_groups.items():
            max_hrs = 1
            for s in group_subs:
                hrs = s.get("lectureHours", 0) + s.get("tutorialHours", 0)
                if hrs == 0 and s.get("practicalHours", 0) == 0:
                    hrs = s.get("credits", 3)
                if hrs > max_hrs:
                    max_hrs = hrs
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
                    
    req_start_time = request.startTime
    if not req_start_time and request.timetableRules:
        req_start_time = request.timetableRules.get('college_start_time')

    global_start_idx, allowed_theory_indices, valid_lab_start_indices, saturday_valid_indices = get_semester_timing_config(request.semester, req_start_time)
    
    in_mem_bookings = extract_in_memory_bookings(request.inMemoryTimetables)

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
        getattr(request, 'program', 'UG')
    )
    pack_individual(best_individual, global_start_idx, request.semester, req_start_time)
    best_fitness = calculate_fitness(best_individual, request.teachers, request.facultyMaxWorkloads, global_start_idx, request.semester, req_start_time, in_mem_bookings)
    expected_lab_sessions = sum(1 for session in sessions if session.get('type') == 'lab_group')
    scheduled_lab_sessions = sum(
        1 for entry in best_individual if entry.get('session', {}).get('type') == 'lab_group'
    )
    if scheduled_lab_sessions != expected_lab_sessions:
        raise HTTPException(
            status_code=422,
            detail='Unable to schedule every lab session with the selected batch, faculty, room, and timing constraints'
        )
    best_individual = repair_individual_labs(best_individual, in_mem_bookings, request.semester, req_start_time)
    pack_individual(best_individual, global_start_idx, request.semester, req_start_time)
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
                    "faculty": entry.get('faculty', []),
                    "room": entry['room'],
                    "type": "lab",
                    "duration": 2,
                    "startTime": slot,
                    "endTime": end_slot_time,
                    "batch": {"batchName": " / ".join(batches) if batches else "Full Class"},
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
            end_slot_time = THEORY_END_TIMES.get(entry['slot_idx'], "16:30")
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
                        "subjectCode": s_code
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
            
            end_slot_time = THEORY_END_TIMES.get(entry['slot_idx'], "16:30")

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
