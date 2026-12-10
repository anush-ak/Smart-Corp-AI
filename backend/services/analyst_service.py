import csv
import io
import math
import os
import re
import statistics
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter
from typing import Any, Dict, List, Optional, Tuple
import google.generativeai as genai

from backend.config import GEMINI_API_KEY

MAX_ROWS = 10000
MAX_COLS = 60


def _sanitize_cell(val: Any) -> Any:
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    return s


def _parse_number(val: Any) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val) if not math.isnan(float(val)) else None
    s = str(val).strip().replace(",", "")
    if s.startswith("$") or s.startswith("€") or s.startswith("£"):
        s = s[1:].strip()
    if s.endswith("%"):
        s = s[:-1].strip()
    try:
        num = float(s)
        if math.isfinite(num):
            return num
        return None
    except ValueError:
        return None


def _looks_like_date(val: str) -> bool:
    return bool(
        re.match(r"^\d{4}-\d{2}-\d{2}", val)
        or re.match(r"^\d{1,2}/\d{1,2}/\d{2,4}$", val)
    )


def parse_csv_bytes(raw_bytes: bytes) -> Tuple[List[str], List[Dict[str, Any]]]:
    text = raw_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.reader(io.StringIO(text))
    rows = []
    for idx, row in enumerate(reader):
        if idx > MAX_ROWS:
            break
        rows.append(row[:MAX_COLS])

    if not rows:
        raise ValueError("Uploaded CSV file is empty.")

    raw_headers = rows[0]
    headers = [
        (h.strip() or f"column_{i + 1}")
        for i, h in enumerate(raw_headers[:MAX_COLS])
    ]
    # Deduplicate headers
    seen: Dict[str, int] = {}
    unique_headers: List[str] = []
    for h in headers:
        if h in seen:
            seen[h] += 1
            unique_headers.append(f"{h}_{seen[h]}")
        else:
            seen[h] = 0
            unique_headers.append(h)

    records: List[Dict[str, Any]] = []
    for row in rows[1:]:
        if not any(cell.strip() for cell in row if cell):
            continue
        rec: Dict[str, Any] = {}
        for i, h in enumerate(unique_headers):
            rec[h] = _sanitize_cell(row[i]) if i < len(row) else None
        records.append(rec)

    if not records:
        raise ValueError("CSV file has headers but no data rows.")
    return unique_headers, records


def _parse_xlsx_stdlib(raw_bytes: bytes) -> Tuple[List[str], List[Dict[str, Any]]]:
    """Pure-Python minimal XLSX parser using zipfile + ElementTree (safe & zero native deps)."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared_strings.append("".join(parts))

        sheet_files = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheet_files:
            raise ValueError("No worksheet found in Excel file.")

        sheet_root = ET.fromstring(zf.read(sheet_files[0]))
        rows: List[List[Any]] = []
        for r_idx, row_el in enumerate(sheet_root.iter()):
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            if r_idx > MAX_ROWS:
                break
            row_vals: List[Any] = []
            for cell in row_el:
                if not (cell.tag.endswith("}c") or cell.tag == "c"):
                    continue
                ref = cell.attrib.get("r", "")
                col_letters = re.match(r"([A-Z]+)", ref)
                if col_letters:
                    col_idx = 0
                    for ch in col_letters.group(1):
                        col_idx = col_idx * 26 + (ord(ch) - ord("A") + 1)
                    col_idx -= 1
                else:
                    col_idx = len(row_vals)
                if col_idx >= MAX_COLS:
                    continue
                while len(row_vals) <= col_idx:
                    row_vals.append(None)

                cell_type = cell.attrib.get("t", "")
                val_text = None
                for child in cell:
                    if child.tag.endswith("}v") or child.tag == "v":
                        val_text = child.text
                    elif child.tag.endswith("}is") or child.tag == "is":
                        parts = [t.text or "" for t in child.iter() if t.tag.endswith("}t") or t.tag == "t"]
                        val_text = "".join(parts)

                if cell_type == "s" and val_text is not None:
                    idx = int(val_text)
                    row_vals[col_idx] = shared_strings[idx] if 0 <= idx < len(shared_strings) else val_text
                else:
                    row_vals[col_idx] = val_text
            rows.append(row_vals)

    if not rows:
        raise ValueError("Excel worksheet is empty.")

    headers = [(_sanitize_cell(h) or f"column_{i + 1}") for i, h in enumerate(rows[0][:MAX_COLS])]
    seen: Dict[str, int] = {}
    unique_headers: List[str] = []
    for h in headers:
        h_str = str(h)
        if h_str in seen:
            seen[h_str] += 1
            unique_headers.append(f"{h_str}_{seen[h_str]}")
        else:
            seen[h_str] = 0
            unique_headers.append(h_str)

    records: List[Dict[str, Any]] = []
    for row in rows[1:]:
        if not any(v is not None and str(v).strip() for v in row):
            continue
        rec = {
            h: (_sanitize_cell(row[i]) if i < len(row) else None)
            for i, h in enumerate(unique_headers)
        }
        records.append(rec)

    if not records:
        raise ValueError("Excel worksheet contains headers but no data rows.")
    return unique_headers, records


def parse_xlsx_bytes(raw_bytes: bytes) -> Tuple[List[str], List[Dict[str, Any]]]:
    try:
        import openpyxl  # type: ignore

        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
        ws = wb.active
        rows = []
        for idx, row in enumerate(ws.iter_rows(values_only=True)):
            if idx > MAX_ROWS:
                break
            rows.append(list(row[:MAX_COLS]))
        wb.close()
        if not rows:
            raise ValueError("Excel sheet is empty.")
        headers = [(_sanitize_cell(h) or f"column_{i + 1}") for i, h in enumerate(rows[0])]
        seen: Dict[str, int] = {}
        unique_headers: List[str] = []
        for h in headers:
            hs = str(h)
            if hs in seen:
                seen[hs] += 1
                unique_headers.append(f"{hs}_{seen[hs]}")
            else:
                seen[hs] = 0
                unique_headers.append(hs)
        records: List[Dict[str, Any]] = []
        for row in rows[1:]:
            if not any(v is not None and str(v).strip() for v in row):
                continue
            records.append({
                h: (_sanitize_cell(row[i]) if i < len(row) else None)
                for i, h in enumerate(unique_headers)
            })
        if not records:
            raise ValueError("Excel sheet has headers but no data rows.")
        return unique_headers, records
    except ImportError:
        return _parse_xlsx_stdlib(raw_bytes)


def analyze_dataset(filename: str, raw_bytes: bytes) -> Dict[str, Any]:
    lower = filename.lower()
    if lower.endswith(".csv"):
        headers, records = parse_csv_bytes(raw_bytes)
    elif lower.endswith(".xlsx"):
        headers, records = parse_xlsx_bytes(raw_bytes)
    else:
        raise ValueError("Unsupported file format. Please upload .csv or .xlsx files.")

    row_count = len(records)
    col_count = len(headers)
    column_profiles: List[Dict[str, Any]] = []
    numeric_cols: Dict[str, List[float]] = {}
    categorical_cols: Dict[str, List[str]] = {}
    date_cols: List[str] = []

    for col in headers:
        raw_vals = [r.get(col) for r in records]
        non_null = [v for v in raw_vals if v is not None and str(v).strip() != ""]
        missing = row_count - len(non_null)
        unique_count = len(set(str(v) for v in non_null))

        parsed_nums = [_parse_number(v) for v in non_null]
        num_vals = [n for n in parsed_nums if n is not None]
        is_numeric = len(non_null) > 0 and (len(num_vals) / len(non_null)) >= 0.8

        if is_numeric and num_vals:
            col_type = "numeric"
            numeric_cols[col] = num_vals
            mean_v = round(statistics.mean(num_vals), 2)
            median_v = round(statistics.median(num_vals), 2)
            min_v = round(min(num_vals), 2)
            max_v = round(max(num_vals), 2)
            sum_v = round(sum(num_vals), 2)
            std_v = round(statistics.stdev(num_vals), 2) if len(num_vals) > 1 else 0.0
            stats = {
                "mean": mean_v,
                "median": median_v,
                "min": min_v,
                "max": max_v,
                "sum": sum_v,
                "std": std_v,
            }
            top_values = []
        else:
            date_hits = sum(1 for v in non_null if _looks_like_date(str(v)))
            col_type = "date" if (non_null and date_hits / len(non_null) >= 0.75) else "categorical"
            if col_type == "date":
                date_cols.append(col)
            else:
                categorical_cols[col] = [str(v) for v in non_null]
            freq = Counter(str(v) for v in non_null).most_common(5)
            top_values = [{"value": k, "count": v} for k, v in freq]
            stats = None

        column_profiles.append({
            "name": col,
            "type": col_type,
            "non_null_count": len(non_null),
            "missing_count": missing,
            "unique_count": unique_count,
            "stats": stats,
            "top_values": top_values,
        })

    # Correlations between numeric columns
    correlations: List[Dict[str, Any]] = []
    num_col_names = list(numeric_cols.keys())
    if len(num_col_names) >= 2:
        for i in range(len(num_col_names)):
            for j in range(i + 1, min(len(num_col_names), i + 4)):
                c1, c2 = num_col_names[i], num_col_names[j]
                pairs = []
                for r in records:
                    v1 = _parse_number(r.get(c1))
                    v2 = _parse_number(r.get(c2))
                    if v1 is not None and v2 is not None:
                        pairs.append((v1, v2))
                if len(pairs) >= 3:
                    xs = [p[0] for p in pairs]
                    ys = [p[1] for p in pairs]
                    mx, my = statistics.mean(xs), statistics.mean(ys)
                    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
                    den = math.sqrt(sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys))
                    if den > 0:
                        corr = round(num / den, 3)
                        correlations.append({"col_a": c1, "col_b": c2, "pearson_r": corr})

    # Build deterministic charts
    charts: List[Dict[str, Any]] = []
    # Chart 1: Categorical breakdown (first categorical col with 2..12 unique values)
    cat_candidate = next(
        (c for c in column_profiles if c["type"] == "categorical" and 2 <= c["unique_count"] <= 15),
        None,
    )
    if cat_candidate and num_col_names:
        cat_col = cat_candidate["name"]
        metric_col = num_col_names[0]
        grouped: Dict[str, List[float]] = {}
        for r in records:
            key = str(r.get(cat_col) or "Unknown")
            val = _parse_number(r.get(metric_col))
            if val is not None:
                grouped.setdefault(key, []).append(val)
        chart_data = [
            {
                "label": k,
                "total": round(sum(vals), 2),
                "average": round(statistics.mean(vals), 2),
                "count": len(vals),
            }
            for k, vals in sorted(grouped.items(), key=lambda kv: sum(kv[1]), reverse=True)[:10]
        ]
        charts.append({
            "id": "group_bar",
            "title": f"{metric_col} by {cat_col}",
            "type": "bar",
            "x_key": "label",
            "y_key": "total",
            "data": chart_data,
        })
    elif cat_candidate:
        charts.append({
            "id": "freq_bar",
            "title": f"Distribution of {cat_candidate['name']}",
            "type": "bar",
            "x_key": "value",
            "y_key": "count",
            "data": cat_candidate["top_values"],
        })

    # Chart 2: Trend / sequence chart using date or row order for numeric columns
    if num_col_names:
        primary_num = num_col_names[0]
        label_col = date_cols[0] if date_cols else (headers[0] if headers else None)
        series = []
        for idx, r in enumerate(records[:40]):
            v = _parse_number(r.get(primary_num))
            if v is None:
                continue
            lbl = str(r.get(label_col) or f"Row {idx + 1}") if label_col else f"Row {idx + 1}"
            series.append({"label": lbl[:18], "value": round(v, 2)})
        if series:
            charts.append({
                "id": "trend_line",
                "title": f"{primary_num} Trend Across Records",
                "type": "line",
                "x_key": "label",
                "y_key": "value",
                "data": series,
            })

    # Deterministic insights
    insights: List[str] = [
        f"Dataset contains {row_count:,} records across {col_count} columns ({len(num_col_names)} numeric, {len(categorical_cols)} categorical, {len(date_cols)} date)."
    ]
    total_missing = sum(c["missing_count"] for c in column_profiles)
    if total_missing > 0:
        insights.append(f"Data quality check: {total_missing:,} missing/blank cell values detected across columns.")
    else:
        insights.append("Data quality check: 100% completeness — zero missing cell values.")

    for c in column_profiles:
        if c["type"] == "numeric" and c["stats"]:
            st = c["stats"]
            insights.append(
                f"{c['name']}: mean {st['mean']}, median {st['median']}, range [{st['min']} .. {st['max']}], total {st['sum']}."
            )
            break

    for corr in correlations[:2]:
        strength = "strong" if abs(corr["pearson_r"]) >= 0.7 else ("moderate" if abs(corr["pearson_r"]) >= 0.4 else "weak")
        direction = "positive" if corr["pearson_r"] >= 0 else "negative"
        insights.append(
            f"Correlation ({corr['col_a']} vs {corr['col_b']}): {strength} {direction} relationship (r = {corr['pearson_r']})."
        )

    return {
        "filename": filename,
        "row_count": row_count,
        "column_count": col_count,
        "columns": headers,
        "column_profiles": column_profiles,
        "correlations": correlations,
        "charts": charts,
        "insights": insights,
        "preview_rows": records[:50],
    }


def answer_dataset_question(question: str, analysis: Dict[str, Any]) -> Dict[str, Any]:
    """
    Answer natural language questions strictly grounded in deterministic Python statistics
    from analyze_dataset(). Never fabricates numbers.
    """
    clean_q = question.strip()
    if not clean_q:
        return {"answer": "Please enter a question about the uploaded dataset.", "grounded_in": "computed_stats"}

    facts_summary = {
        "filename": analysis.get("filename"),
        "row_count": analysis.get("row_count"),
        "column_count": analysis.get("column_count"),
        "column_profiles": analysis.get("column_profiles"),
        "correlations": analysis.get("correlations"),
        "insights": analysis.get("insights"),
        "sample_rows": (analysis.get("preview_rows") or [])[:8],
    }

    active_key = os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if active_key:
        prompt = (
            "You are SmartCorp Data Analyst AI. Answer the user's question strictly using ONLY the pre-computed Python statistics and sample rows below.\n"
            "Rules:\n"
            "1. NEVER invent, guess, or extrapolate numbers not directly derivable from the JSON facts below.\n"
            "2. Cite exact column names and computed values.\n"
            "3. If the computed summary does not contain enough detail to answer a specific slice, say so transparently.\n\n"
            f"Computed Dataset Profile:\n{facts_summary}\n\n"
            f"User Question: {clean_q}\n\nAnswer:"
        )
        try:
            try:
                genai.configure(api_key=active_key, transport="rest")
            except Exception:
                genai.configure(api_key=active_key)
            for m_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
                try:
                    model = genai.GenerativeModel(m_name)
                    resp = model.generate_content(
                        prompt,
                        generation_config=genai.types.GenerationConfig(temperature=0.1, max_output_tokens=700),
                        request_options={"timeout": 8},
                    )
                    if resp and resp.text:
                        return {"answer": resp.text.strip(), "grounded_in": "computed_stats+gemini"}
                except Exception:
                    continue
        except Exception:
            pass

    # Deterministic fallback response using exact computed stats
    lines = [
        f"Deterministic analysis for **{analysis.get('filename')}** ({analysis.get('row_count')} rows, {analysis.get('column_count')} columns):"
    ]
    q_low = clean_q.lower()
    matched_cols = [p for p in analysis.get("column_profiles", []) if p["name"].lower() in q_low]
    target_profiles = matched_cols or analysis.get("column_profiles", [])[:4]

    for p in target_profiles:
        if p["type"] == "numeric" and p["stats"]:
            s = p["stats"]
            lines.append(
                f"- **{p['name']}** (numeric): mean={s['mean']}, median={s['median']}, min={s['min']}, max={s['max']}, sum={s['sum']}, missing={p['missing_count']}."
            )
        else:
            tops = ", ".join(f"{tv['value']} ({tv['count']})" for tv in p.get("top_values", [])[:3])
            lines.append(
                f"- **{p['name']}** ({p['type']}): {p['unique_count']} unique values, {p['missing_count']} missing"
                + (f"; top values: {tops}." if tops else ".")
            )

    if analysis.get("correlations"):
        c0 = analysis["correlations"][0]
        lines.append(f"- Top correlation: {c0['col_a']} vs {c0['col_b']} (r = {c0['pearson_r']}).")

    return {"answer": "\n".join(lines), "grounded_in": "computed_stats_deterministic"}
