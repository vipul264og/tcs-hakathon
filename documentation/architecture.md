# System Architecture

## High-Level Layers

1. **Frontend SPA (`src/`)**:
   - React 19 + TypeScript + Tailwind CSS v4 + Recharts.
   - 12 modular pages inside a responsive dark-navy sidebar enterprise layout.
   - In-memory Bearer session token (`src/services/api.ts`) — never persisted to `localStorage` or `sessionStorage`.

2. **Backend REST API (`server.ts`, `server/`)**:
   - Express 4 serving `/api/*` REST endpoints and Vite dev middleware (or static `dist/` in production).
   - `server/auth.ts`: `scrypt` password hashing, HMAC-SHA256 signed Bearer tokens, first-run admin password claim / `ADMIN_PASSCODE` override, and role-based middleware (`requireRoles`).
   - `server/db/database.ts`: Native SQLite (`node:sqlite`) relational database persisted to `data/branch_optimizer.db` with WAL mode, foreign keys, and check constraints.
   - `server/data/generator.ts`: Deterministic seeded synthetic banking data generator producing correlated footfall, waiting time, service duration, staff, appointment, queue, and feedback datasets.

3. **Machine Learning & Analytics (`server/ml/`, `server/services/analytics.ts`, `ml/`)**:
   - `server/ml/algorithms.ts`: Pure TypeScript Ridge Regression, CART Regression Trees, Random Forest Regressor, and Gradient Boosted Regression Trees.
   - `server/ml/footfallModel.ts` & `server/ml/waitingTimeModel.ts`: Strict time-based 80/20 splitting (zero future leakage), baseline vs advanced model benchmarking (MAE, RMSE, R²), and automatic best-model selection.
   - `server/ml/sentimentModel.ts`: TF-IDF + Multinomial Naive Bayes classifier, banking topic extraction, and regex PII redaction.
   - `ml/training/train_models.py`: Standalone Python / Google Colab pipeline with Scikit-learn, optional XGBoost, and Joblib export.
