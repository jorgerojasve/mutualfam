from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm, OAuth2PasswordBearer
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import Optional
from datetime import datetime, timedelta, timezone
import hashlib
import secrets
import re
import json

from civiccore.core.database import get_db
from civiccore.core.config import settings, is_qa_environment
from civiccore.modules.membership.models import User
from civiccore.core.auth import (
    verify_password,
    get_password_hash,
    create_access_token,
    create_refresh_token,
    decode_access_token,
)
from models import AccountRecoveryToken, UserPaymentConfig
from routers.membership import get_current_user
from services.email_service import (
    build_otp_email,
    send_transactional_email,
    send_password_changed_alert,
    record_sandbox_otp,
    get_sandbox_otp,
)

router = APIRouter()

OTP_EXPIRY_MINUTES = 15
OTP_RESEND_COOLDOWN_SECONDS = 60
OTP_MAX_PER_HOUR = 4
OTP_MAX_ATTEMPTS = 5
EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def _hash_otp(email: str, code: str, purpose: str) -> str:
    raw = f"{email.strip().lower()}:{purpose}:{code.strip()}:{settings.secret_key}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _normalize_identifier(raw: str) -> str:
    clean = (raw or "").strip().upper().replace(" ", "")
    if not clean:
        return ""
    if clean.isdigit():
        return f"V-{clean}"
    m = re.match(r"^([VEJGC])-?(\d+)$", clean)
    if m:
        return f"{m.group(1)}-{m.group(2)}"
    return clean


def _mask_email(email: str) -> str:
    parts = (email or "").strip().split("@")
    if len(parts) != 2:
        return "***"
    local, domain = parts[0], parts[1]
    if len(local) <= 2:
        masked_local = local[0] + "*" * max(2, len(local))
    elif len(local) <= 4:
        masked_local = local[0] + "***" + local[-1]
    else:
        masked_local = local[:2] + "***" + local[-2:]
    return f"{masked_local}@{domain}"


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "unknown")[:64]


def _check_otp_rate_limit(db: Session, user_id: int, purpose: str, bypass_cooldown: bool = False):
    now = _utcnow()
    one_hour_ago = now - timedelta(hours=1)
    recent_tokens = (
        db.query(AccountRecoveryToken)
        .filter(
            AccountRecoveryToken.user_id == user_id,
            AccountRecoveryToken.purpose == purpose,
            AccountRecoveryToken.created_at >= one_hour_ago,
        )
        .order_by(AccountRecoveryToken.created_at.desc())
        .all()
    )
    if len(recent_tokens) >= OTP_MAX_PER_HOUR and not bypass_cooldown:
        raise HTTPException(
            status_code=429,
            detail="Has alcanzado el límite de códigos por hora. Por favor espera unos minutos e intenta nuevamente.",
        )
    if recent_tokens and not bypass_cooldown:
        last_dt = _as_utc(recent_tokens[0].created_at)
        elapsed = (now - last_dt).total_seconds()
        if elapsed < OTP_RESEND_COOLDOWN_SECONDS:
            wait_sec = int(OTP_RESEND_COOLDOWN_SECONDS - elapsed) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Por favor espera {wait_sec} segundos antes de solicitar un nuevo código.",
            )


def _issue_and_send_otp(
    db: Session,
    user: User,
    purpose: str,
    target_email: str,
    ip_addr: str,
) -> dict:
    code = f"{secrets.randbelow(1000000):06d}"
    now = _utcnow()

    # Invalidar códigos anteriores sin usar del mismo propósito para este usuario
    db.query(AccountRecoveryToken).filter(
        AccountRecoveryToken.user_id == user.id,
        AccountRecoveryToken.purpose == purpose,
        AccountRecoveryToken.used_at.is_(None),
    ).update({"used_at": now})

    token_row = AccountRecoveryToken(
        user_id=user.id,
        purpose=purpose,
        target_email=target_email.strip().lower(),
        code_hash=_hash_otp(target_email, code, purpose),
        attempts=0,
        max_attempts=OTP_MAX_ATTEMPTS,
        expires_at=now + timedelta(minutes=OTP_EXPIRY_MINUTES),
        requester_ip=ip_addr,
    )
    db.add(token_row)
    db.commit()

    if is_qa_environment():
        record_sandbox_otp(target_email, purpose, code)

    subject, html_body, text_body = build_otp_email(user.first_name, code, purpose)
    return send_transactional_email(target_email, subject, html_body, text_body)


def _verify_otp_token(db: Session, user_id: int, target_email: str, purpose: str, code: str) -> AccountRecoveryToken:
    now = _utcnow()
    clean_code = (code or "").strip()
    if not clean_code.isdigit() or len(clean_code) != 6:
        raise HTTPException(status_code=400, detail="El código debe tener exactamente 6 dígitos numéricos.")

    token_row = (
        db.query(AccountRecoveryToken)
        .filter(
            AccountRecoveryToken.user_id == user_id,
            AccountRecoveryToken.purpose == purpose,
            AccountRecoveryToken.target_email == target_email.strip().lower(),
            AccountRecoveryToken.used_at.is_(None),
        )
        .order_by(AccountRecoveryToken.created_at.desc())
        .first()
    )

    if not token_row:
        raise HTTPException(status_code=400, detail="No hay un código activo. Solicita uno nuevo.")

    exp = _as_utc(token_row.expires_at)
    if exp and now > exp:
        token_row.used_at = now
        db.commit()
        raise HTTPException(status_code=400, detail="El código ha expirado. Solicita un nuevo código.")

    if token_row.attempts >= token_row.max_attempts:
        token_row.used_at = now
        db.commit()
        raise HTTPException(
            status_code=400,
            detail="El código fue invalidado tras superar el máximo de intentos fallidos. Solicita uno nuevo.",
        )

    expected_hash = _hash_otp(target_email, clean_code, purpose)
    if not secrets.compare_digest(token_row.code_hash, expected_hash):
        token_row.attempts = (token_row.attempts or 0) + 1
        remaining = max(0, token_row.max_attempts - token_row.attempts)
        if remaining == 0:
            token_row.used_at = now
            db.commit()
            raise HTTPException(
                status_code=400,
                detail="Código incorrecto. Se agotaron los 5 intentos y el código fue invalidado; solicita uno nuevo.",
            )
        db.commit()
        raise HTTPException(
            status_code=400,
            detail=f"Código incorrecto. Te quedan {remaining} intento(s).",
        )

    token_row.used_at = now
    db.commit()
    return token_row


@router.post("/login")
def login(form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    email_clean = (form_data.username or "").strip().lower()
    user = db.query(User).filter(func.lower(User.email) == email_clean).first()
    if not user or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email o contraseña incorrectos",
            headers={"WWW-Authenticate": "Bearer"},
        )

    access_token = create_access_token(data={"sub": str(user.id)})
    refresh_token = create_refresh_token(data={"sub": str(user.id)})
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
    }


@router.post("/refresh")
def refresh_token(
    token: str = Depends(OAuth2PasswordBearer(tokenUrl="api/v1/auth/login")),
    db: Session = Depends(get_db),
):
    payload = decode_access_token(token)
    if not payload or payload.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")

    user_id = payload.get("sub")
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token payload")

    user = db.query(User).filter(User.id == int(user_id)).first() if str(user_id).isdigit() else None
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario no encontrado")

    if user.password_changed_at:
        token_iat = payload.get("iat")
        pw_ts = int(_as_utc(user.password_changed_at).timestamp())
        if token_iat is None or int(token_iat) < (pw_ts - 1):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Tu sesión fue cerrada porque la contraseña se actualizó. Inicia sesión nuevamente.",
            )

    new_access_token = create_access_token(data={"sub": str(user.id)})
    return {"access_token": new_access_token, "token_type": "bearer"}


# ============================================================
# PILAR 1: RECUPERACIÓN DE CONTRASEÑA POR OTP AL CORREO
# ============================================================

class ForgotPasswordRequest(BaseModel):
    email: str


@router.post("/forgot-password")
def forgot_password(req: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    email_clean = (req.email or "").strip().lower()
    if not EMAIL_REGEX.match(email_clean):
        raise HTTPException(status_code=400, detail="Por favor ingresa un correo electrónico válido.")

    neutral_msg = (
        "Si el correo está registrado en Mutual Familiar, te enviamos un código de 6 dígitos "
        "(válido por 15 minutos). Revisa también tu carpeta de Spam o Promociones."
    )

    user = db.query(User).filter(func.lower(User.email) == email_clean).first()
    if not user:
        return {"message": neutral_msg, "email_masked": _mask_email(email_clean)}

    bypass = is_qa_environment() and request.headers.get("X-Bypass-Rate-Limit") == "true"
    _check_otp_rate_limit(db, user.id, "password_reset", bypass_cooldown=bypass)
    _issue_and_send_otp(db, user, "password_reset", user.email, _client_ip(request))
    return {"message": neutral_msg, "email_masked": _mask_email(user.email)}


class ResetPasswordRequest(BaseModel):
    email: str
    code: str
    new_password: str


@router.post("/reset-password")
def reset_password(req: ResetPasswordRequest, db: Session = Depends(get_db)):
    email_clean = (req.email or "").strip().lower()
    if not EMAIL_REGEX.match(email_clean):
        raise HTTPException(status_code=400, detail="Correo electrónico inválido.")
    if not req.new_password or len(req.new_password) < 6:
        raise HTTPException(status_code=400, detail="La nueva contraseña debe tener al menos 6 caracteres.")

    user = db.query(User).filter(func.lower(User.email) == email_clean).first()
    if not user:
        raise HTTPException(status_code=400, detail="Código inválido o expirado.")

    _verify_otp_token(db, user.id, user.email, "password_reset", req.code)

    now = _utcnow()
    user.hashed_password = get_password_hash(req.new_password)
    user.password_changed_at = now
    if not user.email_verified:
        user.email_verified = True
        user.email_verified_at = now
    db.commit()

    try:
        send_password_changed_alert(user.email, user.first_name)
    except Exception:
        pass

    return {"message": "Contraseña actualizada exitosamente. Ya puedes iniciar sesión con tu nueva clave."}


# ============================================================
# PILAR 2: RECORDATORIO DE CORREO OLVIDADO POR CÉDULA
# ============================================================

class LookupEmailHintRequest(BaseModel):
    identifier: str


@router.post("/lookup-email-hint")
def lookup_email_hint(req: LookupEmailHintRequest, db: Session = Depends(get_db)):
    norm = _normalize_identifier(req.identifier)
    digits_only = re.sub(r"\D", "", norm)
    if not digits_only or len(digits_only) < 5:
        raise HTTPException(status_code=400, detail="Ingresa un número de cédula válido (mínimo 5 dígitos).")

    user = db.query(User).filter(func.upper(User.identifier) == norm).first()
    if not user:
        # Fallback: buscar sin guión (ej. V12345678) o en UserPaymentConfig de cuentas anteriores
        alt_no_dash = norm.replace("-", "")
        user = db.query(User).filter(func.upper(User.identifier).in_([alt_no_dash, digits_only])).first()

    if not user:
        cfgs = db.query(UserPaymentConfig).all()
        for cfg in cfgs:
            try:
                pm = json.loads(cfg.payment_methods_json or "{}")
                for method_key in ("Pago Móvil", "Transferencia Bancaria"):
                    ced = _normalize_identifier((pm.get(method_key) or {}).get("cedula") or "")
                    if ced == norm or re.sub(r"\D", "", ced) == digits_only:
                        candidate = db.query(User).filter(User.id == cfg.user_id).first()
                        if candidate:
                            user = candidate
                            if not user.identifier:
                                user.identifier = norm
                                db.commit()
                            break
            except Exception:
                continue
            if user:
                break

    if not user:
        return {
            "found": False,
            "message": "No encontramos ninguna cuenta asociada a esa cédula. Verifica el prefijo (V/E) y los dígitos.",
        }

    return {
        "found": True,
        "email_hint": _mask_email(user.email),
        "message": f"Encontramos una cuenta registrada con el correo {_mask_email(user.email)}.",
    }


# ============================================================
# PILAR 3: VERIFICACIÓN DE CORREO Y SEGURIDAD DESDE PERFIL
# ============================================================

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


@router.post("/change-password")
def change_password(
    req: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(req.current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="La contraseña actual es incorrecta.")
    if not req.new_password or len(req.new_password) < 6:
        raise HTTPException(status_code=400, detail="La nueva contraseña debe tener al menos 6 caracteres.")
    if req.current_password == req.new_password:
        raise HTTPException(status_code=400, detail="La nueva contraseña debe ser diferente a la actual.")

    now = _utcnow()
    current_user.hashed_password = get_password_hash(req.new_password)
    current_user.password_changed_at = now
    db.commit()

    try:
        send_password_changed_alert(current_user.email, current_user.first_name)
    except Exception:
        pass

    # Emitir nuevos tokens frescos para mantener activa únicamente esta sesión
    new_access = create_access_token(data={"sub": str(current_user.id)})
    new_refresh = create_refresh_token(data={"sub": str(current_user.id)})
    return {
        "message": "Contraseña actualizada exitosamente.",
        "access_token": new_access,
        "refresh_token": new_refresh,
    }


class SendEmailVerificationRequest(BaseModel):
    new_email: Optional[str] = None


@router.post("/send-email-verification")
def send_email_verification(
    req: SendEmailVerificationRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    target_email = (req.new_email or current_user.email).strip().lower()
    if not EMAIL_REGEX.match(target_email):
        raise HTTPException(status_code=400, detail="Ingresa un correo electrónico válido.")

    is_change = target_email != (current_user.email or "").strip().lower()
    if is_change:
        existing = db.query(User).filter(func.lower(User.email) == target_email, User.id != current_user.id).first()
        if existing:
            raise HTTPException(status_code=400, detail="Ese correo electrónico ya está registrado en otra cuenta.")
    elif current_user.email_verified:
        return {"message": "Tu correo electrónico ya se encuentra verificado.", "already_verified": True}

    purpose = "email_change" if is_change else "email_verify"
    bypass = is_qa_environment() and request.headers.get("X-Bypass-Rate-Limit") == "true"
    _check_otp_rate_limit(db, current_user.id, purpose, bypass_cooldown=bypass)
    delivery = _issue_and_send_otp(db, current_user, purpose, target_email, _client_ip(request))
    sent = bool(delivery.get("sent"))

    return {
        "message": (
            f"Enviamos un código de 6 dígitos a {_mask_email(target_email)}. Revisa tu bandeja o carpeta de Spam."
            if sent
            else "Se generó el código, pero el servicio de envío de correos aún no está configurado en el servidor."
        ),
        "target_email": target_email,
        "purpose": purpose,
        "email_sent": sent,
        "cooldown_seconds": OTP_RESEND_COOLDOWN_SECONDS,
    }


class ConfirmEmailRequest(BaseModel):
    code: str
    new_email: Optional[str] = None


@router.post("/confirm-email")
def confirm_email(
    req: ConfirmEmailRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    target_email = (req.new_email or current_user.email).strip().lower()
    is_change = target_email != (current_user.email or "").strip().lower()
    purpose = "email_change" if is_change else "email_verify"

    if is_change:
        existing = db.query(User).filter(func.lower(User.email) == target_email, User.id != current_user.id).first()
        if existing:
            raise HTTPException(status_code=400, detail="Ese correo electrónico ya está en uso.")

    _verify_otp_token(db, current_user.id, target_email, purpose, req.code)

    now = _utcnow()
    if is_change:
        current_user.email = target_email
    current_user.email_verified = True
    current_user.email_verified_at = now
    db.commit()

    return {
        "message": "Correo electrónico verificado correctamente.",
        "email": current_user.email,
        "email_verified": True,
    }


class UpdateIdentifierRequest(BaseModel):
    identifier: str


@router.post("/update-identifier")
def update_identifier(
    req: UpdateIdentifierRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    norm = _normalize_identifier(req.identifier)
    digits_only = re.sub(r"\D", "", norm)
    if not digits_only or len(digits_only) < 5:
        raise HTTPException(status_code=400, detail="Ingresa una cédula válida (prefijo V o E y al menos 5 dígitos).")

    current_user.identifier = norm
    db.commit()
    return {"message": "Cédula actualizada correctamente.", "identifier": norm}


@router.get("/sandbox-last-otp")
def sandbox_last_otp(email: str):
    """Exclusivo para pruebas E2E automatizadas en entorno QA/Sandbox. Retorna 404 en Producción."""
    if not is_qa_environment():
        raise HTTPException(status_code=404, detail="Not found")
    item = get_sandbox_otp(email)
    if not item:
        raise HTTPException(status_code=404, detail="No hay OTP registrado en sandbox para este correo")
    return item
