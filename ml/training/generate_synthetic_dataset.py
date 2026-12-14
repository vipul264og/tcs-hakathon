"""
Meridian BranchIQ — Standalone Synthetic Banking Dataset Generator (Pandas & NumPy)

Generates reproducible synthetic multi-branch banking operations data when running
outside the Node.js SQLite environment (e.g., in Google Colab or local Python):
- branches.csv
- customer_visits.csv
- appointments.csv

Clearly labeled as synthetic demonstration data for model development and validation.
"""

from __future__ import annotations

import argparse
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

BRANCH_SPECS = [
    ("BR-001", "Central Financial Plaza", "Metro Core", 11, 1.55, "Loan processing", 1.35),
    ("BR-002", "Midtown Commerce Center", "Metro Core", 10, 1.42, "Account opening", 1.25),
    ("BR-003", "Harborview Exchange", "Metro Core", 10, 0.85, None, 1.00),
    ("BR-004", "Westgate Retail Hub", "West District", 8, 1.28, "KYC updates", 1.22),
    ("BR-005", "Tech Park Innovation Branch", "North Innovation Zone", 8, 0.72, None, 1.00),
    ("BR-006", "Eastside Community Branch", "East District", 9, 1.15, "Cheque-related services", 1.05),
    ("BR-007", "Northpoint Corporate Center", "North Innovation Zone", 11, 0.94, None, 1.00),
    ("BR-008", "Southbank Meridian", "South District", 8, 1.32, "Account opening", 1.18),
    ("BR-009", "Airport Concourse Branch", "East District", 7, 0.78, None, 1.00),
    ("BR-010", "Riverfront Heritage", "South District", 10, 0.88, None, 1.00),
    ("BR-011", "Oakridge Suburban", "West District", 9, 0.68, None, 1.00),
    ("BR-012", "University District Branch", "North Innovation Zone", 8, 1.08, "Loan enquiry", 1.05),
]

SERVICE_PROFILES = {
    "Cash deposit": (5.5, 1.8, 0.22, 0.80),
    "Cash withdrawal": (5.0, 1.6, 0.20, 0.80),
    "Account opening": (22.0, 5.0, 0.10, 1.65),
    "Loan enquiry": (16.5, 4.0, 0.08, 1.35),
    "Loan processing": (30.0, 6.5, 0.06, 2.10),
    "KYC updates": (13.5, 3.5, 0.12, 1.30),
    "Fund transfers": (7.5, 2.2, 0.10, 0.95),
    "Customer support": (11.0, 3.2, 0.07, 1.15),
    "Cheque-related services": (14.0, 3.8, 0.05, 1.40),
}

HOUR_MULTIPLIERS = {
    9: 0.78,
    10: 1.08,
    11: 1.34,
    12: 1.42,
    13: 1.24,
    14: 1.02,
    15: 1.14,
    16: 0.86,
}

DOW_MULTIPLIERS = {
    0: 0.35,  # Sunday (closed/minimal)
    1: 1.24,  # Monday
    2: 0.96,  # Tuesday
    3: 1.02,  # Wednesday
    4: 1.05,  # Thursday
    5: 1.28,  # Friday
    6: 0.74,  # Saturday
}


def generate_synthetic_dataframes(
    seed: int = 20261214,
    days_back: int = 60,
    end_date: date | None = None,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Generate reproducible synthetic banking operations DataFrames using NumPy and Pandas."""
    rng = np.random.default_rng(seed)
    ref_date = end_date or date.today()

    branches_df = pd.DataFrame(
        [
            {
                "branch_id": b[0],
                "branch_name": b[1],
                "city": b[2],
                "total_staff": b[3],
                "traffic_factor": b[4],
                "bottleneck_service": b[5] or "",
                "understaffed_bias": b[6],
            }
            for b in BRANCH_SPECS
        ]
    )

    services = list(SERVICE_PROFILES.keys())
    weights = np.array([SERVICE_PROFILES[s][2] for s in services], dtype=float)
    weights /= weights.sum()

    visit_records: list[dict] = []
    appt_records: list[dict] = []
    visit_seq = 1
    appt_seq = 1

    for offset in range(days_back, 0, -1):
        cur_date = ref_date - timedelta(days=offset)
        # Python weekday: Mon=0..Sun=6 -> convert to JS/SQLite convention Sun=0..Sat=6
        dow = (cur_date.weekday() + 1) % 7
        if dow == 0:
            continue  # Branches closed on Sundays

        is_weekend = 1 if dow == 6 else 0
        is_holiday = 1 if (cur_date.day == 15 and cur_date.month % 2 == 1) else 0
        is_month_end = 1 if (cur_date.day >= 27 or cur_date.day <= 2) else 0
        hours = [9, 10, 11, 12, 13] if is_weekend else [9, 10, 11, 12, 13, 14, 15, 16]
        iso_date = cur_date.isoformat()

        for branch_id, _, _, total_staff, traffic_factor, bottleneck_svc, staff_bias in BRANCH_SPECS:
            for hour in hours:
                lam = (
                    5.2
                    * traffic_factor
                    * HOUR_MULTIPLIERS[hour]
                    * DOW_MULTIPLIERS[dow]
                    * (1.18 if is_month_end else 1.0)
                    * (0.72 if is_holiday else 1.0)
                )
                arrivals = int(max(1, rng.poisson(lam=max(0.8, lam))))

                # Generate scheduled appointments (~22% of arrivals)
                n_appts = int(rng.binomial(n=arrivals, p=0.22))
                for _ in range(n_appts):
                    svc = str(rng.choice(services, p=weights))
                    appt_records.append(
                        {
                            "appointment_id": f"APT-{appt_seq:06d}",
                            "branch_id": branch_id,
                            "appointment_date": iso_date,
                            "appointment_time": f"{hour:02d}:{int(rng.integers(0, 4)) * 15:02d}",
                            "service_category": svc,
                            "appointment_status": "Completed",
                        }
                    )
                    appt_seq += 1

                # Staff shift availability drops modestly during lunch hours (12:00-13:00)
                shift_ratio = 0.54 if hour in (12, 13) else 0.66
                available_staff = max(2, int(round(total_staff * shift_ratio)))
                active_counters = max(2, min(available_staff, int(round(total_staff * 0.58))))
                queue_len = max(1, int(round(arrivals * 0.72 + rng.normal(0.0, 0.8))))

                sampled_svcs = rng.choice(services, size=arrivals, p=weights)
                for svc_raw in sampled_svcs:
                    svc = str(svc_raw)
                    avg_dur, std_dur, _, complexity = SERVICE_PROFILES[svc]
                    service_duration = float(
                        np.clip(rng.normal(avg_dur, std_dur), 2.5, 55.0)
                    )
                    bottleneck_boost = 1.42 if svc == bottleneck_svc else 1.0
                    queue_pressure = (queue_len / max(1, active_counters)) * (avg_dur * 0.42)
                    base_wait = (
                        (2.8 + queue_pressure * 1.15 + (arrivals / max(1, available_staff)) * 2.4)
                        * complexity
                        * staff_bias
                        * bottleneck_boost
                    )
                    waiting_time = float(
                        np.clip(base_wait + rng.normal(0.0, 2.2), 1.5, 78.0)
                    )

                    visit_records.append(
                        {
                            "visit_id": f"VIS-{visit_seq:06d}",
                            "branch_id": branch_id,
                            "visit_date": iso_date,
                            "arrival_hour": hour,
                            "day_of_week": dow,
                            "is_weekend": is_weekend,
                            "is_holiday": is_holiday,
                            "service_category": svc,
                            "waiting_time": round(waiting_time, 1),
                            "service_duration": round(service_duration, 1),
                            "queue_length_snapshot": queue_len,
                            "available_staff_snapshot": available_staff,
                            "active_counters_snapshot": active_counters,
                        }
                    )
                    visit_seq += 1

    visits_df = pd.DataFrame(visit_records)
    appts_df = pd.DataFrame(appt_records)
    return branches_df, visits_df, appts_df


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic Meridian BranchIQ CSV datasets.")
    parser.add_argument("--seed", type=int, default=20261214)
    parser.add_argument("--days-back", type=int, default=60)
    parser.add_argument("--out-dir", type=str, default="ml/datasets")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    branches_df, visits_df, appts_df = generate_synthetic_dataframes(
        seed=args.seed, days_back=args.days_back
    )

    branches_df.to_csv(out_dir / "branches.csv", index=False)
    visits_df.to_csv(out_dir / "customer_visits.csv", index=False)
    appts_df.to_csv(out_dir / "appointments.csv", index=False)
    print(
        f"Generated synthetic CSV datasets in {out_dir} (seed={args.seed}): "
        f"{len(branches_df)} branches, {len(visits_df)} visits, {len(appts_df)} appointments."
    )


if __name__ == "__main__":
    main()
