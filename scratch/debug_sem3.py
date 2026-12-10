import sys
sys.path.append('timetable-ml-engine')
import main
import json

# Let's inspect calculate_fitness on Sem 3 with mock data identical to Mongo Sem 3
# Or let's test directly with real data from backend
import urllib.request

# Fetch subjects, teachers, rooms, labs from backend
def get_json(url):
    req = urllib.request.Request(url)
    with urllib.request.urlopen(req) as response:
        return json.loads(response.read().decode('utf-8'))

subs = get_json('http://127.0.0.1:5000/api/subjects?semester=3&branch=CSE&program=UG')['data']
teachers = get_json('http://127.0.0.1:5000/api/teachers?semester=3')['data']
rooms = get_json('http://127.0.0.1:5000/api/rooms?program=UG')['data']
labs = get_json('http://127.0.0.1:5000/api/labs?program=UG')['data']

for l in labs:
    l['labName'] = l.get('labName') or l.get('name')

req = main.GenerationRequest(
    subjects=subs,
    teachers=teachers,
    rooms=rooms,
    constraints={},
    facultyMapping={},
    divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
    entryMode="dynamic",
    semester=3,
    branch="CSE",
    labsConfig=labs
)

# Run internal generation once
res = main._generate_timetable_internal(req)
print("Result message:", res.get("message"))
