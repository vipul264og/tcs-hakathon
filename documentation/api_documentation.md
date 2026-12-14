# REST API Documentation

All endpoints under `/api/*` (except `/api/health` and `/api/auth/*`) require an `Authorization: Bearer <token>` header.

## Authentication
- `GET /api/auth/status` — Returns admin claim status and demonstration persona list.
- `POST /api/auth/demo-session` — Starts a signed session for `operations_manager` or `branch_manager`.
- `POST /api/auth/claim-admin` — One-time first-run administrator password setup (scrypt hashed in SQLite).
- `POST /api/auth/login` — Verifies username & password and returns Bearer token.
- `GET /api/auth/me` — Returns current authenticated user profile.

## Dashboard & Branches
- `GET /api/dashboard/overview` — Query params: `startDate`, `endDate`, `branchId`, `serviceCategory`, `timePeriod`.
- `GET /api/branches` — Returns all branches with aggregated queue, wait, staff, and footfall summaries.
- `GET /api/branches/:branch_id` — Returns branch profile, staff roster, live queue snapshot, and appointments.
- `POST /api/branches` *(Admin only)* — Creates a new branch with validated coordinates, staff count, and services.
- `DELETE /api/branches/:branch_id` *(Admin only)* — Deletes a branch and cascades dependent records.

## ML Predictions & Analytics
- `GET /api/footfall/predict` — Query params: `branchId`, `date` (YYYY-MM-DD), `isHoliday` (`true`/`false`).
- `GET /api/waiting-time/predict` — Query params: `branchId`, `serviceCategory`, `queueLength`, `availableEmployees`, `activeCounters`, `arrivalRate`, `hour`.
- `GET /api/staff/optimization` — Query params: `date`, `branchId`.
- `PUT /api/staff/:employee_id/availability` — Updates employee availability (`Available`, `Busy`, `On Break`, `Off Duty`).
- `GET /api/bottlenecks` — Query param: `branchId`. Returns 9-service benchmarks and Z-score anomalies.
- `GET /api/redirection/recommendations` — Query params: `branchId`, `serviceCategory`. Strictly filters to branches supporting the requested service.

## Feedback, Recommendations, Alerts & Models
- `GET /api/feedback/analytics` — Query params: `branchId`, `sentiment`.
- `POST /api/feedback` — Runs TF-IDF sentiment classification, topic extraction, and PII redaction, then persists to SQLite.
- `GET /api/recommendations` — Query params: `branchId`, `status`, `priority`.
- `PUT /api/recommendations/:recommendation_id/status` — Updates status (`Pending`, `Approved`, `Rejected`, `Completed`).
- `POST /api/recommendations/refresh` *(Admin / Operations Manager)* — Re-runs recommendation & alert synthesis.
- `GET /api/alerts` — Query params: `branchId`, `priority`, `unreadOnly`.
- `PUT /api/alerts/:alert_id/read` — Toggles read/unread state.
- `PUT /api/alerts/mark-all-read` — Marks all alerts read.
- `GET /api/models/performance` — Returns held-out evaluation metrics (MAE, RMSE, R², Accuracy, Macro-F1).
- `POST /api/models/retrain` *(Admin / Operations Manager)* — Retrains all ML and NLP models on current SQLite data.

## Appointments & Administration
- `GET /api/appointments` / `POST /api/appointments` / `PUT /api/appointments/:appointment_id` — Manage scheduled branch appointments.
- `POST /api/admin/dataset/regenerate` *(Admin only)* — Rebuilds synthetic demonstration dataset with custom seed/days and retrains all models.
- `GET /api/admin/users` / `POST /api/admin/users` *(Admin only)* — View and create platform users.
