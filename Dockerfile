FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY web web
COPY app.py omni.py providers.py portal.py .
RUN mkdir -m 700 /app/.model-data && chown 10001 /app/.model-data
COPY vosk-model-small-cn-0.22 vosk-model-small-cn-0.22
USER 10001
CMD ["python","-m","uvicorn","app:app","--host","0.0.0.0","--port","8787","--ws-max-size","65536"]
