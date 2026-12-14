"""
Meridian BranchIQ — FastAPI Prediction Microservice for Saved Scikit-learn Models

Loads trained `.joblib` model artifacts exported by:
- ml/training/train_footfall_model.py
- ml/training/train_waiting_time_model.py

Run locally or in deployment:
  uvicorn ml.serving.inference_api:app --host 0.0.0.0 --port 8001

Then set ML_SERVICE_URL=http://127.0.0.1:8001 in the Express backend environment
to route live predictions directly to this Python Scikit-learn inference service.
"""

from __future__ import annotations

import os
from datetime import datetime
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

SAVED_MODELS_DIR = Path(os.environ.get("SAVED_MODELS_DIR", "ml/saved_models"))

app = FastAPI(
    title="Meridian BranchIQ ML Inference API",
    version="1.0.0",
    description="Dedicated Scikit-learn inference server for Customer Footfall and Waiting-Time prediction.",
)

MODEL_REGISTRY: dict[str, dict[str, Any] | None] = {
    "footfall": None,
    "waiting_time": None,
}

SERVICE_DEFAULT_DURATIONS = {
    "Cash deposit": 5.5,
    "Cash withdrawal": 5.0,
    "Account opening": 22.0,
    "Loan enquiry": 16.5,
    "Loan processing": 30.0,
    "KYC updates": 13.5,
    "Fund transfers": 7.5,
    "Customer support": 11.0,
    "Cheque-related services": 14.0,
}


def load_saved_bundles() -> None:
    ff_path = SAVED_MODELS_DIR / "footfall_model.joblib"
    wt_path = SAVED_MODELS_DIR / "waiting_time_model.joblib"
    MODEL_REGISTRY["footfall"] = joblib.load(ff_path) if ff_path.exists() else None
    MODEL_REGISTRY["waiting_time"] = joblib.load(wt_path) if wt_path.exists() else None


@app.on_event("startup")
def startup_load_models() -> None:
    load_saved_bundles()


class FootfallPredictRequest(BaseModel):
    branch_id: str
    target_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    is_holiday: bool = False
    scheduled_appointments_by_hour: dict[int, int] = Field(default_factory=dict)


class WaitingTimePredictRequest(BaseModel):
    branch_id: str
    service_category: str
    current_queue_length: float = Field(..., ge=0, le=100)
    available_employees: float = Field(..., ge=1, le=50)
    active_counters: float = Field(..., ge=1, le=30)
    expected_arrival_rate: float = Field(..., ge=0, le=100)
    hour: int = Field(12, ge=8, le=19)
    avg_service_duration: float | None = Field(default=None, ge=1.0, le=90.0)


def classify_hourly_traffic(val: float) -> str:
    if val >= 11:
        return "Critical"
    if val >= 8:
        return "High"
    if val >= 5:
        return "Medium"
    return "Low"


def classify_daily_traffic(val: float) -> str:
    if val >= 72:
        return "Critical"
    if val >= 54:
        return "High"
    if val >= 34:
        return "Medium"
    return "Low"


def classify_wait_category(val: float) -> str:
    if val >= 32:
        return "Critical"
    if val >= 20:
        return "Long"
    if val >= 10:
        return "Moderate"
    return "Short"


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "footfall_model_loaded": MODEL_REGISTRY["footfall"] is not None,
        "waiting_time_model_loaded": MODEL_REGISTRY["waiting_time"] is not None,
    }


@app.get("/models/metadata")
def models_metadata() -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key in ("footfall", "waiting_time"):
        bundle = MODEL_REGISTRY[key]
        if bundle is None:
            out[key] = {"loaded": False}
        else:
            out[key] = {
                "loaded": True,
                "active_model_name": bundle["active_model_name"],
                "trained_at": bundle["trained_at"],
                "dataset_seed": bundle["dataset_seed"],
                "split_strategy": bundle["split_strategy"],
                "feature_names": bundle["feature_names"],
                "feature_importances": bundle.get("feature_importances", []),
                "metrics_by_model": bundle["metrics_by_model"],
            }
    return out


@app.post("/predict/footfall")
def predict_footfall(req: FootfallPredictRequest) -> dict[str, Any]:
    bundle = MODEL_REGISTRY["footfall"]
    if bundle is None:
        raise HTTPException(
            status_code=503,
            detail="footfall_model.joblib not loaded. Run ml/training/train_footfall_model.py first.",
        )

    dt = datetime.strptime(req.target_date, "%Y-%m-%d")
    day_of_week = (dt.weekday() + 1) % 7
    is_weekend = 1 if day_of_week in (0, 6) else 0
    is_month_end = 1 if (dt.day >= 27 or dt.day <= 2) else 0
    is_holiday = 1 if req.is_holiday else 0
    hours = [9, 10, 11, 12, 13] if is_weekend else [9, 10, 11, 12, 13, 14, 15, 16]

    branch_idx = bundle["branch_codes"].get(req.branch_id, 0)
    recent_avg = float(bundle["branch_recent_avg"].get(req.branch_id, 6.0))
    complex_ratio = float(bundle["branch_complex_ratio"].get(req.branch_id, 0.35))
    residual_std = float(bundle.get("residual_std", 1.5))
    model = bundle["model"]

    rolling_prev = recent_avg
    hourly_forecast = []
    for hour in hours:
        bh_avg = float(bundle["branch_hour_avg"].get(f"{req.branch_id}|{hour}", recent_avg))
        appt_count = float(req.scheduled_appointments_by_hour.get(hour, 0))
        x = np.array(
            [[
                branch_idx,
                day_of_week,
                dt.month,
                dt.day,
                is_month_end,
                hour,
                is_weekend,
                is_holiday,
                bh_avg,
                rolling_prev,
                recent_avg,
                appt_count,
                complex_ratio,
            ]],
            dtype=float,
        )
        raw_pred = max(0.0, float(model.predict(x)[0]))
        expected = round(raw_pred, 1)
        margin = max(0.5, round(1.64 * residual_std, 1))
        hourly_forecast.append(
            {
                "hour": hour,
                "hourLabel": f"{hour:02d}:00",
                "expectedCustomers": expected,
                "lowerBound": max(0.0, round(expected - margin, 1)),
                "upperBound": round(expected + margin, 1),
                "trafficCategory": classify_hourly_traffic(expected),
                "scheduledAppointments": int(appt_count),
                "isPeakHour": False,
            }
        )
        rolling_prev = expected

    max_val = max((h["expectedCustomers"] for h in hourly_forecast), default=0.0)
    peak_hours = []
    for h in hourly_forecast:
        if h["expectedCustomers"] >= max_val * 0.86 and h["expectedCustomers"] >= 5.5:
            h["isPeakHour"] = True
            peak_hours.append(h["hourLabel"])

    total_expected = int(round(sum(h["expectedCustomers"] for h in hourly_forecast)))
    return {
        "branchId": req.branch_id,
        "targetDate": req.target_date,
        "modelName": bundle["active_model_name"],
        "modelProvenance": {
            "source": "external_fastapi_service",
            "trainingRuntime": "Python FastAPI + Scikit-learn (.joblib)",
            "artifactPath": "ml/saved_models/footfall_model.joblib",
            "trainedAt": bundle["trained_at"],
            "isSyntheticTrainingData": bool(bundle.get("is_synthetic_training_data", True)),
            "pureModelInference": True,
        },
        "totalExpectedCustomers": total_expected,
        "dailyTrafficCategory": classify_daily_traffic(total_expected),
        "peakHours": peak_hours,
        "hourlyForecast": hourly_forecast,
        "confidenceNote": f"90% prediction interval derived strictly from held-out time-split residual σ = {residual_std:.2f} customers/hr.",
    }


@app.post("/predict/waiting-time")
def predict_waiting_time(req: WaitingTimePredictRequest) -> dict[str, Any]:
    bundle = MODEL_REGISTRY["waiting_time"]
    if bundle is None:
        raise HTTPException(
            status_code=503,
            detail="waiting_time_model.joblib not loaded. Run ml/training/train_waiting_time_model.py first.",
        )

    branch_idx = bundle["branch_codes"].get(req.branch_id, 0)
    svc_idx = bundle["service_codes"].get(req.service_category, 0)
    duration = req.avg_service_duration or SERVICE_DEFAULT_DURATIONS.get(req.service_category, 10.0)
    hist_wait = float(bundle["branch_service_hist_wait"].get(f"{req.branch_id}|{req.service_category}", 12.5))
    effective_counters = max(1.0, min(req.available_employees, req.active_counters))
    queue_per_counter = round(req.current_queue_length / effective_counters, 3)
    residual_std = float(bundle.get("residual_std", 3.5))

    x = np.array(
        [[
            req.current_queue_length,
            req.available_employees,
            svc_idx,
            duration,
            req.expected_arrival_rate,
            req.active_counters,
            req.hour,
            branch_idx,
            hist_wait,
            queue_per_counter,
        ]],
        dtype=float,
    )
    raw_pred = float(bundle["model"].predict(x)[0])
    predicted_wait = round(float(np.clip(raw_pred, 1.0, 90.0)), 1)
    margin = max(1.0, round(1.4 * residual_std, 1))

    return {
        "predictedWaitMinutes": predicted_wait,
        "lowerBound": max(1.0, round(predicted_wait - margin, 1)),
        "upperBound": round(predicted_wait + margin, 1),
        "waitCategory": classify_wait_category(predicted_wait),
        "historicalAvgWait": round(hist_wait, 1),
        "queuePerCounter": queue_per_counter,
        "modelName": bundle["active_model_name"],
        "modelProvenance": {
            "source": "external_fastapi_service",
            "trainingRuntime": "Python FastAPI + Scikit-learn (.joblib)",
            "artifactPath": "ml/saved_models/waiting_time_model.joblib",
            "trainedAt": bundle["trained_at"],
            "isSyntheticTrainingData": bool(bundle.get("is_synthetic_training_data", True)),
            "pureModelInference": True,
        },
    }
