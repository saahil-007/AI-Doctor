import base64
import logging
import os
import re
from functools import wraps
from typing import Any, Dict, Optional, Tuple

from flask import g, jsonify, request  # pyright: ignore[reportMissingImports]

logger = logging.getLogger(__name__)

try:
    import jwt  # pyright: ignore[reportMissingImports]
    from jwt import PyJWKClient  # pyright: ignore[reportMissingImports]
    JWT_AVAILABLE = True
except ImportError:
    jwt = None
    PyJWKClient = None
    JWT_AVAILABLE = False
    logger.warning("PyJWT[crypto] is not installed; Clerk JWT verification disabled.")

_jwks_client_cache: Dict[str, Any] = {}
_HOSTNAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}$")


def _derive_issuer_from_publishable_key() -> Optional[str]:
    """Derive Clerk Frontend API issuer URL from publishable key if explicitly provided."""
    pk = os.getenv("CLERK_PUBLISHABLE_KEY") or os.getenv("VITE_CLERK_PUBLISHABLE_KEY") or ""
    pk = pk.strip()
    if not pk.startswith(("pk_test_", "pk_live_")):
        return None
    encoded = pk.split("_", 2)[-1]
    if not encoded:
        return None
    try:
        padded = encoded + "=" * (-len(encoded) % 4)
        decoded = base64.b64decode(padded).decode("utf-8").rstrip("$").strip()
        if _HOSTNAME_RE.match(decoded):
            return f"https://{decoded}"
    except Exception:
        return None
    return None


def _get_clerk_config() -> Tuple[Optional[str], Optional[str]]:
    """Resolve (jwks_url, issuer) strictly from server-side environment variables."""
    jwks_url = (os.getenv("CLERK_JWKS_URL") or "").strip() or None
    issuer = (os.getenv("CLERK_ISSUER") or "").strip().rstrip("/") or None

    if not issuer and not jwks_url:
        issuer = _derive_issuer_from_publishable_key()

    if not jwks_url and issuer and issuer.startswith("https://"):
        jwks_url = f"{issuer}/.well-known/jwks.json"

    if jwks_url and not jwks_url.startswith("https://"):
        logger.error("CLERK_JWKS_URL must use https://")
        return None, None

    return jwks_url, issuer


def is_auth_configured() -> bool:
    jwks_url, _ = _get_clerk_config()
    return bool(JWT_AVAILABLE and jwks_url)


def _get_jwks_client(jwks_url: str):
    client = _jwks_client_cache.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url, cache_keys=True, lifespan=600)
        _jwks_client_cache[jwks_url] = client
    return client


def _get_authorized_parties() -> Optional[set]:
    raw = (os.getenv("CLERK_AUTHORIZED_PARTIES") or "").strip()
    if not raw:
        return None
    parties = {item.strip().rstrip("/") for item in raw.split(",") if item.strip()}
    return parties or None


def verify_clerk_token(token: str) -> Optional[Dict[str, Any]]:
    """Cryptographically verify a Clerk session JWT using Clerk's RS256 JWKS."""
    if not token or not JWT_AVAILABLE:
        return None

    jwks_url, issuer = _get_clerk_config()
    if not jwks_url:
        return None

    try:
        jwks_client = _get_jwks_client(jwks_url)
        signing_key = jwks_client.get_signing_key_from_jwt(token)

        decode_kwargs: Dict[str, Any] = {
            "algorithms": ["RS256"],
            "options": {
                "verify_signature": True,
                "verify_exp": True,
                "verify_nbf": True,
                "verify_aud": False,
                "require": ["sub", "exp"],
            },
            "leeway": 10,
        }
        if issuer:
            decode_kwargs["issuer"] = issuer

        payload = jwt.decode(token, signing_key.key, **decode_kwargs)

        authorized_parties = _get_authorized_parties()
        if authorized_parties:
            azp = (payload.get("azp") or "").rstrip("/")
            if azp and azp not in authorized_parties:
                logger.warning("Clerk token azp claim not in authorized parties")
                return None

        user_id = payload.get("sub")
        if not user_id or not isinstance(user_id, str):
            return None

        return {"user_id": user_id, "claims": payload}
    except Exception as exc:
        logger.warning(f"Clerk JWT verification failed: {exc}")
        return None


def get_authenticated_user() -> Optional[Dict[str, Any]]:
    """Extract and verify Bearer JWT from the current Flask request."""
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    return verify_clerk_token(token)


def require_auth(fn):
    """Decorator enforcing verified Clerk authentication on protected Flask routes."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = get_authenticated_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        g.auth_user = user
        return fn(*args, **kwargs)

    return wrapper
