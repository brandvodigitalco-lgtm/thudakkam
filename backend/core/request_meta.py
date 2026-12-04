"""Client IP resolution behind trusted proxies (load balancer, web BFF).

X-Forwarded-For is trusted only for the last NUM_PROXIES hops; anything further left can be
forged by the client. With NUM_PROXIES=0 (default) REMOTE_ADDR is used as-is."""

import ipaddress

from django.conf import settings


def client_ip(request) -> str | None:
    if request is None:
        return None
    remote = request.META.get("REMOTE_ADDR")
    proxies = settings.REST_FRAMEWORK.get("NUM_PROXIES") or 0
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if proxies and forwarded:
        hops = [h.strip() for h in forwarded.split(",") if h.strip()]
        candidate = hops[-min(proxies, len(hops))]
        try:
            ipaddress.ip_address(candidate)
            return candidate
        except ValueError:
            return remote
    return remote


_BROWSERS = (  # order matters: Edge and Opera also contain "Chrome"; Chrome contains "Safari"
    ("Edg/", "Edge"),
    ("OPR/", "Opera"),
    ("SamsungBrowser/", "Samsung Internet"),
    ("Firefox/", "Firefox"),
    ("FxiOS/", "Firefox"),
    ("CriOS/", "Chrome"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
)
_SYSTEMS = (
    ("Android", "Android"),
    ("iPhone", "iPhone"),
    ("iPad", "iPad"),
    ("Windows", "Windows"),
    ("Mac OS X", "macOS"),
    ("CrOS", "ChromeOS"),
    ("Linux", "Linux"),
)


def describe_user_agent(user_agent: str) -> str:
    """A short, human-readable device label such as "Chrome on Android" for the sessions list.

    Deliberately coarse: it helps users recognise their own devices and is not used for any
    security decision."""
    browser = next((name for marker, name in _BROWSERS if marker in user_agent), "")
    system = next((name for marker, name in _SYSTEMS if marker in user_agent), "")
    if browser and system:
        return f"{browser} on {system}"
    return browser or system
