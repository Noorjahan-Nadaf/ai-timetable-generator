import unittest
import main
from test_dynamic_rotating_labs import create_base_teachers, create_base_labs, create_base_rooms


class TestDynamicEntryFeatures(unittest.TestCase):
    def test_sem1_dynamic_na_excludes_credit_and_lab(self):
        subjects = [
            {"_id": "s_math", "subjectCode": "MA101", "subjectName": "Mathematics-I", "department": "Mathematics", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 1, "credits": 4, "subjectType": "theory"},
            {"_id": "s_chem", "subjectCode": "22CHES12", "subjectName": "Chemistry for CSE Stream", "department": "Chemistry", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 1, "numberOfBatches": 2, "credits": 4, "subjectType": "theory"},
            {"_id": "s_pop", "subjectCode": "22POP13", "subjectName": "Principles of C Programming", "department": "CSE", "lectureHours": 3, "tutorialHours": 0, "practicalHours": 1, "numberOfBatches": 2, "credits": 4, "subjectType": "theory"},
        ]
        teachers = create_base_teachers() + [
            {"_id": "tm_1", "name": "Prof Math 1", "department": "Mathematics", "maxWorkloadPerWeek": 20},
            {"_id": "tm_2", "name": "Prof Math 2", "department": "Mathematics", "maxWorkloadPerWeek": 20},
            {"_id": "tc_1", "name": "Prof Chem 1", "department": "Chemistry", "maxWorkloadPerWeek": 20},
            {"_id": "tc_2", "name": "Prof Chem 2", "department": "Chemistry", "maxWorkloadPerWeek": 20},
        ]
        labs = create_base_labs()
        rooms = create_base_rooms()

        fixed_timings = {
            "DIV-A": {
                "s_math": [
                    {"day": "Monday", "time": "08:00"},
                    {"day": "N/A", "time": "N/A"},
                    {"day": "Friday", "time": "10:30"},
                    {"day": "N/A", "time": "N/A", "batch": "Full Class"},
                ],
                "s_chem": [
                    {"day": "Tuesday", "time": "09:00"},
                    {"day": "Thursday", "time": "10:30"},
                    {"day": "Saturday", "time": "09:00"},
                    {"day": "N/A", "time": "N/A", "batch": "A1"},
                    {"day": "Friday", "time": "14:30", "batch": "A2"},
                ],
            }
        }
        faculty_mapping = {
            "DIV-A": {
                "s_math": {"theory": "tm_1", "lab": ["tm_1", "tm_2"]},
                "s_chem": {"theory": "tc_1", "lab": ["tc_1", "tc_2"]},
                "s_pop": {"theory": "t_1", "lab": ["t_1", "t_2"]},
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
            fixedTimings=fixed_timings,
            facultyMaxWorkloads={t["_id"]: 24 for t in teachers},
        )
        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)
        sched = data["rawSchedules"]["DIV-A"]

        math_th = [e for e in sched if e["subject"]["_id"] == "s_math" and e["type"] == "theory"]
        math_labs = [e for e in sched if e["subject"]["_id"] == "s_math" and e["type"] == "lab"]
        chem_labs = [e for e in sched if e["subject"]["_id"] == "s_chem" and e["type"] == "lab"]
        pop_labs = [e for e in sched if e["subject"]["_id"] == "s_pop" and e["type"] == "lab"]

        self.assertEqual(len(math_th), 2, f"Expected 2 Maths theory classes (1 excluded via NA), got {len(math_th)}")
        self.assertEqual({(e["day"], e["startTime"]) for e in math_th}, {("Monday", "08:00"), ("Friday", "10:30")})
        self.assertEqual(len(math_labs), 0, "Maths Full-Class lab marked NA must be excluded")
        self.assertEqual(len(chem_labs), 1, "Only A2 Chem lab should run when A1 is NA")
        self.assertEqual(chem_labs[0]["batch"]["batchName"], "A2")
        self.assertEqual((chem_labs[0]["day"], chem_labs[0]["startTime"]), ("Friday", "14:30"))
        self.assertEqual(len(pop_labs), 2, "POP labs for both batches must remain unaffected")

    def _assert_pairwise_3_batch_sem(self, sem_num, subjects, faculty_mapping):
        teachers = create_base_teachers()
        labs = create_base_labs()
        rooms = create_base_rooms()

        req = main.GenerationRequest(
            semester=sem_num,
            branch="CSE",
            entryMode="dynamic",
            program="UG",
            startTime="08:00" if sem_num == 5 else "09:00",
            constraints={},
            subjects=subjects,
            teachers=teachers,
            rooms=rooms,
            labsConfig=labs,
            divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
            facultyMapping=faculty_mapping,
            fixedTimings={},
            facultyMaxWorkloads={t["_id"]: 24 for t in teachers},
        )
        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)

        for div_name, prefix in [("DIV-A", "A"), ("DIV-B", "B")]:
            expected_pairs = [
                f"{prefix}1 + {prefix}2",
                f"{prefix}2 + {prefix}3",
                f"{prefix}3 + {prefix}1",
            ]
            matrix_days = data["matrix"][div_name]["days"]
            pair_cells = []
            for day, slots in matrix_days.items():
                for st, cell in slots.items():
                    if cell and cell.get("type") == "lab":
                        self.assertEqual(cell.get("duration"), 2)
                        if cell.get("pairLabel"):
                            pair_cells.append((day, st, cell["pairLabel"]))

            self.assertEqual(
                sorted([p[2] for p in pair_cells]),
                sorted(expected_pairs),
                f"Sem {sem_num} {div_name} expected pairwise combos {expected_pairs}, got {pair_cells}",
            )
            # All 3 pairwise slots must be at distinct (day, startTime) windows because batches overlap pairwise
            self.assertEqual(len({(p[0], p[1]) for p in pair_cells}), 3)

            # Each batch A1/A2/A3 (or B1/B2/B3) must have each of the 2 lab subjects once (no duplicates)
            sched = data["rawSchedules"][div_name]
            sub_ids = {s["_id"] for s in subjects if s.get("subjectType") == "lab" or s.get("practicalHours", 0) > 0}
            for idx_b in range(1, 4):
                b_name = f"{prefix}{idx_b}"
                b_subs = [e["subject"]["_id"] for e in sched if e["type"] == "lab" and e.get("batch", {}).get("batchName") == b_name]
                self.assertEqual(len(b_subs), 2, f"{div_name} {b_name} expected 2 lab sessions, got {b_subs}")
                self.assertEqual(set(b_subs), sub_ids)

    def test_sem5_dynamic_pairwise_3_batches(self):
        subjects = [
            {"_id": "s_dbms", "subjectCode": "22UCSC501", "subjectName": "Database Management Systems", "lectureHours": 4, "practicalHours": 1, "numberOfBatches": 3, "credits": 4, "subjectType": "theory"},
            {"_id": "s_py", "subjectCode": "22UCSL503", "subjectName": "Python Programming Laboratory", "lectureHours": 0, "practicalHours": 1, "numberOfBatches": 3, "credits": 1, "subjectType": "lab"},
        ]
        fmap = {
            "DIV-A": {"s_dbms": {"theory": "t_1", "lab": ["t_1", "t_2"]}, "s_py": {"theory": "t_3", "lab": ["t_3", "t_4"]}},
            "DIV-B": {"s_dbms": {"theory": "t_5", "lab": ["t_5", "t_6"]}, "s_py": {"theory": "t_7", "lab": ["t_7", "t_8"]}},
        }
        self._assert_pairwise_3_batch_sem(5, subjects, fmap)

    def test_sem6_dynamic_pairwise_3_batches(self):
        subjects = [
            {"_id": "s_cn", "subjectCode": "22UCSL603", "subjectName": "Computer Networks Laboratory", "lectureHours": 0, "practicalHours": 2, "numberOfBatches": 3, "credits": 1, "subjectType": "lab"},
            {"_id": "s_aiml", "subjectCode": "22UCSL604", "subjectName": "AI and ML Laboratory", "lectureHours": 0, "practicalHours": 2, "numberOfBatches": 3, "credits": 1, "subjectType": "lab"},
        ]
        fmap = {
            "DIV-A": {"s_cn": {"theory": "t_1", "lab": ["t_1", "t_2"]}, "s_aiml": {"theory": "t_3", "lab": ["t_3", "t_4"]}},
            "DIV-B": {"s_cn": {"theory": "t_5", "lab": ["t_5", "t_6"]}, "s_aiml": {"theory": "t_7", "lab": ["t_7", "t_8"]}},
        }
        self._assert_pairwise_3_batch_sem(6, subjects, fmap)

    def test_open_elective_exact_configured_slots_and_conflict_rejection(self):
        subjects = [
            {"_id": "s_cns", "subjectCode": "22UCSC700", "subjectName": "CNS", "lectureHours": 3, "practicalHours": 0, "credits": 3, "subjectType": "theory"},
            {"_id": "s_oe", "subjectCode": "22UCSO740", "subjectName": "Blockchain Technology", "subjectCategory": "Open Elective", "elective": True, "lectureHours": 3, "practicalHours": 0, "credits": 3, "subjectType": "theory"},
        ]
        teachers = create_base_teachers()
        labs = create_base_labs()
        rooms = create_base_rooms()

        oe_slots = [
            {"day": "Tuesday", "time": "09:00"},
            {"day": "Wednesday", "time": "09:00"},
            {"day": "Thursday", "time": "11:30"},
        ]
        req = main.GenerationRequest(
            semester=7,
            branch="CSE",
            entryMode="dynamic",
            program="UG",
            startTime="09:00",
            constraints={},
            subjects=subjects,
            teachers=teachers,
            rooms=rooms,
            labsConfig=labs,
            divisions=[{"name": "DIV-A", "strength": 60}, {"name": "DIV-B", "strength": 60}],
            facultyMapping={
                "DIV-A": {"s_cns": {"theory": "t_1"}, "s_oe": {"theory": "t_2"}},
                "DIV-B": {"s_cns": {"theory": "t_3"}, "s_oe": {"theory": "t_4"}},
            },
            fixedTimings={"DIV-A": {"s_oe": oe_slots}, "DIV-B": {"s_oe": oe_slots}},
            facultyMaxWorkloads={t["_id"]: 24 for t in teachers},
        )
        res = main.generate_timetable(req)
        self.assertEqual(res.get("status"), "success")
        data = res.get("data", res)
        expected = {("Tuesday", "09:00"), ("Wednesday", "09:00"), ("Thursday", "11:30")}
        for div_name in ["DIV-A", "DIV-B"]:
            oe_entries = [e for e in data["rawSchedules"][div_name] if e["subject"]["_id"] == "s_oe"]
            self.assertEqual({(e["day"], e["startTime"]) for e in oe_entries}, expected)
            self.assertEqual(len(oe_entries), 3)

        # Invalid 08:00 slot for 09:00-start Sem 7 must raise HTTPException(400), NOT silently move
        bad_req = req.model_copy(deep=True)
        bad_req.fixedTimings = {
            "DIV-A": {"s_oe": [{"day": "Tuesday", "time": "08:00"}, {"day": "Wednesday", "time": "09:00"}, {"day": "Thursday", "time": "11:30"}]},
            "DIV-B": {"s_oe": [{"day": "Tuesday", "time": "08:00"}, {"day": "Wednesday", "time": "09:00"}, {"day": "Thursday", "time": "11:30"}]},
        }
        with self.assertRaises(main.HTTPException) as ctx:
            main.generate_timetable(bad_req)
        self.assertEqual(ctx.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
