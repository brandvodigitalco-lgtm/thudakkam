from rest_framework.renderers import JSONRenderer


def is_envelope(data) -> bool:
    return isinstance(data, dict) and "success" in data and ("data" in data or "error" in data)


class EnvelopeJSONRenderer(JSONRenderer):
    """Wraps any response that is not already an envelope as {success, message, data}."""

    charset = "utf-8"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        response = (renderer_context or {}).get("response")
        if response is not None and response.status_code == 204:
            return b""
        if not is_envelope(data):
            ok = response is None or response.status_code < 400
            data = {"success": ok, "message": "", "data": data}
        return super().render(data, accepted_media_type, renderer_context)
