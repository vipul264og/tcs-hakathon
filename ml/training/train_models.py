"""
Meridian BranchIQ — Unified Python / Google Colab ML Training Orchestrator

Runs the complete Scikit-learn training & evaluation workflow for:
1. Customer Footfall Forecasting (ml/training/train_footfall_model.py)
2. Customer Waiting-Time Regression (ml/training/train_waiting_time_model.py)
3. Customer Feedback Sentiment Classification (TF-IDF + Logistic Regression)

Reads from SQLite (`DATABASE_PATH`, default `data/branch_optimizer.db`) if present,
or automatically generates a reproducible Pandas/NumPy synthetic banking dataset.
Saves `.joblib` bundles, portable `.artifact.json` models, and `ml/evaluation/metrics_summary.json`.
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
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline

from train_footfall_model import HAS_XGBOOST, run_footfall_training
from train_waiting_time_model import run_waiting_time_training

BASE_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = BASE_DIR / "data" / "branch_optimizer.db"
SAVED_MODELS_DIR = BASE_DIR / "ml" / "saved_models"
EVAL_DIR = BASE_DIR / "ml" / "evaluation"


def run_sentiment_training(db_path: Path | None) -> dict[str, Any] | None:
    if db_path is None or not db_path.exists():
        return None
    conn = sqlite3.connect(str(db_path))
    try:
        df = pd.read_sql_query("SELECT feedback_text, sentiment_label FROM customer_feedback", conn)
    finally:
        conn.close()

    if len(df) < 15:
        return None

    X_train, X_test, y_train, y_test = train_test_split(
        df["feedback_text"],
        df["sentiment_label"],
        test_size=0.2,
        random_state=42,
        stratify=df["sentiment_label"],
    )
    pipe = Pipeline(
        [
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), stop_words="english")),
            ("clf", LogisticRegression(max_iter=500)),
        ]
    )
    pipe.fit(X_train, y_train)
    preds = pipe.predict(X_test)
    acc = round(float(accuracy_score(y_test, preds)), 4)
    macro_f1 = round(float(f1_score(y_test, preds, average="macro")), 4)

    SAVED_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipe, SAVED_MODELS_DIR / "sentiment_nlp_pipeline.joblib")
    return {
        "task": "sentiment_nlp",
        "model_name": "TF-IDF + Logistic Regression",
        "accuracy": acc,
        "macro_f1": macro_f1,
        "train_size": int(len(X_train)),
        "test_size": int(len(X_test)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Run full Meridian BranchIQ ML training pipeline.")
    parser.add_argument("--db-path", type=str, default=os.environ.get("DATABASE_PATH", str(DEFAULT_DB_PATH)))
    parser.add_argument("--seed", type=int, default=20261214)
    parser.add_argument("--days-back", type=int, default=60)
    args = parser.parse_args()

    db_candidate = Path(args.db_path) if args.db_path else None
    using_sqlite = db_candidate is not None and db_candidate.exists()
    print(
        f"Data source: {'SQLite (' + str(db_candidate) + ')' if using_sqlite else 'Standalone synthetic Pandas/NumPy generator'}"
    )

    footfall_report = run_footfall_training(
        db_path=db_candidate if using_sqlite else None,
        saved_models_dir=SAVED_MODELS_DIR,
        eval_dir=EVAL_DIR,
        seed=args.seed,
        days_back=args.days_back,
    )
    waiting_report = run_waiting_time_training(
        db_path=db_candidate if using_sqlite else None,
        saved_models_dir=SAVED_MODELS_DIR,
        eval_dir=EVAL_DIR,
        seed=args.seed,
        days_back=args.days_back,
    )
    sentiment_report = run_sentiment_training(db_candidate if using_sqlite else None)

    summary = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "data_source": "sqlite_synthetic_demo" if using_sqlite else "standalone_synthetic_demo",
        "xgboost_available": HAS_XGBOOST,
        "footfall": footfall_report,
        "waiting_time": waiting_report,
        "sentiment_nlp": sentiment_report,
    }
    EVAL_DIR.mkdir(parents=True, exist_ok=True)
    out_file = EVAL_DIR / "metrics_summary.json"
    out_file.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    print(f"\nSaved models to {SAVED_MODELS_DIR} and metrics to {out_file}")


if __name__ == "__main__":
    main()
