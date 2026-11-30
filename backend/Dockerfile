FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv/nammavoice
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --system nammavoice \
    && useradd --system --gid nammavoice nammavoice \
    && install -d -o nammavoice -g nammavoice /data
COPY app ./app
USER nammavoice
EXPOSE 8000
CMD ["sh", "-c", "python -m app.seed && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --root-path /api"]
