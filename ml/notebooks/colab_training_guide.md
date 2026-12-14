# Google Colab Training, Saved Artifacts & API Integration Guide

Meridian BranchIQ cleanly separates **trained ML models** from **synthetic demonstration datasets**:

1. **In-App Trained Saved Artifacts (`server/ml/`)** — Because the web sandbox runs Node.js without Python `pandas`/`scikit-learn` packages installed, the Express server trains genuine Ridge (baseline), Random Forest, and Gradient Boosting regressors on strict time-based 80/20 splits, computes real held-out MAE, RMSE, R², MAPE, and permutation feature importances, and serializes the winning models to disk:
   - `ml/saved_models/footfall_model.artifact.json`
   - `ml/saved_models/waiting_time_model.artifact.json`
2. **External Python / Google Colab Scikit-learn Training (`ml/notebooks/` & `ml/training/`)** — Two complete, runnable Google Colab notebooks and modular Python scripts let you train with **Pandas, NumPy, Scikit-learn, and optional XGBoost**, inspect residual/feature-importance plots, and export both `.joblib` and portable `.artifact.json` files.

---

## Included Notebooks & Scripts

| File | Purpose |
| --- | --- |
| `ml/notebooks/01_footfall_prediction_colab.ipynb` | End-to-end Colab notebook for Customer Footfall Forecasting (synthetic dataset generation or SQLite import, leakage-free lag/rolling features, Ridge vs RF vs GBRT vs XGBoost, plots, `.joblib` + `.artifact.json` export). |
| `ml/notebooks/02_waiting_time_prediction_colab.ipynb` | End-to-end Colab notebook for Waiting-Time Regression (synthetic queue/visit generation or SQLite import, Ridge vs RF vs GBRT vs XGBoost, residual plots, `.joblib` + `.artifact.json` export). |
| `ml/training/generate_synthetic_dataset.py` | Standalone Pandas/NumPy synthetic banking dataset generator (`branches.csv`, `customer_visits.csv`, `appointments.csv`). |
| `ml/training/train_footfall_model.py` | Dedicated Scikit-learn Footfall training & evaluation pipeline. |
| `ml/training/train_waiting_time_model.py` | Dedicated Scikit-learn Waiting-Time training & evaluation pipeline. |
| `ml/training/artifact_exporter.py` | Exports Scikit-learn `Ridge`, `RandomForestRegressor`, and `GradientBoostingRegressor` models into the portable `meridian-ml-artifact-v1` JSON schema. |
| `ml/serving/inference_api.py` | Production FastAPI prediction server loading `.joblib` models (`POST /predict/footfall`, `POST /predict/waiting-time`). |

---

## Option A: Direct Portable Artifact Import into the Web App (No Python Server Required)

1. Open `ml/notebooks/01_footfall_prediction_colab.ipynb` or `ml/notebooks/02_waiting_time_prediction_colab.ipynb` in **Google Colab** and run all cells.
2. Download the generated portable JSON artifact:
   - `footfall_model.artifact.json`
   - `waiting_time_model.artifact.json`
3. In Meridian BranchIQ, sign in as **Bank Administrator**, navigate to **Model Performance**, click **Import Scikit-learn Artifact**, and upload the `.artifact.json` file (or call `POST /api/models/import-artifact` with an Admin Bearer token).
4. The Express backend validates the serialized Scikit-learn trees/weights, persists the artifact to `ml/saved_models/`, updates SQLite `model_metrics`, and switches live inference immediately with provenance labeled `python_sklearn_artifact`.

---

## Option B: Dedicated Python FastAPI Inference Microservice (`ML_SERVICE_URL`)

1. Install Python dependencies and train `.joblib` bundles:

```bash
pip install -r ml/requirements.txt
python ml/training/train_models.py
```

2. Start the FastAPI inference server:

```bash
uvicorn ml.serving.inference_api:app --host 0.0.0.0 --port 8001
```

3. Set `ML_SERVICE_URL=http://127.0.0.1:8001` in `.env` (or deployment environment variables). The Express prediction APIs (`POST /api/ml/footfall/predict` and `POST /api/ml/waiting-time/predict`) automatically forward inference requests to FastAPI and tag responses with `source: "external_fastapi_service"`, falling back cleanly to the saved disk artifact if the external service is unreachable.

---

## Prediction & Artifact API Reference

- `POST /api/ml/footfall/predict` — Pure trained model hourly & daily footfall forecast with explicit `modelProvenance`.
- `POST /api/ml/waiting-time/predict` — Pure trained model waiting-time regression prediction with explicit `modelProvenance`.
- `GET /api/models/artifacts` — Inspects saved model artifacts on disk, file sizes, training runtimes, feature importances, and Colab notebook inventory.
- `POST /api/models/import-artifact` *(Admin only)* — Validates and activates a portable Scikit-learn `.artifact.json` model live.
- `POST /api/models/retrain` *(Admin / Operations Manager)* — Retrains the in-app baseline and ensemble models on the current SQLite dataset and refreshes disk artifacts.
