FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . /app

EXPOSE 8420

CMD ["python3", "server.py", "--host", "0.0.0.0", "--port", "8420"]
