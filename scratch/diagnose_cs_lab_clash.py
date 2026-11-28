import sys
sys.path.append('timetable-ml-engine')
import main

# Setup request matching user description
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
    {"_id": "t1", "name": "Prof. T1", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "t2", "name": "Prof. T2", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "t3", "name": "Prof. T3", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "t4", "name": "Prof. T4", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "t5", "name": "Prof. T5", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
    {"_id": "t6", "name": "Prof. T6", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0},
]

rooms = [
    {"_id": "r1", "roomNumber": "Room 18", "capacity": 60},
    {"_id": "r2", "roomNumber": "Room 19", "capacity": 60},
]

labs_config = [
    {"_id": "lab-cs1", "labName": "CS Lab 1", "roomNumber": "CS Lab 1", "supportedSubjects": ["pop-id", "chem-id", "math-id"], "capacity": 30},
    {"_id": "lab-cs2", "labName": "CS Lab 2", "roomNumber": "CS Lab 2", "supportedSubjects": ["pop-id"], "capacity": 30},
    {"_id": "lab-chem", "labName": "Chem Lab 1", "roomNumber": "Chem Lab 1", "supportedSubjects": ["chem-id"], "capacity": 30},
]

divisions = [{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}]

# Principles of C Programming A1 is assigned Saturday 08:00-10:00 in CS Lab 1
fixed_timings = {
    "DIV-A": {
        "pop-id": [
            {
                "batch": "A1",
                "day": "Saturday",
                "time": "08:00",
                "labRoom": "lab-cs1",
                "labFaculty": "t1",
                "labAssistants": ["t2"]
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
        "DIV-A": {"chem-id": {"theory": "t3", "lab": ["t3", "t4"]}, "pop-id": {"theory": "t1", "lab": ["t1", "t2"]}, "math-id": {"theory": "t5", "lab": ["t5", "t6"]}, "eng-id": {"theory": "t6", "lab": []}},
        "DIV-B": {"chem-id": {"theory": "t3", "lab": ["t3", "t4"]}, "pop-id": {"theory": "t1", "lab": ["t1", "t2"]}, "math-id": {"theory": "t5", "lab": ["t5", "t6"]}, "eng-id": {"theory": "t6", "lab": []}}
    },
    fixedTimings=fixed_timings,
    labsConfig=labs_config,
    entryMode="dynamic",
    startTime="08:00",
    constraints={}
)

try:
    res = main.generate_timetable(req)
    print("SUCCESS!")
except Exception as e:
    import traceback
    traceback.print_exc()
