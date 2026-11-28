import main
import unittest


def _lab_subject(semester, batch_count):
    return {
        "_id": f"lab-{semester}",
        "subjectName": f"Lab {semester}",
        "subjectCode": f"LAB{semester}",
        "semester": semester,
        "subjectType": "lab",
        "practicalHours": 2,
        "numberOfBatches": batch_count,
    }


def _lab_entry(group, batch, room_id, faculty_id, slot_idx=2):
    group = dict(group)
    group["sessions"] = [dict(group["sessions"][0], batch=batch)]
    return {
        "session": group,
        "day": "Monday",
        "slot_idx": slot_idx,
        "teacher": [[{"_id": faculty_id}]],
        "room": [{"_id": room_id}],
    }


class LabBatchSchedulingTests(unittest.TestCase):
    def test_all_program_semesters_use_each_subjects_configured_batch_count(self):
        lab_config = [{"id": 1, "name": "Lab 1"}, {"id": 2, "name": "Lab 2"}, {"id": 3, "name": "Lab 3"}]

        cases = [
            (program, semester, count)
            for program, semester_count in [("UG", 8), ("PG", 4)]
            for semester in range(1, semester_count + 1)
            for count in (1, 4)
        ]
        for program, semester, expected_count in cases:
            with self.subTest(program=program, semester=semester, batch_count=expected_count):
                groups = main.build_lab_group_sessions(
                    "DIV-A", "A", _lab_subject(semester, expected_count),
                    semester, program, lab_config
                )
                self.assertEqual(len(groups), expected_count)
                self.assertEqual(
                    [group["sessions"][0]["batch"] for group in groups],
                    [f"A{index}" for index in range(1, expected_count + 1)],
                )
                self.assertTrue(all(group["duration"] == 2 for group in groups))

    def test_each_batch_can_choose_its_own_lab_and_assistants(self):
        subject = _lab_subject(8, 2)
        lab_config = [
            {"_id": "lab-1", "name": "Lab 1"},
            {"_id": "lab-2", "name": "Lab 2"},
        ]
        fixed_timings = {
            "DIV-A": {
                subject["_id"]: [
                    {"batch": "A1", "labRoom": "lab-2", "labAssistants": ["teacher-1"]},
                    {"batch": "A2", "labRoom": "lab-1", "labAssistants": ["teacher-2"]},
                ]
            }
        }

        groups = main.build_lab_group_sessions(
            "DIV-A", "A", subject, 8, "PG", lab_config, fixed_timings
        )

        self.assertEqual(groups[0]["sessions"][0]["assigned_lab"]["_id"], "lab-2")
        self.assertEqual(groups[0]["sessions"][0]["assigned_faculty"], ["teacher-1"])
        self.assertEqual(groups[1]["sessions"][0]["assigned_lab"]["_id"], "lab-1")

    def test_static_lab_timings_are_applied_independently_per_batch(self):
        subject = _lab_subject(5, 2)
        groups = main.build_lab_group_sessions(
            "DIV-A", "A", subject, 5, "UG", [
                {"id": "lab-1", "name": "Lab 1"},
                {"id": "lab-2", "name": "Lab 2"},
            ]
        )
        timings = {
            "DIV-A": {
                subject["_id"]: [
                    {"batch": "A1", "day": "Monday", "time": "10:30"},
                    {"batch": "A2", "day": "Tuesday", "time": "14:30"},
                ]
            }
        }

        schedule = main.create_individual(
            groups, [], {}, [], timings, semester=5, entry_mode="static",
            divisions_info=[{"name": "DIV-A", "strength": 60}], start_time="08:00"
        )

        actual = {
            (entry["session"]["sessions"][0]["batch"], entry["day"], main.SLOTS[entry["slot_idx"]])
            for entry in schedule
        }
        self.assertEqual(
            actual,
            {("A1", "Monday", "10:30"), ("A2", "Tuesday", "14:30")},
        )
        self.assertFalse(main.has_hard_lab_conflicts(schedule))

    def test_parallel_batches_are_valid_but_shared_resources_are_not(self):
        groups = main.build_lab_group_sessions(
            "DIV-A", "A", _lab_subject(1, 2), 1, "UG",
            [{"id": "lab-1"}, {"id": "lab-2"}],
        )
        first = _lab_entry(groups[0], "A1", "room-1", "faculty-1")
        second = _lab_entry(groups[1], "A2", "room-2", "faculty-2")

        self.assertFalse(main.has_hard_lab_conflicts([first, second]))
        self.assertTrue(main.has_hard_lab_conflicts([
            first, _lab_entry(groups[1], "A2", "room-1", "faculty-2")
        ]))
        self.assertTrue(main.has_hard_lab_conflicts([
            first, _lab_entry(groups[1], "A2", "room-2", "faculty-1")
        ]))
        self.assertTrue(main.has_hard_lab_conflicts([
            first, _lab_entry(groups[1], "A1", "room-2", "faculty-2")
        ]))

    def test_in_memory_lab_bookings_cover_both_hours(self):
        bookings = main.extract_in_memory_bookings([{
            "rawSchedules": {
                "DIV-A": [{
                    "day": "Monday",
                    "startTime": "10:30",
                    "endTime": "12:30",
                    "room": {"_id": "room-1"},
                    "faculty": [{"_id": "faculty-1"}],
                }]
            }
        }])

        self.assertIn(("Monday", 2, "faculty-1"), bookings["teachers"])
        self.assertIn(("Monday", 3, "faculty-1"), bookings["teachers"])
        self.assertIn(("Monday", 2, "1"), bookings["rooms"])
        self.assertIn(("Monday", 3, "1"), bookings["rooms"])

    def test_saturday_labs_must_fit_the_semester_saturday_slots(self):
        group = main.build_lab_group_sessions(
            "DIV-A", "A", _lab_subject(1, 2), 1, "UG", []
        )[0]
        valid = _lab_entry(group, "A1", "lab-1", "faculty-1", slot_idx=2)
        valid["day"] = "Saturday"
        invalid = dict(valid, slot_idx=5)

        self.assertFalse(main.has_hard_lab_conflicts([valid], semester=1, start_time="08:00"))
        self.assertTrue(main.has_hard_lab_conflicts([invalid], semester=1, start_time="08:00"))

    def test_simultaneous_batch_labs_sem1_chem_and_pop(self):
        """Test Sem 1 Chemistry (A1) and C Programming (A2) parallel scheduling without HTTP 422."""
        subjects = [
            {
                "_id": "chem-1",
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
                "_id": "pop-1",
                "subjectName": "Principles of C Programming",
                "subjectCode": "22POP13",
                "lectureHours": 3,
                "tutorialHours": 0,
                "practicalHours": 2,
                "numberOfBatches": 2,
                "semester": 1,
                "subjectType": "integrated",
            },
            {
                "_id": "eng-1",
                "subjectName": "Communicative English",
                "subjectCode": "22ENG14",
                "lectureHours": 2,
                "tutorialHours": 0,
                "practicalHours": 0,
                "semester": 1,
                "subjectType": "theory",
            },
        ]
        teachers = [
            {"_id": f"teacher-{i}", "name": f"Faculty {i}", "maxWorkloadPerWeek": 20.0, "currentWorkload": 0.0}
            for i in range(1, 10)
        ]
        rooms = [{"_id": "room-101", "roomNumber": "101", "capacity": 60}]
        labs_config = [
            {"_id": "lab-chem", "id": "lab-chem", "name": "Chemistry Lab", "capacity": 30},
            {"_id": "lab-cp", "id": "lab-cp", "name": "Computing Lab", "capacity": 30},
        ]
        # Simultaneous: Monday 08:00 A1 Chem & A2 POP; Wednesday 08:00 A2 Chem & A1 POP
        fixed_timings = {
            "DIV-A": {
                "chem-1": [
                    {"batch": "A1", "day": "Monday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["teacher-1", "teacher-2"]},
                    {"batch": "A2", "day": "Wednesday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["teacher-1", "teacher-2"]},
                ],
                "pop-1": [
                    {"batch": "A2", "day": "Monday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["teacher-3", "teacher-4"]},
                    {"batch": "A1", "day": "Wednesday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["teacher-3", "teacher-4"]},
                ],
            }
        }
        faculty_mapping = {
            "DIV-A": {
                "chem-1": {"theory": "teacher-1"},
                "pop-1": {"theory": "teacher-3"},
                "eng-1": {"theory": "teacher-5"},
            }
        }

        # Test both static and dynamic entryMode
        for mode in ("static", "dynamic"):
            with self.subTest(entryMode=mode):
                req = main.GenerationRequest(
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
                    entryMode=mode,
                )
                res = main.generate_timetable(req)
                self.assertEqual(res.get("status"), "success")

                # Verify Monday 08:00 cell combines both labs with '/'
                mon_cell = res["matrix"]["DIV-A"]["days"]["Monday"]["08:00"]
                self.assertIsNotNone(mon_cell)
                self.assertEqual(mon_cell["type"], "lab")
                self.assertIn("22CHES12", mon_cell["subject"]["subjectCode"])
                self.assertIn("22POP13", mon_cell["subject"]["subjectCode"])
                self.assertIn("/", mon_cell["subject"]["subjectCode"])
                self.assertIn("A1", mon_cell["batch"]["batchName"])
                self.assertIn("A2", mon_cell["batch"]["batchName"])
                self.assertIn("/", mon_cell["batch"]["batchName"])
                self.assertEqual(len(mon_cell["batches"]), 2)

    def test_in_memory_lab_room_extracted_correctly(self):
        """Test in-memory booking extraction correctly recognizes labRoom."""
        bookings = main.extract_in_memory_bookings([{
            "rawSchedules": {
                "DIV-A": [{
                    "day": "Tuesday",
                    "startTime": "08:00",
                    "endTime": "10:00",
                    "room": None,
                    "labRoom": {"_id": "lab-chem-id", "roomNumber": "Chemistry Lab"},
                    "faculty": [{"_id": "faculty-1"}],
                }]
            }
        }])
        self.assertIn(("Tuesday", 0, main.normalize_room_identifier("lab-chem-id")), bookings["rooms"])
        self.assertIn(("Tuesday", 1, main.normalize_room_identifier("lab-chem-id")), bookings["rooms"])

    def test_multidivision_parallel_batches_A_and_B(self):
        """Verify DIV-A uses A1/A2 and DIV-B uses B1/B2, never mixed, and both schedule parallel labs."""
        subjects = [
            {
                "_id": "chem-1",
                "subjectName": "Chemistry for CSE Stream",
                "subjectCode": "26UCHECS12",
                "lectureHours": 3,
                "tutorialHours": 0,
                "practicalHours": 2,
                "numberOfBatches": 2,
                "semester": 1,
                "subjectType": "integrated",
            },
            {
                "_id": "pop-1",
                "subjectName": "Principles of C Programming",
                "subjectCode": "26UPC13",
                "lectureHours": 3,
                "tutorialHours": 0,
                "practicalHours": 2,
                "numberOfBatches": 2,
                "semester": 1,
                "subjectType": "integrated",
            },
            {
                "_id": "math-1",
                "subjectName": "Mathematics-I",
                "subjectCode": "26UMAT11",
                "lectureHours": 3,
                "tutorialHours": 1,
                "practicalHours": 2,
                "numberOfBatches": 1,
                "isFullClassLab": True,
                "semester": 1,
                "subjectType": "integrated",
            },
        ]
        teachers = [
            {"_id": f"teacher-{i}", "name": f"Faculty {i}", "maxWorkloadPerWeek": 30.0, "currentWorkload": 0.0}
            for i in range(1, 20)
        ]
        rooms = [
            {"_id": "room-101", "roomNumber": "101", "capacity": 60},
            {"_id": "room-102", "roomNumber": "102", "capacity": 60},
        ]
        labs_config = [
            {"_id": "lab-chem", "id": "lab-chem", "name": "Chemistry Lab", "capacity": 30},
            {"_id": "lab-cp", "id": "lab-cp", "name": "Computing Lab", "capacity": 30},
            {"_id": "lab-math", "id": "lab-math", "name": "Math Lab", "capacity": 60},
        ]
        fixed_timings = {
            "DIV-A": {
                "chem-1": [
                    {"batch": "A1", "day": "Monday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["teacher-1", "teacher-2"]},
                    {"batch": "A2", "day": "Wednesday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["teacher-1", "teacher-2"]},
                ],
                "pop-1": [
                    {"batch": "A2", "day": "Monday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["teacher-3", "teacher-4"]},
                    {"batch": "A1", "day": "Wednesday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["teacher-3", "teacher-4"]},
                ],
            },
            "DIV-B": {
                "chem-1": [
                    {"batch": "B1", "day": "Tuesday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["teacher-1", "teacher-2"]},
                    {"batch": "B2", "day": "Thursday", "time": "08:00", "labRoom": "lab-chem", "labAssistants": ["teacher-1", "teacher-2"]},
                ],
                "pop-1": [
                    {"batch": "B2", "day": "Tuesday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["teacher-3", "teacher-4"]},
                    {"batch": "B1", "day": "Thursday", "time": "08:00", "labRoom": "lab-cp", "labAssistants": ["teacher-3", "teacher-4"]},
                ],
            },
        }
        faculty_mapping = {
            "DIV-A": {
                "chem-1": {"theory": "teacher-1"},
                "pop-1": {"theory": "teacher-3"},
                "math-1": {"theory": "teacher-5"},
            },
            "DIV-B": {
                "chem-1": {"theory": "teacher-6"},
                "pop-1": {"theory": "teacher-7"},
                "math-1": {"theory": "teacher-8"},
            },
        }

        req = main.GenerationRequest(
            subjects=subjects,
            teachers=teachers,
            rooms=rooms,
            constraints={},
            facultyMapping=faculty_mapping,
            divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
            semester=1,
            branch="CSE",
            labsConfig=labs_config,
            fixedTimings=fixed_timings,
            entryMode="dynamic",
        )
        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")

        # Verify DIV-A batches only use A-prefix (A1, A2) and combined cell
        div_a_mon = res["matrix"]["DIV-A"]["days"]["Monday"]["08:00"]
        self.assertIsNotNone(div_a_mon)
        self.assertIn("A1", div_a_mon["displayLabel"])
        self.assertIn("A2", div_a_mon["displayLabel"])
        self.assertNotIn("B", div_a_mon["displayLabel"])
        self.assertIn("26UCHECS12 (A1)", div_a_mon["displayLabel"])
        self.assertIn("26UPC13 (A2)", div_a_mon["displayLabel"])

        # Verify DIV-A reverse arrangement on Wednesday: A2 Chem / A1 POP
        div_a_wed = res["matrix"]["DIV-A"]["days"]["Wednesday"]["08:00"]
        self.assertIsNotNone(div_a_wed)
        self.assertIn("26UCHECS12 (A2)", div_a_wed["displayLabel"])
        self.assertIn("26UPC13 (A1)", div_a_wed["displayLabel"])

        # Verify DIV-B batches only use B-prefix (B1, B2) and combined cell
        div_b_tue = res["matrix"]["DIV-B"]["days"]["Tuesday"]["08:00"]
        self.assertIsNotNone(div_b_tue)
        self.assertIn("B1", div_b_tue["displayLabel"])
        self.assertIn("B2", div_b_tue["displayLabel"])
        self.assertNotIn("A", div_b_tue["displayLabel"])
        self.assertIn("26UCHECS12 (B1)", div_b_tue["displayLabel"])
        self.assertIn("26UPC13 (B2)", div_b_tue["displayLabel"])

        # Verify DIV-B reverse arrangement on Thursday: B2 Chem / B1 POP
        div_b_thu = res["matrix"]["DIV-B"]["days"]["Thursday"]["08:00"]
        self.assertIsNotNone(div_b_thu)
        self.assertIn("26UCHECS12 (B2)", div_b_thu["displayLabel"])
        self.assertIn("26UPC13 (B1)", div_b_thu["displayLabel"])


if __name__ == "__main__":
    unittest.main()
