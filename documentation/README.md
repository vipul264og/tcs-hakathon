# Meridian BranchIQ — Intelligent Branch Service Load & Customer Experience Optimizer

An enterprise banking operations intelligence platform combining a persistent SQLite database, real machine learning pipelines (Footfall Regression, Waiting Time Regression, and TF-IDF Sentiment NLP), statistical bottleneck detection, staff optimization, customer redirection, explainable AI recommendations, and role-based access control.

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Run in Development Mode

```bash
npm run dev
```

The full-stack Express API + Vite React frontend starts on **http://localhost:3000**.

On first launch, the backend automatically:
1. Creates `./data/branch_optimizer.db` (SQLite via Node's native `node:sqlite`) with full relational schema and foreign keys.
2. Generates a deterministic synthetic banking dataset (`12` fictional branches, `45` historical days of visits, staff rosters, scheduled appointments, queue snapshots, and `240` anonymized customer feedback entries).
3. Trains Baseline (Ridge Linear Regression) and Advanced (Random Forest & Gradient Boosted Trees) models on strict 80/20 time-based splits, plus a TF-IDF + Multinomial Naive Bayes sentiment classifier on a stratified 80/20 split.
4. Synthesizes explainable recommendations and prioritized operational alerts.

### 3. Production Build

```bash
npm run build
NODE_ENV=production npm start
```

## Demonstration Roles & Security

- **Operations Manager** (`ops.manager`): Auto-initialized on first visit for instant dashboard access. Can explore all branches, run predictions, update staff availability, approve recommendations, manage alerts, and retrain models.
- **Branch Manager** (`branch.manager`): Scoped to their assigned branch for staffing updates and recommendation approvals.
- **Bank Administrator** (`bank.admin`): Protected by server-side password verification (`ADMIN_PASSCODE` env var or one-time first-run password claim in **Settings**). Required to add/delete branches, regenerate synthetic datasets, and manage user accounts.

All synthetic records are clearly labeled as **DEMO DATA**. No real customer accounts, financial transactions, or PII are stored.
