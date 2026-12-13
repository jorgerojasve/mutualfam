"""
MutualFam - Servicio de Encuesta de GitHub Issues y Sugerencias de Mejora
- Consulta la API pública de GitHub Issues (jorgerojasve/mutualfam) con caché en memoria y disco.
- Filtra Pull Requests y cura issues por etiqueta ('encuesta', 'votacion', 'roadmap').
- Controla elegibilidad según PRODUCT_POLL_SCOPE ('first_mutual' | 'dev_mutuals' | 'all_mutuals').
- Permite promoción opcional de sugerencias a GitHub si GITHUB_TOKEN está configurado.
"""
import json
import logging
import os
import re
import time
import urllib.request
from typing import Any, Dict, List, Optional, Set
from sqlalchemy.orm import Session
from sqlalchemy import func

from civiccore.modules.membership.models import (
    Organization,
    OrganizationMembership,
    MemberStatus,
    User,
)

logger = logging.getLogger(__name__)

GITHUB_REPO = os.getenv("GITHUB_ISSUES_REPO", "jorgerojasve/mutualfam")
CACHE_TTL_SECONDS = 600  # 10 minutos
POLL_LABELS = {"encuesta", "votacion", "votación", "roadmap"}
IMPLEMENTED_LABELS = {"implementado", "implemented", "done"}
EXCLUDED_LABELS = {"interno", "internal", "infra", "wontfix", "invalid", "duplicate"}

MAX_PRIORITY_VOTES = 3
MAX_SUGGESTIONS_PER_WEEK = 2

_issues_cache: Dict[str, Any] = {
    "timestamp": 0,
    "items": [],
}


def get_poll_scope() -> str:
    raw = (os.getenv("PRODUCT_POLL_SCOPE", "dev_mutuals") or "dev_mutuals").strip().lower()
    if raw in ("first_mutual", "dev_mutuals", "all_mutuals"):
        return raw
    return "dev_mutuals"


def get_dev_team_emails() -> Set[str]:
    raw = os.getenv(
        "DEV_TEAM_EMAILS",
        "jorgerojasve@gmail.com,mairasalazar@gmail.com,mutualfam@gmail.com",
    )
    return {e.strip().lower() for e in raw.split(",") if e.strip()}


def is_user_dev_team(user: Optional[User]) -> bool:
    if not user or not user.email:
        return False
    return user.email.strip().lower() in get_dev_team_emails()


def is_org_eligible_for_product_poll(
    db: Session,
    org_id: Optional[int],
    user: Optional[User] = None,
) -> bool:
    """
    Evalúa si la mutual activa tiene habilitada la pestaña de Mejoras de la App
    según PRODUCT_POLL_SCOPE ('first_mutual' | 'dev_mutuals' | 'all_mutuals').
    """
    scope = get_poll_scope()
    if scope == "all_mutuals":
        return bool(org_id)

    if not org_id:
        return False

    first_org = db.query(Organization).order_by(Organization.id.asc()).first()
    if first_org and first_org.id == org_id:
        return True

    if scope == "first_mutual":
        return False

    # scope == "dev_mutuals": incluye primera mutual + cualquier mutual donde participe el equipo de desarrollo
    dev_emails = get_dev_team_emails()
    if not dev_emails:
        return False

    has_dev_member = (
        db.query(OrganizationMembership)
        .join(User, User.id == OrganizationMembership.user_id)
        .filter(
            OrganizationMembership.organization_id == org_id,
            OrganizationMembership.status == MemberStatus.ACTIVE,
            func.lower(User.email).in_(list(dev_emails)),
        )
        .first()
    )
    return bool(has_dev_member)


def _get_cache_path() -> str:
    if os.path.isdir("/app/data"):
        return "/app/data/github_issues_cache.json"
    local_data = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "data"))
    if os.path.isdir(local_data):
        return os.path.join(local_data, "github_issues_cache.json")
    return os.path.join(os.path.dirname(__file__), "github_issues_cache.json")


def _load_disk_cache() -> List[dict]:
    path = _get_cache_path()
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, list):
                    return data
        except Exception as e:
            logger.warning(f"[GitHubIssues] Error leyendo caché en disco: {e}")
    return []


def _save_disk_cache(items: List[dict]) -> None:
    path = _get_cache_path()
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False)
    except Exception as e:
        logger.warning(f"[GitHubIssues] Error guardando caché en disco: {e}")


def _clean_issue_summary(body: str) -> str:
    """Extrae un resumen legible sin bloques de código ni jerga markdown excesiva."""
    text = (body or "").strip()
    if not text:
        return "Mejora propuesta en el repositorio oficial de Mutual Familiar."

    # Si el issue incluye una sección explícita `## Resumen`, priorizarla
    m = re.search(r"##\s*Resumen\s*\n+(.+?)(?=\n##\s|\Z)", text, flags=re.IGNORECASE | re.DOTALL)
    if m:
        text = m.group(1).strip()

    # Remover bloques de código ```...```
    text = re.sub(r"```[\s\S]*?```", "", text)
    # Limpiar encabezados markdown y enlaces [texto](url) -> texto
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"^#+\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()

    if len(text) > 360:
        text = text[:357].rstrip() + "..."
    return text or "Mejora propuesta en el repositorio oficial de Mutual Familiar."


def _infer_category(labels: List[str]) -> str:
    lower = {l.lower() for l in labels}
    if any(k in lower for k in ("bug", "error", "fix")):
        return "bug"
    if any(k in lower for k in ("enhancement", "mejora", "improvement", "ux", "ui")):
        return "improvement"
    return "feature"


def fetch_github_issues(force_refresh: bool = False) -> List[dict]:
    """
    Descarga issues de GitHub (abiertos y cerrados recientes) con caché memoria + disco.
    Filtra automáticamente Pull Requests y aplica curación por etiquetas.
    """
    now = time.time()
    if not force_refresh and _issues_cache["items"] and (now - _issues_cache["timestamp"] < CACHE_TTL_SECONDS):
        return _issues_cache["items"]

    headers = {
        "User-Agent": "MutualFam-Backend",
        "Accept": "application/vnd.github+json",
    }
    gh_token = (os.getenv("GITHUB_TOKEN") or "").strip()
    if gh_token:
        headers["Authorization"] = f"Bearer {gh_token}"

    raw_items: Optional[List[dict]] = None
    try:
        url = f"https://api.github.com/repos/{GITHUB_REPO}/issues?state=all&per_page=50"
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=4.5) as response:
            parsed = json.loads(response.read().decode("utf-8"))
            if isinstance(parsed, list):
                raw_items = parsed
    except Exception as e:
        logger.warning(f"[GitHubIssues] No se pudo consultar GitHub en vivo: {e}")

    if raw_items is not None:
        normalized: List[dict] = []
        # Verificar si existen issues explícitamente etiquetados con `encuesta`/`votacion`/`roadmap`
        only_issues = [it for it in raw_items if "pull_request" not in it]
        has_curated_labels = any(
            any((lb.get("name") or "").strip().lower() in POLL_LABELS for lb in (it.get("labels") or []))
            for it in only_issues
            if it.get("state") == "open"
        )

        for it in only_issues:
            labels = [(lb.get("name") or "").strip() for lb in (it.get("labels") or []) if lb.get("name")]
            labels_lower = {l.lower() for l in labels}

            if labels_lower & EXCLUDED_LABELS:
                continue

            state = (it.get("state") or "open").lower()
            is_curated = bool(labels_lower & POLL_LABELS)
            is_implemented_closed = state == "closed" and bool(
                labels_lower & (POLL_LABELS | IMPLEMENTED_LABELS)
            )

            # Si ya se usa curación por etiquetas (`encuesta`), mostrar solo los curados;
            # si aún no hay ninguno etiquetado, mostrar los issues abiertos no excluidos como fallback amigable.
            if state == "open" and has_curated_labels and not is_curated:
                continue
            if state == "closed" and not is_implemented_closed:
                continue

            normalized.append({
                "number": int(it["number"]),
                "title": (it.get("title") or "").strip(),
                "summary": _clean_issue_summary(it.get("body") or ""),
                "state": state,
                "labels": labels,
                "category": _infer_category(labels),
                "html_url": it.get("html_url"),
                "created_at": it.get("created_at"),
                "closed_at": it.get("closed_at"),
            })

        _issues_cache["items"] = normalized
        _issues_cache["timestamp"] = now
        _save_disk_cache(normalized)
        return normalized

    if _issues_cache["items"]:
        return _issues_cache["items"]

    disk = _load_disk_cache()
    if disk:
        _issues_cache["items"] = disk
        _issues_cache["timestamp"] = now
        return disk

    return []


def create_github_issue(title: str, body: str, labels: Optional[List[str]] = None) -> Optional[int]:
    """
    Crea un issue público limpio y anónimo en GitHub cuando GITHUB_TOKEN está configurado.
    Retorna el número de issue creado o None si no hay token / falla.
    """
    gh_token = (os.getenv("GITHUB_TOKEN") or "").strip()
    if not gh_token:
        return None

    payload = json.dumps({
        "title": title.strip(),
        "body": body.strip(),
        "labels": labels or ["encuesta"],
    }).encode("utf-8")

    try:
        req = urllib.request.Request(
            f"https://api.github.com/repos/{GITHUB_REPO}/issues",
            data=payload,
            method="POST",
            headers={
                "User-Agent": "MutualFam-Backend",
                "Accept": "application/vnd.github+json",
                "Authorization": f"Bearer {gh_token}",
                "Content-Type": "application/json",
            },
        )
        with urllib.request.urlopen(req, timeout=6) as response:
            created = json.loads(response.read().decode("utf-8"))
            num = created.get("number")
            if num:
                # Invalidar caché para que aparezca de inmediato
                _issues_cache["timestamp"] = 0
                return int(num)
    except Exception as e:
        logger.warning(f"[GitHubIssues] Error creando issue en GitHub: {e}")
    return None

