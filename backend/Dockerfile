FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install PyTorch CPU wheels first so ultralytics does not pull ~5 GB CUDA libraries
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
    "torch>=2.4.0" "torchvision>=0.19.0"

COPY backend/requirements-docker.txt /app/backend/requirements-docker.txt
RUN pip install --no-cache-dir -r /app/backend/requirements-docker.txt

COPY backend /app/backend
COPY sample_cctv /app/sample_cctv
COPY docs /app/docs

# Ensure UID 1000 containers (e.g., Hugging Face Spaces) can write SQLite DB, .runtime_secret, and temp uploads
RUN chmod -R a+rwX /app

WORKDIR /app/backend
EXPOSE 7860 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
