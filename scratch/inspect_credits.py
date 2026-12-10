import pymongo

client = pymongo.MongoClient('mongodb://127.0.0.1:27017/')
db = client['ai-timetable-generator']
for s in db.subjects.find({'semester': {'$in': [1, 3, 5, 7]}, 'department': 'CSE', 'program': {'$ne': 'PG'}}).sort('semester', 1):
    print(f"Sem {s.get('semester')} | {s.get('subjectCode')} | {s.get('subjectName')} | Credits: {s.get('credits')} | L: {s.get('lectureHours')} | T: {s.get('tutorialHours')} | P: {s.get('practicalHours')} | Type: {s.get('subjectType')}")
