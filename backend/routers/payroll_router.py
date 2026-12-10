import io
import re
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from fpdf import FPDF
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.auth import get_current_user, require_roles
from backend.database import get_db
from backend.models import Organization, PayrollRecord, User
from backend.services.audit_service import create_notification, record_audit_and_broadcast

router = APIRouter(tags=["Payroll & Payslips"])


def _compute_net(
    basic: float,
    hra: float,
    allowances: float,
    bonus: float,
    tax: float,
    pf: float,
    other: float,
) -> float:
    gross = basic + hra + allowances + bonus
    ded = tax + pf + other
    return round(max(0.0, gross - ded), 2)


def serialize_payroll(rec: PayrollRecord) -> dict:
    emp = rec.employee
    gross = round(float(rec.basic_salary) + float(rec.hra) + float(rec.allowances) + float(rec.bonus), 2)
    deductions = round(float(rec.tax_deduction) + float(rec.pf_deduction) + float(rec.other_deductions), 2)
    return {
        "id": rec.id,
        "org_id": rec.org_id,
        "user_id": rec.user_id,
        "employee_name": emp.name if emp else "Employee",
        "employee_email": emp.email if emp else None,
        "employee_role": emp.role if emp else None,
        "department": (emp.department or "Operations") if emp else "Operations",
        "designation": (emp.designation or (emp.role if emp else "Staff")) if emp else "Staff",
        "pay_month": rec.pay_month,
        "basic_salary": float(rec.basic_salary),
        "hra": float(rec.hra),
        "allowances": float(rec.allowances),
        "bonus": float(rec.bonus),
        "gross_salary": gross,
        "tax_deduction": float(rec.tax_deduction),
        "pf_deduction": float(rec.pf_deduction),
        "other_deductions": float(rec.other_deductions),
        "total_deductions": deductions,
        "net_salary": float(rec.net_salary),
        "currency": rec.currency,
        "status": rec.status,
        "is_demo": bool(rec.is_demo),
        "notes": rec.notes,
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
        "updated_at": rec.updated_at.isoformat() if rec.updated_at else None,
    }


class PayrollCreateRequest(BaseModel):
    user_id: int
    pay_month: str = Field(..., description="YYYY-MM")
    basic_salary: float = Field(..., ge=0)
    hra: float = Field(default=0.0, ge=0)
    allowances: float = Field(default=0.0, ge=0)
    bonus: float = Field(default=0.0, ge=0)
    tax_deduction: float = Field(default=0.0, ge=0)
    pf_deduction: float = Field(default=0.0, ge=0)
    other_deductions: float = Field(default=0.0, ge=0)
    currency: str = "USD"
    status: str = "Processed"
    is_demo: bool = False
    notes: Optional[str] = None


class PayrollUpdateRequest(BaseModel):
    basic_salary: Optional[float] = Field(default=None, ge=0)
    hra: Optional[float] = Field(default=None, ge=0)
    allowances: Optional[float] = Field(default=None, ge=0)
    bonus: Optional[float] = Field(default=None, ge=0)
    tax_deduction: Optional[float] = Field(default=None, ge=0)
    pf_deduction: Optional[float] = Field(default=None, ge=0)
    other_deductions: Optional[float] = Field(default=None, ge=0)
    status: Optional[str] = None
    notes: Optional[str] = None


@router.get("/api/payroll/my")
def get_my_payslips(
    pay_month: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    query = db.query(PayrollRecord).filter(
        PayrollRecord.org_id == current_user.org_id,
        PayrollRecord.user_id == current_user.id,
    )
    if pay_month:
        query = query.filter(PayrollRecord.pay_month == pay_month)
    rows = query.order_by(PayrollRecord.pay_month.desc(), PayrollRecord.id.desc()).all()
    return [serialize_payroll(r) for r in rows]


@router.get("/api/payroll")
def list_org_payroll(
    user_id: Optional[int] = Query(None),
    pay_month: Optional[str] = Query(None),
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    query = db.query(PayrollRecord).filter(PayrollRecord.org_id == current_user.org_id)
    if user_id:
        query = query.filter(PayrollRecord.user_id == user_id)
    if pay_month:
        query = query.filter(PayrollRecord.pay_month == pay_month)
    rows = query.order_by(PayrollRecord.pay_month.desc(), PayrollRecord.id.desc()).all()
    return [serialize_payroll(r) for r in rows]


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

    valid_statuses = {"Draft", "Processed", "Paid"}
    st = payload.status if payload.status in valid_statuses else "Processed"
    net = _compute_net(
        payload.basic_salary,
        payload.hra,
        payload.allowances,
        payload.bonus,
        payload.tax_deduction,
        payload.pf_deduction,
        payload.other_deductions,
    )

    rec = PayrollRecord(
        org_id=current_user.org_id,
        user_id=emp.id,
        pay_month=payload.pay_month.strip(),
        basic_salary=payload.basic_salary,
        hra=payload.hra,
        allowances=payload.allowances,
        bonus=payload.bonus,
        tax_deduction=payload.tax_deduction,
        pf_deduction=payload.pf_deduction,
        other_deductions=payload.other_deductions,
        net_salary=net,
        currency=payload.currency.strip().upper()[:10] or "USD",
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
    return serialize_payroll(rec)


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
    for field in ("basic_salary", "hra", "allowances", "bonus", "tax_deduction", "pf_deduction", "other_deductions"):
        val = getattr(payload, field)
        if val is not None:
            setattr(rec, field, float(val))

    if payload.status is not None and payload.status in ("Draft", "Processed", "Paid"):
        rec.status = payload.status
    if payload.notes is not None:
        rec.notes = payload.notes.strip() or None

    rec.net_salary = _compute_net(
        rec.basic_salary,
        rec.hra,
        rec.allowances,
        rec.bonus,
        rec.tax_deduction,
        rec.pf_deduction,
        rec.other_deductions,
    )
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
    return serialize_payroll(rec)


@router.get("/api/payroll/{record_id}/pdf")
def download_payslip_pdf(
    record_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = db.query(PayrollRecord).filter(PayrollRecord.id == record_id, PayrollRecord.org_id == current_user.org_id).first()
    if not rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payslip not found.")

    # Strict confidentiality guard: only owner OR HR/Admin of same org
    if rec.user_id != current_user.id and current_user.role not in ("Admin", "HR"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: You are not authorized to download another employee's payslip.",
        )

    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    org_name = org.name if org else "SmartCorp"
    emp = rec.employee
    data = serialize_payroll(rec)

    pdf = FPDF()
    pdf.add_page()
    pdf.set_auto_page_break(auto=True, margin=15)

    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, f"{org_name} - Employee Payslip", ln=1)
    pdf.set_font("Helvetica", "", 10)
    pdf.set_text_color(90, 95, 105)
    demo_tag = " [SAMPLE / DEMO PAYROLL RECORD]" if rec.is_demo else ""
    pdf.cell(0, 6, f"Pay Period: {rec.pay_month} | Status: {rec.status}{demo_tag}", ln=1)
    pdf.ln(4)

    pdf.set_text_color(20, 25, 35)
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 7, "Employee Details", ln=1)
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(95, 6, f"Name: {emp.name if emp else 'Employee'}")
    pdf.cell(95, 6, f"Department: {data['department']}", ln=1)
    pdf.cell(95, 6, f"Email: {emp.email if emp else '-'}")
    pdf.cell(95, 6, f"Designation: {data['designation']}", ln=1)
    pdf.ln(5)

    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(95, 8, "Earnings", border=1)
    pdf.cell(95, 8, f"Amount ({rec.currency})", border=1, align="R", ln=1)
    pdf.set_font("Helvetica", "", 10)
    for label, amt in [
        ("Basic Salary", rec.basic_salary),
        ("House Rent Allowance (HRA)", rec.hra),
        ("Special Allowances", rec.allowances),
        ("Performance Bonus", rec.bonus),
    ]:
        pdf.cell(95, 7, label, border=1)
        pdf.cell(95, 7, f"{amt:,.2f}", border=1, align="R", ln=1)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(95, 7, "Gross Earnings", border=1)
    pdf.cell(95, 7, f"{data['gross_salary']:,.2f}", border=1, align="R", ln=1)
    pdf.ln(4)

    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(95, 8, "Deductions", border=1)
    pdf.cell(95, 8, f"Amount ({rec.currency})", border=1, align="R", ln=1)
    pdf.set_font("Helvetica", "", 10)
    for label, amt in [
        ("Income Tax (TDS)", rec.tax_deduction),
        ("Provident Fund (PF)", rec.pf_deduction),
        ("Other Deductions", rec.other_deductions),
    ]:
        pdf.cell(95, 7, label, border=1)
        pdf.cell(95, 7, f"{amt:,.2f}", border=1, align="R", ln=1)
    pdf.set_font("Helvetica", "B", 10)
    pdf.cell(95, 7, "Total Deductions", border=1)
    pdf.cell(95, 7, f"{data['total_deductions']:,.2f}", border=1, align="R", ln=1)
    pdf.ln(5)

    pdf.set_font("Helvetica", "B", 13)
    pdf.cell(95, 10, "Net Payable Salary", border=1)
    pdf.cell(95, 10, f"{rec.currency} {data['net_salary']:,.2f}", border=1, align="R", ln=1)

    if rec.notes:
        pdf.ln(5)
        pdf.set_font("Helvetica", "I", 9)
        pdf.multi_cell(0, 5, f"Notes: {rec.notes}")

    pdf_bytes = bytes(pdf.output())
    safe_name = f"Payslip_{rec.pay_month}_{(emp.name if emp else 'employee').replace(' ', '_')}.pdf"
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )
