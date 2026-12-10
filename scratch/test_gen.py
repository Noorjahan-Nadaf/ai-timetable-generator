import sys
import os
import time

sys.path.insert(0, os.path.abspath('timetable-ml-engine'))
import main

subjects = [
    {"_id": "s_chem", "subjectCode": "22CHES12", "subjectName": "Chemistry Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
    {"_id": "s_pop", "subjectCode": "22POP13", "subjectName": "Principles of C Programming Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
    {"_id": "s_math", "subjectCode": "MA101", "subjectName": "Mathematics-I Lab", "practicalHours": 2, "isFullClassLab": True, "subjectType": "lab"},
    {"_id": "s_phy_th", "subjectCode": "PHY101", "subjectName": "Engineering Physics", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 0, "subjectType": "theory"}
]
teachers = [
    {"_id": f"t_{i}", "id": f"t_{i}", "name": f"Teacher {i}", "department": "CSE", "maxWorkloadPerWeek": 24, "currentWorkload": 0}
    for i in range(1, 20)
]
labs = [
    {"_id": "lab_chem", "id": "lab_chem", "name": "Chemistry Lab", "labName": "Chemistry Lab", "capacity": 30},
    {"_id": "lab_cs1", "id": "lab_cs1", "name": "CS Lab 1", "labName": "CS Lab 1", "capacity": 30},
    {"_id": "lab_cs2", "id": "lab_cs2", "name": "CS Lab 2", "labName": "CS Lab 2", "capacity": 30},
]
rooms = [
    {"_id": "room_101", "roomNumber": "101", "capacity": 70},
]
faculty_mapping = {
    "DIV-A": {
        "s_chem": {"theory": "t_2", "lab": ["t_2", "t_3"]},
        "s_pop": {"theory": "t_1", "lab": ["t_1", "t_4"]},
        "s_math": {"theory": "t_5", "lab": ["t_5", "t_6"]},
        "s_phy_th": {"theory": "t_7"}
    }
}

req = main.GenerationRequest(
    semester=1,
    branch="CSE",
    entryMode="dynamic",
    program="UG",
    startTime="08:00",
    constraints={},
    subjects=subjects,
    teachers=teachers,
    rooms=rooms,
    labsConfig=labs,
    divisions=[{"name": "DIV-A", "strength": 60}],
    facultyMapping=faculty_mapping,
    fixedTimings={},
    facultyMaxWorkloads={t["_id"]: 24 for t in teachers}
)

print("Starting generation...")
t0 = time.time()
try:
    res = main.generate_timetable(req)
    t1 = time.time()
    print(f"Done in {t1 - t0:.2f}s! Status: {res.get('status')}")
    # Inspect matrix labels
    res_data = res.get("data", res)
    matrix_days = res_data["matrix"]["DIV-A"]["days"]
    for day, slots in matrix_days.items():
        for slot, cell in slots.items():
            if cell and cell.get("type") == "lab":
                print(f"  {day} {slot}: {cell.get('displayLabel')} (batch: {cell.get('batch', {}).get('batchName')})")
except Exception as e:
    import traceback
    print("Failed with error:", e)
    traceback.print_exc()
