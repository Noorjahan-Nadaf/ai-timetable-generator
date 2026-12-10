import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import main as solver


def _make_rooms():
    return [
        {"_id": "r1", "roomNumber": "301", "capacity": 70},
        {"_id": "r2", "roomNumber": "302", "capacity": 70},
        {"_id": "r3", "roomNumber": "303", "capacity": 70},
        {"_id": "r4", "roomNumber": "304", "capacity": 70},
    ]


def _make_labs_config():
    return [
        {"_id": "lab1", "id": "lab1", "labName": "CCF Lab 1", "labType": "computer", "capacity": 35, "supportedSubjects": []},
        {"_id": "lab2", "id": "lab2", "labName": "CCF Lab 2", "labType": "computer", "capacity": 35, "supportedSubjects": []},
        {"_id": "lab3", "id": "lab3", "labName": "CCF Lab 3", "labType": "computer", "capacity": 35, "supportedSubjects": []},
        {"_id": "lab4", "id": "lab4", "labName": "Project Lab Full", "labType": "computer", "capacity": 70, "supportedSubjects": []},
    ]


def _make_teachers():
    cse_teachers = [
        {"_id": f"t_cse_{i}", "name": f"Prof. CSE {i}", "department": "CSE", "maxWorkloadPerWeek": 16}
        for i in range(1, 15)
    ]
    phys_teachers = [
        {"_id": "t_phys_1", "name": "Dr. Bahubali K M", "department": "Physics", "maxWorkloadPerWeek": 16},
        {"_id": "t_phys_2", "name": "Dr. Malathi", "department": "Physics", "maxWorkloadPerWeek": 16},
    ]
    pe_teachers = [
        {"_id": "t_pe_manjutha", "name": "Manjutha", "department": "Physical Education", "maxWorkloadPerWeek": 16},
    ]
    return cse_teachers + phys_teachers + pe_teachers


def test_pe_yoga_and_physics_domain_isolation():
    pe_sub = {"_id": "sub_pe", "subjectName": "Physical Education and Yoga", "subjectCode": "22UPYK509", "department": "CSE", "semester": 5}
    phys_sub = {"_id": "sub_phys", "subjectName": "Physics for CSE Stream", "subjectCode": "22PHYS22", "department": "CSE", "semester": 2}
    pe_sem2 = {"_id": "sub_pe2", "subjectName": "Physical Education and Yoga", "subjectCode": "22UPYK209", "department": "CSE", "semester": 2}

    assert solver.classify_subject_domain(pe_sub) == "physical_education"
    assert solver.classify_subject_domain(phys_sub) == "physics"
    assert solver.is_math_chem_phys(pe_sem2, 2) is False
    assert solver.is_math_chem_phys(phys_sub, 2) is True

    teachers = _make_teachers()
    picked_pe = solver.pick_eligible_free_faculty(teachers, pe_sub, set(), {}, {t["_id"]: 16 for t in teachers}, hours_needed=1)
    assert picked_pe is not None
    assert picked_pe["name"] == "Manjutha"
    assert picked_pe["department"] == "Physical Education"

    picked_phys = solver.pick_eligible_free_faculty(teachers, phys_sub, set(), {}, {t["_id"]: 16 for t in teachers}, hours_needed=1)
    assert picked_phys is not None
    assert picked_phys["department"] == "Physics"


def test_manual_lab_assistant_1_unix_and_python_labs():
    teachers = _make_teachers()
    # Sem 3 Unix Shell Programming manual Lab Assistant 1 per batch
    s_dsa = {"_id": "dsa", "subjectCode": "22UCSC300", "subjectName": "Data Structures and Applications", "semester": 3, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 1, "credits": 4, "subjectType": "theory", "numberOfBatches": 3}
    s_dsys = {"_id": "dsys", "subjectCode": "22UCSC301", "subjectName": "Digital Systems and Computer Architecture", "semester": 3, "lectureHours": 3, "tutorialHours": 0, "practicalHours": 1, "credits": 3, "subjectType": "theory", "numberOfBatches": 3}
    s_unix = {"_id": "unix", "subjectCode": "22UCSE321", "subjectName": "Unix Shell Programming", "semester": 3, "lectureHours": 0, "tutorialHours": 0, "practicalHours": 1, "credits": 1, "subjectType": "lab", "numberOfBatches": 3}

    req = solver.GenerationRequest(
        subjects=[s_dsa, s_dsys, s_unix],
        teachers=teachers,
        rooms=_make_rooms(),
        constraints={},
        facultyMapping={
            "DIV-A": {
                "dsa": {"theory": "t_cse_1", "lab": ["t_cse_1", "t_cse_2"]},
                "dsys": {"theory": "t_cse_3", "lab": ["t_cse_3", "t_cse_4"]},
                "unix": {"theory": "", "lab": ["", ""]},
            }
        },
        divisions=[{"name": "DIV-A", "strength": 60, "assignedRoom": "301"}],
        facultyMaxWorkloads={t["_id"]: 16 for t in teachers},
        fixedTimings={
            "DIV-A": {
                "unix": [
                    {"day": "", "time": "", "batch": "A1", "labAssistants": ["t_cse_5", "t_cse_6"]},
                    {"day": "", "time": "", "batch": "A2", "labAssistants": ["t_cse_7", "t_cse_8"]},
                    {"day": "", "time": "", "batch": "A3", "labAssistants": ["t_cse_9", "t_cse_10"]},
                ]
            }
        },
        entryMode="dynamic",
        semester=3,
        labsConfig=_make_labs_config(),
        program="UG",
    )
    res = solver.generate_timetable(req)
    assert res["message"] == "Conflicts: 0"
    unix_entries = [e for e in res["rawSchedules"]["DIV-A"] if e["subject"]["_id"] == "unix"]
    assert len(unix_entries) == 3
    by_batch = {e["batch"]["batchName"]: {f["_id"] for f in e["faculty"]} for e in unix_entries}
    assert by_batch["A1"] == {"t_cse_5", "t_cse_6"}
    assert by_batch["A2"] == {"t_cse_7", "t_cse_8"}
    assert by_batch["A3"] == {"t_cse_9", "t_cse_10"}


def test_minor_project_and_pe_yoga_sem5_lowest_priority_end_of_day():
    teachers = _make_teachers()
    s_se = {"_id": "se", "subjectCode": "22UCSC500", "subjectName": "Software Engineering and Project Management", "semester": 5, "lectureHours": 3, "tutorialHours": 0, "practicalHours": 0, "credits": 3, "subjectType": "project"}
    s_dbms = {"_id": "dbms", "subjectCode": "22UCSC501", "subjectName": "Database Management Systems", "semester": 5, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 1, "credits": 4, "subjectType": "theory", "numberOfBatches": 3}
    s_os = {"_id": "os", "subjectCode": "22UCSC502", "subjectName": "Computer Networks", "semester": 5, "lectureHours": 3, "tutorialHours": 0, "practicalHours": 0, "credits": 3, "subjectType": "theory"}
    s_py = {"_id": "py", "subjectCode": "22UCSL503", "subjectName": "Python Programming Laboratory", "semester": 5, "lectureHours": 0, "tutorialHours": 0, "practicalHours": 1, "credits": 1, "subjectType": "lab", "numberOfBatches": 3}
    s_minor = {"_id": "minor1", "subjectCode": "22UCSL505", "subjectName": "Minor Project – I", "semester": 5, "lectureHours": 0, "tutorialHours": 2, "practicalHours": 0, "credits": 2, "subjectType": "project"}
    s_pe = {"_id": "pe5", "subjectCode": "22UPYK509", "subjectName": "Physical Education and Yoga", "semester": 5, "lectureHours": 1, "tutorialHours": 0, "practicalHours": 0, "credits": 1, "subjectType": "theory"}

    req = solver.GenerationRequest(
        subjects=[s_se, s_dbms, s_os, s_py, s_minor, s_pe],
        teachers=teachers,
        rooms=_make_rooms(),
        constraints={},
        facultyMapping={
            "DIV-A": {
                "se": {"theory": "t_cse_1", "lab": ["", ""]},
                "dbms": {"theory": "t_cse_2", "lab": ["t_cse_2", "t_cse_3"]},
                "os": {"theory": "t_cse_4", "lab": ["", ""]},
                "py": {"theory": "", "lab": ["", ""]},
                "minor1": {"theory": "", "lab": ["", ""]},
                "pe5": {"theory": "t_pe_manjutha", "lab": ["", ""]},
            }
        },
        divisions=[{"name": "DIV-A", "strength": 60, "assignedRoom": "301"}],
        facultyMaxWorkloads={t["_id"]: 16 for t in teachers},
        fixedTimings={
            "DIV-A": {
                "py": [
                    {"day": "", "time": "", "batch": "A1", "labAssistants": ["t_cse_6", "t_cse_7"]},
                    {"day": "", "time": "", "batch": "A2", "labAssistants": ["t_cse_8", "t_cse_9"]},
                    {"day": "", "time": "", "batch": "A3", "labAssistants": ["t_cse_10", "t_cse_11"]},
                ],
                "minor1": [
                    {"day": "", "time": "", "batch": "Full Class", "labAssistants": ["t_cse_5", "t_cse_12"]},
                ],
            }
        },
        entryMode="dynamic",
        semester=5,
        labsConfig=_make_labs_config(),
        program="UG",
    )
    res = solver.generate_timetable(req)
    assert res["message"] == "Conflicts: 0"
    sched = res["rawSchedules"]["DIV-A"]

    minor_entries = [e for e in sched if e["subject"]["_id"] == "minor1"]
    assert len(minor_entries) == 1
    assert minor_entries[0]["type"] == "lab"
    assert (minor_entries[0]["startTime"], minor_entries[0]["endTime"]) in (("14:30", "16:30"), ("10:30", "12:30"))
    assert {f["_id"] for f in minor_entries[0]["faculty"]} == {"t_cse_5", "t_cse_12"}
    assert minor_entries[0]["labRoom"] is not None

    # Confirm zero unnecessary daytime gaps on every day in DIV-A matrix
    days_grid = res["matrix"]["DIV-A"]["days"]
    for d_name, slot_map in days_grid.items():
        occ = [i for i, st in enumerate(solver.SLOTS) if slot_map.get(st) is not None]
        if occ:
            mn, mx = min(occ), max(occ)
            allowed = [i for i in range(mn, mx + 1) if i != 4]
            assert all(i in occ for i in allowed), f"Unexpected gap on {d_name}: occ={occ}"

    # Confirm no regular classes are scheduled AFTER Minor Project on that same day
    m_day = minor_entries[0]["day"]
    m_start = minor_entries[0]["startTime"]
    same_day_starts = [e["startTime"] for e in sched if e["day"] == m_day and e["subject"]["_id"] != "minor1"]
    assert all(solver.SLOTS.index(st) < solver.SLOTS.index(m_start) for st in same_day_starts)

    # Confirm Python Lab manual assistants were applied
    py_entries = [e for e in sched if e["subject"]["_id"] == "py"]
    assert len(py_entries) == 3
    by_b = {e["batch"]["batchName"]: {f["_id"] for f in e["faculty"]} for e in py_entries}
    assert by_b["A1"] == {"t_cse_6", "t_cse_7"}
    assert by_b["A2"] == {"t_cse_8", "t_cse_9"}
    assert by_b["A3"] == {"t_cse_10", "t_cse_11"}


def test_major_project_sem7_full_class_assistants_and_last_periods():
    teachers = _make_teachers()
    s_cns = {"_id": "cns", "subjectCode": "22UCSC700", "subjectName": "Cryptography and Network Security", "semester": 7, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 1, "credits": 4, "subjectType": "theory", "numberOfBatches": 3}
    s_t1 = {"_id": "t71", "subjectCode": "22UCSC701", "subjectName": "Cloud Computing", "semester": 7, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 0, "credits": 4, "subjectType": "theory"}
    s_t2 = {"_id": "t72", "subjectCode": "22UCSC702", "subjectName": "Machine Learning", "semester": 7, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 0, "credits": 4, "subjectType": "theory"}
    s_maj = {"_id": "major7", "subjectCode": "22UCSL702", "subjectName": "Major Project – I", "semester": 7, "lectureHours": 0, "tutorialHours": 0, "practicalHours": 6, "credits": 6, "subjectType": "project", "isFullClassLab": False}

    req = solver.GenerationRequest(
        subjects=[s_cns, s_t1, s_t2, s_maj],
        teachers=teachers,
        rooms=_make_rooms(),
        constraints={},
        facultyMapping={
            "DIV-A": {
                "cns": {"theory": "t_cse_1", "lab": ["t_cse_1", "t_cse_2"]},
                "t71": {"theory": "t_cse_3", "lab": ["", ""]},
                "t72": {"theory": "t_cse_4", "lab": ["", ""]},
                "major7": {"theory": "", "lab": ["", ""]},
            }
        },
        divisions=[{"name": "DIV-A", "strength": 60, "assignedRoom": "301"}],
        facultyMaxWorkloads={t["_id"]: 16 for t in teachers},
        fixedTimings={
            "DIV-A": {
                "major7": [
                    {"day": "", "time": "", "batch": "Full Class", "labAssistants": ["t_cse_5", "t_cse_6"]},
                ]
            }
        },
        entryMode="dynamic",
        semester=7,
        labsConfig=_make_labs_config(),
        program="UG",
    )
    res = solver.generate_timetable(req)
    assert res["message"] == "Conflicts: 0"
    sched = res["rawSchedules"]["DIV-A"]
    maj_entries = [e for e in sched if e["subject"]["_id"] == "major7"]
    assert len(maj_entries) == 1
    assert maj_entries[0]["day"] != "Saturday"
    assert (maj_entries[0]["startTime"], maj_entries[0]["endTime"]) in (("14:30", "16:30"), ("10:30", "12:30"))
    assert {f["_id"] for f in maj_entries[0]["faculty"]} == {"t_cse_5", "t_cse_6"}
    maj_day = maj_entries[0]["day"]
    maj_start = maj_entries[0]["startTime"]
    same_day_starts = [e["startTime"] for e in sched if e["day"] == maj_day and e["subject"]["_id"] != "major7"]
    assert all(solver.SLOTS.index(st) < solver.SLOTS.index(maj_start) for st in same_day_starts)


def test_minor_project_2_sem6_lab_assistants_respected_and_last_periods():
    teachers = _make_teachers()
    s_t1 = {"_id": "t61", "subjectCode": "22UCSC601", "subjectName": "Compiler Design", "semester": 6, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 0, "credits": 4, "subjectType": "theory"}
    s_t2 = {"_id": "t62", "subjectCode": "22UCSC602", "subjectName": "Cloud Systems", "semester": 6, "lectureHours": 4, "tutorialHours": 0, "practicalHours": 0, "credits": 4, "subjectType": "theory"}
    s_l1 = {"_id": "l63", "subjectCode": "22UCSL603", "subjectName": "Computer Networks Laboratory", "semester": 6, "lectureHours": 0, "tutorialHours": 0, "practicalHours": 2, "credits": 1, "subjectType": "lab", "numberOfBatches": 3}
    s_l2 = {"_id": "l64", "subjectCode": "22UCSL604", "subjectName": "AI and ML Laboratory", "semester": 6, "lectureHours": 0, "tutorialHours": 0, "practicalHours": 2, "credits": 1, "subjectType": "lab", "numberOfBatches": 3}
    s_min2 = {"_id": "minor2", "subjectCode": "22UCSL605", "subjectName": "Minor Project – II", "semester": 6, "lectureHours": 0, "tutorialHours": 0, "practicalHours": 4, "credits": 2, "subjectType": "project"}

    req = solver.GenerationRequest(
        subjects=[s_t1, s_t2, s_l1, s_l2, s_min2],
        teachers=teachers,
        rooms=_make_rooms(),
        constraints={},
        facultyMapping={
            "DIV-A": {
                "t61": {"theory": "t_cse_1", "lab": ["", ""]},
                "t62": {"theory": "t_cse_2", "lab": ["", ""]},
                "l63": {"theory": "", "lab": ["t_cse_3", "t_cse_4"]},
                "l64": {"theory": "", "lab": ["t_cse_5", "t_cse_6"]},
                "minor2": {"theory": "", "lab": ["", ""]},
            }
        },
        divisions=[{"name": "DIV-A", "strength": 60, "assignedRoom": "301"}],
        facultyMaxWorkloads={t["_id"]: 16 for t in teachers},
        fixedTimings={
            "DIV-A": {
                "minor2": [
                    {"day": "", "time": "", "batch": "A1", "labAssistants": ["t_cse_7", "t_cse_8"]},
                ]
            }
        },
        entryMode="dynamic",
        semester=6,
        labsConfig=_make_labs_config(),
        program="UG",
    )
    res = solver.generate_timetable(req)
    assert res["message"] == "Conflicts: 0"
    sched = res["rawSchedules"]["DIV-A"]
    min2_entries = [e for e in sched if e["subject"]["_id"] == "minor2"]
    assert len(min2_entries) == 1
    assert min2_entries[0]["startTime"] == "14:30"
    assert min2_entries[0]["endTime"] == "16:30"
    assert {f["_id"] for f in min2_entries[0]["faculty"]} == {"t_cse_7", "t_cse_8"}
