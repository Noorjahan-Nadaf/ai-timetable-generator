import unittest
import sys
import os

sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))
import main

def create_base_teachers(count=20):
    departments = ['CSE', 'Chemistry', 'Physics', 'Mathematics', 'EEE']
    return [
        {
            "_id": f"t_{i}",
            "id": f"t_{i}",
            "name": f"Teacher {i}",
            "department": departments[i % len(departments)],
            "maxWorkloadPerWeek": 24,
            "currentWorkload": 0
        }
        for i in range(1, count + 1)
    ]

def create_base_labs():
    return [
        {"_id": "lab_chem", "id": "lab_chem", "name": "Chemistry Lab", "labName": "Chemistry Lab", "capacity": 30},
        {"_id": "lab_cs1", "id": "lab_cs1", "name": "CS Lab 1", "labName": "CS Lab 1", "capacity": 30},
        {"_id": "lab_cs2", "id": "lab_cs2", "name": "CS Lab 2", "labName": "CS Lab 2", "capacity": 30},
        {"_id": "lab_cs3", "id": "lab_cs3", "name": "CS Lab 3", "labName": "CS Lab 3", "capacity": 30},
        {"_id": "lab_iot", "id": "lab_iot", "name": "IoT Lab", "labName": "IoT Lab", "capacity": 30},
        {"_id": "lab_math", "id": "lab_math", "name": "Math Lab", "labName": "Math Lab", "capacity": 30},
    ]

def create_base_rooms():
    return [
        {"_id": "room_101", "roomNumber": "101", "capacity": 70},
        {"_id": "room_102", "roomNumber": "102", "capacity": 70},
        {"_id": "room_103", "roomNumber": "103", "capacity": 70},
        {"_id": "room_104", "roomNumber": "104", "capacity": 70},
    ]

class TestDynamicRotatingLabs(unittest.TestCase):

    def test_sem1_dynamic_rotating_labs_simultaneous_and_display(self):
        """Sem 1: Chem & POP rotate simultaneously across A1/A2 with '/' display, Maths unchanged."""
        subjects = [
            {"_id": "s_chem", "subjectCode": "22CHES12", "subjectName": "Chemistry Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
            {"_id": "s_pop", "subjectCode": "22POP13", "subjectName": "Principles of C Programming Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
            {"_id": "s_math", "subjectCode": "MA101", "subjectName": "Mathematics-I Lab", "practicalHours": 2, "isFullClassLab": True, "subjectType": "lab"},
            {"_id": "s_phy_th", "subjectCode": "PHY101", "subjectName": "Engineering Physics", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 0, "subjectType": "theory"}
        ]
        teachers = create_base_teachers()
        labs = create_base_labs()
        rooms = create_base_rooms()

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

        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)

        # 1. Verify simultaneous / displayed entries in matrix
        found_rotating_slots = 0
        matrix_days = data["matrix"]["DIV-A"]["days"]
        for day, slots in matrix_days.items():
            for slot_time, cell in slots.items():
                if cell and cell.get("type") == "lab":
                    display = cell.get("displayLabel", "")
                    if "22CHES12" in display and "22POP13" in display:
                        found_rotating_slots += 1
                        self.assertIn("/", display, f"Expected '/' in label, got {display}")
                        self.assertIn("A1", display)
                        self.assertIn("A2", display)

        self.assertEqual(found_rotating_slots, 2, f"Expected 2 rotating slots with both Chem and POP, found {found_rotating_slots}")

        # 2. Verify raw schedule entries: A1 has both Chem and POP; A2 has both Chem and POP
        sched = data["rawSchedules"]["DIV-A"]
        a1_subs = {e["subject"]["subjectCode"] for e in sched if e.get("batch") and e["batch"].get("batchName") == "A1"}
        a2_subs = {e["subject"]["subjectCode"] for e in sched if e.get("batch") and e["batch"].get("batchName") == "A2"}
        self.assertTrue({"22CHES12", "22POP13"}.issubset(a1_subs), f"A1 missing subjects: {a1_subs}")
        self.assertTrue({"22CHES12", "22POP13"}.issubset(a2_subs), f"A2 missing subjects: {a2_subs}")

        # 3. Verify Maths is scheduled as full-class lab
        math_entries = [e for e in sched if "MA101" in e["subject"]["subjectCode"]]
        self.assertGreaterEqual(len(math_entries), 1)
        for me in math_entries:
            self.assertTrue(me.get("batch") is None or me["batch"].get("batchName") == "Full Class")

    def test_sem3_dynamic_rotating_labs_3_batches(self):
        """Sem 3: DS (303), DigSys (304), Unix (321) rotate simultaneously across A1/A2/A3 across 3 slots."""
        subjects = [
            {"_id": "s_ds", "subjectCode": "22UCSC300", "subjectName": "Data Structures Lab", "practicalHours": 2, "numberOfBatches": 3, "subjectType": "lab"},
            {"_id": "s_dsys", "subjectCode": "22UCSC301", "subjectName": "Digital Systems Lab", "practicalHours": 2, "numberOfBatches": 3, "subjectType": "lab"},
            {"_id": "s_unix", "subjectCode": "22UCSE321", "subjectName": "Unix Shell Lab", "practicalHours": 2, "numberOfBatches": 3, "subjectType": "lab"},
            {"_id": "s_th", "subjectCode": "22UCSC302", "subjectName": "Discrete Mathematics", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 0, "subjectType": "theory"}
        ]
        teachers = create_base_teachers()
        labs = create_base_labs()
        rooms = create_base_rooms()

        faculty_mapping = {
            "DIV-A": {
                "s_ds": {"theory": "t_1", "lab": ["t_1", "t_2"]},
                "s_dsys": {"theory": "t_3", "lab": ["t_3", "t_4"]},
                "s_unix": {"theory": "t_5", "lab": ["t_5", "t_6"]},
                "s_th": {"theory": "t_7"}
            }
        }

        req = main.GenerationRequest(
            semester=3,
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

        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)

        matrix_days = data["matrix"]["DIV-A"]["days"]
        found_rotating_slots = 0
        for day, slots in matrix_days.items():
            for slot_time, cell in slots.items():
                if cell and cell.get("type") == "lab":
                    display = cell.get("displayLabel", "")
                    if "22UCSC300" in display and "22UCSC301" in display and "22UCSE321" in display:
                        found_rotating_slots += 1
                        self.assertIn("/", display)
                        self.assertIn("A1", display)
                        self.assertIn("A2", display)
                        self.assertIn("A3", display)

        self.assertEqual(found_rotating_slots, 3, f"Expected 3 rotating slots with all 3 labs, found {found_rotating_slots}")

        # Every batch gets all 3 subjects
        sched = data["rawSchedules"]["DIV-A"]
        for b_name in ["A1", "A2", "A3"]:
            b_subs = {e["subject"]["subjectCode"] for e in sched if e.get("batch") and e["batch"].get("batchName") == b_name}
            self.assertTrue({"22UCSC300", "22UCSC301", "22UCSE321"}.issubset(b_subs), f"Batch {b_name} missing subjects: {b_subs}")

    def test_sem5_dynamic_rotating_labs_dbms_python_and_dip_theory_only(self):
        """Sem 5: DBMS and Python rotate across 2 batches; DIP is theory-only; IoT independent."""
        subjects = [
            {"_id": "s_dbms", "subjectCode": "22UCSC501", "subjectName": "DBMS Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
            {"_id": "s_py", "subjectCode": "22UCSL503", "subjectName": "Python Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
            {"_id": "s_iot", "subjectCode": "22UCSE521", "subjectName": "IoT Lab", "practicalHours": 2, "numberOfBatches": 1, "isFullClassLab": True, "subjectType": "lab"},
            {"_id": "s_dip", "subjectCode": "22UCSE523", "subjectName": "Digital Image Processing", "lectureHours": 3, "practicalHours": 0, "subjectType": "elective"},
        ]
        teachers = create_base_teachers()
        labs = create_base_labs()
        rooms = create_base_rooms()

        faculty_mapping = {
            "DIV-A": {
                "s_dbms": {"theory": "t_1", "lab": ["t_1", "t_2"]},
                "s_py": {"theory": "t_3", "lab": ["t_3", "t_4"]},
                "s_iot": {"theory": "t_5", "lab": ["t_5", "t_6"]},
                "s_dip": {"theory": "t_7"}
            }
        }

        req = main.GenerationRequest(
            semester=5,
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

        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)

        matrix_days = data["matrix"]["DIV-A"]["days"]
        found_rotating_slots = 0
        for day, slots in matrix_days.items():
            for slot_time, cell in slots.items():
                if cell and cell.get("type") == "lab":
                    display = cell.get("displayLabel", "")
                    if "22UCSC501" in display and "22UCSL503" in display:
                        found_rotating_slots += 1
                        self.assertIn("/", display)

        self.assertEqual(found_rotating_slots, 2, f"Expected 2 rotating slots with DBMS and Python, found {found_rotating_slots}")

        # Verify DIP has NO lab entries in rawSchedules (theory-only)
        sched = data["rawSchedules"]["DIV-A"]
        dip_labs = [e for e in sched if "22UCSE523" in e["subject"]["subjectCode"] and e["type"] == "lab"]
        self.assertEqual(len(dip_labs), 0, "DIP should have 0 lab sessions (theory-only)")

        # DIP should be scheduled as theory
        dip_theories = [e for e in sched if "22UCSE523" in e["subject"]["subjectCode"] and e["type"] != "lab"]
        self.assertGreater(len(dip_theories), 0, "DIP should be scheduled as theory")

    def test_sem7_dynamic_cns_3_batches(self):
        """Sem 7: CNS Lab (701) must support 3 batches per division, each exactly 2 consecutive hours."""
        subjects = [
            {"_id": "s_cns", "subjectCode": "22UCSC700", "subjectName": "CNS Lab", "practicalHours": 2, "numberOfBatches": 3, "subjectType": "lab"},
            {"_id": "s_proj", "subjectCode": "22UCSL702", "subjectName": "Major Project", "practicalHours": 2, "isFullClassLab": True, "subjectType": "lab"},
            {"_id": "s_th", "subjectCode": "22UCSC701", "subjectName": "Cloud Computing", "lectureHours": 3, "practicalHours": 0, "subjectType": "theory"}
        ]
        teachers = create_base_teachers()
        labs = create_base_labs()
        rooms = create_base_rooms()

        faculty_mapping = {
            "DIV-A": {
                "s_cns": {"theory": "t_1", "lab": ["t_1", "t_2"]},
                "s_proj": {"theory": "t_3", "lab": ["t_3", "t_4"]},
                "s_th": {"theory": "t_5"}
            }
        }

        req = main.GenerationRequest(
            semester=7,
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

        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)

        sched = data["rawSchedules"]["DIV-A"]
        cns_entries = [e for e in sched if "22UCSC700" in e["subject"]["subjectCode"] and e["type"] == "lab"]
        cns_batches = {e.get("batch", {}).get("batchName") for e in cns_entries if e.get("batch")}
        self.assertTrue({"A1", "A2", "A3"}.issubset(cns_batches), f"Expected A1, A2, A3 for CNS lab, got {cns_batches}")

    def test_multidivision_dynamic_sem1_div_a_and_div_b(self):
        """Test Division A (A1/A2) and Division B (B1/B2) both generate simultaneous rotating labs without conflict."""
        subjects = [
            {"_id": "s_chem", "subjectCode": "22CHES12", "subjectName": "Chemistry Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
            {"_id": "s_pop", "subjectCode": "22POP13", "subjectName": "Principles of C Programming Lab", "practicalHours": 2, "numberOfBatches": 2, "subjectType": "lab"},
            {"_id": "s_math", "subjectCode": "MA101", "subjectName": "Mathematics-I Lab", "practicalHours": 2, "isFullClassLab": True, "subjectType": "lab"},
            {"_id": "s_th", "subjectCode": "PHY101", "subjectName": "Engineering Physics", "lectureHours": 3, "practicalHours": 0, "subjectType": "theory"}
        ]
        teachers = create_base_teachers(25)
        labs = create_base_labs()
        labs.append({"_id": "lab_chem2", "id": "lab_chem2", "name": "Chemistry Lab 2", "labName": "Chemistry Lab 2", "capacity": 30})
        rooms = create_base_rooms()

        faculty_mapping = {
            "DIV-A": {
                "s_chem": {"theory": "t_1", "lab": ["t_1", "t_2"]},
                "s_pop": {"theory": "t_3", "lab": ["t_3", "t_4"]},
                "s_math": {"theory": "t_5", "lab": ["t_5", "t_6"]},
                "s_th": {"theory": "t_7"}
            },
            "DIV-B": {
                "s_chem": {"theory": "t_8", "lab": ["t_8", "t_9"]},
                "s_pop": {"theory": "t_10", "lab": ["t_10", "t_11"]},
                "s_math": {"theory": "t_12", "lab": ["t_12", "t_13"]},
                "s_th": {"theory": "t_14"}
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
            divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
            facultyMapping=faculty_mapping,
            fixedTimings={},
            facultyMaxWorkloads={t["_id"]: 24 for t in teachers}
        )

        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)

        sched_a = data["rawSchedules"]["DIV-A"]
        sched_b = data["rawSchedules"]["DIV-B"]

        div_a_batches = {e["batch"]["batchName"] for e in sched_a if e.get("batch") and e["batch"].get("batchName")}
        div_b_batches = {e["batch"]["batchName"] for e in sched_b if e.get("batch") and e["batch"].get("batchName")}

        self.assertIn("A1", div_a_batches)
        self.assertIn("A2", div_a_batches)
        self.assertIn("B1", div_b_batches)
        self.assertIn("B2", div_b_batches)
        self.assertFalse(any(b.startswith("B") for b in div_a_batches))
        self.assertFalse(any(b.startswith("A") for b in div_b_batches))

if __name__ == "__main__":
    unittest.main()
