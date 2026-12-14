"""
Meridian BranchIQ — Portable Scikit-learn Model Artifact Exporter

Converts trained Scikit-learn regressors (Ridge Pipeline, RandomForestRegressor,
GradientBoostingRegressor) into the meridian-ml-artifact-v1 JSON schema so they can
be uploaded directly to POST /api/models/import-artifact and executed natively
with exact numerical parity inside Meridian BranchIQ's Express backend.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline


def _export_sklearn_tree(tree_: Any) -> dict[str, Any]:
    """Recursively export a scikit-learn DecisionTreeRegressor._tree structure."""
    children_left = tree_.children_left
    children_right = tree_.children_right
    feature = tree_.feature
    threshold = tree_.threshold
    value = tree_.value

    def build_node(node_id: int) -> dict[str, Any]:
        is_leaf = int(children_left[node_id]) == int(children_right[node_id])
        node_val = float(np.asarray(value[node_id]).ravel()[0])
        if is_leaf:
            return {"isLeaf": True, "value": round(node_val, 6)}
        return {
            "isLeaf": False,
            "value": round(node_val, 6),
            "featureIndex": int(feature[node_id]),
            "threshold": round(float(threshold[node_id]), 6),
            "left": build_node(int(children_left[node_id])),
            "right": build_node(int(children_right[node_id])),
        }

    return build_node(0)


def export_sklearn_regressor(model: Any) -> dict[str, Any]:
    """Serialize a fitted scikit-learn Pipeline(StandardScaler, Ridge), RF, or GBRT."""
    if isinstance(model, Pipeline):
        scaler = model.named_steps.get("scaler")
        reg = model.named_steps.get("model")
        if not isinstance(reg, Ridge):
            raise TypeError(f"Unsupported Pipeline estimator: {type(reg).__name__}")
        means = scaler.mean_.tolist() if scaler is not None else [0.0] * len(reg.coef_)
        stds = scaler.scale_.tolist() if scaler is not None else [1.0] * len(reg.coef_)
        return {
            "algorithm": "ridge",
            "alpha": float(reg.alpha),
            "intercept": round(float(reg.intercept_), 6),
            "weights": [round(float(w), 6) for w in np.asarray(reg.coef_).ravel()],
            "means": [round(float(m), 6) for m in means],
            "stds": [round(float(s) if abs(float(s)) > 1e-8 else 1.0, 6) for s in stds],
        }

    if isinstance(model, Ridge):
        n_feat = len(np.asarray(model.coef_).ravel())
        return {
            "algorithm": "ridge",
            "alpha": float(model.alpha),
            "intercept": round(float(model.intercept_), 6),
            "weights": [round(float(w), 6) for w in np.asarray(model.coef_).ravel()],
            "means": [0.0] * n_feat,
            "stds": [1.0] * n_feat,
        }

    if isinstance(model, RandomForestRegressor):
        return {
            "algorithm": "random_forest",
            "trees": [_export_sklearn_tree(est.tree_) for est in model.estimators_],
        }

    if isinstance(model, GradientBoostingRegressor):
        init_pred = float(model.init_.constant_.ravel()[0]) if hasattr(model.init_, "constant_") else 0.0
        trees = [_export_sklearn_tree(est[0].tree_) for est in model.estimators_]
        return {
            "algorithm": "gradient_boosting",
            "initPrediction": round(init_pred, 6),
            "learningRate": float(model.learning_rate),
            "trees": trees,
        }

    raise TypeError(
        f"Model type {type(model).__name__} is saved as .joblib for FastAPI serving; "
        "portable JSON export supports Ridge, RandomForestRegressor, and GradientBoostingRegressor."
    )
