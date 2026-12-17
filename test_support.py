"""Isolated server and account for browser and legacy API tests."""
import secrets
import socket
import threading
import time

import uvicorn
from fastapi.testclient import TestClient
import app

URL=''
PASSWORD=(secrets.token_urlsafe(18))
STAFF=dict(name='tester',password=PASSWORD,role='interviewer')


def staff_client():
    client=TestClient(app.app,base_url="http://localhost")
    result=client.post('/auth',json=dict(STAFF,mode='login'))
    assert result.status_code==200
    return client


def preview(page):
    result=page.request.post(URL+'/auth',data=dict(STAFF,mode='login'))
    assert result.ok
    page.set_default_timeout(9000)
    page.goto(URL+'/?create')


def start():
    global URL
    sock=socket.socket()
    sock.bind(('127.0.0.1',0))
    URL='http://127.0.0.1:'+str(sock.getsockname()[1])
    server=uvicorn.Server(uvicorn.Config(app.app,log_level='error'))
    thread=threading.Thread(target=server.run,kwargs={'sockets':[sock]},daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:return server,thread
        time.sleep(.05)
    raise RuntimeError('test server did not start')

