import sys
sys.path.append('timetable-ml-engine')
import main

# Test Semester 1 with:
# Principles of C Programming (POP) Batch A1 at Saturday 08:00 in CS Lab 1
# Chemistry Batch A2 at Saturday 08:00 in Chem Lab 1
# Dynamic POP A2 and Chem A1
# Full-class Mathematics-I

subjects = [
    {
        "_id": "chem-id",
        "subjectName": "Chemistry for CSE Stream",
        "subjectCode": "22CHES12",
        "lectureHours": 3,
        "tutorialHours": 0,
        "practicalHours": 2,
        "numberOfBatches": 2,
        "semester": 1,
        "subjectType": "integrated",
    },
    {
        "_id": "pop-id",
        "subjectName": "Principles of C Programming",
        "subjectCode": "22PLC15B",
        "lectureHours": 3,
        "tutorialHours": 0,
        "practicalHours": 2,
        "numberOfBatches": 2,
        "semester": 1,
        "subjectType": "integrated",
    },
    {
        "_id": "math-id",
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
        "_id": "eng-id",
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
    {"_id": f"t{i}", "name": f"Prof. T{i}", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0}
    for i in range(1, 15)
]

rooms = [
    {"_id": "r1", "roomNumber": "Room 18", "capacity": 60},
    {"_id": "r2", "roomNumber": "Room 19", "capacity": 60},
]

labs_config = [
    {"_id": "674480000000000000000001", "labName": "CS Lab 1", "roomNumber": "CS Lab 1", "supportedSubjects": ["chem-id", "pop-id", "math-id"], "capacity": 30},
    {"_id": "674480000000000000000002", "labName": "CS Lab 2", "roomNumber": "CS Lab 2", "supportedSubjects": ["pop-id"], "capacity": 30},
    {"_id": "674480000000000000000003", "labName": "Chem Lab 1", "roomNumber": "Chem Lab 1", "supportedSubjects": ["chem-id"], "capacity": 30},
]

divisions = [{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}]

# Simultaneous parallel labs on Saturday 08:00
# POP A1 in CS Lab 1, Chem A2 in Chem Lab 1
fixed_timings = {
    "DIV-A": {
        "pop-id": [
            {
                "batch": "A1",
                "day": "Saturday",
                "time": "08:00",
                "labRoom": "CS Lab 1",  # Test room name lookup
                "labFaculty": "t1",
                "labAssistants": ["t2"]
            }
        ],
        "chem-id": [
            {
                "batch": "A2",
                "day": "Saturday",
                "time": "08:00",
                "labRoom": "Chem Lab 1",  # Test room name lookup
                "labFaculty": "t3",
                "labAssistants": ["t4"]
            }
        ]
    }
}

req = main.GenerationRequest(
    semester=1,
    branch="CSE",
    subjects=subjects,
    teachers=teachers,
    rooms=rooms,
    divisions=divisions,
    facultyMapping={
        "DIV-A": {"chem-id": {"theory": "t3", "lab": ["t3", "t4"]}, "pop-id": {"theory": "t1", "lab": ["t1", "t2"]}, "math-id": {"theory": "t5", "lab": ["t5", "t6"]}, "eng-id": {"theory": "t7", "lab": []}},
        "DIV-B": {"chem-id": {"theory": "t8", "lab": ["t8", "t9"]}, "pop-id": {"theory": "t10", "lab": ["t10", "t11"]}, "math-id": {"theory": "t12", "lab": ["t12", "t13"]}, "eng-id": {"theory": "t14", "lab": []}}
    },
    fixedTimings=fixed_timings,
    labsConfig=labs_config,
    entryMode="dynamic",
    startTime="08:00",
    constraints={}
)

print("--- TEST 1: Simultaneous Saturday 08:00 lab generation ---")
res = main.generate_timetable(req)
sat_slot0 = res["matrix"]["DIV-A"]["days"]["Saturday"]["08:00"]
print("DIV-A Saturday 08:00 cell displayLabel:", sat_slot0["displayLabel"])
print("DIV-A Saturday 08:00 cell batch:", sat_slot0["batch"])
assert "22PLC15B" in sat_slot0["displayLabel"]
assert "22CHES12" in sat_slot0["displayLabel"]
assert "/" in sat_slot0["displayLabel"]
print(">>> TEST 1 PASSED: Parallel Saturday labs scheduled and merged with '/' successfully!")

print("\n--- TEST 2: Diagnostic message when intentional room conflict occurs ---")
conflict_timings = {
    "DIV-A": {
        "pop-id": [
            {
                "batch": "A1",
                "day": "Saturday",
                "time": "08:00",
                "labRoom": "CS Lab 1",
                "labFaculty": "t1",
                "labAssistants": ["t2"]
            }
        ],
        "chem-id": [
            {
                "batch": "A2",
                "day": "Saturday",
                "time": "08:00",
                "labRoom": "CS Lab 1",  # Same room conflict!
                "labFaculty": "t3",
                "labAssistants": ["t4"]
            }
        ]
    }
}
req_conflict = main.GenerationRequest(
    semester=1,
    branch="CSE",
    subjects=subjects,
    teachers=teachers,
    rooms=rooms,
    divisions=divisions,
    facultyMapping=req.facultyMapping,
    fixedTimings=conflict_timings,
    labsConfig=labs_config,
    entryMode="dynamic",
    startTime="08:00",
    constraints={}
)

try:
    main.generate_timetable(req_conflict)
    print("FAILED: expected 422 conflict!")
except Exception as e:
    err_msg = str(e.detail if hasattr(e, 'detail') else e)
    print("Accurate diagnostic error caught:\n ", err_msg)
    assert "between Session 1" in err_msg and "and Session 2" in err_msg
    print(">>> TEST 2 PASSED: Diagnostic names exact two conflicting sessions clearly!")

print("\nALL SCENARIOS VERIFIED SUCCESSFULLY!")
