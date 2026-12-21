import base64
import json
import logging
import os
import threading
import time
import urllib.request
from typing import Dict, List, Optional

logger = logging.getLogger(__name__)

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts"

_vapid_cache: Optional[Dict[str, str]] = None


def _get_vapid_keys_path() -> str:
    if os.path.isdir("/app/data"):
        return "/app/data/vapid_keys.json"
    local_data = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "data"))
    if os.path.isdir(local_data):
        return os.path.join(local_data, "vapid_keys.json")
    return os.path.join(os.path.dirname(__file__), "vapid_keys.json")


def get_vapid_keys() -> Optional[Dict[str, str]]:
    """
    Retorna {"public_key": <base64url 65-byte>, "private_key": <PEM>, "subject": "mailto:..."}.
    1) Usa VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY desde variables de entorno si están configuradas.
    2) Si no, lee o genera automáticamente un par ECDSA P-256 persistente en /app/data/vapid_keys.json.
    """
    global _vapid_cache
    if _vapid_cache:
        return _vapid_cache

    subject = (os.getenv("VAPID_SUBJECT") or "mailto:mutualfam@gmail.com").strip()
    env_pub = (os.getenv("VAPID_PUBLIC_KEY") or "").strip()
    env_priv = (os.getenv("VAPID_PRIVATE_KEY") or "").strip()
    if env_pub and env_priv:
        _vapid_cache = {
            "public_key": env_pub,
            "private_key": env_priv.replace("\\n", "\n"),
            "subject": subject,
        }
        return _vapid_cache

    path = _get_vapid_keys_path()
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if data.get("public_key") and data.get("private_key"):
                _vapid_cache = {
                    "public_key": data["public_key"],
                    "private_key": data["private_key"],
                    "subject": data.get("subject") or subject,
                }
                return _vapid_cache
        except Exception as e:
            logger.warning(f"[WebPush] Error leyendo claves VAPID en disco: {e}")

    # Generar par ECDSA P-256 persistente automáticamente usando cryptography
    try:
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives import serialization

        private_key = ec.generate_private_key(ec.SECP256R1())
        private_pem = private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        ).decode("utf-8")
        public_raw = private_key.public_key().public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint,
        )
        public_b64 = base64.urlsafe_b64encode(public_raw).decode("ascii").rstrip("=")

        keys_obj = {
            "public_key": public_b64,
            "private_key": private_pem,
            "subject": subject,
        }
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(keys_obj, f)
        except Exception as write_err:
            logger.warning(f"[WebPush] No se pudo persistir vapid_keys.json: {write_err}")

        _vapid_cache = keys_obj
        print("🔑 [WebPush] Claves VAPID generadas y listas para Android/iOS PWA.", flush=True)
        return _vapid_cache
    except Exception as exc:
        logger.error(f"[WebPush] No se pudieron generar claves VAPID: {exc}")
        return None


def _send_web_push_subscriptions(subs_snapshot: List[dict], title: str, body: str, data: Optional[dict] = None):
    """Envía notificaciones Web Push en hilo en segundo plano y limpia suscripciones expiradas (404/410)."""
    if not subs_snapshot:
        return

    keys = get_vapid_keys()
    if not keys:
        return

    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        logger.warning("[WebPush] pywebpush no está instalado; se omite envío Web Push.")
        return

    payload_json = json.dumps({
        "title": title,
        "body": body,
        "icon": "/logo.png",
        "badge": "/favicon.png",
        "data": data or {},
    }, ensure_ascii=False)

    def _worker():
        expired_ids: List[int] = []
        sent_ok = 0
        for sub in subs_snapshot:
            try:
                webpush(
                    subscription_info={
                        "endpoint": sub["endpoint"],
                        "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
                    },
                    data=payload_json,
                    vapid_private_key=keys["private_key"],
                    vapid_claims={"sub": keys["subject"]},
                    ttl=86400,
                )
                sent_ok += 1
            except WebPushException as exc:
                status_code = getattr(getattr(exc, "response", None), "status_code", None)
                if status_code in (404, 410):
                    expired_ids.append(sub["id"])
                else:
                    logger.warning(f"[WebPush] Error entregando a sub {sub['id']} (HTTP {status_code}): {exc}")
            except Exception as exc:
                logger.warning(f"[WebPush] Error inesperado en sub {sub['id']}: {exc}")

        if sent_ok > 0:
            print(f"✅ [WEB PUSH] Entregadas {sent_ok}/{len(subs_snapshot)} notificaciones PWA.", flush=True)

        if expired_ids:
            try:
                from civiccore.core.database import SessionLocal
                from models import WebPushSubscription
                cleanup_db = SessionLocal()
                try:
                    cleanup_db.query(WebPushSubscription).filter(
                        WebPushSubscription.id.in_(expired_ids)
                    ).delete(synchronize_session=False)
                    cleanup_db.commit()
                    print(f"🧹 [WEB PUSH] Eliminadas {len(expired_ids)} suscripciones expiradas.", flush=True)
                finally:
                    cleanup_db.close()
            except Exception as cleanup_err:
                logger.warning(f"[WebPush] Error limpiando suscripciones expiradas: {cleanup_err}")

    threading.Thread(target=_worker, daemon=True).start()


def is_valid_expo_push_token(token: str) -> bool:
    """Verifica si el token tiene un formato válido de Expo Push."""
    if not token or not isinstance(token, str):
        return False
    return token.startswith("ExponentPushToken") or token.startswith("ExpoPushToken")


def _track_push_receipts(res_data: dict):
    """
    Consulta a Expo 4 segundos después de enviar para verificar si Google FCM
    entregó exitosamente el mensaje o si hubo un error (credenciales, dispositivo, etc.).
    """
    try:
        data = res_data.get("data", [])
        if isinstance(data, dict):
            data = [data]
        ids = [item.get("id") for item in data if isinstance(item, dict) and item.get("status") == "ok" and item.get("id")]
        if not ids:
            return

        def check():
            time.sleep(4)
            try:
                req = urllib.request.Request(
                    EXPO_RECEIPTS_URL,
                    data=json.dumps({"ids": ids}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "Accept": "application/json"},
                    method="POST"
                )
                with urllib.request.urlopen(req, timeout=10) as response:
                    receipts = json.loads(response.read().decode("utf-8")).get("data", {})
                    for rid, rinfo in receipts.items():
                        if rinfo.get("status") == "ok":
                            print(f"🎉 [PUSH RECIBO] ID {rid}: ¡Entregado exitosamente a Google FCM!", flush=True)
                        else:
                            print(f"❌ [PUSH RECIBO] ID {rid}: Error de entrega en Google FCM: {rinfo}", flush=True)
            except Exception as e:
                print(f"⚠️ [PUSH RECIBO] No se pudo verificar recibo: {e}", flush=True)

        threading.Thread(target=check, daemon=True).start()
    except Exception:
        pass


def send_push_notification(token: str, title: str, body: str, data: dict = None):
    """
    Envía una notificación push a un token específico usando la API REST de Expo.
    """
    if not is_valid_expo_push_token(token):
        logger.warning(f"Token de push inválido ignorado: {token}")
        return

    payload = {
        "to": token,
        "title": title,
        "body": body,
        "sound": "default",
        "channelId": "default",
        "priority": "high",
        "data": data or {}
    }

    try:
        req = urllib.request.Request(
            EXPO_PUSH_URL,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=10) as response:
            res_data = json.loads(response.read().decode("utf-8"))
            logger.info(f"Push enviada a {token}: {res_data}")
            print(f"✅ [PUSH NOTIFICACIÓN] Enviada a {token}: {res_data}", flush=True)
            _track_push_receipts(res_data)
    except Exception as exc:
        logger.error(f"Error enviando push notification a {token}: {exc}")
        print(f"❌ [PUSH NOTIFICACIÓN] Error enviando a {token}: {exc}", flush=True)


def notify_users(db, user_ids: list, title: str, body: str, data: dict = None):
    """
    Envía notificaciones push en paralelo a:
      1. Tokens Expo (Android APK)
      2. Suscripciones Web Push VAPID (PWA en Android Chrome e iOS Safari 16.4+)
    """
    from models import UserPushToken, WebPushSubscription
    if not user_ids:
        return

    print(f"🔔 [PUSH NOTIFICACIÓN] Para user_ids={user_ids} | Título: \"{title}\" | Mensaje: \"{body}\"", flush=True)

    # 1. Canal Web Push (PWA Android / iPhone)
    try:
        web_subs = db.query(WebPushSubscription).filter(WebPushSubscription.user_id.in_(user_ids)).all()
        if web_subs:
            subs_snapshot = [
                {"id": s.id, "endpoint": s.endpoint, "p256dh": s.p256dh, "auth": s.auth}
                for s in web_subs
            ]
            _send_web_push_subscriptions(subs_snapshot, title, body, data=data)
    except Exception as web_err:
        logger.warning(f"[WebPush] Error consultando suscripciones Web Push: {web_err}")

    # 2. Canal Expo Push (APK Android)
    tokens = db.query(UserPushToken).filter(UserPushToken.user_id.in_(user_ids)).all()
    if not tokens:
        return

    messages = []
    for t in tokens:
        if is_valid_expo_push_token(t.token):
            messages.append({
                "to": t.token,
                "title": title,
                "body": body,
                "sound": "default",
                "channelId": "default",
                "priority": "high",
                "data": data or {}
            })

    if not messages:
        return

    print(f"🚀 [PUSH NOTIFICACIÓN] Enviando {len(messages)} mensaje(s) a Expo Push Service...", flush=True)

    try:
        req = urllib.request.Request(
            EXPO_PUSH_URL,
            data=json.dumps(messages).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            method="POST"
        )
        with urllib.request.urlopen(req, timeout=10) as response:
            res_data = json.loads(response.read().decode("utf-8"))
            logger.info(f"Push notifications batch enviadas ({len(messages)} mensajes): {res_data}")
            print(f"✅ [PUSH NOTIFICACIÓN] Respuesta de Expo Push Service: {res_data}", flush=True)
            _track_push_receipts(res_data)
    except Exception as exc:
        logger.error(f"Error enviando push notifications batch: {exc}")
        print(f"❌ [PUSH NOTIFICACIÓN] Error enviando a Expo Push Service: {exc}", flush=True)
