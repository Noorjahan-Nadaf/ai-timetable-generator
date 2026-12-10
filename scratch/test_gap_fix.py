import sys
sys.path.append('timetable-ml-engine')
import main

# Let's inspect calculate_fitness on Sem 3 and Sem 7 by loading from Mongo directly
import pymongo

client = pymongo.MongoClient('mongodb://127.0.0.1:27017/')
db = client['ai-timetable-generator']

for sem in [1, 3, 5, 7]:
    subs = list(db.subjects.find({'semester': sem, 'department': 'CSE', 'program': {'$ne': 'PG'}}))
    teachers = list(db.teachers.find())
    rooms = list(db.rooms.find({'program': {'$ne': 'PG'}}))
    labs = list(db.labs.find({'program': {'$ne': 'PG'}}))

    for s in subs: s['_id'] = str(s['_id'])
    for t in teachers: t['_id'] = str(t['_id'])
    for r in rooms: r['_id'] = str(r['_id'])
    for l in labs:
        l['_id'] = str(l['_id'])
        l['labName'] = l.get('labName') or l.get('name')

    req = main.GenerationRequest(
        subjects=subs,
        teachers=teachers,
        rooms=rooms,
        constraints={},
        facultyMapping={},
        divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
        entryMode="dynamic",
        semester=sem,
        branch="CSE",
        labsConfig=labs
    )

    res = main._generate_timetable_internal(req)
    print(f"Sem {sem} Message: {res.get('message')}")
