import os
import tempfile

# before anything imports homie.core.paths
os.environ["HOMIE_ROOT"] = tempfile.mkdtemp(prefix="homie-test-")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from homie.api.app import create_app  # noqa: E402


@pytest.fixture
def client() -> TestClient:
    c = TestClient(create_app())
    from homie.api import auth

    if not auth.any_admin():
        c.post("/api/auth/setup", json={"name": "admin", "password": "correct horse"})
    else:
        c.post("/api/auth/login", json={"name": "admin", "password": "correct horse"})
    return c
