import sys
import os
import json
from datetime import datetime, timedelta, timezone

# Ensure parent directory is in sys.path so backend imports work directly
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from backend.database import engine, SessionLocal, Base
from backend.models import (
    Organization,
    User,
    Department,
    Project,
    ProjectMilestone,
    Task,
    Document,
    AuditEvent,
    CalendarEvent,
    LeaveBalance,
    LeaveRequest,
    PayrollBatchRun,
    PayrollRecord,
    EmployeeCompensationProfile,
    Announcement,
    Notification,
)
from backend.auth import get_password_hash, hash_password
from backend.permissions import get_or_create_feature_config
from backend.services.payroll_service import calculate_indian_it_compensation, estimate_monthly_tds

DEFAULT_LEAVE_QUOTAS = {
    "Casual Leave": 12.0,
    "Sick Leave": 10.0,
    "Earned Leave": 15.0,
}


def ensure_new_feature_defaults(db=None):
    """
    Non-destructively initialize initial LeaveBalance quotas (for users who have none)
    and starter CalendarEvent records (for orgs with 0 calendar events).
    Safe to run on every startup without overwriting production data.
    """
    own_session = db is None
    if own_session:
        db = SessionLocal()
    try:
        current_year = datetime.now(timezone.utc).year
        now = datetime.now(timezone.utc)
        orgs = db.query(Organization).all()

        for org in orgs:
            users = db.query(User).filter(User.org_id == org.id, User.is_active == True).all()
            for u in users:
                existing_bal = (
                    db.query(LeaveBalance)
                    .filter(
                        LeaveBalance.org_id == org.id,
                        LeaveBalance.user_id == u.id,
                        LeaveBalance.year == current_year,
                    )
                    .count()
                )
                if existing_bal == 0:
                    for leave_type, quota in DEFAULT_LEAVE_QUOTAS.items():
                        db.add(
                            LeaveBalance(
                                org_id=org.id,
                                user_id=u.id,
                                leave_type=leave_type,
                                year=current_year,
                                total_days=quota,
                                used_days=0.0,
                            )
                        )

            existing_cal = db.query(CalendarEvent).filter(CalendarEvent.org_id == org.id).count()
            if existing_cal == 0 and users:
                lead = next((u for u in users if u.role in ("Admin", "Manager")), users[0])
                today_start = now.replace(hour=10, minute=0, second=0, microsecond=0)
                starter_events = [
                    CalendarEvent(
                        org_id=org.id,
                        created_by=lead.id,
                        title=f"{org.name} Weekly Operations Sync",
                        description="Cross-functional delivery alignment, blocker triage, and sprint velocity review.",
                        category="meeting",
                        start_time=today_start + timedelta(days=1),
                        end_time=today_start + timedelta(days=1, hours=1),
                        all_day=False,
                        location="Executive War Room / Meet",
                        attendees=f'["{lead.name}"]',
                    ),
                    CalendarEvent(
                        org_id=org.id,
                        created_by=lead.id,
                        title="Security & Compliance Checkpoint",
                        description="Quarterly policy verification and access governance audit.",
                        category="review",
                        start_time=today_start + timedelta(days=3, hours=4),
                        end_time=today_start + timedelta(days=3, hours=5),
                        all_day=False,
                        location="Governance Channel",
                        attendees=f'["{lead.name}"]',
                    ),
                    CalendarEvent(
                        org_id=org.id,
                        created_by=lead.id,
                        title="All-Hands Product & People Townhall",
                        description="Company-wide roadmap milestones and People Ops updates.",
                        category="company",
                        start_time=today_start + timedelta(days=6, hours=1),
                        end_time=today_start + timedelta(days=6, hours=2, minutes=30),
                        all_day=False,
                        location="Main Auditorium / Livestream",
                        attendees="[]",
                    ),
                ]
                db.add_all(starter_events)

            # Seed Departments if empty
            if db.query(Department).filter(Department.org_id == org.id).count() == 0 and users:
                dept_names = sorted({(u.department or "Operations") for u in users} | {"Engineering", "Product", "People Ops", "Executive"})
                for dname in dept_names:
                    head = next((u for u in users if (u.department or "").lower() == dname.lower()), None)
                    db.add(
                        Department(
                            org_id=org.id,
                            name=dname,
                            code=dname[:3].upper(),
                            description=f"{dname} department operations and delivery unit.",
                            head_user_id=head.id if head else None,
                        )
                    )

            # Seed Project deadlines/departments & Milestones if empty
            org_projects = db.query(Project).filter(Project.org_id == org.id).all()
            lead = next((u for u in users if u.role in ("Admin", "Manager")), users[0] if users else None)
            for idx, proj in enumerate(org_projects):
                if not proj.department:
                    proj.department = "Engineering" if idx == 0 else "Executive"
                if not proj.owner_id and lead:
                    proj.owner_id = lead.id
                if not proj.deadline:
                    proj.deadline = now + timedelta(days=14 + idx * 10)
                if db.query(ProjectMilestone).filter(ProjectMilestone.project_id == proj.id).count() == 0:
                    db.add_all([
                        ProjectMilestone(
                            org_id=org.id,
                            project_id=proj.id,
                            title="Architecture & Access Review",
                            due_date=now - timedelta(days=2),
                            completed=True,
                        ),
                        ProjectMilestone(
                            org_id=org.id,
                            project_id=proj.id,
                            title="Core Deliverable Sign-off",
                            due_date=now + timedelta(days=7 + idx * 5),
                            completed=False,
                        ),
                    ])

            # Seed / Upgrade Indian IT Compensation Profiles & Demo Payroll Records idempotently
            indian_profiles_by_email = {
                "anush@acmecorp.com": {
                    "employee_code": "EMP-101",
                    "designation": "VP Operations",
                    "pan_number": "ABCPA4129K",
                    "uan_number": "101482930411",
                    "esic_number": "N/A",
                    "date_of_joining": "2022-03-14",
                    "work_location": "Bengaluru",
                    "is_metro": True,
                    "bank_name": "HDFC Bank",
                    "bank_account_masked": "HDFC •••• 4821",
                    "ifsc_code": "HDFC0000148",
                    "annual_ctc": 2400000.0,
                    "basic_pct": 50.0,
                    "lta_monthly": 5000.0,
                    "variable_pay_pct": 15.0,
                    "pf_capped": False,
                    "monthly_tds": 26500.0,
                    "lwf_monthly": 0.0,
                },
                "sidharth@acmecorp.com": {
                    "employee_code": "EMP-102",
                    "designation": "HR Lead",
                    "pan_number": "BGCPS7834M",
                    "uan_number": "101592837462",
                    "esic_number": "N/A",
                    "date_of_joining": "2023-01-09",
                    "work_location": "Bengaluru",
                    "is_metro": True,
                    "bank_name": "ICICI Bank",
                    "bank_account_masked": "ICIC •••• 7390",
                    "ifsc_code": "ICIC0000219",
                    "annual_ctc": 1400000.0,
                    "basic_pct": 50.0,
                    "lta_monthly": 2500.0,
                    "variable_pay_pct": 10.0,
                    "pf_capped": False,
                    "monthly_tds": 7800.0,
                    "lwf_monthly": 0.0,
                },
                "nicholas@acmecorp.com": {
                    "employee_code": "EMP-103",
                    "designation": "Engineering Manager",
                    "pan_number": "ADLPN5521Q",
                    "uan_number": "101648291035",
                    "esic_number": "N/A",
                    "date_of_joining": "2022-08-22",
                    "work_location": "Bengaluru",
                    "is_metro": True,
                    "bank_name": "HDFC Bank",
                    "bank_account_masked": "HDFC •••• 9104",
                    "ifsc_code": "HDFC0000148",
                    "annual_ctc": 1800000.0,
                    "basic_pct": 50.0,
                    "lta_monthly": 3500.0,
                    "variable_pay_pct": 10.0,
                    "pf_capped": False,
                    "monthly_tds": 14500.0,
                    "lwf_monthly": 0.0,
                },
                "hitesh@acmecorp.com": {
                    "employee_code": "EMP-104",
                    "designation": "Software Engineer",
                    "pan_number": "CKMPH9042R",
                    "uan_number": "101839204718",
                    "esic_number": "N/A",
                    "date_of_joining": "2024-02-05",
                    "work_location": "Bengaluru",
                    "is_metro": True,
                    "bank_name": "Axis Bank",
                    "bank_account_masked": "AXIS •••• 6215",
                    "ifsc_code": "UTIB0000314",
                    "annual_ctc": 1200000.0,
                    "basic_pct": 50.0,
                    "lta_monthly": 2500.0,
                    "variable_pay_pct": 0.0,
                    "pf_capped": False,
                    "monthly_tds": 6500.0,
                    "lwf_monthly": 0.0,
                },
            }

            role_ctc_defaults = {
                "Admin": (2400000.0, 15.0, 5000.0, "VP Operations"),
                "Manager": (1800000.0, 10.0, 3500.0, "Engineering Manager"),
                "HR": (1400000.0, 10.0, 2500.0, "HR Lead"),
                "Employee": (1200000.0, 0.0, 2500.0, "Software Engineer"),
            }

            cur_month = now.strftime("%Y-%m")
            prev_month = (now.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")

            for idx_u, u in enumerate(users):
                email_key = (u.email or "").strip().lower()
                preset = indian_profiles_by_email.get(email_key)
                if preset and not u.designation:
                    u.designation = preset["designation"]

                comp_prof = (
                    db.query(EmployeeCompensationProfile)
                    .filter(EmployeeCompensationProfile.user_id == u.id)
                    .first()
                )
                if not comp_prof:
                    if preset:
                        comp_prof = EmployeeCompensationProfile(
                            org_id=org.id,
                            user_id=u.id,
                            employee_code=preset["employee_code"],
                            pan_number=preset["pan_number"],
                            uan_number=preset["uan_number"],
                            esic_number=preset["esic_number"],
                            date_of_joining=preset["date_of_joining"],
                            work_location=preset["work_location"],
                            is_metro=preset["is_metro"],
                            bank_name=preset["bank_name"],
                            bank_account_masked=preset["bank_account_masked"],
                            ifsc_code=preset["ifsc_code"],
                            annual_ctc=preset["annual_ctc"],
                            basic_pct=preset["basic_pct"],
                            lta_monthly=preset["lta_monthly"],
                            variable_pay_pct=preset["variable_pay_pct"],
                            pf_capped=preset["pf_capped"],
                            monthly_tds=preset["monthly_tds"],
                            lwf_monthly=preset["lwf_monthly"],
                        )
                    else:
                        def_ctc, def_var, def_lta, def_desig = role_ctc_defaults.get(
                            u.role, role_ctc_defaults["Employee"]
                        )
                        if not u.designation:
                            u.designation = def_desig
                        comp_prof = EmployeeCompensationProfile(
                            org_id=org.id,
                            user_id=u.id,
                            employee_code=f"EMP-{110 + u.id}",
                            pan_number=f"ABCPE{1000 + u.id}K",
                            uan_number=f"1019000{10000 + u.id}",
                            esic_number="N/A",
                            date_of_joining="2024-04-01",
                            work_location="Bengaluru",
                            is_metro=True,
                            bank_name="HDFC Bank",
                            bank_account_masked=f"HDFC •••• {3100 + u.id}",
                            ifsc_code="HDFC0000148",
                            annual_ctc=def_ctc,
                            basic_pct=50.0,
                            lta_monthly=def_lta,
                            variable_pay_pct=def_var,
                            pf_capped=False,
                            monthly_tds=estimate_monthly_tds(def_ctc * (1.0 - def_var / 100.0)),
                            lwf_monthly=0.0,
                        )
                    db.add(comp_prof)
                    db.flush()

                calc = calculate_indian_it_compensation(
                    annual_ctc=comp_prof.annual_ctc,
                    basic_pct=comp_prof.basic_pct,
                    is_metro=comp_prof.is_metro,
                    lta_monthly=comp_prof.lta_monthly,
                    variable_pay_pct=comp_prof.variable_pay_pct,
                    pf_capped=comp_prof.pf_capped,
                    total_days=30,
                    lop_days=0,
                    bonus_monthly=0.0,
                    tds_monthly=comp_prof.monthly_tds,
                    lwf_monthly=comp_prof.lwf_monthly,
                )

                # Upgrade any legacy USD/incomplete demo payroll records in-place, and ensure cur_month + prev_month exist
                existing_recs = (
                    db.query(PayrollRecord)
                    .filter(PayrollRecord.org_id == org.id, PayrollRecord.user_id == u.id)
                    .all()
                )
                existing_by_month = {r.pay_month: r for r in existing_recs}

                for r in existing_recs:
                    if r.is_demo and (r.currency != "INR" or float(r.annual_ctc or 0.0) == 0.0):
                        r.basic_salary = calc["basic_salary"]
                        r.hra = calc["hra"]
                        r.lta = calc["lta"]
                        r.special_allowance = calc["special_allowance"]
                        r.allowances = calc["allowances"]
                        r.bonus = calc["bonus"]
                        r.tax_deduction = calc["tax_deduction"]
                        r.pf_deduction = calc["pf_deduction"]
                        r.pt_deduction = calc["pt_deduction"]
                        r.esi_employee = calc["esi_employee"]
                        r.esi_employer = calc["esi_employer"]
                        r.lwf_deduction = calc["lwf_deduction"]
                        r.other_deductions = calc["other_deductions"]
                        r.net_salary = calc["net_salary"]
                        r.employer_pf = calc["employer_pf_monthly"]
                        r.gratuity_monthly = calc["gratuity_monthly"]
                        r.insurance_monthly = calc["insurance_monthly"]
                        r.variable_pay_monthly = calc["part_c_monthly"]
                        r.annual_ctc = calc["annual_ctc"]
                        r.variable_pay_pct = calc["variable_pay_pct"]
                        r.basic_pct = calc["basic_pct"]
                        r.is_metro = calc["is_metro"]
                        r.pf_capped = calc["pf_capped"]
                        r.total_days = calc["total_days"]
                        r.paid_days = calc["paid_days"]
                        r.lop_days = calc["lop_days"]
                        r.work_location = comp_prof.work_location
                        r.payment_mode = "NEFT/IMPS"
                        r.currency = "INR"
                        r.notes = f"Indian IT statutory payroll ({comp_prof.employee_code}, {comp_prof.work_location})."

                for m_idx, pm in enumerate([cur_month, prev_month]):
                    if pm not in existing_by_month:
                        db.add(
                            PayrollRecord(
                                org_id=org.id,
                                user_id=u.id,
                                pay_month=pm,
                                basic_salary=calc["basic_salary"],
                                hra=calc["hra"],
                                lta=calc["lta"],
                                special_allowance=calc["special_allowance"],
                                allowances=calc["allowances"],
                                bonus=calc["bonus"],
                                tax_deduction=calc["tax_deduction"],
                                pf_deduction=calc["pf_deduction"],
                                pt_deduction=calc["pt_deduction"],
                                esi_employee=calc["esi_employee"],
                                esi_employer=calc["esi_employer"],
                                lwf_deduction=calc["lwf_deduction"],
                                other_deductions=calc["other_deductions"],
                                net_salary=calc["net_salary"],
                                employer_pf=calc["employer_pf_monthly"],
                                gratuity_monthly=calc["gratuity_monthly"],
                                insurance_monthly=calc["insurance_monthly"],
                                variable_pay_monthly=calc["part_c_monthly"],
                                annual_ctc=calc["annual_ctc"],
                                variable_pay_pct=calc["variable_pay_pct"],
                                basic_pct=calc["basic_pct"],
                                is_metro=calc["is_metro"],
                                pf_capped=calc["pf_capped"],
                                total_days=calc["total_days"],
                                paid_days=calc["paid_days"],
                                lop_days=calc["lop_days"],
                                work_location=comp_prof.work_location,
                                payment_mode="NEFT/IMPS",
                                tax_regime=comp_prof.tax_regime or "new",
                                currency="INR",
                                status="Paid" if m_idx == 1 else "Processed",
                                is_demo=True,
                                notes=f"Indian IT statutory payroll ({comp_prof.employee_code}, {comp_prof.work_location}).",
                                created_by=lead.id if lead else None,
                            )
                        )

            db.flush()

            # Ensure PayrollBatchRun summaries exist for cur_month & prev_month
            for m_idx, pm in enumerate([cur_month, prev_month]):
                batch = (
                    db.query(PayrollBatchRun)
                    .filter(PayrollBatchRun.org_id == org.id, PayrollBatchRun.pay_month == pm)
                    .first()
                )
                month_recs = (
                    db.query(PayrollRecord)
                    .filter(PayrollRecord.org_id == org.id, PayrollRecord.pay_month == pm)
                    .all()
                )
                if month_recs:
                    t_gross = round(sum(float(r.basic_salary) + float(r.hra) + float(r.lta or 0.0) + float(r.special_allowance or 0.0) + float(r.bonus) for r in month_recs), 2)
                    t_ded = round(sum(float(r.tax_deduction) + float(r.pf_deduction) + float(r.pt_deduction or 0.0) + float(r.esi_employee or 0.0) + float(r.lwf_deduction or 0.0) for r in month_recs), 2)
                    t_net = round(sum(float(r.net_salary) for r in month_recs), 2)
                    if not batch:
                        batch = PayrollBatchRun(
                            org_id=org.id,
                            pay_month=pm,
                            status="Disbursed" if m_idx == 1 else "Approved",
                            total_employees=len(month_recs),
                            total_gross=t_gross,
                            total_deductions=t_ded,
                            total_net_pay=t_net,
                            approved_by=lead.id if lead else None,
                            approved_at=now,
                            disbursed_at=now if m_idx == 1 else None,
                            created_by=lead.id if lead else None,
                        )
                        db.add(batch)
                        db.flush()
                    for r in month_recs:
                        if not r.batch_id:
                            r.batch_id = batch.id

            # Seed default subtasks on first 3 tasks if empty
            starter_tasks = (
                db.query(Task)
                .filter(Task.org_id == org.id)
                .order_by(Task.id.asc())
                .limit(3)
                .all()
            )
            for t_idx, st_task in enumerate(starter_tasks):
                if not st_task.subtasks_json or st_task.subtasks_json.strip() in ("", "[]"):
                    st_task.subtasks_json = json.dumps([
                        {"id": f"st-{st_task.id}-1", "title": "Verify tenant isolation & unit assertions", "completed": True},
                        {"id": f"st-{st_task.id}-2", "title": "Complete peer review & staging validation", "completed": t_idx == 2},
                    ])
                    if float(st_task.logged_hours or 0.0) == 0.0:
                        st_task.logged_hours = round(float(st_task.estimated_hours or 4.0) * 0.5, 1)

            # Idempotently seed default FeaturePermissionConfig for org
            get_or_create_feature_config(db, org.id)

            # Seed starter Announcement if empty
            if db.query(Announcement).filter(Announcement.org_id == org.id).count() == 0 and lead:
                db.add(
                    Announcement(
                        org_id=org.id,
                        created_by=lead.id,
                        title=f"Welcome to {org.name} Enterprise Workspace",
                        content="All tasks, Company Brain policy documents, leave requests, and compliance audit logs are now unified in SmartCorp AI.",
                        priority="Important",
                        department=None,
                    )
                )

            # Seed starter Notification if empty
            if db.query(Notification).filter(Notification.org_id == org.id).count() == 0:
                db.add(
                    Notification(
                        org_id=org.id,
                        user_id=None,
                        title="Workspace Telemetry Active",
                        message="Real-time updates, role-scoped search, and audit logging are online.",
                        category="system",
                        link="/",
                        is_read=False,
                    )
                )

        db.commit()
    except Exception as e:
        db.rollback()
        print(f"ensure_new_feature_defaults warning: {e}")
    finally:
        if own_session:
            db.close()


def seed_database():
    print("Seeding database in Neon PostgreSQL...")
    db = SessionLocal()
    default_password = "password123"
    hashed_pwd = get_password_hash(default_password)
    now = datetime.now(timezone.utc)

    try:
        # -------------------------------------------------------------
        # Organization 1: Acme Corp
        # -------------------------------------------------------------
        acme_org = db.query(Organization).filter(Organization.slug == "acme-corp").first()
        if not acme_org:
            acme_org = Organization(name="Acme Corp", slug="acme-corp")
            db.add(acme_org)
            db.commit()
            db.refresh(acme_org)
            print(f"Created organization: {acme_org.name} (id={acme_org.id})")
        else:
            print(f"Found existing organization: {acme_org.name} (id={acme_org.id})")

        # Clean up any legacy demo users for Acme Corp if present
        legacy_demo_emails = [
            "admin@acmecorp.com",
            "manager@acmecorp.com",
            "hr@acmecorp.com",
            "employee@acmecorp.com",
        ]
        legacy_users = db.query(User).filter(User.org_id == acme_org.id, User.email.in_(legacy_demo_emails)).all()
        if legacy_users:
            print(f"Removing {len(legacy_users)} legacy demo users and refreshing Acme Corp demo data...")
            db.query(Task).filter(Task.org_id == acme_org.id).delete()
            db.query(AuditEvent).filter(AuditEvent.org_id == acme_org.id).delete()
            for lu in legacy_users:
                db.delete(lu)
            db.commit()

        # Acme Users: Anush, Sidharth, Nicholas, Hitesh
        acme_users_data = [
            {"email": "anush@acmecorp.com", "name": "Anush", "role": "Admin", "department": "Executive"},
            {"email": "sidharth@acmecorp.com", "name": "Sidharth", "role": "HR", "department": "People Ops"},
            {"email": "nicholas@acmecorp.com", "name": "Nicholas", "role": "Manager", "department": "Product"},
            {"email": "hitesh@acmecorp.com", "name": "Hitesh", "role": "Employee", "department": "Engineering"},
        ]

        acme_users = {}
        for u_data in acme_users_data:
            user = db.query(User).filter(User.email == u_data["email"]).first()
            if not user:
                user = User(
                    org_id=acme_org.id,
                    email=u_data["email"],
                    name=u_data["name"],
                    role=u_data["role"],
                    department=u_data["department"],
                    hashed_password=hashed_pwd,
                    is_active=True,
                )
                db.add(user)
                db.commit()
                db.refresh(user)
                print(f"  Created user: {user.name} ({user.role}) <{user.email}>")
            else:
                user.org_id = acme_org.id
                user.name = u_data["name"]
                user.role = u_data["role"]
                user.department = u_data["department"]
                user.password_hash = hash_password("password123")
                user.hashed_password = user.password_hash
                user.is_active = True
                db.commit()
                db.refresh(user)
                print(f"  Updated existing user: {user.name} ({user.role})")
            acme_users[user.email] = user

        # Acme Projects
        acme_projects_data = [
            {"name": "Enterprise Migration v2", "description": "Migrate core microservices and auth infrastructure.", "status": "In Progress"},
            {"name": "SOC-2 Type II Compliance", "description": "Preparation and evidence collection for annual audit.", "status": "In Progress"},
        ]
        acme_projects = {}
        for p_data in acme_projects_data:
            proj = db.query(Project).filter(Project.org_id == acme_org.id, Project.name == p_data["name"]).first()
            if not proj:
                proj = Project(
                    org_id=acme_org.id,
                    name=p_data["name"],
                    description=p_data["description"],
                    status=p_data["status"],
                )
                db.add(proj)
                db.commit()
                db.refresh(proj)
                print(f"  Created project: {proj.name}")
            else:
                proj.status = p_data["status"]
                proj.description = p_data["description"]
                db.commit()
                db.refresh(proj)
            acme_projects[proj.name] = proj

        # Acme Tasks:
        # Hitesh (Employee): 38.0h non-completed (12 + 14 + 6 + 6) -> OVERLOADED (>= 36h threshold), 1 Overdue task
        # Nicholas (Manager): 12.0h non-completed (8 + 4) -> UNDER-UTILIZED (~12h, recipient for simulation)
        # Anush (Admin): 22.0h non-completed (16 + 6) -> Pending Approval review gate
        # Sidharth (HR): 8.0h non-completed (8) -> Todo
        # Completed tasks: 3
        # Overdue tasks: 1 (Hitesh CVE task, due yesterday)
        # Pending approvals: 2
        acme_tasks_data = [
            # Hitesh's tasks (Total: 38h non-completed + 6h completed)
            {
                "title": "Implement RBAC middleware for multi-tenant isolation",
                "project": "Enterprise Migration v2",
                "assignee": "hitesh@acmecorp.com",
                "status": "In Progress",
                "priority": "Urgent",
                "hours": 12.0,
                "due": now + timedelta(days=2),
            },
            {
                "title": "Optimize vector embedding ChromaDB retrieval pipeline",
                "project": "Enterprise Migration v2",
                "assignee": "hitesh@acmecorp.com",
                "status": "In Progress",
                "priority": "High",
                "hours": 14.0,
                "due": now + timedelta(days=3),
            },
            {
                "title": "Audit serverless database connection pool",
                "project": "Enterprise Migration v2",
                "assignee": "hitesh@acmecorp.com",
                "status": "Todo",
                "priority": "High",
                "hours": 6.0,
                "due": now + timedelta(days=5),
            },
            {
                "title": "Resolve CVE vulnerability in Python dependencies",
                "project": "Enterprise Migration v2",
                "assignee": "hitesh@acmecorp.com",
                "status": "In Progress",
                "priority": "Urgent",
                "hours": 6.0,
                "due": now - timedelta(days=1),  # Overdue!
            },
            {
                "title": "Initial database schema & Neon migration",
                "project": "Enterprise Migration v2",
                "assignee": "hitesh@acmecorp.com",
                "status": "Done",
                "priority": "Medium",
                "hours": 6.0,
                "due": now - timedelta(days=4),
            },

            # Nicholas's tasks (Total: 12h non-completed + 4h completed)
            {
                "title": "Migrate legacy authentication to JWT tokens",
                "project": "Enterprise Migration v2",
                "assignee": "nicholas@acmecorp.com",
                "status": "In Progress",
                "priority": "High",
                "hours": 8.0,
                "due": now + timedelta(days=3),
            },
            {
                "title": "API gateway rate limiting and caching spec",
                "project": "Enterprise Migration v2",
                "assignee": "nicholas@acmecorp.com",
                "status": "Todo",
                "priority": "Medium",
                "hours": 4.0,
                "due": now + timedelta(days=6),
            },
            {
                "title": "Vite + Tailwind frontend shell setup",
                "project": "Enterprise Migration v2",
                "assignee": "nicholas@acmecorp.com",
                "status": "Done",
                "priority": "Medium",
                "hours": 4.0,
                "due": now - timedelta(days=5),
            },

            # Anush's tasks (Total: 22h Pending Approval)
            {
                "title": "Quarterly security compliance review",
                "project": "SOC-2 Type II Compliance",
                "assignee": "anush@acmecorp.com",
                "status": "Pending Approval",
                "priority": "High",
                "hours": 16.0,
                "due": now + timedelta(days=7),
            },
            {
                "title": "SOC-2 Type II audit readiness evidence checklist",
                "project": "SOC-2 Type II Compliance",
                "assignee": "anush@acmecorp.com",
                "status": "Pending Approval",
                "priority": "High",
                "hours": 6.0,
                "due": now + timedelta(days=4),
            },

            # Sidharth's tasks (Total: 8h Todo + 4h Done)
            {
                "title": "Staffing roadmap & technical hiring pipeline",
                "project": "Enterprise Migration v2",
                "assignee": "sidharth@acmecorp.com",
                "status": "Todo",
                "priority": "Medium",
                "hours": 8.0,
                "due": now + timedelta(days=5),
            },
            {
                "title": "Prepare employee onboarding handbook & security policy",
                "project": "SOC-2 Type II Compliance",
                "assignee": "sidharth@acmecorp.com",
                "status": "Done",
                "priority": "Medium",
                "hours": 4.0,
                "due": now - timedelta(days=2),
            },
        ]

        for t_data in acme_tasks_data:
            task = db.query(Task).filter(Task.org_id == acme_org.id, Task.title == t_data["title"]).first()
            if not task:
                task = Task(
                    org_id=acme_org.id,
                    project_id=acme_projects[t_data["project"]].id,
                    assignee_id=acme_users[t_data["assignee"]].id,
                    title=t_data["title"],
                    status=t_data["status"],
                    priority=t_data["priority"],
                    estimated_hours=t_data["hours"],
                    due_date=t_data["due"],
                )
                db.add(task)
                db.commit()
                print(f"  Created task: {task.title}")
            else:
                task.status = t_data["status"]
                task.priority = t_data["priority"]
                task.estimated_hours = t_data["hours"]
                task.due_date = t_data["due"]
                task.assignee_id = acme_users[t_data["assignee"]].id
                db.commit()
                print(f"  Updated task: {task.title} ({task.status}, {task.estimated_hours}h)")

        # Acme Audit Events
        existing_events = db.query(AuditEvent).filter(AuditEvent.org_id == acme_org.id).count()
        if existing_events < 5:
            events = [
                AuditEvent(
                    org_id=acme_org.id,
                    user_id=acme_users["anush@acmecorp.com"].id,
                    user_name="Anush",
                    action="ORGANIZATION_INITIALIZED",
                    resource_type="system",
                    resource_id=str(acme_org.id),
                    details="Acme Corp organization workspace established with Neon PostgreSQL isolation.",
                    timestamp=now - timedelta(days=3),
                ),
                AuditEvent(
                    org_id=acme_org.id,
                    user_id=acme_users["anush@acmecorp.com"].id,
                    user_name="Anush",
                    action="USER_INVITED",
                    resource_type="user",
                    resource_id=str(acme_users["nicholas@acmecorp.com"].id),
                    details="Invited Nicholas with role Manager.",
                    timestamp=now - timedelta(days=2, hours=18),
                ),
                AuditEvent(
                    org_id=acme_org.id,
                    user_id=acme_users["nicholas@acmecorp.com"].id,
                    user_name="Nicholas",
                    action="PROJECT_CREATED",
                    resource_type="project",
                    resource_id=str(acme_projects["Enterprise Migration v2"].id),
                    details="Created Enterprise Migration v2 project and milestones.",
                    timestamp=now - timedelta(days=2, hours=6),
                ),
                AuditEvent(
                    org_id=acme_org.id,
                    user_id=acme_users["hitesh@acmecorp.com"].id,
                    user_name="Hitesh",
                    action="TASK_STARTED",
                    resource_type="task",
                    resource_id="101",
                    details="Started work on 'Implement RBAC middleware for multi-tenant isolation'.",
                    timestamp=now - timedelta(hours=4),
                ),
                AuditEvent(
                    org_id=acme_org.id,
                    user_id=acme_users["anush@acmecorp.com"].id,
                    user_name="Anush",
                    action="WORKLOAD_AUDITED",
                    resource_type="analytics",
                    resource_id="tower",
                    details="Control tower executive analytics snapshot generated.",
                    timestamp=now - timedelta(minutes=15),
                ),
                AuditEvent(
                    org_id=acme_org.id,
                    user_id=acme_users["sidharth@acmecorp.com"].id,
                    user_name="Sidharth",
                    action="USER_LOGIN",
                    resource_type="user",
                    resource_id=str(acme_users["sidharth@acmecorp.com"].id),
                    details="Sidharth logged in via HS256 JWT auth.",
                    timestamp=now - timedelta(minutes=5),
                ),
            ]
            db.add_all(events)
            db.commit()
            print("  Created audit events for Acme Corp")

        # -------------------------------------------------------------
        # Organization 2: Globex Labs
        # -------------------------------------------------------------
        globex_org = db.query(Organization).filter(Organization.slug == "globex-labs").first()
        if not globex_org:
            globex_org = Organization(name="Globex Labs", slug="globex-labs")
            db.add(globex_org)
            db.commit()
            db.refresh(globex_org)
            print(f"\nCreated organization: {globex_org.name} (id={globex_org.id})")
        else:
            print(f"\nFound existing organization: {globex_org.name} (id={globex_org.id})")

        # Globex Users
        globex_users_data = [
            {"email": "admin@globex.com", "name": "Marcus Vance", "role": "Admin", "department": "Executive"},
            {"email": "manager@globex.com", "name": "Jessica Lee", "role": "Manager", "department": "R&D"},
            {"email": "hr@globex.com", "name": "Sonia Patel", "role": "HR", "department": "Operations"},
            {"email": "employee@globex.com", "name": "Liam Johnson", "role": "Employee", "department": "Platform"},
        ]

        globex_users = {}
        for u_data in globex_users_data:
            user = db.query(User).filter(User.email == u_data["email"]).first()
            if not user:
                user = User(
                    org_id=globex_org.id,
                    email=u_data["email"],
                    name=u_data["name"],
                    role=u_data["role"],
                    department=u_data["department"],
                    hashed_password=hashed_pwd,
                    is_active=True,
                )
                db.add(user)
                db.commit()
                db.refresh(user)
                print(f"  Created user: {user.name} ({user.role}) <{user.email}>")
            else:
                user.org_id = globex_org.id
                user.name = u_data["name"]
                user.role = u_data["role"]
                user.department = u_data["department"]
                user.password_hash = hash_password("password123")
                user.hashed_password = user.password_hash
                user.is_active = True
                db.commit()
                db.refresh(user)
                print(f"  Updated existing user: {user.name} ({user.role})")
            globex_users[user.email] = user

        # Globex Projects
        globex_projects_data = [
            {"name": "Quantum AI Infrastructure", "description": "Next-gen platform scaling and cluster orchestration.", "status": "In Progress"},
            {"name": "BioTech Research Pipeline", "description": "Automated data parsing and clinical trial workflows.", "status": "In Progress"},
        ]
        globex_projects = {}
        for p_data in globex_projects_data:
            proj = db.query(Project).filter(Project.org_id == globex_org.id, Project.name == p_data["name"]).first()
            if not proj:
                proj = Project(
                    org_id=globex_org.id,
                    name=p_data["name"],
                    description=p_data["description"],
                    status=p_data["status"],
                )
                db.add(proj)
                db.commit()
                db.refresh(proj)
                print(f"  Created project: {proj.name}")
            else:
                proj.status = p_data["status"]
                proj.description = p_data["description"]
                db.commit()
                db.refresh(proj)
            globex_projects[proj.name] = proj

        # Globex Tasks:
        # Liam Johnson: 36.0h (16 + 12 + 8) -> OVERLOADED (>= 36h)
        # Jessica Lee: 10.0h (6 + 4) -> UNDER-UTILIZED
        # Marcus Vance: 18.0h -> Pending Approval
        # Sonia Patel: 6.0h -> Todo
        globex_tasks_data = [
            # Liam Johnson (Platform Engineer)
            {
                "title": "Kubernetes cluster autoscaling & GPU driver tuning",
                "project": "Quantum AI Infrastructure",
                "assignee": "employee@globex.com",
                "status": "In Progress",
                "priority": "Urgent",
                "hours": 16.0,
                "due": now + timedelta(days=2),
            },
            {
                "title": "Bio-data ingestion pipeline latency optimization",
                "project": "BioTech Research Pipeline",
                "assignee": "employee@globex.com",
                "status": "In Progress",
                "priority": "High",
                "hours": 12.0,
                "due": now + timedelta(days=3),
            },
            {
                "title": "Zero-trust network policy hardening across pods",
                "project": "Quantum AI Infrastructure",
                "assignee": "employee@globex.com",
                "status": "Todo",
                "priority": "High",
                "hours": 8.0,
                "due": now + timedelta(days=5),
            },
            {
                "title": "Resolve critical OpenSSL memory leak alert",
                "project": "Quantum AI Infrastructure",
                "assignee": "employee@globex.com",
                "status": "In Progress",
                "priority": "Urgent",
                "hours": 8.0,
                "due": now - timedelta(days=1),  # Overdue!
            },
            {
                "title": "Setup distributed caching layer for model weights",
                "project": "Quantum AI Infrastructure",
                "assignee": "employee@globex.com",
                "status": "Done",
                "priority": "Medium",
                "hours": 6.0,
                "due": now - timedelta(days=3),
            },

            # Jessica Lee (R&D Manager)
            {
                "title": "Review synthetic dataset generation metrics",
                "project": "BioTech Research Pipeline",
                "assignee": "manager@globex.com",
                "status": "In Progress",
                "priority": "High",
                "hours": 6.0,
                "due": now + timedelta(days=2),
            },
            {
                "title": "Research sprint backlog grooming & prioritization",
                "project": "BioTech Research Pipeline",
                "assignee": "manager@globex.com",
                "status": "Todo",
                "priority": "Medium",
                "hours": 4.0,
                "due": now + timedelta(days=4),
            },
            {
                "title": "Q3 machine learning benchmark sign-off",
                "project": "Quantum AI Infrastructure",
                "assignee": "manager@globex.com",
                "status": "Done",
                "priority": "Medium",
                "hours": 5.0,
                "due": now - timedelta(days=4),
            },

            # Marcus Vance (Admin)
            {
                "title": "Executive AI governance & ethics committee charter",
                "project": "Quantum AI Infrastructure",
                "assignee": "admin@globex.com",
                "status": "Pending Approval",
                "priority": "Urgent",
                "hours": 18.0,
                "due": now + timedelta(days=5),
            },

            # Sonia Patel (HR)
            {
                "title": "Research fellow compensation benchmark review",
                "project": "BioTech Research Pipeline",
                "assignee": "hr@globex.com",
                "status": "Todo",
                "priority": "Medium",
                "hours": 6.0,
                "due": now + timedelta(days=6),
            },
            {
                "title": "Publish updated remote IP and patent protection clause",
                "project": "Quantum AI Infrastructure",
                "assignee": "hr@globex.com",
                "status": "Done",
                "priority": "Medium",
                "hours": 4.0,
                "due": now - timedelta(days=2),
            },
        ]

        for t_data in globex_tasks_data:
            task = db.query(Task).filter(Task.org_id == globex_org.id, Task.title == t_data["title"]).first()
            if not task:
                task = Task(
                    org_id=globex_org.id,
                    project_id=globex_projects[t_data["project"]].id,
                    assignee_id=globex_users[t_data["assignee"]].id,
                    title=t_data["title"],
                    status=t_data["status"],
                    priority=t_data["priority"],
                    estimated_hours=t_data["hours"],
                    due_date=t_data["due"],
                )
                db.add(task)
                db.commit()
                print(f"  Created task: {task.title}")
            else:
                task.status = t_data["status"]
                task.priority = t_data["priority"]
                task.estimated_hours = t_data["hours"]
                task.due_date = t_data["due"]
                task.assignee_id = globex_users[t_data["assignee"]].id
                db.commit()
                print(f"  Updated task: {task.title} ({task.status}, {task.estimated_hours}h)")

        # Globex Audit Events
        existing_globex_events = db.query(AuditEvent).filter(AuditEvent.org_id == globex_org.id).count()
        if existing_globex_events < 5:
            events = [
                AuditEvent(
                    org_id=globex_org.id,
                    user_id=globex_users["admin@globex.com"].id,
                    user_name="Marcus Vance",
                    action="ORGANIZATION_INITIALIZED",
                    resource_type="system",
                    resource_id=str(globex_org.id),
                    details="Globex Labs workspace initialized with isolated tenant schema.",
                    timestamp=now - timedelta(days=4),
                ),
                AuditEvent(
                    org_id=globex_org.id,
                    user_id=globex_users["admin@globex.com"].id,
                    user_name="Marcus Vance",
                    action="USER_INVITED",
                    resource_type="user",
                    resource_id=str(globex_users["manager@globex.com"].id),
                    details="Invited Jessica Lee as Manager for R&D operations.",
                    timestamp=now - timedelta(days=3),
                ),
                AuditEvent(
                    org_id=globex_org.id,
                    user_id=globex_users["manager@globex.com"].id,
                    user_name="Jessica Lee",
                    action="PROJECT_CREATED",
                    resource_type="project",
                    resource_id=str(globex_projects["Quantum AI Infrastructure"].id),
                    details="Created Quantum AI Infrastructure project track.",
                    timestamp=now - timedelta(days=2, hours=12),
                ),
                AuditEvent(
                    org_id=globex_org.id,
                    user_id=globex_users["employee@globex.com"].id,
                    user_name="Liam Johnson",
                    action="TASK_STARTED",
                    resource_type="task",
                    resource_id="201",
                    details="Began work on Kubernetes cluster autoscaling & GPU driver tuning.",
                    timestamp=now - timedelta(hours=6),
                ),
                AuditEvent(
                    org_id=globex_org.id,
                    user_id=globex_users["admin@globex.com"].id,
                    user_name="Marcus Vance",
                    action="WORKLOAD_AUDITED",
                    resource_type="analytics",
                    resource_id="tower",
                    details="Executive workload and compliance audit completed.",
                    timestamp=now - timedelta(minutes=45),
                ),
            ]
            db.add_all(events)
            db.commit()
            print("  Created audit events for Globex Labs")

        ensure_new_feature_defaults(db)
        print("\nAll database tables successfully seeded for multi-tenant organizations!")
    except Exception as e:
        print(f"Error seeding database: {e}")
        db.rollback()
        raise e
    finally:
        db.close()


if __name__ == "__main__":
    seed_database()
