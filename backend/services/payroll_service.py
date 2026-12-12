import calendar
from datetime import date, timedelta
from typing import Dict, Any, Optional

METRO_CITIES = {
    "bengaluru",
    "bangalore",
    "chennai",
    "mumbai",
    "delhi",
    "new delhi",
}

ACME_COMPANY_STATUTORY = {
    "company_name": "Acme Corp Technologies Pvt. Ltd.",
    "company_address": "Outer Ring Road, Bellandur, Bengaluru, Karnataka 560103",
    "company_pan": "AABCA1234F",
    "company_tan": "BLRA12345B",
    "pf_code": "PY/BOM/0098765/000",
    "esic_code": "53000987650001001",
}


def get_company_statutory(org_name: Optional[str] = None) -> Dict[str, str]:
    if not org_name or "acme" in org_name.lower():
        return dict(ACME_COMPANY_STATUTORY)
    clean_prefix = "".join(ch for ch in org_name.upper() if ch.isalpha())[:4].ljust(4, "X")
    return {
        "company_name": f"{org_name} Pvt. Ltd.",
        "company_address": "Tech Park Corridor, Bengaluru, Karnataka 560103",
        "company_pan": f"AA{clean_prefix[0:3]}1234F",
        "company_tan": f"BLR{clean_prefix[0]}12345B",
        "pf_code": "PY/BLR/0045120/000",
        "esic_code": "53000451200001001",
    }


def is_metro_city(city: Optional[str]) -> bool:
    if not city:
        return True
    return city.strip().lower() in METRO_CITIES


def number_to_indian_words(amount: float) -> str:
    """Convert a rupee amount into Indian English words (Lakhs / Crores)."""
    n = int(round(max(0.0, amount)))
    if n == 0:
        return "Rupees Zero Only"

    ones = [
        "",
        "One",
        "Two",
        "Three",
        "Four",
        "Five",
        "Six",
        "Seven",
        "Eight",
        "Nine",
        "Ten",
        "Eleven",
        "Twelve",
        "Thirteen",
        "Fourteen",
        "Fifteen",
        "Sixteen",
        "Seventeen",
        "Eighteen",
        "Nineteen",
    ]
    tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]

    def _two_digits(num: int) -> str:
        if num == 0:
            return ""
        if num < 20:
            return ones[num]
        return f"{tens[num // 10]} {ones[num % 10]}".strip()

    def _three_digits(num: int) -> str:
        if num == 0:
            return ""
        if num < 100:
            return _two_digits(num)
        rem = num % 100
        prefix = f"{ones[num // 100]} Hundred"
        return f"{prefix} {_two_digits(rem)}".strip() if rem else prefix

    parts = []
    crores = n // 10_000_000
    n %= 10_000_000
    lakhs = n // 100_000
    n %= 100_000
    thousands = n // 1_000
    n %= 1_000

    if crores:
        parts.append(f"{_three_digits(crores)} Crore")
    if lakhs:
        parts.append(f"{_two_digits(lakhs)} Lakh")
    if thousands:
        parts.append(f"{_two_digits(thousands)} Thousand")
    if n:
        parts.append(_three_digits(n))

    return f"Rupees {' '.join(parts)} Only"


def calculate_karnataka_pt(gross_earnings: float, pay_month: Optional[str] = None) -> float:
    """
    Karnataka Professional Tax slab:
    - ₹0 if Monthly Gross < ₹25,000
    - ₹200/month (₹300 in February) if Monthly Gross >= ₹25,000
    """
    if gross_earnings < 25_000:
        return 0.0
    if pay_month and pay_month.strip().endswith("-02"):
        return 300.0
    return 200.0


def calculate_income_tax_regimes(
    annual_fixed_gross: float,
    annual_variable_pay: float = 0.0,
    emp_epf_annual: float = 0.0,
    pt_annual: float = 2400.0,
    sec_80c: float = 0.0,
    sec_80d: float = 0.0,
    hra_exemption: float = 0.0,
) -> Dict[str, Any]:
    """
    Deterministic Indian Income Tax Engine comparing New Regime (FY 2025-26) vs Old Regime.
    """
    annual_gross = max(0.0, float(annual_fixed_gross) + float(annual_variable_pay))

    # --- NEW REGIME (FY 2025-26) ---
    new_std_ded = min(annual_gross, 75_000.0)
    new_taxable = max(0.0, annual_gross - new_std_ded)
    if new_taxable <= 1_200_000.0:
        new_slab_tax = 0.0
    else:
        new_slabs = [
            (400_000.0, 0.00),
            (400_000.0, 0.05),
            (400_000.0, 0.10),
            (400_000.0, 0.15),
            (400_000.0, 0.20),
            (400_000.0, 0.25),
            (float("inf"), 0.30),
        ]
        rem = new_taxable
        new_slab_tax = 0.0
        for width, rate in new_slabs:
            chunk = min(rem, width)
            new_slab_tax += chunk * rate
            rem -= chunk
            if rem <= 0:
                break
        # Marginal relief at 12L boundary
        if new_taxable > 1_200_000.0:
            excess = new_taxable - 1_200_000.0
            if new_slab_tax > excess:
                new_slab_tax = excess
    new_cess = round(new_slab_tax * 0.04)
    new_annual_tax = float(round(new_slab_tax + new_cess))
    new_monthly_tds = float(round(new_annual_tax / 12.0, -2) if new_annual_tax > 0 else 0.0)

    # --- OLD REGIME ---
    old_std_ded = min(annual_gross, 50_000.0)
    capped_80c = min(150_000.0, max(0.0, float(sec_80c)) + max(0.0, float(emp_epf_annual)))
    capped_80d = min(75_000.0, max(0.0, float(sec_80d)))
    clean_hra_ex = max(0.0, float(hra_exemption))
    old_total_ded = old_std_ded + pt_annual + capped_80c + capped_80d + clean_hra_ex
    old_taxable = max(0.0, annual_gross - old_total_ded)

    if old_taxable <= 500_000.0:
        old_slab_tax = 0.0
    else:
        old_slabs = [
            (250_000.0, 0.00),
            (250_000.0, 0.05),
            (500_000.0, 0.20),
            (float("inf"), 0.30),
        ]
        rem = old_taxable
        old_slab_tax = 0.0
        for width, rate in old_slabs:
            chunk = min(rem, width)
            old_slab_tax += chunk * rate
            rem -= chunk
            if rem <= 0:
                break
    old_cess = round(old_slab_tax * 0.04)
    old_annual_tax = float(round(old_slab_tax + old_cess))
    old_monthly_tds = float(round(old_annual_tax / 12.0, -2) if old_annual_tax > 0 else 0.0)

    recommended = "new" if new_annual_tax <= old_annual_tax else "old"
    savings = abs(new_annual_tax - old_annual_tax)

    return {
        "annual_gross": annual_gross,
        "new_regime": {
            "standard_deduction": new_std_ded,
            "taxable_income": new_taxable,
            "annual_tax": new_annual_tax,
            "monthly_tds": new_monthly_tds,
            "effective_rate_pct": round((new_annual_tax / annual_gross) * 100.0, 2) if annual_gross > 0 else 0.0,
        },
        "old_regime": {
            "standard_deduction": old_std_ded,
            "pt_deduction": pt_annual,
            "sec_80c_claimed": capped_80c,
            "sec_80d_claimed": capped_80d,
            "hra_exemption": clean_hra_ex,
            "total_deductions": old_total_ded,
            "taxable_income": old_taxable,
            "annual_tax": old_annual_tax,
            "monthly_tds": old_monthly_tds,
            "effective_rate_pct": round((old_annual_tax / annual_gross) * 100.0, 2) if annual_gross > 0 else 0.0,
        },
        "recommended_regime": recommended,
        "annual_savings": savings,
    }


def estimate_monthly_tds(annual_taxable_gross: float) -> float:
    res = calculate_income_tax_regimes(annual_fixed_gross=annual_taxable_gross)
    return float(res["new_regime"]["monthly_tds"])


def get_approved_lop_days_for_month(db, org_id: int, user_id: int, pay_month: str) -> int:
    """Sync Loss-of-Pay (LOP) days from Approved Unpaid Leave requests overlapping YYYY-MM."""
    from backend.models import LeaveRequest

    try:
        year_s, month_s = pay_month.strip().split("-")
        yr, mo = int(year_s), int(month_s)
        last_day = calendar.monthrange(yr, mo)[1]
        month_start = date(yr, mo, 1)
        month_end = date(yr, mo, last_day)
    except Exception:
        return 0

    unpaid_leaves = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.org_id == org_id,
            LeaveRequest.user_id == user_id,
            LeaveRequest.status == "Approved",
            LeaveRequest.leave_type == "Unpaid Leave",
            LeaveRequest.start_date <= month_end,
            LeaveRequest.end_date >= month_start,
        )
        .all()
    )
    if not unpaid_leaves:
        return 0

    lop = 0
    for lv in unpaid_leaves:
        s_dt = max(month_start, lv.start_date)
        e_dt = min(month_end, lv.end_date)
        cur = s_dt
        while cur <= e_dt:
            if cur.weekday() < 5:
                lop += 1
            cur += timedelta(days=1)
    return lop


def calculate_indian_it_compensation(
    annual_ctc: float,
    basic_pct: float = 50.0,
    is_metro: bool = True,
    lta_monthly: float = 2500.0,
    variable_pay_pct: float = 0.0,
    pf_capped: bool = False,
    total_days: int = 30,
    lop_days: int = 0,
    bonus_monthly: float = 0.0,
    tds_monthly: Optional[float] = None,
    lwf_monthly: float = 0.0,
    pay_month: Optional[str] = None,
    tax_regime: str = "new",
    sec_80c: float = 0.0,
    sec_80d: float = 0.0,
    hra_exemption: float = 0.0,
) -> Dict[str, Any]:
    """
    100% deterministic Indian IT CTC & Monthly Payslip calculator.
    """
    ctc = max(0.0, float(annual_ctc))
    b_pct = min(60.0, max(35.0, float(basic_pct)))
    v_pct = min(30.0, max(0.0, float(variable_pay_pct)))
    basic_ratio = b_pct / 100.0
    hra_ratio = 0.50 if is_metro else 0.40

    part_c_annual = round(ctc * (v_pct / 100.0))
    fixed_ctc_annual = max(0.0, ctc - part_c_annual)

    target_insurance = round(fixed_ctc_annual * 0.024355) if fixed_ctc_annual >= 300_000 else 0
    if pf_capped:
        denom = 12.0 * (1.0 + basic_ratio * 0.0481)
        raw_monthly_gross = max(0.0, fixed_ctc_annual - target_insurance - 21_600.0) / denom
    else:
        denom = 12.0 * (1.0 + basic_ratio * (0.12 + 0.0481))
        raw_monthly_gross = max(0.0, fixed_ctc_annual - target_insurance) / denom

    if raw_monthly_gross >= 25_000:
        fixed_monthly_gross = float(round(raw_monthly_gross / 100.0) * 100)
    else:
        fixed_monthly_gross = float(round(raw_monthly_gross))

    part_a_annual = round(fixed_monthly_gross * 12.0)

    basic_fixed = float(round(fixed_monthly_gross * basic_ratio))
    hra_fixed = float(round(basic_fixed * hra_ratio))
    remaining_after_basic_hra = max(0.0, fixed_monthly_gross - basic_fixed - hra_fixed)
    lta_fixed = float(min(max(0.0, round(lta_monthly)), remaining_after_basic_hra))
    special_fixed = float(max(0.0, round(fixed_monthly_gross - basic_fixed - hra_fixed - lta_fixed)))

    # Part B components (annualized)
    raw_emp_pf_monthly = float(round(basic_fixed * 0.12))
    employer_pf_monthly = float(min(raw_emp_pf_monthly, 1800.0) if pf_capped else raw_emp_pf_monthly)
    employer_pf_annual = float(round(employer_pf_monthly * 12.0))
    gratuity_annual = float(round(basic_fixed * 12.0 * 0.0481))
    gratuity_monthly = round(gratuity_annual / 12.0, 2)

    employer_esi_fixed_monthly = float(round(fixed_monthly_gross * 0.0325)) if 0 < fixed_monthly_gross <= 21_000 else 0.0
    employer_esi_annual = float(round(employer_esi_fixed_monthly * 12.0))

    insurance_annual = float(max(0.0, round(fixed_ctc_annual - part_a_annual - employer_pf_annual - gratuity_annual - employer_esi_annual)))
    insurance_monthly = round(insurance_annual / 12.0, 2)
    part_b_annual = float(round(employer_pf_annual + gratuity_annual + insurance_annual + employer_esi_annual))
    part_b_monthly = round(part_b_annual / 12.0, 2)
    part_c_monthly = round(part_c_annual / 12.0, 2)
    total_ctc_annual = float(round(part_a_annual + part_b_annual + part_c_annual))

    # Monthly attendance proration (Paid Days / Total Days when LOP Days > 0)
    t_days = max(1, int(total_days))
    l_days = min(t_days, max(0, int(lop_days)))
    p_days = max(0, t_days - l_days)
    prorate = p_days / t_days

    basic_earned = float(round(basic_fixed * prorate))
    hra_earned = float(round(hra_fixed * prorate))
    lta_earned = float(round(lta_fixed * prorate))
    special_earned = float(round(special_fixed * prorate))
    bonus_earned = float(round(max(0.0, float(bonus_monthly)) * prorate))

    gross_earnings = float(round(basic_earned + hra_earned + lta_earned + special_earned + bonus_earned))

    # Statutory deductions (Monthly)
    raw_ee_pf = float(round(basic_earned * 0.12))
    employee_pf = float(min(raw_ee_pf, 1800.0) if pf_capped else raw_ee_pf)
    pt_deduction = calculate_karnataka_pt(gross_earnings, pay_month)
    esi_applicable = 0 < gross_earnings <= 21_000
    esi_employee = float(round(gross_earnings * 0.0075)) if esi_applicable else 0.0
    esi_employer = float(round(gross_earnings * 0.0325)) if esi_applicable else 0.0
    lwf_ded = float(max(0.0, round(lwf_monthly))) if gross_earnings > 0 else 0.0

    regime_info = calculate_income_tax_regimes(
        annual_fixed_gross=part_a_annual,
        annual_variable_pay=part_c_annual,
        emp_epf_annual=employer_pf_annual,
        pt_annual=2500.0 if fixed_monthly_gross >= 25_000 else 0.0,
        sec_80c=sec_80c,
        sec_80d=sec_80d,
        hra_exemption=hra_exemption,
    )

    if tds_monthly is None:
        key = "old_regime" if tax_regime == "old" else "new_regime"
        tds_val = float(regime_info[key]["monthly_tds"])
    else:
        tds_val = float(max(0.0, round(tds_monthly)))

    total_deductions = float(round(employee_pf + pt_deduction + tds_val + lwf_ded + esi_employee))
    net_pay = float(max(0.0, round(gross_earnings - total_deductions)))

    return {
        "annual_ctc": total_ctc_annual,
        "basic_pct": b_pct,
        "hra_pct": 50 if is_metro else 40,
        "is_metro": is_metro,
        "pf_capped": pf_capped,
        "variable_pay_pct": v_pct,
        "total_days": t_days,
        "paid_days": p_days,
        "lop_days": l_days,
        "tax_regime": tax_regime,
        "fixed_monthly_gross": fixed_monthly_gross,
        "basic_fixed": basic_fixed,
        "hra_fixed": hra_fixed,
        "lta_fixed": lta_fixed,
        "special_fixed": special_fixed,
        "basic_salary": basic_earned,
        "hra": hra_earned,
        "lta": lta_earned,
        "special_allowance": special_earned,
        "allowances": float(round(lta_earned + special_earned)),
        "bonus": bonus_earned,
        "gross_salary": gross_earnings,
        "pf_deduction": employee_pf,
        "pt_deduction": pt_deduction,
        "tax_deduction": tds_val,
        "lwf_deduction": lwf_ded,
        "esi_employee": esi_employee,
        "esi_employer": esi_employer,
        "esi_applicable": esi_applicable,
        "other_deductions": float(round(pt_deduction + lwf_ded + esi_employee)),
        "total_deductions": total_deductions,
        "net_salary": net_pay,
        "net_pay_words": number_to_indian_words(net_pay),
        "employer_pf_monthly": employer_pf_monthly,
        "employer_pf_annual": employer_pf_annual,
        "gratuity_monthly": gratuity_monthly,
        "gratuity_annual": gratuity_annual,
        "insurance_monthly": insurance_monthly,
        "insurance_annual": insurance_annual,
        "employer_esi_annual": employer_esi_annual,
        "part_a_monthly": fixed_monthly_gross,
        "part_a_annual": float(part_a_annual),
        "part_b_monthly": part_b_monthly,
        "part_b_annual": part_b_annual,
        "part_c_monthly": part_c_monthly,
        "part_c_annual": float(part_c_annual),
        "tax_comparison": regime_info,
    }
