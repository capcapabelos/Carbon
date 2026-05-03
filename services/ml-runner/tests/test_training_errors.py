"""Tests for the /train tagged-error hierarchy."""

from __future__ import annotations

import pytest

from app.training import (
    ClaimRunError,
    DataLoadError,
    DownloadError,
    EvalError,
    FitError,
    HpoError,
    PersistError,
    TrainingError,
    UploadError,
)
from app.training.errors import TrainingError as TrainingErrorFromModule


def test_base_class_is_re_exported_from_package_init() -> None:
    assert TrainingError is TrainingErrorFromModule


def test_base_class_records_code_and_message() -> None:
    err = TrainingError("CUSTOM", "boom")
    assert err.code == "CUSTOM"
    assert str(err) == "boom"


@pytest.mark.parametrize(
    "cls, expected_code",
    [
        (ClaimRunError, "RUN_NOT_PENDING"),
        (DownloadError, "SNAPSHOT_DOWNLOAD_FAILED"),
        (DataLoadError, "DATA_LOAD_FAILED"),
        (FitError, "FIT_FAILED"),
        (EvalError, "EVAL_FAILED"),
        (UploadError, "ARTIFACT_UPLOAD_FAILED"),
        (PersistError, "RUN_PERSIST_FAILED"),
        (HpoError, "HPO_FAILED"),
    ],
)
def test_subclasses_carry_stable_codes(cls, expected_code) -> None:
    err = cls("something went wrong")
    assert err.code == expected_code
    assert str(err) == "something went wrong"
    assert isinstance(err, TrainingError)
    assert isinstance(err, Exception)


def test_codes_are_unique_across_subclasses() -> None:
    subs = [
        ClaimRunError,
        DownloadError,
        DataLoadError,
        FitError,
        EvalError,
        UploadError,
        PersistError,
        HpoError,
    ]
    codes = [s("x").code for s in subs]
    assert len(set(codes)) == len(codes)


def test_subclass_can_be_caught_as_training_error() -> None:
    with pytest.raises(TrainingError) as exc:
        raise FitError("xgb crashed")
    assert exc.value.code == "FIT_FAILED"
