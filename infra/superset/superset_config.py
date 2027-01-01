"""Superset settings of the read-only twin (phase 133, XFD-44, XFD-47, XFD-49).

Every secret is read from the environment by name and has no default, so a container started without one stops. The metadata
database holds Superset's own users, roles, charts and dashboards and nothing of the substrate's: it is rebuilt from
infra/superset/assets by bootstrap.py.
"""

import os

SECRET_KEY = os.environ["SUPERSET_SECRET_KEY"]
SQLALCHEMY_DATABASE_URI = "sqlite:////app/superset_home/superset.db"

# Deny by default: nobody registers, an anonymous visitor has no role, and an embedded view gets the aggregate role alone.
AUTH_USER_REGISTRATION = False
PUBLIC_ROLE_LIKE = None
GUEST_ROLE_NAME = "substrate_aggregate"
GUEST_TOKEN_JWT_SECRET = os.environ["SUPERSET_GUEST_TOKEN_SECRET"]
GUEST_TOKEN_JWT_AUDIENCE = "substrate-superset"
GUEST_TOKEN_JWT_EXP_SECONDS = 300

FEATURE_FLAGS = {
    "EMBEDDED_SUPERSET": True,
    "ALERT_REPORTS": True,
    "ALERT_REPORT_WEBHOOK": True,
    "ENABLE_TEMPLATE_PROCESSING": False,
}
ALERT_REPORTS_WEBHOOK_HTTPS_ONLY = True
# The alert worker and beat need a broker. Unset (the default), no Celery setting is changed and no alert runs.
_REDIS_URL = os.environ.get("SUPERSET_REDIS_URL", "").strip()
if _REDIS_URL:
    from celery.schedules import crontab

    class CeleryConfig:
        broker_url = _REDIS_URL
        result_backend = _REDIS_URL
        imports = ("superset.sql_lab", "superset.tasks.scheduler")
        beat_schedule = {
            "reports.scheduler": {"task": "reports.scheduler", "schedule": crontab(minute="*", hour="*")},
            "reports.prune_log": {"task": "reports.prune_log", "schedule": crontab(minute=10, hour=0)},
        }

    CELERY_CONFIG = CeleryConfig
PREVENT_UNSAFE_DB_CONNECTIONS = True
WTF_CSRF_ENABLED = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
ROW_LIMIT = 1000
SQL_MAX_ROW = 1000

# The one origin that may frame an embedded dashboard; unset, no page may.
_EMBED_ORIGIN = os.environ.get("SUPERSET_EMBED_ORIGIN", "").strip()
# True only when served over HTTPS (e.g. behind a TLS proxy); the loopback HTTP deployment must not set it.
_COOKIE_SECURE = os.environ.get("SUPERSET_COOKIE_SECURE", "").strip().lower() in ("1", "on", "true", "yes")
TALISMAN_ENABLED = True
TALISMAN_CONFIG = {
    "content_security_policy": {
        "base-uri": ["'self'"],
        "default-src": ["'self'"],
        "img-src": ["'self'", "blob:", "data:"],
        "worker-src": ["'self'", "blob:"],
        "connect-src": ["'self'"],
        "object-src": "'none'",
        "style-src": ["'self'", "'unsafe-inline'"],
        "script-src": ["'self'", "'strict-dynamic'"],
        "frame-ancestors": [_EMBED_ORIGIN or "'none'"],
    },
    "content_security_policy_nonce_in": ["script-src"],
    "force_https": False,
    "session_cookie_secure": _COOKIE_SECURE,
    "frame_options": None,
}
