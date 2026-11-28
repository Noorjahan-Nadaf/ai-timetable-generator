import sys
sys.path.append('timetable-ml-engine')
import main

# Test Semester 1 CSE with 4 batches for Chemistry and 4 batches for Principles of C Programming
# DIV-A: A1, A2, A3, A4
# DIV-B: B1, B2, B3, B4

subjects = [
    {
        "_id": "chem-1",
        "subjectName": "Chemistry for CSE Stream",
        "subjectCode": "22CHES12",
        "lectureHours": 3,
        "tutorialHours": 0,
        "practicalHours": 2,
        "numberOfBatches": 4,
        "semester": 1,
        "subjectType": "integrated",
    },
    {
        "_id": "pop-1",
        "subjectName": "Principles of C Programming",
        "subjectCode": "22PLC15B",
        "lectureHours": 3,
        "tutorialHours": 0,
        "practicalHours": 2,
        "numberOfBatches": 4,
        "semester": 1,
        "subjectType": "integrated",
    },
    {
        "_id": "math-1",
        "subjectName": "Mathematics-I",
        "subjectCode": "22MATS11",
        "lectureHours": 3,
        "tutorialHours": 1,
        "practicalHours": 2,
        "numberOfBatches": 1,
        "isFullClassLab": True,
        "semester": 1,
        "subjectType": "integrated",
    },
    {
        "_id": "eng-1",
        "subjectName": "Communicative English",
        "subjectCode": "22ENG16",
        "lectureHours": 2,
        "tutorialHours": 0,
        "practicalHours": 0,
        "numberOfBatches": 1,
        "semester": 1,
        "subjectType": "theory",
    },
]

teachers = [
    {"_id": "priyanka", "name": "Prof. Priyanka", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "asst-2", "name": "Prof. Asst2", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "pop-1", "name": "Prof. POP-1", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "pop-2", "name": "Prof. POP-2", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "math-fac", "name": "Prof. Math", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "eng-fac", "name": "Prof. English", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "extra-1", "name": "Prof. Extra 1", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "extra-2", "name": "Prof. Extra 2", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
]

rooms = [
    {"_id": "room-18", "roomNumber": "Room 18", "capacity": 60},
    {"_id": "room-19", "roomNumber": "Room 19", "capacity": 60},
]

labs_config = [
    {"_id": "lab-chem", "id": "lab-chem", "name": "Chemistry Lab", "capacity": 30},
    {"_id": "lab-cp", "id": "lab-cp", "name": "Computing Lab", "capacity": 30},
    {"_id": "lab-math", "id": "lab-math", "name": "Mathematics Lab", "capacity": 60},
]

faculty_mapping = {
    "DIV-A": {
        "chem-1": {"theory": "priyanka"},
        "pop-1": {"theory": "pop-1"},
        "math-1": {"theory": "math-fac"},
        "eng-1": {"theory": "eng-fac"},
    },
    "DIV-B": {
        "chem-1": {"theory": "priyanka"},
        "pop-1": {"theory": "pop-1"},
        "math-1": {"theory": "math-fac"},
        "eng-1": {"theory": "eng-fac"},
    },
}

# 1. Test Dynamic Entry (AI scheduled)
req_dynamic = main.GenerationRequest(
    subjects=subjects,
    teachers=teachers,
    rooms=rooms,
    constraints={},
    facultyMapping=faculty_mapping,
    divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
    semester=1,
    branch="CSE",
    labsConfig=labs_config,
    entryMode="dynamic",
)

if __name__ == '__main__':
    print("Running Dynamic Generation...")
    res_dyn = main.generate_timetable(req_dynamic)
    print("Dynamic Status:", res_dyn.get("status"))

    fixed_timings = {
        "DIV-A": {
            "chem-1": [
                {"batch": "A1", "day": "Monday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["priyanka", "asst-2"]},
                {"batch": "A2", "day": "Wednesday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["priyanka", "asst-2"]},
                {"batch": "A3", "day": "Tuesday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["priyanka", "asst-2"]},
                {"batch": "A4", "day": "Thursday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["priyanka", "asst-2"]},
            ],
            "pop-1": [
                {"batch": "A2", "day": "Monday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["pop-1", "pop-2"]},
                {"batch": "A1", "day": "Wednesday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["pop-1", "pop-2"]},
                {"batch": "A4", "day": "Tuesday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["pop-1", "pop-2"]},
                {"batch": "A3", "day": "Thursday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["pop-1", "pop-2"]},
            ],
        }
    }

    req_static = main.GenerationRequest(
        subjects=subjects,
        teachers=teachers,
        rooms=rooms,
        constraints={},
        facultyMapping=faculty_mapping,
        divisions=[{"name": "DIV-A", "strength": 60}],
        semester=1,
        branch="CSE",
        labsConfig=labs_config,
        fixedTimings=fixed_timings,
        entryMode="static",
    )

    print("\nRunning Static Generation...")
    res_stat = main.generate_timetable(req_static)
    print("Static Status:", res_stat.get("status"))

    mon_cell = res_stat["matrix"]["DIV-A"]["days"]["Monday"]["08:00"]
    print("Monday 08:00 DIV-A cell display:", mon_cell.get("displayLabel"))
    print("Monday 08:00 DIV-A cell batches:", [b["batchName"] for b in mon_cell.get("batches", [])])
    print("Monday 08:00 DIV-A cell subjects:", mon_cell.get("subject", {}).get("subjectCode"))
