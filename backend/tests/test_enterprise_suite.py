import io
import os
import sys
import unittest
import zipfile

# Ensure workspace root is importable and point DATABASE_URL to isolated SQLite test DB
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

TEST_DB_PATH = os.path.join(os.path.dirname(__file__), "test_smartcorp.db")
if os.path.exists(TEST_DB_PATH):
    os.remove(TEST_DB_PATH)

os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH}"
os.environ["GEMINI_API_KEY"] = ""  # Test deterministic paths without external network dependency

from fastapi.testclient import TestClient  # noqa: E402
from backend.database import Base, engine, SessionLocal, run_safe_migrations  # noqa: E402
from backend.models import Organization, User, Project, Task, Document  # noqa: E402
from backend.auth import get_password_hash  # noqa: E402
from backend.seed import ensure_new_feature_defaults  # noqa: E402
from backend.main import app  # noqa: E402


def _make_minimal_xlsx_bytes() -> bytes:
    """Create a valid minimal .xlsx zip archive in memory to test stdlib XLSX parsing."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
            "</Types>",
        )
        zf.writestr(
            "xl/sharedStrings.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">'
            "<si><t>Department</t></si><si><t>Spend</t></si>"
            "<si><t>Engineering</t></si><si><t>Product</t></si>"
            "</sst>",
        )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
            '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1200</v></c></row>'
            '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>800</v></c></row>'
            "</sheetData></worksheet>",
        )
    return buf.getvalue()


class SmartCorpEnterpriseTestSuite(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        Base.metadata.create_all(bind=engine)
        run_safe_migrations()
        db = SessionLocal()
        try:
            org1 = Organization(name="Acme Corp", slug="acme-corp")
            org2 = Organization(name="Globex Labs", slug="globex-labs")
            db.add_all([org1, org2])
            db.commit()
            db.refresh(org1)
            db.refresh(org2)

            pw = get_password_hash("password123")
            cls.admin = User(org_id=org1.id, email="anush@acmecorp.com", name="Anush", role="Admin", department="Executive", hashed_password=pw)
            cls.hr = User(org_id=org1.id, email="sidharth@acmecorp.com", name="Sidharth", role="HR", department="People Ops", hashed_password=pw)
            cls.manager = User(org_id=org1.id, email="nicholas@acmecorp.com", name="Nicholas", role="Manager", department="Product", hashed_password=pw)
            cls.emp = User(org_id=org1.id, email="hitesh@acmecorp.com", name="Hitesh", role="Employee", department="Engineering", hashed_password=pw)
            cls.other_org_admin = User(org_id=org2.id, email="admin@globex.com", name="Marcus", role="Admin", department="Executive", hashed_password=pw)
            db.add_all([cls.admin, cls.hr, cls.manager, cls.emp, cls.other_org_admin])
            db.commit()
            for u in [cls.admin, cls.hr, cls.manager, cls.emp, cls.other_org_admin]:
                db.refresh(u)

            proj = Project(org_id=org1.id, name="Enterprise Migration v2", status="In Progress", department="Engineering", owner_id=cls.admin.id)
            db.add(proj)
            db.commit()
            db.refresh(proj)
            cls.proj = proj

            db.add(Task(org_id=org1.id, project_id=proj.id, assignee_id=cls.emp.id, title="Build RBAC tests", status="In Progress", priority="High", estimated_hours=8.0))
            db.add(Document(org_id=org1.id, uploaded_by=cls.admin.id, title="Public Leave Policy", filename="Leave.txt", category="HR", access_level="all", chunk_count=1))
            db.add(Document(org_id=org1.id, uploaded_by=cls.admin.id, title="Executive HR Salary Band", filename="HR_Secret.txt", category="HR", access_level="hr_only", chunk_count=1))
            db.commit()

            ensure_new_feature_defaults(db)
            cls.proj_id = proj.id
            cls.emp_id = cls.emp.id
            cls.emp_org_id = cls.emp.org_id
        finally:
            db.close()

        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        engine.dispose()
        if os.path.exists(TEST_DB_PATH):
            try:
                os.remove(TEST_DB_PATH)
            except Exception:
                pass

    def _login(self, email: str, password: str = "password123") -> str:
        res = self.client.post("/api/auth/login", json={"email": email, "password": password})
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["access_token"]

    def test_01_health_and_auth_and_audit(self):
        h = self.client.get("/api/health")
        self.assertEqual(h.status_code, 200)
        self.assertEqual(h.json()["status"], "ok")

        # Failed login triggers 401
        bad = self.client.post("/api/auth/login", json={"email": "anush@acmecorp.com", "password": "wrongpassword"})
        self.assertEqual(bad.status_code, 401)

        admin_tok = self._login("anush@acmecorp.com")
        aud = self.client.get("/api/audit-events?status=FAILURE", headers={"Authorization": f"Bearer {admin_tok}"})
        self.assertEqual(aud.status_code, 200)
        self.assertTrue(any(e["action"] == "USER_LOGIN_FAILED" for e in aud.json()))

        # Logout logged
        out = self.client.post("/api/auth/logout", headers={"Authorization": f"Bearer {admin_tok}"})
        self.assertEqual(out.status_code, 200)

    def test_02_rbac_and_tenant_isolation(self):
        emp_tok = self._login("hitesh@acmecorp.com")
        hr_tok = self._login("sidharth@acmecorp.com")
        mgr_tok = self._login("nicholas@acmecorp.com")
        admin_tok = self._login("anush@acmecorp.com")
        globex_tok = self._login("admin@globex.com")

        # Employee blocked from audit, users, project intelligence, meeting analyze, org payroll
        for ep in ["/api/audit-events", "/api/users", "/api/project-intelligence", "/api/payroll"]:
            r = self.client.get(ep, headers={"Authorization": f"Bearer {emp_tok}"})
            self.assertEqual(r.status_code, 403, f"{ep} should forbid Employee")

        # HR blocked from audit & project intelligence & creating Admin
        self.assertEqual(self.client.get("/api/audit-events", headers={"Authorization": f"Bearer {hr_tok}"}).status_code, 403)
        self.assertEqual(
            self.client.post(
                "/api/users",
                headers={"Authorization": f"Bearer {hr_tok}"},
                json={"name": "Bad Admin", "email": "bad@acmecorp.com", "password": "password123", "role": "Admin"},
            ).status_code,
            403,
        )

        # Document access control: Employee cannot see hr_only document
        emp_docs = self.client.get("/api/documents", headers={"Authorization": f"Bearer {emp_tok}"}).json()
        self.assertFalse(any(d["filename"] == "HR_Secret.txt" for d in emp_docs))
        hr_docs = self.client.get("/api/documents", headers={"Authorization": f"Bearer {hr_tok}"}).json()
        self.assertTrue(any(d["filename"] == "HR_Secret.txt" for d in hr_docs))

        # Cross-tenant isolation: Globex admin cannot see Acme Corp's project
        globex_proj = self.client.get(f"/api/projects/{self.proj_id}", headers={"Authorization": f"Bearer {globex_tok}"})
        self.assertEqual(globex_proj.status_code, 404)

        # Manager CAN view project intelligence & audit trail
        self.assertEqual(self.client.get("/api/project-intelligence", headers={"Authorization": f"Bearer {mgr_tok}"}).status_code, 200)
        self.assertEqual(self.client.get("/api/audit-events", headers={"Authorization": f"Bearer {admin_tok}"}).status_code, 200)

    def test_03_websocket_auth_enforced(self):
        emp_tok = self._login("hitesh@acmecorp.com")
        # Valid org_id + token succeeds
        with self.client.websocket_connect(f"/ws/{self.emp_org_id}?token={emp_tok}") as ws:
            ws.send_text("ping")
            self.assertEqual(ws.receive_text(), "pong")

        # Missing token or wrong org_id fails
        with self.assertRaises(Exception):
            with self.client.websocket_connect(f"/ws/{self.emp_org_id}"):
                pass
        with self.assertRaises(Exception):
            with self.client.websocket_connect(f"/ws/2?token={emp_tok}"):
                pass

    def test_04_avatar_upload_and_profile_security(self):
        emp_tok = self._login("hitesh@acmecorp.com")
        globex_tok = self._login("admin@globex.com")
        png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"

        # Invalid file rejected
        bad = self.client.post(
            "/api/profile/avatar",
            headers={"Authorization": f"Bearer {emp_tok}"},
            files={"file": ("evil.exe", b"MZ1234", "application/octet-stream")},
        )
        self.assertEqual(bad.status_code, 400)

        # Valid PNG succeeds
        up = self.client.post(
            "/api/profile/avatar",
            headers={"Authorization": f"Bearer {emp_tok}"},
            files={"file": ("avatar.png", png_bytes, "image/png")},
        )
        self.assertEqual(up.status_code, 200)
        self.assertTrue(up.json()["has_avatar"])

        # Unauthenticated avatar fetch blocked
        self.assertEqual(self.client.get(f"/api/users/{self.emp_id}/avatar").status_code, 401)
        # Cross-tenant avatar fetch blocked
        self.assertEqual(self.client.get(f"/api/users/{self.emp_id}/avatar?token={globex_tok}").status_code, 404)
        # Same-org authenticated fetch succeeds
        ok = self.client.get(f"/api/users/{self.emp_id}/avatar?token={emp_tok}")
        self.assertEqual(ok.status_code, 200)

    def test_05_payroll_privacy_and_pdf(self):
        emp_tok = self._login("hitesh@acmecorp.com")
        admin_tok = self._login("anush@acmecorp.com")

        my_pays = self.client.get("/api/payroll/my", headers={"Authorization": f"Bearer {emp_tok}"}).json()
        self.assertGreater(len(my_pays), 0)
        emp_pay_id = my_pays[0]["id"]

        # Employee downloads own PDF
        pdf_res = self.client.get(f"/api/payroll/{emp_pay_id}/pdf", headers={"Authorization": f"Bearer {emp_tok}"})
        self.assertEqual(pdf_res.status_code, 200)
        self.assertTrue(pdf_res.content.startswith(b"%PDF-"))

        # Admin's payslip cannot be downloaded by Employee
        admin_pays = self.client.get("/api/payroll/my", headers={"Authorization": f"Bearer {admin_tok}"}).json()
        admin_pay_id = admin_pays[0]["id"]
        forbidden = self.client.get(f"/api/payroll/{admin_pay_id}/pdf", headers={"Authorization": f"Bearer {emp_tok}"})
        self.assertEqual(forbidden.status_code, 403)

    def test_06_tasks_projects_leaves_meetings_analyst_and_assistant(self):
        admin_tok = self._login("anush@acmecorp.com")
        emp_tok = self._login("hitesh@acmecorp.com")

        # Create task & comment
        tk = self.client.post(
            "/api/tasks",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"title": "Verify End-to-End Flow", "project_id": self.proj_id, "assignee_id": self.emp_id, "priority": "High", "estimated_hours": 5},
        )
        self.assertEqual(tk.status_code, 201)
        task_id = tk.json()["id"]
        cm = self.client.post(f"/api/tasks/{task_id}/comments", headers={"Authorization": f"Bearer {emp_tok}"}, json={"content": "Working on it"})
        self.assertEqual(cm.status_code, 201)

        # Leave apply -> self-approve forbidden -> Admin approve succeeds
        lv = self.client.post(
            "/api/leaves",
            headers={"Authorization": f"Bearer {emp_tok}"},
            json={"leave_type": "Casual Leave", "start_date": "2027-02-01", "end_date": "2027-02-02", "reason": "Family event"},
        )
        self.assertEqual(lv.status_code, 201)
        lv_id = lv.json()["id"]
        self.assertEqual(self.client.post(f"/api/leaves/{lv_id}/approve", headers={"Authorization": f"Bearer {emp_tok}"}, json={}).status_code, 403)
        self.assertEqual(self.client.post(f"/api/leaves/{lv_id}/approve", headers={"Authorization": f"Bearer {admin_tok}"}, json={}).status_code, 200)

        # Meeting Intelligence analyze & save
        mt = self.client.post(
            "/api/meetings/analyze",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"notes": "Sprint sync\n- Decided to launch v2 on Friday.\n- Hitesh to deploy API by 2026-12-20."},
        )
        self.assertEqual(mt.status_code, 200)
        self.assertGreater(len(mt.json()["tasks"]), 0)
        sv = self.client.post(
            "/api/meetings/save",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"title": "Sprint Sync Test", "transcript": "Sprint sync notes", "summary": mt.json()["summary"], "tasks": mt.json()["tasks"]},
        )
        self.assertEqual(sv.status_code, 201)

        # Data Analyst CSV & XLSX
        csv_res = self.client.post(
            "/api/analyst/analyze",
            headers={"Authorization": f"Bearer {emp_tok}"},
            files={"file": ("metrics.csv", b"Team,Score\nEng,90\nProd,80\n", "text/csv")},
        )
        self.assertEqual(csv_res.status_code, 200)
        self.assertEqual(csv_res.json()["row_count"], 2)
        self.assertEqual(csv_res.json()["column_profiles"][1]["stats"]["mean"], 85.0)

        xlsx_res = self.client.post(
            "/api/analyst/analyze",
            headers={"Authorization": f"Bearer {emp_tok}"},
            files={"file": ("budget.xlsx", _make_minimal_xlsx_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        self.assertEqual(xlsx_res.status_code, 200)
        self.assertEqual(xlsx_res.json()["column_profiles"][1]["stats"]["sum"], 2000.0)

        # Unified Assistant + Global Search + Dashboard Summary
        asst = self.client.post("/api/assistant/chat", headers={"Authorization": f"Bearer {emp_tok}"}, json={"message": "What is my leave balance?"})
        self.assertEqual(asst.status_code, 200)
        self.assertIn("Casual Leave", asst.json()["answer"])

        srch = self.client.get("/api/search?q=Verify", headers={"Authorization": f"Bearer {emp_tok}"})
        self.assertEqual(srch.status_code, 200)
        self.assertTrue(any(t["id"] == task_id for t in srch.json()["tasks"]))

        dash = self.client.get("/api/dashboard/summary", headers={"Authorization": f"Bearer {admin_tok}"})
        self.assertEqual(dash.status_code, 200)
        self.assertIn("completion_trend", dash.json())
        self.assertIn("project_health", dash.json())


if __name__ == "__main__":
    unittest.main(verbosity=2)
