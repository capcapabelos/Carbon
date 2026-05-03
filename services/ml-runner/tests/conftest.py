"""Test bootstrap — sets env before any app module is imported."""

import os

# Must be set BEFORE `from app.config import get_settings` runs anywhere.
# pytest collects conftest first so this fires for every test file.
os.environ.setdefault("ML_RUNNER_TOKEN", "test-token-1234567890-abcdef")
os.environ.setdefault("LOG_LEVEL", "WARNING")
