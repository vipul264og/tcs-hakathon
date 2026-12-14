"""
Meridian BranchIQ — Customer Waiting-Time Regression Pipeline (Pandas, NumPy, Scikit-learn)

Trains and compares:
- Baseline: Ridge Linear Regression (StandardScaler + Ridge)
- Advanced: RandomForestRegressor, GradientBoostingRegressor, optional XGBRegressor

Enforces strict chronological 80/20 train/test split and leakage-free historical wait baselines.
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

SERVICE_CATEGORIES = [
    "Cash deposit",
    "Cash withdrawal",
    "Account opening",
    "Loan enquiry",
    "Loan processing",
    "KYC updates",
    "Fund transfers",
    "Customer support",
    "Cheque-related services",
]

WAITING_TIME_FEATURES = [
    "current_queue_length",
    "available_employees",
    "service_category_idx",
    "service_duration",
    "expected_arrival_rate",
    "active_counters",
    "arrival_hour",
    "branch_idx",
    "hist_branch_service_wait",
    "queue_per_counter",
]


def compute_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    y_hat = np.maximum(1.0, y_pred)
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


def load_waiting_time_source_data(
    db_path: Path | None = None,
    seed: int = 20261214,
    days_back: int = 60,
) -> tuple[pd.DataFrame, str]:
    if db_path is not None and db_path.exists():
        conn = sqlite3.connect(str(db_path))
        try:
            df = pd.read_sql_query(
                """
                WITH hourly_counts AS (
                  SELECT branch_id, visit_date, arrival_hour, COUNT(*) AS hourly_arrivals
                  FROM customer_visits
                  GROUP BY branch_id, visit_date, arrival_hour
                )
                SELECT
                  v.branch_id,
                  v.visit_date,
                  v.arrival_hour,
                  v.service_category,
                  v.waiting_time,
                  v.service_duration,
                  hc.hourly_arrivals,
                  b.total_staff
                FROM customer_visits v
                JOIN hourly_counts hc
                  ON v.branch_id = hc.branch_id
                  AND v.visit_date = hc.visit_date
                  AND v.arrival_hour = hc.arrival_hour
                JOIN branches b ON v.branch_id = b.branch_id
                ORDER BY v.visit_date ASC, v.arrival_hour ASC
                """,
                conn,
            )
            seed_row = conn.execute(
                "SELECT value FROM app_meta WHERE key = 'dataset_seed'"
            ).fetchone()
            active_seed = str(seed_row[0]) if seed_row else str(seed)
            return df, active_seed
        finally:
            conn.close()

    branches_df, visits_df, _ = generate_synthetic_dataframes(seed=seed, days_back=days_back)
    hourly = (
        visits_df.groupby(["branch_id", "visit_date", "arrival_hour"], as_index=False)
        .size()
        .rename(columns={"size": "hourly_arrivals"})
    )
    df = visits_df.merge(hourly, on=["branch_id", "visit_date", "arrival_hour"], how="left").merge(
        branches_df[["branch_id", "total_staff"]], on="branch_id", how="left"
    )
    return df.sort_values(["visit_date", "arrival_hour"]).reset_index(drop=True), str(seed)


def run_waiting_time_training(
    db_path: Path | None = None,
    saved_models_dir: Path = Path("ml/saved_models"),
    eval_dir: Path = Path("ml/evaluation"),
    seed: int = 20261214,
    days_back: int = 60,
) -> dict[str, Any]:
    saved_models_dir.mkdir(parents=True, exist_ok=True)
    eval_dir.mkdir(parents=True, exist_ok=True)

    df, active_seed = load_waiting_time_source_data(db_path=db_path, seed=seed, days_back=days_back)

    lunch_mask = df["arrival_hour"].isin([12, 13])
    shift_factor = np.where(lunch_mask, 0.54, 0.66)

    if "available_staff_snapshot" in df.columns:
        df["available_employees"] = df["available_staff_snapshot"].astype(float)
    else:
        df["available_employees"] = np.maximum(2.0, np.round(df["total_staff"] * shift_factor))

    if "active_counters_snapshot" in df.columns:
        df["active_counters"] = df["active_counters_snapshot"].astype(float)
    else:
        df["active_counters"] = np.maximum(
            2.0, np.minimum(df["available_employees"], np.round(df["total_staff"] * 0.58))
        )

    if "queue_length_snapshot" in df.columns:
        df["current_queue_length"] = df["queue_length_snapshot"].astype(float)
    else:
        df["current_queue_length"] = np.maximum(1.0, np.round(df["hourly_arrivals"] * 0.72))

    df["expected_arrival_rate"] = df["hourly_arrivals"].astype(float)
    df["queue_per_counter"] = np.round(
        df["current_queue_length"] / np.maximum(1.0, np.minimum(df["available_employees"], df["active_counters"])),
        3,
    )

    branch_codes = {b: idx for idx, b in enumerate(sorted(df["branch_id"].unique()))}
    svc_codes = {s: idx for idx, s in enumerate(SERVICE_CATEGORIES)}
    df["branch_idx"] = df["branch_id"].map(branch_codes).fillna(0).astype(int)
    df["service_category_idx"] = df["service_category"].map(svc_codes).fillna(0).astype(int)

    unique_dates = sorted(df["visit_date"].unique())
    split_date = unique_dates[max(1, int(len(unique_dates) * 0.8))]

    train_df = df[df["visit_date"] < split_date].copy()
    test_df = df[df["visit_date"] >= split_date].copy()

    # Leakage-free historical branch-service mean wait computed strictly on train_df
    hist_wait_df = (
        train_df.groupby(["branch_id", "service_category"])["waiting_time"]
        .mean()
        .rename("hist_branch_service_wait")
        .reset_index()
    )
    fallback_wait = float(train_df["waiting_time"].mean())
    train_df = train_df.merge(hist_wait_df, on=["branch_id", "service_category"], how="left")
    test_df = test_df.merge(hist_wait_df, on=["branch_id", "service_category"], how="left")
    train_df["hist_branch_service_wait"] = train_df["hist_branch_service_wait"].fillna(fallback_wait)
    test_df["hist_branch_service_wait"] = test_df["hist_branch_service_wait"].fillna(fallback_wait)

    X_train = train_df[WAITING_TIME_FEATURES].to_numpy(dtype=float)
    y_train = train_df["waiting_time"].to_numpy(dtype=float)
    X_test = test_df[WAITING_TIME_FEATURES].to_numpy(dtype=float)
    y_test = test_df["waiting_time"].to_numpy(dtype=float)

    candidates: list[tuple[str, bool, Any]] = [
        (
            "Ridge Linear Regression (Baseline)",
            True,
            Pipeline([("scaler", StandardScaler()), ("model", Ridge(alpha=1.5))]),
        ),
        (
            "Random Forest Regressor",
            False,
            RandomForestRegressor(n_estimators=120, max_depth=9, min_samples_leaf=5, random_state=42, n_jobs=-1),
        ),
        (
            "Gradient Boosting Regressor",
            False,
            GradientBoostingRegressor(n_estimators=120, learning_rate=0.07, max_depth=4, min_samples_leaf=6, random_state=42),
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

    perm = permutation_importance(best_model, X_test, y_test, n_repeats=5, random_state=42, scoring="neg_root_mean_squared_error")
    raw_imp = np.maximum(0.0, perm.importances_mean)
    imp_sum = float(raw_imp.sum())
    feature_importances = sorted(
        [
            {
                "feature": feat,
                "importance": round((float(val) / imp_sum) * 100.0, 1) if imp_sum > 1e-9 else 0.0,
            }
            for feat, val in zip(WAITING_TIME_FEATURES, raw_imp)
        ],
        key=lambda x: x["importance"],
        reverse=True,
    )

    hist_wait_map = {
        f"{row.branch_id}|{row.service_category}": round(float(row.hist_branch_service_wait), 4)
        for row in hist_wait_df.itertuples(index=False)
    }

    trained_at = datetime.now(timezone.utc).isoformat()
    split_strategy = f"Time-based 80/20 split (cutoff {split_date})"

    joblib_bundle = {
        "task_name": "waiting_time",
        "active_model_name": best_name,
        "trained_at": trained_at,
        "dataset_seed": active_seed,
        "is_synthetic_training_data": True,
        "split_strategy": split_strategy,
        "feature_names": WAITING_TIME_FEATURES,
        "feature_importances": feature_importances,
        "residual_std": best_metrics["residualStd"],
        "metrics_by_model": evaluated,
        "branch_codes": branch_codes,
        "service_codes": svc_codes,
        "branch_service_hist_wait": hist_wait_map,
        "model": best_model,
    }
    joblib_path = saved_models_dir / "waiting_time_model.joblib"
    joblib.dump(joblib_bundle, joblib_path)

    portable_model = best_model
    portable_name = best_name
    if best_name == "XGBoost Regressor":
        sk_candidates = [e for e in evaluated if e["modelName"] != "XGBoost Regressor"]
        sk_best = max(sk_candidates, key=lambda e: e["metrics"]["r2"])
        portable_name = sk_best["modelName"]
        portable_model = fitted_models[portable_name]

    portable_artifact = {
        "schemaVersion": "meridian-ml-artifact-v1",
        "taskName": "waiting_time",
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
        "featureNames": WAITING_TIME_FEATURES,
        "featureImportances": feature_importances,
        "metricsByModel": evaluated,
        "serializedModel": export_sklearn_regressor(portable_model),
        "metadata": {
            "branchIndexMap": branch_codes,
            "serviceIndexMap": svc_codes,
            "branchServiceHistWait": hist_wait_map,
        },
    }
    artifact_path = saved_models_dir / "waiting_time_model.artifact.json"
    artifact_path.write_text(json.dumps(portable_artifact, indent=2), encoding="utf-8")

    evaluation_report = {
        "task": "waiting_time",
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
    (eval_dir / "waiting_time_evaluation.json").write_text(
        json.dumps(evaluation_report, indent=2), encoding="utf-8"
    )
    return evaluation_report


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Waiting-Time ML models.")
    parser.add_argument("--db-path", type=str, default=os.environ.get("DATABASE_PATH", "data/branch_optimizer.db"))
    parser.add_argument("--seed", type=int, default=20261214)
    parser.add_argument("--days-back", type=int, default=60)
    args = parser.parse_args()

    db_candidate = Path(args.db_path) if args.db_path else None
    report = run_waiting_time_training(db_path=db_candidate, seed=args.seed, days_back=args.days_back)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
