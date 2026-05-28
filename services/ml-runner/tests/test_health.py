from fastapi.testclient import TestClient

from app.main import app


def test_health_returns_ok() -> None:
    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert isinstance(body["version"], str) and body["version"]
    assert body["active_jobs"] == 0
    assert "max_concurrent" in body
    assert "pg_alive" in body
    # Without DATABASE_URL_READER (conftest leaves it unset), pg_alive
    # must report False — never crash, never lie.
    assert body["pg_alive"] is False


def test_health_does_not_require_auth() -> None:
    """Health endpoint MUST be reachable without credentials so
    orchestrators (Docker, Railway, the Node bridge) can probe it."""
    with TestClient(app) as client:
        response = client.get("/health")
    assert response.status_code == 200
