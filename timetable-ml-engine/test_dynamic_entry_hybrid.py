import unittest
import main

class TestDynamicEntryHybrid(unittest.TestCase):
    def setUp(self):
        self.teachers = [
            {"_id": "t1", "name": "Teacher 1"},
            {"_id": "t2", "name": "Teacher 2"},
            {"_id": "t3", "name": "Teacher 3"},
            {"_id": "t4", "name": "Teacher 4"}
        ]
        self.rooms = [
            {"_id": "r101", "roomNumber": "LH-101", "capacity": 70},
            {"_id": "r102", "roomNumber": "LH-102", "capacity": 70}
        ]
        self.labs = [
            {"_id": "lab_chem", "labName": "Chemistry Lab", "labType": "chemistry", "capacity": 35},
            {"_id": "lab_cs1", "labName": "CS Lab 1", "labType": "computer", "capacity": 35},
            {"_id": "lab_cs2", "labName": "CS Lab 2", "labType": "computer", "capacity": 35},
            {"_id": "lab_phy", "labName": "Physics Lab", "labType": "physics", "capacity": 35}
        ]

    def test_math_chem_phys_detection_sem1_to_4(self):
        math_sub = {"_id": "m1", "subjectName": "Mathematics-I", "subjectCode": "MA101"}
        chem_sub = {"_id": "c1", "subjectName": "Chemistry", "subjectCode": "22CHES12"}
        phy_sub = {"_id": "p1", "subjectName": "Physics", "subjectCode": "22PHYS22"}
        cs_sub = {"_id": "cs1", "subjectName": "Operating Systems", "subjectCode": "CS401"}

        self.assertTrue(main.is_math_chem_phys(math_sub, 1))
        self.assertTrue(main.is_math_chem_phys(chem_sub, 1))
        self.assertTrue(main.is_math_chem_phys(phy_sub, 2))
        self.assertTrue(main.is_math_chem_phys(math_sub, 3))
        self.assertTrue(main.is_math_chem_phys(math_sub, 4))
        self.assertFalse(main.is_math_chem_phys(math_sub, 5))
        self.assertFalse(main.is_math_chem_phys(cs_sub, 4))

    def test_select_lab_room_domain_match_and_capacity(self):
        chem_sub = {"_id": "c1", "subjectName": "Chemistry", "subjectCode": "22CHES12"}
        cs_sub = {"_id": "cs1", "subjectName": "Data Structures Lab", "subjectCode": "22UCS303L"}

        used_rooms = set()
        chem_room = main.select_lab_room_for_subsession(chem_sub, self.labs, used_rooms, required_capacity=30)
        self.assertEqual(chem_room["_id"], "lab_chem")
        self.assertIn("lab_chem", used_rooms)

        cs_room_1 = main.select_lab_room_for_subsession(cs_sub, self.labs, used_rooms, required_capacity=30)
        self.assertEqual(cs_room_1["_id"], "lab_cs1")

        cs_room_2 = main.select_lab_room_for_subsession(cs_sub, self.labs, used_rooms, required_capacity=30)
        self.assertEqual(cs_room_2["_id"], "lab_cs2")

    def test_select_lab_room_raises_error_when_no_room_available(self):
        chem_sub = {"_id": "c1", "subjectName": "Chemistry", "subjectCode": "22CHES12"}
        used_rooms = {"lab_chem", "chemistry lab"}
        
        with self.assertRaises(ValueError) as ctx:
            main.select_lab_room_for_subsession(chem_sub, [{"_id": "lab_chem", "labName": "Chemistry Lab", "capacity": 30}], used_rooms)
        self.assertIn("No suitable lab room available", str(ctx.exception))

    def test_theory_1_credit_1_hour_slots_distribution(self):
        subjects = [
            {"_id": "sub_math", "subjectName": "Mathematics-I", "subjectCode": "MA101", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 0, "credits": 3, "subjectType": "theory"},
            {"_id": "sub_chem", "subjectName": "Chemistry", "subjectCode": "22CHES12", "lectureHours": 0, "tutorialHours": 0, "practicalHours": 2, "credits": 2, "subjectType": "lab", "numberOfBatches": 2},
            {"_id": "sub_pop", "subjectName": "Principles of Programming", "subjectCode": "22POP13", "lectureHours": 0, "tutorialHours": 0, "practicalHours": 2, "credits": 2, "subjectType": "lab", "numberOfBatches": 2}
        ]
        req = main.GenerationRequest(
            subjects=subjects,
            teachers=self.teachers,
            rooms=self.rooms,
            constraints={},
            facultyMapping={"DIV-A": {"sub_math": {"theory": "t1"}, "sub_chem": {"theory": "t2", "lab": ["t2", "t3"]}, "sub_pop": {"theory": "t4", "lab": ["t4", "t1"]}}},
            divisions=[{"name": "DIV-A", "strength": 60}],
            entryMode="dynamic",
            semester=1,
            branch="CSE",
            labsConfig=self.labs
        )
        res = main.generate_timetable(req)
        self.assertEqual(res["status"], "success")

        # Verify 3 credits of Math are distributed as exactly 3 1-hour slots across days
        raw_a = res["rawSchedules"]["DIV-A"]
        math_entries = [e for e in raw_a if e["subject"]["subjectCode"] == "MA101"]
        self.assertEqual(len(math_entries), 3)
        math_days = set(e["day"] for e in math_entries)
        # Should be distributed on 3 separate days
        self.assertEqual(len(math_days), 3)

if __name__ == '__main__':
    unittest.main()
