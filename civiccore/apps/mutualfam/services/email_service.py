"""
Servicio de correo transaccional con soporte dual:
1. Brevo HTTP API (recomendado: 300 correos/día gratis vía HTTPS, sin bloqueo de puerto 25).
2. SMTP TLS estándar (ej. Gmail con Contraseña de Aplicación vía puerto 587 o 465).

En entorno QA/Sandbox guarda el último OTP en memoria para permitir
pruebas E2E automatizadas sin consumir cuota externa.
"""
import os
import json
import smtplib
import ssl
import logging
import urllib.request
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

# Almacén temporal en memoria exclusivo para QA/Sandbox (pruebas E2E)
_sandbox_otp_store = {}


def record_sandbox_otp(email: str, purpose: str, code: str):
    key = (email or "").strip().lower()
    if not key:
        return
    _sandbox_otp_store[key] = {
        "email": key,
        "purpose": purpose,
        "code": code,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }


def get_sandbox_otp(email: str):
    key = (email or "").strip().lower()
    return _sandbox_otp_store.get(key)


def _get_sender_info():
    sender_email = (
        os.getenv("EMAIL_SENDER")
        or os.getenv("SMTP_USER")
        or os.getenv("LIMIT_CONTACT_EMAIL")
        or "mutualfam@gmail.com"
    ).strip()
    sender_name = os.getenv("EMAIL_SENDER_NAME", "Mutual Familiar").strip()
    return sender_email, sender_name


def _send_via_brevo(to_email: str, subject: str, html_body: str, text_body: str) -> tuple[bool, str]:
    api_key = (os.getenv("BREVO_API_KEY") or "").strip()
    if not api_key:
        return False, "BREVO_API_KEY no configurada"

    sender_email, sender_name = _get_sender_info()
    payload = {
        "sender": {"name": sender_name, "email": sender_email},
        "to": [{"email": to_email}],
        "subject": subject,
        "htmlContent": html_body,
        "textContent": text_body,
    }
    try:
        req = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "api-key": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            if 200 <= resp.status < 300:
                return True, "brevo"
            return False, f"Brevo HTTP {resp.status}"
    except Exception as exc:
        logger.warning(f"Error enviando correo via Brevo a {to_email}: {exc}")
        return False, str(exc)


def _send_via_smtp(to_email: str, subject: str, html_body: str, text_body: str) -> tuple[bool, str]:
    smtp_user = (os.getenv("SMTP_USER") or os.getenv("GMAIL_USER") or "").strip()
    smtp_pass = (os.getenv("SMTP_PASSWORD") or os.getenv("GMAIL_APP_PASSWORD") or "").strip()
    if not smtp_user or not smtp_pass:
        return False, "Credenciales SMTP no configuradas"

    smtp_host = (os.getenv("SMTP_HOST") or "smtp.gmail.com").strip()
    smtp_port = int(os.getenv("SMTP_PORT", "587"))
    sender_email, sender_name = _get_sender_info()
    from_addr = f"{sender_name} <{sender_email}>"

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = to_email
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    try:
        context = ssl.create_default_context()
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=12, context=context) as server:
                server.login(smtp_user, smtp_pass)
                server.sendmail(sender_email, [to_email], msg.as_string())
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as server:
                server.ehlo()
                server.starttls(context=context)
                server.ehlo()
                server.login(smtp_user, smtp_pass)
                server.sendmail(sender_email, [to_email], msg.as_string())
        return True, "smtp"
    except Exception as exc:
        logger.warning(f"Error enviando correo via SMTP ({smtp_host}:{smtp_port}) a {to_email}: {exc}")
        return False, str(exc)


def send_transactional_email(to_email: str, subject: str, html_body: str, text_body: str) -> dict:
    """
    Intenta enviar el correo primero con Brevo HTTP API y, si no está configurado o falla,
    hace fallback automático a SMTP TLS (ej. Gmail App Password).
    """
    ok, info = _send_via_brevo(to_email, subject, html_body, text_body)
    if ok:
        return {"sent": True, "provider": info}

    ok_smtp, info_smtp = _send_via_smtp(to_email, subject, html_body, text_body)
    if ok_smtp:
        return {"sent": True, "provider": info_smtp}

    logger.warning(
        f"[EMAIL] No se pudo entregar correo a {to_email}. Brevo=({info}) | SMTP=({info_smtp})"
    )
    return {"sent": False, "provider": "none", "error": f"Brevo: {info}; SMTP: {info_smtp}"}


def build_otp_email(first_name: str, code: str, purpose: str) -> tuple[str, str, str]:
    name = (first_name or "familiar").strip()
    if purpose == "password_reset":
        subject = f"Código {code} — Recupera tu contraseña en Mutual Familiar"
        headline = "Recuperación de contraseña"
        intro = (
            f"Hola {name}, recibimos una solicitud para restablecer la contraseña de tu cuenta en "
            f"<strong>Mutual Familiar</strong>. Ingresa este código de 6 dígitos en la aplicación:"
        )
        disclaimer = "Si tú no solicitaste este cambio, puedes ignorar este correo con tranquilidad; tu contraseña actual seguirá intacta."
    elif purpose == "email_change":
        subject = f"Código {code} — Confirma tu nuevo correo en Mutual Familiar"
        headline = "Confirmación de nuevo correo"
        intro = (
            f"Hola {name}, estás actualizando el correo asociado a tu cuenta en "
            f"<strong>Mutual Familiar</strong>. Ingresa este código de 6 dígitos para confirmar:"
        )
        disclaimer = "Si no solicitaste este cambio, ignora este mensaje."
    else:
        subject = f"Código {code} — Verifica tu correo en Mutual Familiar"
        headline = "Verificación de correo electrónico"
        intro = (
            f"Hola {name}, para proteger tu cuenta de <strong>Mutual Familiar</strong> y poder "
            f"recuperarla fácilmente si alguna vez olvidas tu contraseña, ingresa este código en la app:"
        )
        disclaimer = "Este código vence en 15 minutos y solo puede utilizarse una vez."

    html_body = f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background:#0f172a; padding:24px; color:#f8fafc;">
      <div style="max-width:480px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-radius:14px; padding:24px;">
        <h2 style="margin:0 0 12px 0; color:#38bdf8; font-size:20px;">🛡️ Mutual Familiar</h2>
        <h3 style="margin:0 0 12px 0; color:#f8fafc; font-size:17px;">{headline}</h3>
        <p style="margin:0 0 18px 0; color:#cbd5e1; font-size:14px; line-height:1.5;">{intro}</p>
        <div style="background:#0f172a; border:1px solid #38bdf8; border-radius:10px; padding:16px; text-align:center; margin-bottom:18px;">
          <span style="font-size:32px; font-weight:800; letter-spacing:8px; color:#38bdf8;">{code}</span>
        </div>
        <p style="margin:0 0 8px 0; color:#94a3b8; font-size:12px;">⏱️ Este código es válido por <strong>15 minutos</strong> (máximo 5 intentos).</p>
        <p style="margin:0; color:#94a3b8; font-size:12px; line-height:1.4;">{disclaimer}</p>
      </div>
    </div>
    """
    text_body = (
        f"Mutual Familiar — {headline}\n\n"
        f"Hola {name}, tu código de 6 dígitos es: {code}\n"
        f"Válido por 15 minutos (máximo 5 intentos).\n\n"
        f"{disclaimer}\n"
    )
    return subject, html_body, text_body


def send_password_changed_alert(to_email: str, first_name: str):
    name = (first_name or "familiar").strip()
    subject = "Alerta de seguridad — Tu contraseña de Mutual Familiar fue actualizada"
    html_body = f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background:#0f172a; padding:24px; color:#f8fafc;">
      <div style="max-width:480px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-radius:14px; padding:24px;">
        <h2 style="margin:0 0 12px 0; color:#10b981; font-size:20px;">✅ Contraseña actualizada</h2>
        <p style="margin:0 0 12px 0; color:#cbd5e1; font-size:14px; line-height:1.5;">
          Hola {name}, te confirmamos que la contraseña de tu cuenta en <strong>Mutual Familiar</strong> fue actualizada correctamente y se cerraron las sesiones anteriores por seguridad.
        </p>
        <p style="margin:0; color:#94a3b8; font-size:12px; line-height:1.4;">
          Si no reconoces esta actividad, restablece tu contraseña de inmediato o escríbenos a mutualfam@gmail.com.
        </p>
      </div>
    </div>
    """
    text_body = (
        f"Hola {name},\n\n"
        "Tu contraseña de Mutual Familiar fue actualizada correctamente y se cerraron las sesiones anteriores por seguridad.\n"
        "Si no reconoces esta actividad, restablece tu contraseña de inmediato o escríbenos a mutualfam@gmail.com.\n"
    )
    return send_transactional_email(to_email, subject, html_body, text_body)
