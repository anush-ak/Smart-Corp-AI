import csv
import io
import re
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from fpdf import FPDF
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.auth import get_current_user, require_roles
from backend.permissions import require_feature
from backend.database import get_db
from backend.models import EmployeeCompensationProfile, Organization, PayrollBatchRun, PayrollRecord, User
from backend.services.audit_service import create_notification, record_audit_and_broadcast
from backend.services.payroll_service import (
    calculate_income_tax_regimes,
    calculate_indian_it_compensation,
    calculate_karnataka_pt,
    get_approved_lop_days_for_month,
    get_company_statutory,
    is_metro_city,
    number_to_indian_words,
)

router = APIRouter(tags=["Payroll & Payslips"])


def _compute_net(
    basic: float,
    hra: float,
    lta: float,
    special_allowance: float,
    bonus: float,
    tax: float,
    pf: float,
    pt: float,
    esi_employee: float,
    lwf: float,
    other: float = 0.0,
) -> float:
    gross = basic + hra + lta + special_allowance + bonus
    ded = tax + pf + pt + esi_employee + lwf + other
    return round(max(0.0, gross - ded), 2)


def _pdf_text(val: object) -> str:
    """Normalize text for FPDF core Latin-1 fonts (replaces bullets/rupee symbols safely)."""
    s = str(val if val is not None else "")
    s = s.replace("•", "*").replace("₹", "INR ").replace("–", "-").replace("—", "-")
    return s.encode("latin-1", "replace").decode("latin-1")


def _format_inr_ascii(value: float) -> str:
    """Format number in Indian grouping (12,00,000) for FPDF Latin-1 safety."""
    n = int(round(value))
    neg = n < 0
    s = str(abs(n))
    if len(s) <= 3:
        res = s
    else:
        last3 = s[-3:]
        rest = s[:-3]
        groups = []
        while len(rest) > 2:
            groups.append(rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.append(rest)
        res = ",".join(reversed(groups)) + "," + last3
    return f"-{res}" if neg else res


def serialize_payroll(
    rec: PayrollRecord,
    org: Optional[Organization] = None,
    comp_prof: Optional[EmployeeCompensationProfile] = None,
) -> dict:
    emp = rec.employee
    lta_val = float(getattr(rec, "lta", 0.0) or 0.0)
    special_val = float(getattr(rec, "special_allowance", 0.0) or 0.0)
    allowances_val = float(rec.allowances or 0.0)
    if lta_val == 0.0 and special_val == 0.0 and allowances_val > 0.0:
        special_val = allowances_val
    else:
        allowances_val = round(lta_val + special_val, 2)

    gross = round(float(rec.basic_salary) + float(rec.hra) + lta_val + special_val + float(rec.bonus), 2)
    pt_val = float(getattr(rec, "pt_deduction", 0.0) or 0.0)
    esi_ee = float(getattr(rec, "esi_employee", 0.0) or 0.0)
    esi_er = float(getattr(rec, "esi_employer", 0.0) or 0.0)
    lwf_val = float(getattr(rec, "lwf_deduction", 0.0) or 0.0)
    deductions = round(
        float(rec.tax_deduction) + float(rec.pf_deduction) + pt_val + esi_ee + lwf_val,
        2,
    )
    if deductions == 0.0 and float(rec.other_deductions or 0.0) > 0.0:
        deductions = round(float(rec.other_deductions), 2)

    is_metro = bool(getattr(rec, "is_metro", True))
    pf_capped = bool(getattr(rec, "pf_capped", False))
    basic_pct = float(getattr(rec, "basic_pct", 50.0) or 50.0)
    variable_pct = float(getattr(rec, "variable_pay_pct", 0.0) or 0.0)
    annual_ctc = float(getattr(rec, "annual_ctc", 0.0) or 0.0)
    if annual_ctc <= 0.0 and comp_prof:
        annual_ctc = float(comp_prof.annual_ctc)
    if annual_ctc <= 0.0:
        annual_ctc = round(gross * 12.0 + (float(getattr(rec, "employer_pf", 0.0) or 0.0) * 12.0), 2)

    total_days = int(getattr(rec, "total_days", 30) or 30)
    lop_days = int(getattr(rec, "lop_days", 0) or 0)
    paid_days = int(getattr(rec, "paid_days", max(0, total_days - lop_days)))
    work_location = getattr(rec, "work_location", None) or (comp_prof.work_location if comp_prof else "Bengaluru")
    payment_mode = getattr(rec, "payment_mode", None) or "NEFT/IMPS"

    ctc_calc = calculate_indian_it_compensation(
        annual_ctc=annual_ctc,
        basic_pct=basic_pct,
        is_metro=is_metro,
        lta_monthly=comp_prof.lta_monthly if comp_prof else (lta_val or 2500.0),
        variable_pay_pct=variable_pct,
        pf_capped=pf_capped,
        total_days=total_days,
        lop_days=lop_days,
        bonus_monthly=float(rec.bonus),
        tds_monthly=float(rec.tax_deduction),
        lwf_monthly=lwf_val,
        pay_month=rec.pay_month,
        tax_regime=getattr(rec, "tax_regime", None) or (comp_prof.tax_regime if comp_prof else "new"),
        sec_80c=float(getattr(comp_prof, "sec_80c", 0.0) or 0.0) if comp_prof else 0.0,
        sec_80d=float(getattr(comp_prof, "sec_80d", 0.0) or 0.0) if comp_prof else 0.0,
        hra_exemption=float(getattr(comp_prof, "hra_exemption", 0.0) or 0.0) if comp_prof else 0.0,
    )

    company_statutory = get_company_statutory(org.name if org else None)

    return {
        "id": rec.id,
        "org_id": rec.org_id,
        "user_id": rec.user_id,
        "employee_code": comp_prof.employee_code if comp_prof else f"EMP-{100 + rec.user_id}",
        "employee_name": emp.name if emp else "Employee",
        "employee_email": emp.email if emp else None,
        "employee_role": emp.role if emp else None,
        "department": (emp.department or "Operations") if emp else "Operations",
        "designation": (emp.designation or (emp.role if emp else "Staff")) if emp else "Staff",
        "pan_number": comp_prof.pan_number if comp_prof else "ABCPE1000K",
        "uan_number": comp_prof.uan_number if comp_prof else "101800000001",
        "esic_number": comp_prof.esic_number if comp_prof else "N/A",
        "date_of_joining": comp_prof.date_of_joining if comp_prof else "2024-01-15",
        "work_location": work_location,
        "is_metro": is_metro,
        "bank_name": comp_prof.bank_name if comp_prof else "HDFC Bank",
        "bank_account_masked": comp_prof.bank_account_masked if comp_prof else "HDFC •••• 4012",
        "ifsc_code": comp_prof.ifsc_code if comp_prof else "HDFC0000148",
        "company_statutory": company_statutory,
        "pay_month": rec.pay_month,
        "total_days": total_days,
        "paid_days": paid_days,
        "lop_days": lop_days,
        "payment_mode": payment_mode,
        "basic_salary": float(rec.basic_salary),
        "hra": float(rec.hra),
        "lta": lta_val,
        "special_allowance": special_val,
        "allowances": allowances_val,
        "bonus": float(rec.bonus),
        "gross_salary": gross,
        "tax_deduction": float(rec.tax_deduction),
        "pf_deduction": float(rec.pf_deduction),
        "pt_deduction": pt_val,
        "esi_employee": esi_ee,
        "esi_employer": esi_er,
        "esi_applicable": 0 < gross <= 21_000,
        "lwf_deduction": lwf_val,
        "other_deductions": float(rec.other_deductions),
        "total_deductions": deductions,
        "net_salary": float(rec.net_salary),
        "net_pay_words": number_to_indian_words(float(rec.net_salary)),
        "basic_pct": basic_pct,
        "hra_pct": 50 if is_metro else 40,
        "pf_capped": pf_capped,
        "annual_ctc": annual_ctc,
        "variable_pay_pct": variable_pct,
        "tax_regime": getattr(rec, "tax_regime", None) or (comp_prof.tax_regime if comp_prof else "new"),
        "sec_80c": float(getattr(comp_prof, "sec_80c", 0.0) or 0.0) if comp_prof else 0.0,
        "sec_80d": float(getattr(comp_prof, "sec_80d", 0.0) or 0.0) if comp_prof else 0.0,
        "hra_exemption": float(getattr(comp_prof, "hra_exemption", 0.0) or 0.0) if comp_prof else 0.0,
        "tax_comparison": ctc_calc["tax_comparison"],
        "batch_id": getattr(rec, "batch_id", None),
        "ctc_breakup": {
            "annual_ctc": ctc_calc["annual_ctc"],
            "part_a_monthly": ctc_calc["part_a_monthly"],
            "part_a_annual": ctc_calc["part_a_annual"],
            "basic_fixed_monthly": ctc_calc["basic_fixed"],
            "basic_fixed_annual": round(ctc_calc["basic_fixed"] * 12, 2),
            "hra_fixed_monthly": ctc_calc["hra_fixed"],
            "hra_fixed_annual": round(ctc_calc["hra_fixed"] * 12, 2),
            "lta_fixed_monthly": ctc_calc["lta_fixed"],
            "lta_fixed_annual": round(ctc_calc["lta_fixed"] * 12, 2),
            "special_fixed_monthly": ctc_calc["special_fixed"],
            "special_fixed_annual": round(ctc_calc["special_fixed"] * 12, 2),
            "part_b_monthly": ctc_calc["part_b_monthly"],
            "part_b_annual": ctc_calc["part_b_annual"],
            "employer_pf_monthly": ctc_calc["employer_pf_monthly"],
            "employer_pf_annual": ctc_calc["employer_pf_annual"],
            "gratuity_monthly": ctc_calc["gratuity_monthly"],
            "gratuity_annual": ctc_calc["gratuity_annual"],
            "insurance_monthly": ctc_calc["insurance_monthly"],
            "insurance_annual": ctc_calc["insurance_annual"],
            "employer_esi_annual": ctc_calc["employer_esi_annual"],
            "part_c_monthly": ctc_calc["part_c_monthly"],
            "part_c_annual": ctc_calc["part_c_annual"],
            "variable_pay_pct": ctc_calc["variable_pay_pct"],
            "pf_capped": pf_capped,
            "is_metro": is_metro,
        },
        "currency": rec.currency or "INR",
        "status": rec.status,
        "is_demo": bool(rec.is_demo),
        "notes": rec.notes,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
        "updated_at": rec.updated_at.isoformat() if rec.updated_at else None,
    }


class PayrollCreateRequest(BaseModel):
    user_id: int
    pay_month: str = Field(..., description="YYYY-MM")
    annual_ctc: Optional[float] = Field(default=None, ge=0)
    basic_pct: float = Field(default=50.0, ge=35.0, le=60.0)
    is_metro: Optional[bool] = None
    work_location: Optional[str] = None
    pf_capped: bool = False
    variable_pay_pct: float = Field(default=0.0, ge=0.0, le=30.0)
    lta: float = Field(default=2500.0, ge=0.0)
    total_days: int = Field(default=30, ge=1, le=31)
    lop_days: int = Field(default=0, ge=0, le=31)
    basic_salary: Optional[float] = Field(default=None, ge=0)
    hra: Optional[float] = Field(default=None, ge=0)
    allowances: Optional[float] = Field(default=None, ge=0)
    bonus: float = Field(default=0.0, ge=0)
    tax_deduction: Optional[float] = Field(default=None, ge=0)
    pf_deduction: Optional[float] = Field(default=None, ge=0)
    lwf_deduction: float = Field(default=0.0, ge=0)
    other_deductions: float = Field(default=0.0, ge=0)
    currency: str = "INR"
    status: str = "Processed"
    is_demo: bool = False
    notes: Optional[str] = None


class PayrollUpdateRequest(BaseModel):
    annual_ctc: Optional[float] = Field(default=None, ge=0)
    basic_pct: Optional[float] = Field(default=None, ge=35.0, le=60.0)
    is_metro: Optional[bool] = None
    work_location: Optional[str] = None
    pf_capped: Optional[bool] = None
    variable_pay_pct: Optional[float] = Field(default=None, ge=0.0, le=30.0)
    lta: Optional[float] = Field(default=None, ge=0.0)
    total_days: Optional[int] = Field(default=None, ge=1, le=31)
    lop_days: Optional[int] = Field(default=None, ge=0, le=31)
    basic_salary: Optional[float] = Field(default=None, ge=0)
    hra: Optional[float] = Field(default=None, ge=0)
    special_allowance: Optional[float] = Field(default=None, ge=0)
    allowances: Optional[float] = Field(default=None, ge=0)
    bonus: Optional[float] = Field(default=None, ge=0)
    tax_deduction: Optional[float] = Field(default=None, ge=0)
    pf_deduction: Optional[float] = Field(default=None, ge=0)
    lwf_deduction: Optional[float] = Field(default=None, ge=0)
    other_deductions: Optional[float] = Field(default=None, ge=0)
    status: Optional[str] = None
    notes: Optional[str] = None
    recalculate_from_ctc: bool = False


class CompProfileUpdateRequest(BaseModel):
    employee_code: Optional[str] = None
    pan_number: Optional[str] = None
    uan_number: Optional[str] = None
    esic_number: Optional[str] = None
    date_of_joining: Optional[str] = None
    work_location: Optional[str] = None
    is_metro: Optional[bool] = None
    bank_name: Optional[str] = None
    bank_account_masked: Optional[str] = None
    ifsc_code: Optional[str] = None
    annual_ctc: float = Field(..., ge=0)
    basic_pct: float = Field(default=50.0, ge=35.0, le=60.0)
    lta_monthly: float = Field(default=2500.0, ge=0.0)
    variable_pay_pct: float = Field(default=0.0, ge=0.0, le=30.0)
    pf_capped: bool = False
    monthly_tds: Optional[float] = Field(default=None, ge=0.0)
    lwf_monthly: float = Field(default=0.0, ge=0.0)
    pay_month: Optional[str] = None
    total_days: int = Field(default=30, ge=1, le=31)
    lop_days: int = Field(default=0, ge=0, le=31)
    bonus: float = Field(default=0.0, ge=0.0)
    status: str = "Processed"


def _load_org_and_profiles(db: Session, org_id: int):
    org = db.query(Organization).filter(Organization.id == org_id).first()
    profiles = (
        db.query(EmployeeCompensationProfile)
        .filter(EmployeeCompensationProfile.org_id == org_id)
        .all()
    )
    return org, {p.user_id: p for p in profiles}


@router.get("/api/payroll/my")
def get_my_payslips(
    pay_month: Optional[str] = Query(None),
    current_user: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    query = db.query(PayrollRecord).filter(
        PayrollRecord.org_id == current_user.org_id,
        PayrollRecord.user_id == current_user.id,
    )
    if pay_month:
        query = query.filter(PayrollRecord.pay_month == pay_month)
    rows = query.order_by(PayrollRecord.pay_month.desc(), PayrollRecord.id.desc()).all()
    org, prof_map = _load_org_and_profiles(db, current_user.org_id)
    return [serialize_payroll(r, org=org, comp_prof=prof_map.get(r.user_id)) for r in rows]


@router.get("/api/payroll/employees")
def list_payroll_employees(
    current_user: User = Depends(require_roles("Admin", "HR")),
    _: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .order_by(User.id.asc())
        .all()
    )
    org, prof_map = _load_org_and_profiles(db, current_user.org_id)
    company_statutory = get_company_statutory(org.name if org else None)

    result = []
    for u in users:
        prof = prof_map.get(u.id)
        annual_ctc = float(prof.annual_ctc) if prof else 1200000.0
        basic_pct = float(prof.basic_pct) if prof else 50.0
        is_metro = bool(prof.is_metro) if prof else True
        lta_m = float(prof.lta_monthly) if prof else 2500.0
        var_pct = float(prof.variable_pay_pct) if prof else 0.0
        pf_capped = bool(prof.pf_capped) if prof else False
        tds_m = float(prof.monthly_tds) if prof else 6500.0
        lwf_m = float(prof.lwf_monthly) if prof else 0.0

        calc = calculate_indian_it_compensation(
            annual_ctc=annual_ctc,
            basic_pct=basic_pct,
            is_metro=is_metro,
            lta_monthly=lta_m,
            variable_pay_pct=var_pct,
            pf_capped=pf_capped,
            total_days=30,
            lop_days=0,
            bonus_monthly=0.0,
            tds_monthly=tds_m,
            lwf_monthly=lwf_m,
        )
        result.append(
            {
                "user_id": u.id,
                "name": u.name,
                "email": u.email,
                "role": u.role,
                "department": u.department or "Operations",
                "designation": u.designation or u.role,
                "employee_code": prof.employee_code if prof else f"EMP-{100 + u.id}",
                "pan_number": prof.pan_number if prof else f"ABCPE{1000 + u.id}K",
                "uan_number": prof.uan_number if prof else f"1018000{10000 + u.id}",
                "esic_number": prof.esic_number if prof else "N/A",
                "date_of_joining": prof.date_of_joining if prof else "2024-01-15",
                "work_location": prof.work_location if prof else "Bengaluru",
                "is_metro": is_metro,
                "bank_name": prof.bank_name if prof else "HDFC Bank",
                "bank_account_masked": prof.bank_account_masked if prof else "HDFC •••• 4012",
                "ifsc_code": prof.ifsc_code if prof else "HDFC0000148",
                "annual_ctc": annual_ctc,
                "basic_pct": basic_pct,
                "lta_monthly": lta_m,
                "variable_pay_pct": var_pct,
                "pf_capped": pf_capped,
                "monthly_tds": tds_m,
                "lwf_monthly": lwf_m,
                "company_statutory": company_statutory,
                "preview_calculation": calc,
            }
        )
    return result


@router.get("/api/payroll")
def list_org_payroll(
    user_id: Optional[int] = Query(None),
    pay_month: Optional[str] = Query(None),
    current_user: User = Depends(require_roles("Admin", "HR")),
    _: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    query = db.query(PayrollRecord).filter(PayrollRecord.org_id == current_user.org_id)
    if user_id:
        query = query.filter(PayrollRecord.user_id == user_id)
    if pay_month:
        query = query.filter(PayrollRecord.pay_month == pay_month)
    rows = query.order_by(PayrollRecord.pay_month.desc(), PayrollRecord.id.desc()).all()
    org, prof_map = _load_org_and_profiles(db, current_user.org_id)
    return [serialize_payroll(r, org=org, comp_prof=prof_map.get(r.user_id)) for r in rows]


@router.put("/api/payroll/profile/{user_id}")
async def upsert_employee_comp_profile(
    user_id: int,
    payload: CompProfileUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    emp = db.query(User).filter(User.id == user_id, User.org_id == current_user.org_id).first()
    if not emp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee not found in organization.")

    prof = (
        db.query(EmployeeCompensationProfile)
        .filter(EmployeeCompensationProfile.user_id == emp.id, EmployeeCompensationProfile.org_id == current_user.org_id)
        .first()
    )
    if not prof:
        prof = EmployeeCompensationProfile(
            org_id=current_user.org_id,
            user_id=emp.id,
            employee_code=payload.employee_code or f"EMP-{100 + emp.id}",
        )
        db.add(prof)

    if payload.employee_code is not None:
        prof.employee_code = payload.employee_code.strip()
    if payload.pan_number is not None:
        prof.pan_number = payload.pan_number.strip().upper()
    if payload.uan_number is not None:
        prof.uan_number = payload.uan_number.strip()
    if payload.esic_number is not None:
        prof.esic_number = payload.esic_number.strip() or "N/A"
    if payload.date_of_joining is not None:
        prof.date_of_joining = payload.date_of_joining.strip()
    if payload.work_location is not None:
        prof.work_location = payload.work_location.strip() or "Bengaluru"
    if payload.is_metro is not None:
        prof.is_metro = payload.is_metro
    elif payload.work_location is not None:
        prof.is_metro = is_metro_city(prof.work_location)
    if payload.bank_name is not None:
        prof.bank_name = payload.bank_name.strip()
    if payload.bank_account_masked is not None:
        prof.bank_account_masked = payload.bank_account_masked.strip()
    if payload.ifsc_code is not None:
        prof.ifsc_code = payload.ifsc_code.strip().upper()

    prof.annual_ctc = float(payload.annual_ctc)
    prof.basic_pct = float(payload.basic_pct)
    prof.lta_monthly = float(payload.lta_monthly)
    prof.variable_pay_pct = float(payload.variable_pay_pct)
    prof.pf_capped = bool(payload.pf_capped)
    prof.lwf_monthly = float(payload.lwf_monthly)

    calc = calculate_indian_it_compensation(
        annual_ctc=prof.annual_ctc,
        basic_pct=prof.basic_pct,
        is_metro=prof.is_metro,
        lta_monthly=prof.lta_monthly,
        variable_pay_pct=prof.variable_pay_pct,
        pf_capped=prof.pf_capped,
        total_days=payload.total_days,
        lop_days=payload.lop_days,
        bonus_monthly=payload.bonus,
        tds_monthly=payload.monthly_tds,
        lwf_monthly=prof.lwf_monthly,
        pay_month=payload.pay_month,
        tax_regime=prof.tax_regime or "new",
        sec_80c=float(prof.sec_80c or 0.0),
        sec_80d=float(prof.sec_80d or 0.0),
        hra_exemption=float(prof.hra_exemption or 0.0),
    )
    prof.monthly_tds = calc["tax_deduction"]

    updated_record = None
    if payload.pay_month:
        pm = payload.pay_month.strip()
        if not re.match(r"^\d{4}-\d{2}$", pm):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="pay_month must be YYYY-MM.")
        rec = (
            db.query(PayrollRecord)
            .filter(
                PayrollRecord.org_id == current_user.org_id,
                PayrollRecord.user_id == emp.id,
                PayrollRecord.pay_month == pm,
            )
            .first()
        )
        valid_statuses = {"Draft", "Processed", "Paid"}
        st = payload.status if payload.status in valid_statuses else "Processed"
        if not rec:
            rec = PayrollRecord(
                org_id=current_user.org_id,
                user_id=emp.id,
                pay_month=pm,
                created_by=current_user.id,
                is_demo=False,
            )
            db.add(rec)
        rec.basic_salary = calc["basic_salary"]
        rec.hra = calc["hra"]
        rec.lta = calc["lta"]
        rec.special_allowance = calc["special_allowance"]
        rec.allowances = calc["allowances"]
        rec.bonus = calc["bonus"]
        rec.tax_deduction = calc["tax_deduction"]
        rec.pf_deduction = calc["pf_deduction"]
        rec.pt_deduction = calc["pt_deduction"]
        rec.esi_employee = calc["esi_employee"]
        rec.esi_employer = calc["esi_employer"]
        rec.lwf_deduction = calc["lwf_deduction"]
        rec.other_deductions = calc["other_deductions"]
        rec.net_salary = calc["net_salary"]
        rec.employer_pf = calc["employer_pf_monthly"]
        rec.gratuity_monthly = calc["gratuity_monthly"]
        rec.insurance_monthly = calc["insurance_monthly"]
        rec.variable_pay_monthly = calc["part_c_monthly"]
        rec.annual_ctc = calc["annual_ctc"]
        rec.variable_pay_pct = calc["variable_pay_pct"]
        rec.basic_pct = calc["basic_pct"]
        rec.is_metro = calc["is_metro"]
        rec.pf_capped = calc["pf_capped"]
        rec.total_days = calc["total_days"]
        rec.paid_days = calc["paid_days"]
        rec.lop_days = calc["lop_days"]
        rec.work_location = prof.work_location
        rec.payment_mode = "NEFT/IMPS"
        rec.currency = "INR"
        rec.status = st
        rec.notes = f"Recalculated via Indian IT CTC engine ({prof.work_location}, LOP: {calc['lop_days']}d)."
        updated_record = rec

    db.commit()
    db.refresh(prof)
    if updated_record:
        db.refresh(updated_record)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PAYROLL_CTC_UPDATED",
        resource_type="payroll",
        resource_id=str(updated_record.id if updated_record else emp.id),
        details=(
            f"{current_user.name} updated Indian IT CTC profile for {emp.name} "
            f"(CTC INR {_format_inr_ascii(prof.annual_ctc)}, LOP {payload.lop_days}d)."
        ),
        new_values={"user_id": emp.id, "annual_ctc": prof.annual_ctc, "lop_days": payload.lop_days},
    )

    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    return {
        "status": "ok",
        "payslip": serialize_payroll(updated_record, org=org, comp_prof=prof) if updated_record else None,
        "calculation": calc,
    }


class BatchRunRequest(BaseModel):
    pay_month: str = Field(..., description="YYYY-MM")
    sync_lop_from_leaves: bool = True


class TaxRegimeSimulateRequest(BaseModel):
    user_id: Optional[int] = None
    pay_month: Optional[str] = None
    tax_regime: str = "new"
    sec_80c: float = Field(default=0.0, ge=0.0, le=500000.0)
    sec_80d: float = Field(default=0.0, ge=0.0, le=200000.0)
    hra_exemption: float = Field(default=0.0, ge=0.0, le=1000000.0)
    save_declaration: bool = False


def _serialize_batch(b: PayrollBatchRun) -> dict:
    return {
        "id": b.id,
        "org_id": b.org_id,
        "pay_month": b.pay_month,
        "status": b.status,
        "total_employees": b.total_employees,
        "total_gross": float(b.total_gross),
        "total_deductions": float(b.total_deductions),
        "total_net_pay": float(b.total_net_pay),
        "approved_by": b.approved_by,
        "approved_at": b.approved_at.isoformat() if b.approved_at else None,
        "disbursed_at": b.disbursed_at.isoformat() if b.disbursed_at else None,
        "created_at": b.created_at.isoformat() if b.created_at else None,
    }


@router.get("/api/payroll/batches")
def list_payroll_batches(
    current_user: User = Depends(require_roles("Admin", "HR")),
    _: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(PayrollBatchRun)
        .filter(PayrollBatchRun.org_id == current_user.org_id)
        .order_by(PayrollBatchRun.pay_month.desc(), PayrollBatchRun.id.desc())
        .all()
    )
    return [_serialize_batch(b) for b in rows]


@router.post("/api/payroll/batches/run")
async def run_batch_payroll(
    payload: BatchRunRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    _: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    pm = payload.pay_month.strip()
    if not re.match(r"^\d{4}-\d{2}$", pm):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="pay_month must be in YYYY-MM format.")

    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .order_by(User.id.asc())
        .all()
    )
    if not users:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active employees found.")

    org, prof_map = _load_org_and_profiles(db, current_user.org_id)

    batch = (
        db.query(PayrollBatchRun)
        .filter(PayrollBatchRun.org_id == current_user.org_id, PayrollBatchRun.pay_month == pm)
        .first()
    )
    if not batch:
        batch = PayrollBatchRun(
            org_id=current_user.org_id,
            pay_month=pm,
            status="Draft",
            created_by=current_user.id,
        )
        db.add(batch)
        db.flush()
    else:
        batch.status = "Draft"

    total_gross = 0.0
    total_ded = 0.0
    total_net = 0.0
    serialized_items = []

    for u in users:
        prof = prof_map.get(u.id)
        annual_ctc = float(prof.annual_ctc) if prof else 1200000.0
        basic_pct = float(prof.basic_pct) if prof else 50.0
        is_metro = bool(prof.is_metro) if prof else True
        lta_m = float(prof.lta_monthly) if prof else 2500.0
        var_pct = float(prof.variable_pay_pct) if prof else 0.0
        pf_capped = bool(prof.pf_capped) if prof else False
        tds_m = float(prof.monthly_tds) if prof else None
        lwf_m = float(prof.lwf_monthly) if prof else 0.0
        tax_regime = (prof.tax_regime if prof else "new") or "new"
        work_loc = prof.work_location if prof else "Bengaluru"

        lop_days = get_approved_lop_days_for_month(db, current_user.org_id, u.id, pm) if payload.sync_lop_from_leaves else 0
        calc = calculate_indian_it_compensation(
            annual_ctc=annual_ctc,
            basic_pct=basic_pct,
            is_metro=is_metro,
            lta_monthly=lta_m,
            variable_pay_pct=var_pct,
            pf_capped=pf_capped,
            total_days=30,
            lop_days=lop_days,
            bonus_monthly=0.0,
            tds_monthly=tds_m,
            lwf_monthly=lwf_m,
            pay_month=pm,
            tax_regime=tax_regime,
            sec_80c=float(prof.sec_80c or 0.0) if prof else 0.0,
            sec_80d=float(prof.sec_80d or 0.0) if prof else 0.0,
            hra_exemption=float(prof.hra_exemption or 0.0) if prof else 0.0,
        )

        rec = (
            db.query(PayrollRecord)
            .filter(PayrollRecord.org_id == current_user.org_id, PayrollRecord.user_id == u.id, PayrollRecord.pay_month == pm)
            .first()
        )
        if not rec:
            rec = PayrollRecord(
                org_id=current_user.org_id,
                user_id=u.id,
                pay_month=pm,
                created_by=current_user.id,
                is_demo=False,
            )
            db.add(rec)

        rec.batch_id = batch.id
        rec.basic_salary = calc["basic_salary"]
        rec.hra = calc["hra"]
        rec.lta = calc["lta"]
        rec.special_allowance = calc["special_allowance"]
        rec.allowances = calc["allowances"]
        rec.bonus = calc["bonus"]
        rec.tax_deduction = calc["tax_deduction"]
        rec.pf_deduction = calc["pf_deduction"]
        rec.pt_deduction = calc["pt_deduction"]
        rec.esi_employee = calc["esi_employee"]
        rec.esi_employer = calc["esi_employer"]
        rec.lwf_deduction = calc["lwf_deduction"]
        rec.other_deductions = calc["other_deductions"]
        rec.net_salary = calc["net_salary"]
        rec.employer_pf = calc["employer_pf_monthly"]
        rec.gratuity_monthly = calc["gratuity_monthly"]
        rec.insurance_monthly = calc["insurance_monthly"]
        rec.variable_pay_monthly = calc["part_c_monthly"]
        rec.annual_ctc = calc["annual_ctc"]
        rec.variable_pay_pct = calc["variable_pay_pct"]
        rec.basic_pct = calc["basic_pct"]
        rec.is_metro = calc["is_metro"]
        rec.pf_capped = calc["pf_capped"]
        rec.total_days = calc["total_days"]
        rec.paid_days = calc["paid_days"]
        rec.lop_days = calc["lop_days"]
        rec.work_location = work_loc
        rec.payment_mode = "NEFT/IMPS"
        rec.tax_regime = tax_regime
        rec.currency = "INR"
        rec.status = "Draft"
        rec.notes = f"Batch payroll run for {pm} (Synced LOP: {lop_days}d)."

        total_gross += calc["gross_salary"]
        total_ded += calc["total_deductions"]
        total_net += calc["net_salary"]

    batch.total_employees = len(users)
    batch.total_gross = round(total_gross, 2)
    batch.total_deductions = round(total_ded, 2)
    batch.total_net_pay = round(total_net, 2)
    db.commit()
    db.refresh(batch)

    rows = (
        db.query(PayrollRecord)
        .filter(PayrollRecord.org_id == current_user.org_id, PayrollRecord.pay_month == pm)
        .all()
    )
    serialized_items = [serialize_payroll(r, org=org, comp_prof=prof_map.get(r.user_id)) for r in rows]

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PAYROLL_BATCH_RUN",
        resource_type="payroll_batch",
        resource_id=str(batch.id),
        details=f"{current_user.name} ran Draft payroll batch for {pm} ({batch.total_employees} employees, Net INR {_format_inr_ascii(batch.total_net_pay)}).",
        new_values={"pay_month": pm, "status": batch.status, "total_net_pay": batch.total_net_pay},
    )
    return {"batch": _serialize_batch(batch), "payslips": serialized_items}


@router.post("/api/payroll/batches/{batch_id}/approve")
async def approve_payroll_batch(
    batch_id: int,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    batch = db.query(PayrollBatchRun).filter(PayrollBatchRun.id == batch_id, PayrollBatchRun.org_id == current_user.org_id).first()
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll batch not found.")

    batch.status = "Approved"
    batch.approved_by = current_user.id
    batch.approved_at = datetime.now(timezone.utc)
    db.query(PayrollRecord).filter(
        PayrollRecord.org_id == current_user.org_id,
        PayrollRecord.pay_month == batch.pay_month,
    ).update({"status": "Processed"})
    db.commit()
    db.refresh(batch)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PAYROLL_BATCH_APPROVED",
        resource_type="payroll_batch",
        resource_id=str(batch.id),
        details=f"{current_user.name} approved payroll batch for {batch.pay_month}.",
    )
    return _serialize_batch(batch)


@router.post("/api/payroll/batches/{batch_id}/disburse")
async def disburse_payroll_batch(
    batch_id: int,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    batch = db.query(PayrollBatchRun).filter(PayrollBatchRun.id == batch_id, PayrollBatchRun.org_id == current_user.org_id).first()
    if not batch:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll batch not found.")

    batch.status = "Disbursed"
    batch.disbursed_at = datetime.now(timezone.utc)
    recs = (
        db.query(PayrollRecord)
        .filter(PayrollRecord.org_id == current_user.org_id, PayrollRecord.pay_month == batch.pay_month)
        .all()
    )
    for r in recs:
        r.status = "Paid"
    db.commit()
    db.refresh(batch)

    for r in recs:
        if r.user_id != current_user.id:
            await create_notification(
                db=db,
                org_id=current_user.org_id,
                user_id=r.user_id,
                title=f"Salary Disbursed ({batch.pay_month})",
                message=f"Your {batch.pay_month} salary (INR {_format_inr_ascii(r.net_salary)}) has been disbursed via NEFT/IMPS.",
                category="payroll",
                link="/payroll",
            )

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PAYROLL_BATCH_DISBURSED",
        resource_type="payroll_batch",
        resource_id=str(batch.id),
        details=f"{current_user.name} marked {batch.pay_month} payroll batch as Disbursed (INR {_format_inr_ascii(batch.total_net_pay)}).",
    )
    return _serialize_batch(batch)


@router.get("/api/payroll/batches/export-neft")
def export_bank_neft_csv(
    pay_month: Optional[str] = Query(None),
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    query = db.query(PayrollRecord).filter(PayrollRecord.org_id == current_user.org_id)
    if pay_month:
        query = query.filter(PayrollRecord.pay_month == pay_month)
    rows = query.order_by(PayrollRecord.pay_month.desc(), PayrollRecord.user_id.asc()).all()
    org, prof_map = _load_org_and_profiles(db, current_user.org_id)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Employee ID", "Employee Name", "Bank Name", "Account Number",
        "IFSC Code", "Pay Month", "Net Pay (INR)", "Payment Mode", "Status", "Narration"
    ])
    for r in rows:
        item = serialize_payroll(r, org=org, comp_prof=prof_map.get(r.user_id))
        writer.writerow([
            item["employee_code"],
            item["employee_name"],
            item["bank_name"],
            item["bank_account_masked"],
            item["ifsc_code"],
            item["pay_month"],
            round(item["net_salary"], 2),
            item["payment_mode"],
            item["status"],
            f"SALARY {item['pay_month']} {item['employee_code']}",
        ])

    fname = f"Acme_NEFT_Bank_Advice_{pay_month or 'all'}.csv"
    return StreamingResponse(
        io.BytesIO(buf.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/api/payroll/batches/export-ecr")
def export_statutory_ecr_csv(
    pay_month: Optional[str] = Query(None),
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    query = db.query(PayrollRecord).filter(PayrollRecord.org_id == current_user.org_id)
    if pay_month:
        query = query.filter(PayrollRecord.pay_month == pay_month)
    rows = query.order_by(PayrollRecord.pay_month.desc(), PayrollRecord.user_id.asc()).all()
    org, prof_map = _load_org_and_profiles(db, current_user.org_id)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Employee ID", "Employee Name", "UAN", "PAN", "Pay Month",
        "Gross Wages (INR)", "EPF Wages (Basic)", "Employee EPF (12%)", "Employer EPF (12%)",
        "Karnataka PT (INR)", "ESI Employee (0.75%)", "ESI Employer (3.25%)", "TDS (INR)", "LWF (INR)"
    ])
    for r in rows:
        item = serialize_payroll(r, org=org, comp_prof=prof_map.get(r.user_id))
        writer.writerow([
            item["employee_code"],
            item["employee_name"],
            item["uan_number"],
            item["pan_number"],
            item["pay_month"],
            round(item["gross_salary"], 2),
            round(item["basic_salary"], 2),
            round(item["pf_deduction"], 2),
            round(item["ctc_breakup"]["employer_pf_monthly"], 2),
            round(item["pt_deduction"], 2),
            round(item["esi_employee"], 2),
            round(item["esi_employer"], 2),
            round(item["tax_deduction"], 2),
            round(item["lwf_deduction"], 2),
        ])

    fname = f"Acme_Statutory_ECR_{pay_month or 'all'}.csv"
    return StreamingResponse(
        io.BytesIO(buf.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.post("/api/payroll/tax-regime/simulate")
async def simulate_or_save_tax_regime(
    payload: TaxRegimeSimulateRequest,
    current_user: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    target_uid = payload.user_id or current_user.id
    if target_uid != current_user.id and current_user.role not in ("Admin", "HR"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Admin/HR can update another employee's tax regime.")

    prof = (
        db.query(EmployeeCompensationProfile)
        .filter(EmployeeCompensationProfile.org_id == current_user.org_id, EmployeeCompensationProfile.user_id == target_uid)
        .first()
    )
    annual_ctc = float(prof.annual_ctc) if prof else 1200000.0
    basic_pct = float(prof.basic_pct) if prof else 50.0
    is_metro = bool(prof.is_metro) if prof else True
    lta_m = float(prof.lta_monthly) if prof else 2500.0
    var_pct = float(prof.variable_pay_pct) if prof else 0.0
    pf_capped = bool(prof.pf_capped) if prof else False
    regime = "old" if payload.tax_regime == "old" else "new"

    calc = calculate_indian_it_compensation(
        annual_ctc=annual_ctc,
        basic_pct=basic_pct,
        is_metro=is_metro,
        lta_monthly=lta_m,
        variable_pay_pct=var_pct,
        pf_capped=pf_capped,
        total_days=30,
        lop_days=0,
        tds_monthly=None,
        pay_month=payload.pay_month,
        tax_regime=regime,
        sec_80c=payload.sec_80c,
        sec_80d=payload.sec_80d,
        hra_exemption=payload.hra_exemption,
    )

    if payload.save_declaration and prof:
        prof.tax_regime = regime
        prof.sec_80c = float(payload.sec_80c)
        prof.sec_80d = float(payload.sec_80d)
        prof.hra_exemption = float(payload.hra_exemption)
        prof.monthly_tds = calc["tax_deduction"]

        if payload.pay_month:
            rec = (
                db.query(PayrollRecord)
                .filter(
                    PayrollRecord.org_id == current_user.org_id,
                    PayrollRecord.user_id == target_uid,
                    PayrollRecord.pay_month == payload.pay_month.strip(),
                )
                .first()
            )
            if rec:
                rec.tax_regime = regime
                rec.tax_deduction = calc["tax_deduction"]
                rec.net_salary = _compute_net(
                    rec.basic_salary,
                    rec.hra,
                    rec.lta or 0.0,
                    rec.special_allowance or 0.0,
                    rec.bonus,
                    rec.tax_deduction,
                    rec.pf_deduction,
                    rec.pt_deduction or 0.0,
                    rec.esi_employee or 0.0,
                    rec.lwf_deduction or 0.0,
                )
        db.commit()

        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="TAX_REGIME_UPDATED",
            resource_type="payroll",
            resource_id=str(target_uid),
            details=f"{current_user.name} saved {regime.upper()} tax regime declaration (TDS INR {_format_inr_ascii(calc['tax_deduction'])}/mo).",
        )

    return {
        "tax_regime": regime,
        "monthly_tds": calc["tax_deduction"],
        "net_salary": calc["net_salary"],
        "tax_comparison": calc["tax_comparison"],
    }


@router.post("/api/payroll", status_code=status.HTTP_201_CREATED)
async def create_payroll_record(
    payload: PayrollCreateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    if not re.match(r"^\d{4}-\d{2}$", payload.pay_month.strip()):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="pay_month must be in YYYY-MM format.")

    emp = db.query(User).filter(User.id == payload.user_id, User.org_id == current_user.org_id).first()
    if not emp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee not found in organization.")

    existing = (
        db.query(PayrollRecord)
        .filter(
            PayrollRecord.org_id == current_user.org_id,
            PayrollRecord.user_id == emp.id,
            PayrollRecord.pay_month == payload.pay_month.strip(),
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Payslip already exists for {emp.name} for {payload.pay_month}. Update the existing record instead.",
        )

    prof = (
        db.query(EmployeeCompensationProfile)
        .filter(EmployeeCompensationProfile.user_id == emp.id, EmployeeCompensationProfile.org_id == current_user.org_id)
        .first()
    )
    work_location = payload.work_location or (prof.work_location if prof else "Bengaluru")
    is_metro = payload.is_metro if payload.is_metro is not None else (prof.is_metro if prof else is_metro_city(work_location))

    valid_statuses = {"Draft", "Processed", "Paid"}
    st = payload.status if payload.status in valid_statuses else "Processed"

    if payload.annual_ctc is not None or payload.basic_salary is None:
        ctc_val = payload.annual_ctc if payload.annual_ctc is not None else (prof.annual_ctc if prof else 1200000.0)
        calc = calculate_indian_it_compensation(
            annual_ctc=ctc_val,
            basic_pct=payload.basic_pct,
            is_metro=is_metro,
            lta_monthly=payload.lta,
            variable_pay_pct=payload.variable_pay_pct,
            pf_capped=payload.pf_capped,
            total_days=payload.total_days,
            lop_days=payload.lop_days,
            bonus_monthly=payload.bonus,
            tds_monthly=payload.tax_deduction,
            lwf_monthly=payload.lwf_deduction,
        )
        rec = PayrollRecord(
            org_id=current_user.org_id,
            user_id=emp.id,
            pay_month=payload.pay_month.strip(),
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
            work_location=work_location,
            payment_mode="NEFT/IMPS",
            currency="INR",
            status=st,
            is_demo=payload.is_demo,
            notes=(payload.notes or "").strip() or None,
            created_by=current_user.id,
        )
    else:
        basic = float(payload.basic_salary or 0.0)
        hra = float(payload.hra or 0.0)
        allow = float(payload.allowances or 0.0)
        lta_v = min(float(payload.lta or 0.0), allow)
        spec_v = max(0.0, allow - lta_v)
        gross = basic + hra + lta_v + spec_v + float(payload.bonus)
        pt_v = calculate_karnataka_pt(gross, payload.pay_month.strip())
        esi_ee = float(round(gross * 0.0075)) if 0 < gross <= 21_000 else 0.0
        esi_er = float(round(gross * 0.0325)) if 0 < gross <= 21_000 else 0.0
        tds_v = float(payload.tax_deduction or 0.0)
        pf_v = float(payload.pf_deduction if payload.pf_deduction is not None else round(basic * 0.12))
        lwf_v = float(payload.lwf_deduction or 0.0)
        net = _compute_net(basic, hra, lta_v, spec_v, payload.bonus, tds_v, pf_v, pt_v, esi_ee, lwf_v, payload.other_deductions)
        rec = PayrollRecord(
            org_id=current_user.org_id,
            user_id=emp.id,
            pay_month=payload.pay_month.strip(),
            basic_salary=basic,
            hra=hra,
            lta=lta_v,
            special_allowance=spec_v,
            allowances=allow,
            bonus=payload.bonus,
            tax_deduction=tds_v,
            pf_deduction=pf_v,
            pt_deduction=pt_v,
            esi_employee=esi_ee,
            esi_employer=esi_er,
            lwf_deduction=lwf_v,
            other_deductions=round(pt_v + esi_ee + lwf_v + payload.other_deductions, 2),
            net_salary=net,
            employer_pf=pf_v,
            gratuity_monthly=round(basic * 0.0481, 2),
            insurance_monthly=round(gross * 0.024355, 2),
            annual_ctc=round((gross + pf_v + basic * 0.0481) * 12, 2),
            total_days=payload.total_days,
            paid_days=max(0, payload.total_days - payload.lop_days),
            lop_days=payload.lop_days,
            work_location=work_location,
            is_metro=is_metro,
            pf_capped=payload.pf_capped,
            payment_mode="NEFT/IMPS",
            currency=payload.currency.strip().upper()[:10] or "INR",
            status=st,
            is_demo=payload.is_demo,
            notes=(payload.notes or "").strip() or None,
            created_by=current_user.id,
        )

    db.add(rec)
    db.commit()
    db.refresh(rec)

    if emp.id != current_user.id and st in ("Processed", "Paid"):
        await create_notification(
            db=db,
            org_id=current_user.org_id,
            user_id=emp.id,
            title=f"Payslip Available ({rec.pay_month})",
            message=f"Your {rec.pay_month} payslip ({rec.status}) is now available in Payroll.",
            category="payroll",
            link="/payroll",
        )

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PAYROLL_CREATED",
        resource_type="payroll",
        resource_id=str(rec.id),
        details=f"{current_user.name} created {rec.pay_month} payslip for {emp.name} (Status: {rec.status}).",
        new_values={"user_id": emp.id, "pay_month": rec.pay_month, "status": rec.status},
    )
    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    return serialize_payroll(rec, org=org, comp_prof=prof)


@router.patch("/api/payroll/{record_id}")
async def update_payroll_record(
    record_id: int,
    payload: PayrollUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    rec = db.query(PayrollRecord).filter(PayrollRecord.id == record_id, PayrollRecord.org_id == current_user.org_id).first()
    if not rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payroll record not found.")

    old_status = rec.status
    prof = (
        db.query(EmployeeCompensationProfile)
        .filter(EmployeeCompensationProfile.user_id == rec.user_id, EmployeeCompensationProfile.org_id == current_user.org_id)
        .first()
    )

    if payload.recalculate_from_ctc or payload.annual_ctc is not None or payload.lop_days is not None or payload.is_metro is not None or payload.pf_capped is not None:
        ctc_val = payload.annual_ctc if payload.annual_ctc is not None else (rec.annual_ctc or (prof.annual_ctc if prof else 1200000.0))
        b_pct = payload.basic_pct if payload.basic_pct is not None else (rec.basic_pct or 50.0)
        is_metro = payload.is_metro if payload.is_metro is not None else bool(rec.is_metro)
        pf_capped = payload.pf_capped if payload.pf_capped is not None else bool(rec.pf_capped)
        var_pct = payload.variable_pay_pct if payload.variable_pay_pct is not None else float(rec.variable_pay_pct or 0.0)
        lta_m = payload.lta if payload.lta is not None else (prof.lta_monthly if prof else float(rec.lta or 2500.0))
        t_days = payload.total_days if payload.total_days is not None else int(rec.total_days or 30)
        l_days = payload.lop_days if payload.lop_days is not None else int(rec.lop_days or 0)
        bonus_v = payload.bonus if payload.bonus is not None else float(rec.bonus or 0.0)
        tds_v = payload.tax_deduction if payload.tax_deduction is not None else float(rec.tax_deduction or 0.0)
        lwf_v = payload.lwf_deduction if payload.lwf_deduction is not None else float(rec.lwf_deduction or 0.0)

        calc = calculate_indian_it_compensation(
            annual_ctc=ctc_val,
            basic_pct=b_pct,
            is_metro=is_metro,
            lta_monthly=lta_m,
            variable_pay_pct=var_pct,
            pf_capped=pf_capped,
            total_days=t_days,
            lop_days=l_days,
            bonus_monthly=bonus_v,
            tds_monthly=tds_v,
            lwf_monthly=lwf_v,
        )
        rec.basic_salary = calc["basic_salary"]
        rec.hra = calc["hra"]
        rec.lta = calc["lta"]
        rec.special_allowance = calc["special_allowance"]
        rec.allowances = calc["allowances"]
        rec.bonus = calc["bonus"]
        rec.tax_deduction = calc["tax_deduction"]
        rec.pf_deduction = calc["pf_deduction"]
        rec.pt_deduction = calc["pt_deduction"]
        rec.esi_employee = calc["esi_employee"]
        rec.esi_employer = calc["esi_employer"]
        rec.lwf_deduction = calc["lwf_deduction"]
        rec.other_deductions = calc["other_deductions"]
        rec.net_salary = calc["net_salary"]
        rec.employer_pf = calc["employer_pf_monthly"]
        rec.gratuity_monthly = calc["gratuity_monthly"]
        rec.insurance_monthly = calc["insurance_monthly"]
        rec.variable_pay_monthly = calc["part_c_monthly"]
        rec.annual_ctc = calc["annual_ctc"]
        rec.variable_pay_pct = calc["variable_pay_pct"]
        rec.basic_pct = calc["basic_pct"]
        rec.is_metro = calc["is_metro"]
        rec.pf_capped = calc["pf_capped"]
        rec.total_days = calc["total_days"]
        rec.paid_days = calc["paid_days"]
        rec.lop_days = calc["lop_days"]
        if payload.work_location is not None:
            rec.work_location = payload.work_location.strip()
        rec.currency = "INR"
        rec.is_demo = False
    else:
        for field in ("basic_salary", "hra", "lta", "special_allowance", "bonus", "tax_deduction", "pf_deduction", "lwf_deduction"):
            val = getattr(payload, field, None)
            if val is not None:
                setattr(rec, field, float(val))
        if payload.allowances is not None and payload.special_allowance is None:
            rec.special_allowance = max(0.0, float(payload.allowances) - float(rec.lta or 0.0))
        rec.allowances = round(float(rec.lta or 0.0) + float(rec.special_allowance or 0.0), 2)
        gross = float(rec.basic_salary) + float(rec.hra) + float(rec.lta) + float(rec.special_allowance) + float(rec.bonus)
        rec.pt_deduction = calculate_karnataka_pt(gross, rec.pay_month)
        rec.esi_employee = float(round(gross * 0.0075)) if 0 < gross <= 21_000 else 0.0
        rec.esi_employer = float(round(gross * 0.0325)) if 0 < gross <= 21_000 else 0.0
        extra_other = float(payload.other_deductions) if payload.other_deductions is not None else 0.0
        rec.other_deductions = round(rec.pt_deduction + rec.esi_employee + rec.lwf_deduction + extra_other, 2)
        rec.net_salary = _compute_net(
            rec.basic_salary,
            rec.hra,
            rec.lta,
            rec.special_allowance,
            rec.bonus,
            rec.tax_deduction,
            rec.pf_deduction,
            rec.pt_deduction,
            rec.esi_employee,
            rec.lwf_deduction,
            extra_other,
        )

    if payload.status is not None and payload.status in ("Draft", "Processed", "Paid"):
        rec.status = payload.status
    if payload.notes is not None:
        rec.notes = payload.notes.strip() or None

    db.commit()
    db.refresh(rec)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PAYROLL_UPDATED",
        resource_type="payroll",
        resource_id=str(rec.id),
        details=f"{current_user.name} updated payroll #{rec.id} ({rec.pay_month}, status {old_status} -> {rec.status}).",
        old_values={"status": old_status},
        new_values={"status": rec.status},
    )
    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    return serialize_payroll(rec, org=org, comp_prof=prof)


@router.get("/api/payroll/{record_id}/pdf")
def download_payslip_pdf(
    record_id: int,
    current_user: User = Depends(require_feature("payroll")),
    db: Session = Depends(get_db),
):
    rec = db.query(PayrollRecord).filter(PayrollRecord.id == record_id, PayrollRecord.org_id == current_user.org_id).first()
    if not rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payslip not found.")

    if rec.user_id != current_user.id and current_user.role not in ("Admin", "HR"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: You are not authorized to download another employee's payslip.",
        )

    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    prof = (
        db.query(EmployeeCompensationProfile)
        .filter(EmployeeCompensationProfile.user_id == rec.user_id, EmployeeCompensationProfile.org_id == current_user.org_id)
        .first()
    )
    data = serialize_payroll(rec, org=org, comp_prof=prof)
    comp = data["company_statutory"]

    pdf = FPDF()
    pdf.add_page()
    pdf.set_auto_page_break(auto=True, margin=14)

    # Company Statutory Header
    pdf.set_font("Helvetica", "B", 14)
    pdf.set_text_color(17, 19, 24)
    pdf.cell(0, 7, _pdf_text(comp["company_name"]), ln=1)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_text_color(90, 95, 105)
    pdf.cell(0, 4.5, _pdf_text(comp["company_address"]), ln=1)
    pdf.cell(
        0,
        4.5,
        _pdf_text(
            f"PAN: {comp['company_pan']}  |  TAN: {comp['company_tan']}  |  PF Code: {comp['pf_code']}  |  ESIC: {comp['esic_code']}"
        ),
        ln=1,
    )
    pdf.ln(2)
    pdf.set_draw_color(200, 200, 200)
    pdf.line(10, pdf.get_y(), 200, pdf.get_y())
    pdf.ln(3)

    pdf.set_font("Helvetica", "B", 11)
    pdf.set_text_color(13, 148, 136)
    pdf.cell(95, 6, _pdf_text(f"PAYSLIP FOR {rec.pay_month}"))
    pdf.set_font("Helvetica", "", 9)
    pdf.set_text_color(60, 65, 75)
    pdf.cell(95, 6, _pdf_text(f"Status: {rec.status}  |  Mode: {data['payment_mode']}"), align="R", ln=1)
    pdf.ln(2)

    # Employee & Statutory Details Grid
    pdf.set_text_color(20, 25, 35)
    pdf.set_font("Helvetica", "", 8.5)
    rows_meta = [
        ("Employee ID", data["employee_code"], "PAN", data["pan_number"] or "-"),
        ("Employee Name", data["employee_name"], "UAN", data["uan_number"] or "-"),
        ("Designation", data["designation"], "ESIC IP No.", data["esic_number"] or "N/A"),
        ("Department", data["department"], "Date of Joining", data["date_of_joining"] or "-"),
        ("Work Location", f"{data['work_location']} ({'Metro' if data['is_metro'] else 'Non-Metro'})", "Bank / IFSC", f"{data['bank_name']} / {data['ifsc_code']}"),
        ("Attendance", f"Total: {data['total_days']} | Paid: {data['paid_days']} | LOP: {data['lop_days']}", "Account No.", data["bank_account_masked"] or "-"),
    ]
    for k1, v1, k2, v2 in rows_meta:
        pdf.set_font("Helvetica", "B", 8)
        pdf.cell(30, 5.5, _pdf_text(k1), border=1)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.cell(65, 5.5, _pdf_text(v1)[:34], border=1)
        pdf.set_font("Helvetica", "B", 8)
        pdf.cell(30, 5.5, _pdf_text(k2), border=1)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.cell(65, 5.5, _pdf_text(v2)[:34], border=1, ln=1)

    pdf.ln(4)

    # Earnings & Deductions Side-by-Side
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.set_fill_color(244, 243, 238)
    pdf.cell(65, 7, "Earnings (Monthly)", border=1, fill=True)
    pdf.cell(30, 7, "INR", border=1, align="R", fill=True)
    pdf.cell(65, 7, "Deductions (Monthly)", border=1, fill=True)
    pdf.cell(30, 7, "INR", border=1, align="R", fill=True, ln=1)

    earnings_rows = [
        ("Basic Salary", data["basic_salary"]),
        (f"HRA ({data['hra_pct']}% of Basic)", data["hra"]),
        ("Leave Travel Allowance (LTA)", data["lta"]),
        ("Special / Flexible Allowance", data["special_allowance"]),
        ("Bonus / Overtime", data["bonus"]),
    ]
    deductions_rows = [
        ("Employee EPF (12% Basic)", data["pf_deduction"]),
        ("Professional Tax (PT)", data["pt_deduction"]),
        ("Income Tax (TDS)", data["tax_deduction"]),
        ("Labour Welfare Fund (LWF)", data["lwf_deduction"]),
        ("ESI (0.75% if <= 21k)", data["esi_employee"]),
    ]

    pdf.set_font("Helvetica", "", 8.5)
    for idx in range(max(len(earnings_rows), len(deductions_rows))):
        e_lbl, e_amt = earnings_rows[idx] if idx < len(earnings_rows) else ("", 0.0)
        d_lbl, d_amt = deductions_rows[idx] if idx < len(deductions_rows) else ("", 0.0)
        pdf.cell(65, 6, e_lbl, border=1)
        pdf.cell(30, 6, _format_inr_ascii(e_amt) if e_lbl else "", border=1, align="R")
        pdf.cell(65, 6, d_lbl, border=1)
        pdf.cell(30, 6, _format_inr_ascii(d_amt) if d_lbl else "", border=1, align="R", ln=1)

    pdf.set_font("Helvetica", "B", 9)
    pdf.cell(65, 7, "Gross Earnings (A)", border=1)
    pdf.cell(30, 7, f"INR {_format_inr_ascii(data['gross_salary'])}", border=1, align="R")
    pdf.cell(65, 7, "Total Deductions (B)", border=1)
    pdf.cell(30, 7, f"INR {_format_inr_ascii(data['total_deductions'])}", border=1, align="R", ln=1)

    pdf.ln(5)
    pdf.set_font("Helvetica", "B", 11.5)
    pdf.set_fill_color(240, 253, 250)
    pdf.cell(125, 9, "Net Take-Home Pay (A - B)", border=1, fill=True)
    pdf.cell(65, 9, f"INR {_format_inr_ascii(data['net_salary'])}", border=1, align="R", fill=True, ln=1)
    pdf.set_font("Helvetica", "I", 8.5)
    pdf.cell(0, 6, f"In Words: {data['net_pay_words']}  |  Transferred via {data['payment_mode']}", ln=1)

    pdf.ln(4)
    pdf.set_font("Helvetica", "", 7.5)
    pdf.set_text_color(110, 115, 125)
    pdf.cell(0, 5, "This is a system-generated statutory payslip and does not require a physical signature.", ln=1)

    pdf_bytes = bytes(pdf.output())
    safe_name = f"Payslip_{rec.pay_month}_{data['employee_code']}_{data['employee_name'].replace(' ', '_')}.pdf"
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )
