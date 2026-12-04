"""Local development settings."""

from .base import *  # noqa: F403
from .base import env_bool

DEBUG = env_bool("DJANGO_DEBUG", True)
API_DOCS_PUBLIC = True
ENABLE_DJANGO_ADMIN = env_bool("ENABLE_DJANGO_ADMIN", True)
