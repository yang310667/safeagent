#!/usr/bin/env python3
"""
SafeAgent 2.0 Phase 2 — Local FastAPI ML Hazard Classification Service.

Endpoints:
- GET  /api/ml/status
- GET  /api/ml/dataset/stats
- POST /api/ml/hazard/predict
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from dataset import DEFAULT_DATASET_PATH, DatasetValidationError, compute_dataset_stats
from predict import DEFAULT_MODELS_DIR, get_model_status, predict_hazards


class HazardPredictRequest(BaseModel):
    scenarioText: str = Field(..., min_length=1, max_length=4000)
    workType: str = Field(default="", max_length=100)
    threshold: float | None = Field(default=None, ge=0.05, le=0.95)


def create_ml_app(
    dataset_path: Path | None = None,
    models_dir: Path | None = None,
) -> FastAPI:
    resolved_dataset = dataset_path or Path(os.environ.get("SAFEAGENT_DATASET_PATH", str(DEFAULT_DATASET_PATH)))
    resolved_models = models_dir or Path(os.environ.get("SAFEAGENT_MODELS_DIR", str(DEFAULT_MODELS_DIR)))

    app = FastAPI(
        title="SafeAgent 2.0 ML Hazard Classification API",
        version="2.0.0-phase2",
        description="Local Multi-label Occupational Safety Hazard Classification Service (TF-IDF + OneVsRest LogisticRegression).",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8787"],
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
    )

    @app.get("/api/ml/status")
    def api_ml_status() -> dict[str, Any]:
        return get_model_status(models_dir=resolved_models)

    @app.get("/api/ml/dataset/stats")
    def api_ml_dataset_stats() -> dict[str, Any]:
        try:
            return compute_dataset_stats(dataset_path=resolved_dataset)
        except DatasetValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/ml/hazard/predict")
    def api_ml_predict(payload: HazardPredictRequest) -> dict[str, Any]:
        try:
            return predict_hazards(
                scenario_text=payload.scenarioText,
                work_type=payload.workType,
                threshold=payload.threshold,
                models_dir=resolved_models,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return app


app = create_ml_app()
