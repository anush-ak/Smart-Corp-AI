import os
import threading
from typing import Any, Optional

from backend.config import GEMINI_API_KEY

_genai_lock = threading.Lock()
_genai_module: Optional[Any] = None
_configured_key: Optional[str] = None


def get_genai(api_key: Optional[str] = None) -> Optional[Any]:
    """Lazily import and configure google.generativeai only when an AI endpoint is invoked."""
    global _genai_module, _configured_key

    active_key = api_key or os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if not active_key:
        return None

    with _genai_lock:
        if _genai_module is None:
            import google.generativeai as genai  # noqa: WPS433

            _genai_module = genai

        if _configured_key != active_key:
            try:
                _genai_module.configure(api_key=active_key, transport="rest")
            except Exception:
                _genai_module.configure(api_key=active_key)
            _configured_key = active_key

        return _genai_module
