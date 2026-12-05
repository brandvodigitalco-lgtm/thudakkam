"""The private storage used for identity documents.

Development and tests: a folder outside MEDIA_ROOT (never served by any URL).
Production: a separate private S3 bucket (`AWS_IDENTITY_DOCS_BUCKET`), see CLOUD_INFRASTRUCTURE §8.
Files are also encrypted by the application before upload, so the storage only holds ciphertext.
"""

from django.core.files.storage import storages


def identity_storage():
    return storages["identity_documents"]
