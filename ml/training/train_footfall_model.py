"""
Meridian BranchIQ — Customer Footfall Forecasting Pipeline (Pandas, NumPy, Scikit-learn)

Trains and compares:
- Baseline: Ridge Linear Regression (StandardScaler + Ridge)
- Advanced: RandomForestRegressor, GradientBoostingRegressor, optional XGBRegressor

Enforces strict chronological 80/20 train/test split and leakage-free causal features.
Evaluates with MAE, RMSE, R², MAPE, and permutation feature importance.
Saves both `.joblib` (for FastAPI serving) and `.artifact.json` (for direct app import).
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.inspection import permutation_importance
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from artifact_exporter import export_sklearn_regressor
from generate_synthetic_dataset import generate_synthetic_dataframes

try:
    from xgboost import XGBRegressor

    HAS_XGBOOST = True
except ImportError:
    HAS_XGBOOST = False

FOOTFALL_FEATURES = [
    "branch_idx",
    "day_of_week",
    "month",
    "day_of_month",
    "is_month_end",
    "arrival_hour",
    "is_weekend",
    "is_holiday",
    "hist_bh_avg",
    "prev_footfall",
    "rolling_8h_trend",
    "appointment_count",
    "complex_ratio",
]

COMPLEX_SERVICES = {"Loan processing", "Account opening", "Loan enquiry", "KYC updates"}


def compute_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    y_hat = np.maximum(0.0, y_pred)
    residuals = y_true - y_hat
    non_zero = np.abs(y_true) > 1e-6
    mape = float(np.mean(np.abs(residuals[non_zero] / y_true[non_zero])) * 100.0) if np.any(non_zero) else 0.0
    residual_std = float(np.sqrt(np.sum(residuals ** 2) / max(1, len(y_true) - 1)))
    return {
        "mae": round(float(mean_absolute_error(y_true, y_hat)), 3),
        "rmse": round(float(np.sqrt(mean_squared_error(y_true, y_hat))), 3),
        "r2": round(float(r2_score(y_true, y_hat)), 4),
        "mape": round(mape, 2),
        "residualStd": round(residual_std, 3),
    }


def load_footfall_source_data(
    db_path: Path | None = None,
    seed: int = 20261214,
    days_back: int = 60,
) -> tuple[pd.DataFrame, pd.DataFrame, str]:
    """Load visits & appointments from SQLite if available, otherwise generate synthetic DataFrames."""
    if db_path is not None and db_path.exists():
        conn = sqlite3.connect(str(db_path))
        try:
            visits = pd.read_sql_query(
                """
                SELECT branch_id, visit_date, arrival_hour, day_of_week, is_weekend, is_holiday, service_category
                FROM customer_visits
                ORDER BY visit_date ASC, arrival_hour ASC
                """,
                conn,
            )
            appts = pd.read_sql_query(
                """
                SELECT branch_id, appointment_date, appointment_time, appointment_status
                FROM appointments
                WHERE appointment_status != 'Cancelled'
                """,
                conn,
            )
            seed_row = conn.execute(
                "SELECT value FROM app_meta WHERE key = 'dataset_seed'"
            ).fetchone()
            active_seed = str(seed_row[0]) if seed_row else str(seed)
            return visits, appts, active_seed
        finally:
            conn.close()

    _, visits, appts = generate_synthetic_dataframes(seed=seed, days_back=days_back)
    return visits, appts, str(seed)


def run_footfall_training(
    db_path: Path | None = None,
    saved_models_dir: Path = Path("ml/saved_models"),
    eval_dir: Path = Path("ml/evaluation"),
    seed: int = 20261214,
    days_back: int = 60,
) -> dict[str, Any]:
    saved_models_dir.mkdir(parents=True, exist_ok=True)
    eval_dir.mkdir(parents=True, exist_ok=True)

    visits, appts, active_seed = load_footfall_source_data(db_path=db_path, seed=seed, days_back=days_back)

    visits["is_complex"] = visits["service_category"].isin(COMPLEX_SERVICES).astype(float)
    appts_hourly = pd.DataFrame(columns=["branch_id", "visit_date", "arrival_hour", "appointment_count"])
    if not appts.empty:
        appts = appts.copy()
        appts["arrival_hour"] = appts["appointment_time"].astype(str).str.slice(0, 2).astype(int)
        appts_hourly = (
            appts.groupby(["branch_id", "appointment_date", "arrival_hour"], as_index=False)
            .size()
            .rename(columns={"appointment_date": "visit_date", "size": "appointment_count"})
        )

    hourly = (
        visits.groupby(
            ["branch_id", "visit_date", "arrival_hour", "day_of_week", "is_weekend", "is_holiday"],
            as_index=False,
        )
        .agg(footfall=("service_category", "count"), complex_ratio=("is_complex", "mean"))
        .merge(appts_hourly, on=["branch_id", "visit_date", "arrival_hour"], how="left")
    )
    hourly["appointment_count"] = hourly["appointment_count"].fillna(0.0)
    hourly["dt"] = pd.to_datetime(hourly["visit_date"])
    hourly["month"] = hourly["dt"].dt.month
    hourly["day_of_month"] = hourly["dt"].dt.day
    hourly["is_month_end"] = ((hourly["day_of_month"] >= 27) | (hourly["day_of_month"] <= 2)).astype(int)
    hourly = hourly.sort_values(["branch_id", "visit_date", "arrival_hour"]).reset_index(drop=True)

    # Strict causal lag features computed sequentially per branch
    hourly["prev_footfall"] = hourly.groupby("branch_id")["footfall"].shift(1)
    hourly["rolling_8h_trend"] = (
        hourly.groupby("branch_id")["footfall"]
        .transform(lambda s: s.shift(1).rolling(8, min_periods=1).mean())
    )

    unique_dates = sorted(hourly["visit_date"].unique())
    split_date = unique_dates[max(1, int(len(unique_dates) * 0.8))]

    train_df = hourly[hourly["visit_date"] < split_date].copy()
    test_df = hourly[hourly["visit_date"] >= split_date].copy()

    # Leakage-free branch-hour averages fitted strictly on train_df
    bh_avg_df = (
        train_df.groupby(["branch_id", "arrival_hour"])["footfall"]
        .mean()
        .rename("hist_bh_avg")
        .reset_index()
    )
    fallback_mean = float(train_df["footfall"].mean())

    for frame in (train_df, test_df):
        frame_merged = frame.merge(bh_avg_df, on=["branch_id", "arrival_hour"], how="left")
        frame["hist_bh_avg"] = frame_merged["hist_bh_avg"].fillna(fallback_mean).values
        frame["prev_footfall"] = frame["prev_footfall"].fillna(frame["hist_bh_avg"])
        frame["rolling_8h_trend"] = frame["rolling_8h_trend"].fillna(frame["hist_bh_avg"])

    branch_codes = {b: idx for idx, b in enumerate(sorted(hourly["branch_id"].unique()))}
    train_df["branch_idx"] = train_df["branch_id"].map(branch_codes)
    test_df["branch_idx"] = test_df["branch_id"].map(branch_codes)

    X_train = train_df[FOOTFALL_FEATURES].to_numpy(dtype=float)
    y_train = train_df["footfall"].to_numpy(dtype=float)
    X_test = test_df[FOOTFALL_FEATURES].to_numpy(dtype=float)
    y_test = test_df["footfall"].to_numpy(dtype=float)

    candidates: list[tuple[str, bool, Any]] = [
        (
            "Ridge Linear Regression (Baseline)",
            True,
            Pipeline([("scaler", StandardScaler()), ("model", Ridge(alpha=1.5))]),
        ),
        (
            "Random Forest Regressor",
            False,
            RandomForestRegressor(n_estimators=120, max_depth=9, min_samples_leaf=4, random_state=42, n_jobs=-1),
        ),
        (
            "Gradient Boosting Regressor",
            False,
            GradientBoostingRegressor(n_estimators=120, learning_rate=0.07, max_depth=4, min_samples_leaf=5, random_state=42),
        ),
    ]
    if HAS_XGBOOST:
        candidates.append(
            (
                "XGBoost Regressor",
                False,
                XGBRegressor(n_estimators=120, learning_rate=0.07, max_depth=4, random_state=42),
            )
        )

    evaluated: list[dict[str, Any]] = []
    fitted_models: dict[str, Any] = {}
    best_name = ""
    best_r2 = -1e9
    best_rmse = 1e9

    for model_name, is_baseline, estimator in candidates:
        estimator.fit(X_train, y_train)
        preds = estimator.predict(X_test)
        metrics = compute_metrics(y_test, preds)
        fitted_models[model_name] = estimator
        evaluated.append(
            {
                "modelName": model_name,
                "isBaseline": is_baseline,
                "isActive": False,
                "metrics": metrics,
            }
        )
        if metrics["r2"] > best_r2 or (metrics["r2"] == best_r2 and metrics["rmse"] < best_rmse):
            best_r2 = metrics["r2"]
            best_rmse = metrics["rmse"]
            best_name = model_name

    for entry in evaluated:
        entry["isActive"] = entry["modelName"] == best_name

    best_model = fitted_models[best_name]
    best_metrics = next(e["metrics"] for e in evaluated if e["isActive"])

    # Held-out permutation feature importance
    perm = permutation_importance(best_model, X_test, y_test, n_repeats=5, random_state=42, scoring="neg_root_mean_squared_error")
    raw_imp = np.maximum(0.0, perm.importances_mean)
    imp_sum = float(raw_imp.sum())
    feature_importances = sorted(
        [
            {
                "feature": feat,
                "importance": round((float(val) / imp_sum) * 100.0, 1) if imp_sum > 1e-9 else 0.0,
            }
            for feat, val in zip(FOOTFALL_FEATURES, raw_imp)
        ],
        key=lambda x: x["importance"],
        reverse=True,
    )

    branch_hour_avg_map = {
        f"{row.branch_id}|{int(row.arrival_hour)}": round(float(row.hist_bh_avg), 4)
        for row in bh_avg_df.itertuples(index=False)
    }
    branch_recent_avg_map = {
        str(k): round(float(v), 4)
        for k, v in hourly.groupby("branch_id")["footfall"].apply(lambda s: s.tail(24).mean()).items()
    }
    branch_complex_map = {
        str(k): round(float(v), 4)
        for k, v in train_df.groupby("branch_id")["complex_ratio"].mean().items()
    }

    trained_at = datetime.now(timezone.utc).isoformat()
    split_strategy = f"Time-based 80/20 split (cutoff {split_date})"

    joblib_bundle = {
        "task_name": "footfall",
        "active_model_name": best_name,
        "trained_at": trained_at,
        "dataset_seed": active_seed,
        "is_synthetic_training_data": True,
        "split_strategy": split_strategy,
        "feature_names": FOOTFALL_FEATURES,
        "feature_importances": feature_importances,
        "residual_std": best_metrics["residualStd"],
        "metrics_by_model": evaluated,
        "branch_codes": branch_codes,
        "branch_hour_avg": branch_hour_avg_map,
        "branch_recent_avg": branch_recent_avg_map,
        "branch_complex_ratio": branch_complex_map,
        "model": best_model,
    }
    joblib_path = saved_models_dir / "footfall_model.joblib"
    joblib.dump(joblib_bundle, joblib_path)

    # Export portable JSON artifact for direct import into Express API
    portable_model = best_model
    portable_name = best_name
    if best_name == "XGBoost Regressor":
        # Fall back to best Scikit-learn model for JSON tree export while keeping XGBoost in .joblib
        sk_candidates = [e for e in evaluated if e["modelName"] != "XGBoost Regressor"]
        sk_best = max(sk_candidates, key=lambda e: e["metrics"]["r2"])
        portable_name = sk_best["modelName"]
        portable_model = fitted_models[portable_name]

    portable_artifact = {
        "schemaVersion": "meridian-ml-artifact-v1",
        "taskName": "footfall",
        "modelSource": "python_sklearn_artifact",
        "trainingRuntime": f"Python scikit-learn {sklearn.__version__} (Pandas {pd.__version__}, NumPy {np.__version__})",
        "activeModelName": portable_name,
        "trainedAt": trained_at,
        "datasetSeed": active_seed,
        "isSyntheticTrainingData": True,
        "splitStrategy": split_strategy,
        "trainSize": int(len(X_train)),
        "testSize": int(len(X_test)),
        "residualStd": best_metrics["residualStd"],
        "featureNames": FOOTFALL_FEATURES,
        "featureImportances": feature_importances,
        "metricsByModel": evaluated,
        "serializedModel": export_sklearn_regressor(portable_model),
        "metadata": {
            "branchIndexMap": branch_codes,
            "branchHourAvg": branch_hour_avg_map,
            "branchRecentAvg": branch_recent_avg_map,
            "branchComplexRatio": branch_complex_map,
        },
    }
    artifact_path = saved_models_dir / "footfall_model.artifact.json"
    artifact_path.write_text(json.dumps(portable_artifact, indent=2), encoding="utf-8")

    evaluation_report = {
        "task": "footfall",
        "trained_at": trained_at,
        "dataset_seed": active_seed,
        "is_synthetic_training_data": True,
        "split_strategy": split_strategy,
        "train_size": int(len(X_train)),
        "test_size": int(len(X_test)),
        "best_model": best_name,
        "joblib_path": str(joblib_path),
        "portable_artifact_path": str(artifact_path),
        "feature_importances": feature_importances,
        "models": evaluated,
    }
    (eval_dir / "footfall_evaluation.json").write_text(
        json.dumps(evaluation_report, indent=2), encoding="utf-8"
    )
    return evaluation_report


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Customer Footfall ML models.")
    parser.add_argument("--db-path", type=str, default=os.environ.get("DATABASE_PATH", "data/branch_optimizer.db"))
    parser.add_argument("--seed", type=int, default=20261214)
    parser.add_argument("--days-back", type=int, default=60)
    args = parser.parse_args()

    db_candidate = Path(args.db_path) if args.db_path else None
    report = run_footfall_training(db_path=db_candidate, seed=args.seed, days_back=args.days_back)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
