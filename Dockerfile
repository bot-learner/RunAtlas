ARG RUNATLAS_IMAGE=python:3.12-slim
FROM ${RUNATLAS_IMAGE}
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 RUNATLAS_DATA_DIR=/data
COPY src/runatlas/ ./runatlas/
COPY skills/runatlas/ ./runatlas/_skill_data/
COPY docker/compose_start.py LICENSE ./runatlas/
USER 1000:1000
EXPOSE 5093
CMD ["python", "-m", "runatlas", "serve", "--host", "0.0.0.0", "--port", "5093"]
