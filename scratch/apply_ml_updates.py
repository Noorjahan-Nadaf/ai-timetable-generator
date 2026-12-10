import re

with open('timetable-ml-engine/main.py', 'r', encoding='utf-8') as f:
    content = f.read()

# 1. Update select_lab_room_for_subsession signature and room offset
old_select_def = "def select_lab_room_for_subsession(subject, labs_config, used_room_ids=None, required_capacity=30):"
new_select_def = "def select_lab_room_for_subsession(subject, labs_config, used_room_ids=None, required_capacity=30, div_offset=0):"
assert old_select_def in content, "old_select_def not found"
content = content.replace(old_select_def, new_select_def, 1)

old_picked = "picked = matching[0]"
new_picked = "picked = matching[div_offset % len(matching)]"
assert old_picked in content, "old_picked not found"
content = content.replace(old_picked, new_picked, 1)

# 2. In build_dynamic_rotating_lab_groups, pass div_offset based on div_letter
old_bld_sem1 = """        if chem_sub and pop_sub:
            batches = [f"{div_letter}1", f"{div_letter}2"]
            # Slot Session 0: A1 gets Chem, A2 gets POP
            used_rooms_0 = set()
            chem_room_0 = select_lab_room_for_subsession(chem_sub, labs_config, used_rooms_0)
            pop_room_0 = select_lab_room_for_subsession(pop_sub, labs_config, used_rooms_0)"""

new_bld_sem1 = """        div_offset = 0 if div_letter == 'A' else 2
        if chem_sub and pop_sub:
            batches = [f"{div_letter}1", f"{div_letter}2"]
            # Slot Session 0: A1 gets Chem, A2 gets POP
            used_rooms_0 = set()
            chem_room_0 = select_lab_room_for_subsession(chem_sub, labs_config, used_rooms_0, div_offset=div_offset)
            pop_room_0 = select_lab_room_for_subsession(pop_sub, labs_config, used_rooms_0, div_offset=div_offset)"""

assert old_bld_sem1 in content, "old_bld_sem1 not found"
content = content.replace(old_bld_sem1, new_bld_sem1, 1)

old_bld_sem1_slot1 = """            used_rooms_1 = set()
            pop_room_1 = select_lab_room_for_subsession(pop_sub, labs_config, used_rooms_1)
            chem_room_1 = select_lab_room_for_subsession(chem_sub, labs_config, used_rooms_1)"""

new_bld_sem1_slot1 = """            used_rooms_1 = set()
            pop_room_1 = select_lab_room_for_subsession(pop_sub, labs_config, used_rooms_1, div_offset=div_offset)
            chem_room_1 = select_lab_room_for_subsession(chem_sub, labs_config, used_rooms_1, div_offset=div_offset)"""

assert old_bld_sem1_slot1 in content, "old_bld_sem1_slot1 not found"
content = content.replace(old_bld_sem1_slot1, new_bld_sem1_slot1, 1)

# In Sem 3 rotating labs:
old_bld_sem3 = """        if ds_sub and dsys_sub and unix_sub:
            rot_subs = [ds_sub, dsys_sub, unix_sub]
            batches = [f"{div_letter}1", f"{div_letter}2", f"{div_letter}3"]
            K = 3

            for slot_i in range(K):
                used_rooms = set()
                slot_sub_sessions = []
                for b_i in range(K):
                    sub_for_batch = rot_subs[(b_i + slot_i) % K]
                    room_for_sub = select_lab_room_for_subsession(sub_for_batch, labs_config, used_rooms)"""

new_bld_sem3 = """        div_offset = 0 if div_letter == 'A' else 2
        if ds_sub and dsys_sub and unix_sub:
            rot_subs = [ds_sub, dsys_sub, unix_sub]
            batches = [f"{div_letter}1", f"{div_letter}2", f"{div_letter}3"]
            K = 3

            for slot_i in range(K):
                used_rooms = set()
                slot_sub_sessions = []
                for b_i in range(K):
                    sub_for_batch = rot_subs[(b_i + slot_i) % K]
                    room_for_sub = select_lab_room_for_subsession(sub_for_batch, labs_config, used_rooms, div_offset=div_offset)"""

assert old_bld_sem3 in content, "old_bld_sem3 not found"
content = content.replace(old_bld_sem3, new_bld_sem3, 1)

# In Sem 5 rotating labs:
old_bld_sem5 = """        if dbms_sub and python_sub:
            batches = [f"{div_letter}1", f"{div_letter}2"]
            used_rooms_0 = set()
            dbms_room_0 = select_lab_room_for_subsession(dbms_sub, labs_config, used_rooms_0)
            py_room_0 = select_lab_room_for_subsession(python_sub, labs_config, used_rooms_0)"""

new_bld_sem5 = """        div_offset = 0 if div_letter == 'A' else 2
        if dbms_sub and python_sub:
            batches = [f"{div_letter}1", f"{div_letter}2"]
            used_rooms_0 = set()
            dbms_room_0 = select_lab_room_for_subsession(dbms_sub, labs_config, used_rooms_0, div_offset=div_offset)
            py_room_0 = select_lab_room_for_subsession(python_sub, labs_config, used_rooms_0, div_offset=div_offset)"""

assert old_bld_sem5 in content, "old_bld_sem5 not found"
content = content.replace(old_bld_sem5, new_bld_sem5, 1)

old_bld_sem5_slot1 = """            used_rooms_1 = set()
            py_room_1 = select_lab_room_for_subsession(python_sub, labs_config, used_rooms_1)
            dbms_room_1 = select_lab_room_for_subsession(dbms_sub, labs_config, used_rooms_1)"""

new_bld_sem5_slot1 = """            used_rooms_1 = set()
            py_room_1 = select_lab_room_for_subsession(python_sub, labs_config, used_rooms_1, div_offset=div_offset)
            dbms_room_1 = select_lab_room_for_subsession(dbms_sub, labs_config, used_rooms_1, div_offset=div_offset)"""

assert old_bld_sem5_slot1 in content, "old_bld_sem5_slot1 not found"
content = content.replace(old_bld_sem5_slot1, new_bld_sem5_slot1, 1)

# In Sem 7 CNS lab:
old_bld_sem7 = """        if cns_sub:
            cns_batches = [f"{div_letter}1", f"{div_letter}2", f"{div_letter}3"]
            for b_name in cns_batches:
                r = select_lab_room_for_subsession(cns_sub, labs_config)"""

new_bld_sem7 = """        div_offset = 0 if div_letter == 'A' else 2
        if cns_sub:
            cns_batches = [f"{div_letter}1", f"{div_letter}2", f"{div_letter}3"]
            for b_name in cns_batches:
                r = select_lab_room_for_subsession(cns_sub, labs_config, div_offset=div_offset)"""

assert old_bld_sem7 in content, "old_bld_sem7 not found"
content = content.replace(old_bld_sem7, new_bld_sem7, 1)

# 3. Requirement 1: 1 theory credit = 1 hour = 1 separate Day & Time slot.
# Replace compulsory_subs loop in generate_timetable so each theory credit is 1 separate 1-hour slot
old_compulsory_loop = """        for sub in compulsory_subs:
            is_minor = 'minor' in sub.get('subjectName', '').lower()
            is_manual_s1_4 = (request.entryMode == 'dynamic') and is_math_chem_phys(sub, request.semester)
            if is_minor:
                sessions.append({"id": f"{div_name}_{sub.get('_id')}_minor", "subject": sub, "type": "theory", "duration": 2, "division": div_name})
            elif is_manual_s1_4:
                th_count = sub.get("lectureHours", 0) + sub.get("tutorialHours", 0)
                if th_count == 0 and sub.get("practicalHours", 0) == 0:
                    th_count = sub.get("credits", 4)
                # Semesters 1-4 Mathematics, Chemistry, and Physics sessions occupy exactly 2 consecutive hours
                num_sessions = max(1, math.ceil(th_count / 2))
                for i in range(num_sessions):
                    sessions.append({
                        "id": f"{div_name}_{sub.get('_id')}_th_manual_{i}",
                        "subject": sub,
                        "type": "theory",
                        "duration": 2,
                        "division": div_name
                    })
            else:
                th_count = sub.get("lectureHours", 0) + sub.get("tutorialHours", 0)
                if th_count == 0 and sub.get("practicalHours", 0) == 0:
                    th_count = sub.get("credits", 3)
                for i in range(th_count):
                    sessions.append({"id": f"{div_name}_{sub.get('_id')}_th_{i}", "subject": sub, "type": "theory", "duration": 1, "division": div_name})"""

new_compulsory_loop = """        for sub in compulsory_subs:
            is_minor = 'minor' in sub.get('subjectName', '').lower()
            if is_minor:
                sessions.append({"id": f"{div_name}_{sub.get('_id')}_minor", "subject": sub, "type": "theory", "duration": 2, "division": div_name})
            else:
                # 1 theory credit = 1 hour = 1 separate Day & Time slot
                th_count = sub.get("lectureHours", 0) + sub.get("tutorialHours", 0)
                if th_count == 0 and sub.get("practicalHours", 0) == 0:
                    th_count = sub.get("credits", 3)
                for i in range(th_count):
                    sessions.append({
                        "id": f"{div_name}_{sub.get('_id')}_th_{i}",
                        "subject": sub,
                        "type": "theory",
                        "duration": 1,
                        "division": div_name
                    })"""

assert old_compulsory_loop in content, "old_compulsory_loop not found"
content = content.replace(old_compulsory_loop, new_compulsory_loop, 1)

# 4. In create_individual: distribute theory sessions across distinct days
old_theory_distrib = """    for session in non_fixed_theories:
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
            shuffled_slots = sorted(available_slots, key=lambda x: random.random())"""

new_theory_distrib = """    subject_days_used = {div['name']: {} for div in divisions}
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

        if is_audit:
            after_lunch = [(d, s) for (d, s) in available_slots if s in [6, 5]]
            after_lunch.sort(key=lambda x: (1 if x[0] in used_days else 0, 0 if x[1] == 6 else 1, random.random()))
            before_lunch = [sl for sl in available_slots if sl[1] not in [6, 5]]
            before_lunch.sort(key=lambda x: (1 if x[0] in used_days else 0, random.random()))
            shuffled_slots = after_lunch + before_lunch
        elif is_math and int(semester) in [1, 2, 3, 4]:
            morning = [(d, s) for (d, s) in available_slots if s in [global_start_idx, global_start_idx + 1, global_start_idx + 2]]
            morning.sort(key=lambda x: (1 if x[0] in used_days else 0, random.random()))
            rest = [(d, s) for (d, s) in available_slots if s not in [global_start_idx, global_start_idx + 1, global_start_idx + 2]]
            rest.sort(key=lambda x: (1 if x[0] in used_days else 0, random.random()))
            shuffled_slots = morning + rest
        else:
            shuffled_slots = sorted(available_slots, key=lambda x: (1 if x[0] in used_days else 0, random.random()))"""

assert old_theory_distrib in content, "old_theory_distrib not found"
content = content.replace(old_theory_distrib, new_theory_distrib, 1)

# In placement success, record used day
old_place_success = """            if can_place:
                for offset in range(dur):
                    occupied[div_name].add((day, slot_idx + offset))
                fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))"""

new_place_success = """            if can_place:
                for offset in range(dur):
                    occupied[div_name].add((day, slot_idx + offset))
                used_days.add(day)
                fac_map = faculty_mapping.get(div_name, {}).get(sub_id, faculty_mapping.get(sub_id, {}))"""

assert old_place_success in content, "old_place_success not found"
content = content.replace(old_place_success, new_place_success, 1)

# 5. In pack_individual: handle afternoon lab days cleanly
old_pack_inner = """        current_allowed_pos = 0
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
                    reserved_slots.add(entry['slot_idx'] + offset)"""

new_pack_inner = """        has_afternoon_lab = any(s in reserved_slots for s in [5, 6])
        has_morning_lab = any(s in reserved_slots for s in [0, 1, 2, 3])
        
        pre_lunch_allowed = [s for s in day_allowed_indices if s < 5 and s != (4 if global_start_idx == 0 else -1)]
        if has_afternoon_lab and not has_morning_lab and len(non_fixed_entries) <= len(pre_lunch_allowed) and len(non_fixed_entries) > 0:
            chosen_start_pos = len(pre_lunch_allowed) - len(non_fixed_entries)
            target_slots = pre_lunch_allowed[chosen_start_pos:]
            for idx, entry in enumerate(non_fixed_entries):
                entry['slot_idx'] = target_slots[idx]
                reserved_slots.add(target_slots[idx])
        else:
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
                        reserved_slots.add(entry['slot_idx'] + offset)"""

assert old_pack_inner in content, "old_pack_inner not found"
content = content.replace(old_pack_inner, new_pack_inner, 1)

# 6. In calculate_fitness: range_allowed handles is_8am
old_gap_calc = """                range_allowed = [s for s in allowed_theory_indices if min_s <= s <= max_s and s != 4]
                gaps = len(set(range_allowed) - present_slots)
                conflicts += gaps * 50000"""

new_gap_calc = """                is_8am = (global_start_idx == 0)
                if is_8am:
                    range_allowed = [s for s in allowed_theory_indices if min_s <= s <= max_s and s != 4]
                else:
                    range_allowed = [s for s in allowed_theory_indices if min_s <= s <= max_s]
                gaps = len(set(range_allowed) - present_slots)
                conflicts += gaps * 50000"""

assert old_gap_calc in content, "old_gap_calc not found"
content = content.replace(old_gap_calc, new_gap_calc, 1)

# 7. In _generate_timetable_internal: recalculate best_fitness after repair and pack
old_post_repair = """    best_individual = repair_individual_labs(best_individual, in_mem_bookings, request.semester, req_start_time)
    pack_individual(best_individual, global_start_idx, request.semester, req_start_time)
    lab_clash_detail = get_hard_lab_conflict_detail(best_individual, in_mem_bookings, request.semester, req_start_time)"""

new_post_repair = """    best_individual = repair_individual_labs(best_individual, in_mem_bookings, request.semester, req_start_time)
    pack_individual(best_individual, global_start_idx, request.semester, req_start_time)
    best_fitness = calculate_fitness(best_individual, request.teachers, request.facultyMaxWorkloads, global_start_idx, request.semester, req_start_time, in_mem_bookings)
    lab_clash_detail = get_hard_lab_conflict_detail(best_individual, in_mem_bookings, request.semester, req_start_time)"""

assert old_post_repair in content, "old_post_repair not found"
content = content.replace(old_post_repair, new_post_repair, 1)

with open('timetable-ml-engine/main.py', 'w', encoding='utf-8') as f:
    f.write(content)

print("timetable-ml-engine/main.py successfully updated with all requirements!")
