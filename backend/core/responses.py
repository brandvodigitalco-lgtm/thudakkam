from rest_framework import status as http_status
from rest_framework.response import Response


def ok(data=None, message: str = "", *, status: int = http_status.HTTP_200_OK, meta: dict | None = None):
    body = {"success": True, "message": str(message), "data": data}
    if meta is not None:
        body["meta"] = meta
    return Response(body, status=status)
