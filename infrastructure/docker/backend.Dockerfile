# THUDAKKAM backend (Django ASGI + Celery). Build context: repository root.
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends gettext libpq5 \
    && rm -rf /var/lib/apt/lists/*
RUN groupadd --system app && useradd --system --gid app --home /app app
WORKDIR /app

ARG REQUIREMENTS=prod
COPY backend/requirements/ /app/requirements/
RUN pip install -r /app/requirements/${REQUIREMENTS}.txt

COPY backend/ /app/
RUN if [ -d locale ]; then DJANGO_SETTINGS_MODULE=config.settings.test python manage.py compilemessages; fi \
    && chown -R app:app /app
USER app
EXPOSE 8000
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "config.asgi:application"]
