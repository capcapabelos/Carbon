import os

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.auth import require_token


@pytest.fixture
def authed_app() -> FastAPI:
    """Tiny app exposing a single protected route — exercises `require_token`
    in isolation without depending on /materialize landing."""
    app = FastAPI()

    @app.get("/protected", dependencies=[Depends(require_token)])
    async def _protected() -> dict[str, bool]:
        return {"ok": True}

    return app


def test_no_authorization_header_returns_401(authed_app: FastAPI) -> None:
    with TestClient(authed_app) as client:
        r = client.get("/protected")
    assert r.status_code == 401
    assert r.json()["detail"] == "missing_or_malformed_authorization"


def test_non_bearer_scheme_returns_401(authed_app: FastAPI) -> None:
    with TestClient(authed_app) as client:
        r = client.get("/protected", headers={"Authorization": "Basic abc"})
    assert r.status_code == 401
    assert r.json()["detail"] == "missing_or_malformed_authorization"


def test_wrong_token_returns_401(authed_app: FastAPI) -> None:
    with TestClient(authed_app) as client:
        r = client.get("/protected", headers={"Authorization": "Bearer wrong-token-1234567890"})
    assert r.status_code == 401
    assert r.json()["detail"] == "invalid_token"


def test_correct_token_returns_200(authed_app: FastAPI) -> None:
    expected = os.environ["ML_RUNNER_TOKEN"]
    with TestClient(authed_app) as client:
        r = client.get("/protected", headers={"Authorization": f"Bearer {expected}"})
    assert r.status_code == 200
    assert r.json() == {"ok": True}
