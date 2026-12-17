import pytest
from fastapi.testclient import TestClient
import app, portal, test_support


@pytest.fixture(scope='session',autouse=True)
def sandbox(tmp_path_factory):
    env=pytest.MonkeyPatch()
    env.setenv('LOCAL_QWEN','1')
    env.setenv('BILLING_MODE','usage')
    original=portal.DB
    portal.DB=tmp_path_factory.mktemp('accounts')/'demo.sqlite3'
    client=TestClient(app.app,base_url='http://localhost')
    assert client.post('/auth',json=dict(test_support.STAFF,mode='initialize')).status_code==200
    server,thread=test_support.start()
    try:
        yield
    finally:
        server.should_exit=True
        thread.join(5)
        env.undo()
        portal.DB=original

