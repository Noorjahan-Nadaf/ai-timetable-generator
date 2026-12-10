import json
import urllib.request
import main

# Let's inspect calculate_fitness for Sem 3 and Sem 7
def diagnose(sem):
    print(f"\n================ DIAGNOSING SEMESTER {sem} ================")
    # Fetch data sent by node backend or create request
    # Read subjects from database via backend or direct mongo
    import pymongo
    client = pymongo.MongoClient('mongodb://127.0.0.1:27017/')
    db = client['ai-timetable-generator']
    
    subs = list(db.subjects.find({'semester': sem, 'department': 'CSE', 'program': {'$ne': 'PG'}}))
    teachers = list(db.teachers.find())
    rooms = list(db.rooms.find({'program': {'$ne': 'PG'}}))
    labs = list(db.labs.find({'program': {'$ne': 'PG'}}))
    
    for s in subs:
        s['_id'] = str(s['_id'])
    for t in teachers:
        t['_id'] = str(t['_id'])
    for r in rooms:
        r['_id'] = str(r['_id'])
    for l in labs:
        l['_id'] = str(l['_id'])
        l['labName'] = l.get('labName') or l.get('name')
        
    divs = [{'name': 'DIV-A', 'strength': 60, 'assignedRoom': 'LH-101'}, {'name': 'DIV-B', 'strength': 60, 'assignedRoom': 'LH-102'}]
    
    req = main.GenerationRequest(
        subjects=subs,
        teachers=teachers,
        rooms=rooms,
        constraints={},
        facultyMapping={},
        divisions=divs,
        entryMode="dynamic",
        semester=sem,
        branch="CSE",
        labsConfig=labs
    )
    
    res = main.generate_timetable(req)
    print(f"Sem {sem} Result message: {res.get('message')}")

if __name__ == '__main__':
    for s in [1, 3, 5, 7]:
        diagnose(s)
