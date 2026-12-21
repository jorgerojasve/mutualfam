from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from typing import Optional
from sqlalchemy.orm import Session
from civiccore.core.database import get_db
from civiccore.modules.membership.models import User, OrganizationMembership, Organization, OrganizationInvite, InviteStatus, MemberStatus
from civiccore.core.auth import get_password_hash
import uuid
import secrets
from datetime import datetime, timedelta, timezone

from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from civiccore.core.config import settings
import os

router = APIRouter()
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/v1/auth/login")

def utcnow():
    return datetime.now(timezone.utc)

# --- Códigos de invitación cortos y legibles ---
# Alfabeto sin caracteres ambiguos (0/O, 1/I/L) para que se puedan dictar y escribir a mano.
INVITE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
INVITE_CODE_LENGTH = 8  # 31^8 ≈ 8.5e11 combinaciones

def generate_invite_code(db: Session) -> str:
    for _ in range(10):
        code = "".join(secrets.choice(INVITE_CODE_ALPHABET) for _ in range(INVITE_CODE_LENGTH))
        if not db.query(OrganizationInvite).filter(OrganizationInvite.token == code).first():
            return code
    raise HTTPException(status_code=500, detail="No se pudo generar un código de invitación único")

def extract_invite_candidate(raw: str) -> str:
    """Acepta el código, el token antiguo o el enlace completo pegado por el usuario."""
    text = (raw or "").strip()
    if "token=" in text:
        text = text.split("token=", 1)[1].split("&", 1)[0]
    elif "join/" in text:
        text = text.split("join/", 1)[1].split("?", 1)[0]
    return text.strip().strip("/")

def find_invite(db: Session, raw: str):
    candidate = extract_invite_candidate(raw)
    if not candidate:
        return None
    # 1) Coincidencia exacta (tokens antiguos token_urlsafe son sensibles a mayúsculas)
    invite = db.query(OrganizationInvite).filter(OrganizationInvite.token == candidate).first()
    if invite:
        return invite
    # 2) Código corto normalizado: sin espacios/guiones y en mayúsculas
    compact = candidate.replace("-", "").replace(" ", "").upper()
    if len(compact) == INVITE_CODE_LENGTH and all(c in INVITE_CODE_ALPHABET for c in compact):
        return db.query(OrganizationInvite).filter(OrganizationInvite.token == compact).first()
    return None

def format_invite_code(code: str) -> str:
    if len(code) == INVITE_CODE_LENGTH:
        return f"{code[:4]}-{code[4:]}"
    return code

def invite_is_expired(invite: OrganizationInvite, db: Session) -> bool:
    """Las invitaciones directas del fundador viven solo durante el período de gracia.
    Para invitaciones antiguas sin expires_at se usa el período de gracia de la mutual,
    salvo las creadas por una propuesta de gobernanza (proposal_id)."""
    expires_at = invite.expires_at
    if expires_at is None and invite.proposal_id is None:
        org = db.query(Organization).filter(Organization.id == invite.organization_id).first()
        expires_at = org.grace_period_ends_at if org else None
    if not expires_at:
        return False
    exp = expires_at.replace(tzinfo=timezone.utc) if expires_at.tzinfo is None else expires_at
    return utcnow() > exp

def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    credentials_exception = HTTPException(status_code=401, detail="No se pudo validar las credenciales")
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[settings.algorithm])
        user_id: str = payload.get("sub")
        if user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise credentials_exception

    if user.password_changed_at:
        token_iat = payload.get("iat")
        pw_dt = user.password_changed_at.replace(tzinfo=timezone.utc) if user.password_changed_at.tzinfo is None else user.password_changed_at
        if token_iat is not None and int(token_iat) < (int(pw_dt.timestamp()) - 1):
            raise HTTPException(status_code=401, detail="Sesión expirada por cambio de contraseña. Inicia sesión nuevamente.")
    return user

def get_current_org_member(request: Request, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    org_id = request.headers.get("X-Organization-ID")
    if not org_id:
        return {"user": current_user, "membership": None, "organization": None}
        
    membership = db.query(OrganizationMembership).filter(
        OrganizationMembership.user_id == current_user.id,
        OrganizationMembership.organization_id == int(org_id)
    ).first()
    
    if not membership:
        raise HTTPException(status_code=403, detail="No perteneces a esta mutual")
    if membership.status == MemberStatus.EXPELLED:
        raise HTTPException(status_code=403, detail="Tu membresía en esta mutual ha sido revocada por decisión de la asamblea.")
        
    org = db.query(Organization).filter(Organization.id == int(org_id)).first()
    return {"user": current_user, "membership": membership, "organization": org}

class RegisterRequest(BaseModel):
    email: str
    password: str
    full_name: Optional[str] = None
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    identifier: Optional[str] = None
    phone: Optional[str] = None

@router.post("/register")
def register(req: RegisterRequest, db: Session = Depends(get_db)):
    from sqlalchemy import func
    email_clean = (req.email or "").strip().lower()
    user = db.query(User).filter(func.lower(User.email) == email_clean).first()
    if user:
        raise HTTPException(status_code=400, detail="El email ya está registrado")
    
    hashed_pw = get_password_hash(req.password)
    
    first_name = (req.first_name or "").strip()
    last_name = (req.last_name or "").strip()
    
    if not first_name and req.full_name:
        parts = req.full_name.strip().split(" ", 1)
        first_name = parts[0]
        last_name = parts[1] if len(parts) > 1 else ""
    elif not last_name and not req.full_name and first_name:
        parts = first_name.split(" ", 1)
        first_name = parts[0]
        last_name = parts[1] if len(parts) > 1 else ""

    if not first_name:
        first_name = req.email.split("@")[0]

    clean_identifier = (req.identifier or "").strip().upper().replace(" ", "")
    if clean_identifier:
        if clean_identifier.isdigit():
            clean_identifier = f"V-{clean_identifier}"
        elif len(clean_identifier) > 1 and clean_identifier[0] in ("V", "E", "J", "G", "C") and clean_identifier[1] != "-":
            clean_identifier = f"{clean_identifier[0]}-{clean_identifier[1:]}"

    new_user = User(
        email=req.email.strip().lower(),
        hashed_password=hashed_pw,
        first_name=first_name,
        last_name=last_name,
        phone=req.phone or "",
        identifier=clean_identifier or None,
        email_verified=False,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    return {"message": "Usuario registrado exitosamente", "user_id": new_user.id}

from services.limits import (
    check_can_create_organization,
    check_can_join_organization,
    check_can_create_invite,
    get_max_members_per_mutual,
)

class CreateOrgRequest(BaseModel):
    name: str
    description: str = ""

@router.get("/organizations/can-create")
def can_create_organization(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    try:
        check_can_create_organization(db, current_user)
        return {"can_create": True}
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
        return {
            "can_create": False,
            "code": detail.get("code", "LIMIT_MUTUALS"),
            "message": detail.get("message", "Has alcanzado el límite permitido para crear mutuales."),
            "contact_email": detail.get("contact_email", "mutualfam@gmail.com"),
        }

@router.post("/organizations/create")
def create_organization(req: CreateOrgRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Regla 1: Validar si el usuario puede crear una nueva mutual
    check_can_create_organization(db, current_user)

    org = Organization(
        name=req.name, 
        description=req.description,
        founder_user_id=current_user.id,
        grace_period_ends_at=utcnow() + timedelta(hours=24)
    )
    db.add(org)
    db.commit()
    db.refresh(org)
    
    membership = OrganizationMembership(
        user_id=current_user.id,
        organization_id=org.id,
        role="founder",
        status=MemberStatus.ACTIVE
    )
    db.add(membership)
    db.commit()
    
    return {"message": "Mutual creada", "organization_id": org.id}

@router.post("/organizations/{org_id}/invites")
def create_invite(org_id: int, current_org_member: dict = Depends(get_current_org_member), db: Session = Depends(get_db)):
    membership = current_org_member["membership"]
    org = current_org_member["organization"]
    
    if not membership or membership.role != "founder":
        raise HTTPException(status_code=403, detail="Solo el fundador puede invitar directamente")
        
    if not org.grace_period_ends_at or utcnow() > org.grace_period_ends_at.replace(tzinfo=timezone.utc):
        raise HTTPException(status_code=403, detail="El período de gracia de 24 horas ha expirado. Debe proponerse en asamblea.")

    # Regla 2: Validar si la mutual ya llegó a su capacidad máxima antes de emitir invitación
    check_can_create_invite(db, org.id)
        
    token = generate_invite_code(db)
    invite = OrganizationInvite(
        organization_id=org.id,
        created_by_user_id=current_org_member["user"].id,
        token=token,
        max_uses=1,  # Las invitaciones son estrictamente únicas y de un solo uso por persona
        expires_at=org.grace_period_ends_at,
        status=InviteStatus.ACTIVE
    )
    db.add(invite)
    db.commit()
    
    return {"token": token, "code": format_invite_code(token), "expires_at": invite.expires_at}

class JoinRequest(BaseModel):
    token: str

@router.post("/organizations/join")
def join_organization(req: JoinRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    invite = find_invite(db, req.token)
    
    if not invite:
        raise HTTPException(status_code=404, detail="Invitación no encontrada")
        
    existing_membership = db.query(OrganizationMembership).filter(
        OrganizationMembership.user_id == current_user.id,
        OrganizationMembership.organization_id == invite.organization_id
    ).first()
    
    if existing_membership and existing_membership.status == MemberStatus.ACTIVE:
        return {"message": "Ya eres miembro de esta mutual", "organization_id": invite.organization_id}

    # Validar si esta invitación ya fue consumida por otro usuario
    used_by_other = db.query(OrganizationMembership).filter(
        OrganizationMembership.invited_by_token == invite.token,
        OrganizationMembership.user_id != current_user.id
    ).first()
    
    if (invite.max_uses and invite.uses_count >= invite.max_uses) or used_by_other or invite.status == InviteStatus.USED:
        raise HTTPException(
            status_code=400,
            detail="Esta invitación ya fue utilizada por otra persona. Comunícate con el fundador de la mutual para que te genere una nueva invitación."
        )

    if invite.status != InviteStatus.ACTIVE:
        raise HTTPException(status_code=400, detail="Invitación inválida o inactiva")
        
    if invite_is_expired(invite, db):
        raise HTTPException(status_code=400, detail="Invitación expirada. Pídele a quien te invitó que te envíe una nueva.")

    # Regla 2: Validar si la mutual ya alcanzó su límite máximo de miembros
    check_can_join_organization(db, invite.organization_id)

    # Si la invitación está vinculada a una propuesta de ingreso de asamblea
    if invite.proposal_id:
        from civiccore.modules.governance.models import Proposal, ProposalStatus
        proposal = db.query(Proposal).filter(Proposal.id == invite.proposal_id).first()
        if not proposal:
            raise HTTPException(status_code=400, detail="Propuesta de admisión asociada no encontrada")
            
        if proposal.status in [ProposalStatus.REJECTED]:
            raise HTTPException(status_code=400, detail="Esta invitación pertenece a una propuesta que fue rechazada en la asamblea familiar.")
            
        if proposal.status == ProposalStatus.APPROVED:
            # La asamblea ya aprobó el ingreso; activar inmediatamente
            invite.uses_count = (invite.uses_count or 0) + 1
            invite.status = InviteStatus.USED
            proposal.target_member_id = current_user.id
            extra = dict(proposal.extra_fields or {})
            extra["redeemed_by_user_id"] = current_user.id
            extra["redeemed_by_name"] = f"{current_user.first_name} {current_user.last_name}".strip()
            extra["redeemed_at"] = utcnow().isoformat()
            extra["member_joined"] = True
            proposal.extra_fields = extra

            if existing_membership:
                existing_membership.status = MemberStatus.ACTIVE
                existing_membership.role = "member"
            else:
                membership = OrganizationMembership(
                    user_id=current_user.id,
                    organization_id=invite.organization_id,
                    role="member",
                    status=MemberStatus.ACTIVE,
                    invited_by_token=invite.token
                )
                db.add(membership)
            db.commit()

            try:
                from services.realtime import notify_org
                notify_org(invite.organization_id, "MIEMBRO_INGRESADO", {
                    "user_id": current_user.id,
                    "proposal_id": invite.proposal_id,
                    "name": f"{current_user.first_name} {current_user.last_name}".strip()
                })
                notify_org(invite.organization_id, "PROPUESTA_ACTUALIZADA", {
                    "proposal_id": invite.proposal_id,
                    "member_joined": True
                })
            except Exception as e:
                print(f"⚠️ [MEMBERSHIP] Error notificando ingreso: {e}", flush=True)

            return {
                "message": "¡Bienvenido a la mutual! Tu ingreso ha sido aprobado por la asamblea familiar.",
                "organization_id": invite.organization_id,
                "status": "ACTIVE"
            }
        elif proposal.status in [ProposalStatus.DEBATE, ProposalStatus.VOTING]:
            # La propuesta sigue en asamblea; registrar como PENDING y vincular cuenta del candidato
            invite.uses_count = (invite.uses_count or 0) + 1
            proposal.target_member_id = current_user.id
            extra = dict(proposal.extra_fields or {})
            extra["redeemed_by_user_id"] = current_user.id
            extra["redeemed_by_name"] = f"{current_user.first_name} {current_user.last_name}".strip()
            extra["redeemed_at"] = utcnow().isoformat()
            proposal.extra_fields = extra
            
            if not existing_membership:
                membership = OrganizationMembership(
                    user_id=current_user.id,
                    organization_id=invite.organization_id,
                    role="member",
                    status=MemberStatus.PENDING,
                    invited_by_token=invite.token
                )
                db.add(membership)
            else:
                existing_membership.status = MemberStatus.PENDING
                
            db.commit()
            return {
                "message": "Tu cuenta ha sido vinculada a la propuesta de asamblea. Cuando la asamblea apruebe la votación, tu membresía se activará automáticamente.",
                "organization_id": invite.organization_id,
                "status": "PENDING"
            }

    # Flujo regular de invitación directa (período de gracia)
    invite.uses_count = (invite.uses_count or 0) + 1
    if invite.max_uses and invite.uses_count >= invite.max_uses:
        invite.status = InviteStatus.USED
    
    if existing_membership:
        existing_membership.status = MemberStatus.ACTIVE
    else:
        membership = OrganizationMembership(
            user_id=current_user.id,
            organization_id=invite.organization_id,
            role="member",
            status=MemberStatus.ACTIVE,
            invited_by_token=invite.token
        )
        db.add(membership)
    db.commit()

    try:
        from services.realtime import notify_org
        notify_org(invite.organization_id, "MIEMBRO_INGRESADO", {
            "user_id": current_user.id,
            "name": f"{current_user.first_name} {current_user.last_name}".strip()
        })
    except Exception as e:
        print(f"⚠️ [MEMBERSHIP] Error notificando ingreso directo: {e}", flush=True)
    
    return {"message": "Te has unido exitosamente a la mutual", "organization_id": invite.organization_id, "status": "ACTIVE"}

@router.get("/me")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    active_memberships = db.query(OrganizationMembership).filter(
        OrganizationMembership.user_id == current_user.id,
        OrganizationMembership.status == MemberStatus.ACTIVE
    ).all()
    orgs = []
    for m in active_memberships:
        org = db.query(Organization).filter(Organization.id == m.organization_id).first()
        if not org:
            continue
        m_count = db.query(OrganizationMembership).filter(
            OrganizationMembership.organization_id == org.id,
            OrganizationMembership.status == MemberStatus.ACTIVE
        ).count()
        orgs.append({
            "id": org.id,
            "name": org.name,
            "role": m.role,
            "status": m.status,
            "grace_period_ends_at": org.grace_period_ends_at,
            "members_count": m_count
        })

    expelled_memberships = db.query(OrganizationMembership).filter(
        OrganizationMembership.user_id == current_user.id,
        OrganizationMembership.status == MemberStatus.EXPELLED
    ).all()
    expelled_orgs = []
    for m in expelled_memberships:
        org = db.query(Organization).filter(Organization.id == m.organization_id).first()
        if org:
            expelled_orgs.append({
                "id": org.id,
                "name": org.name,
                "role": m.role,
                "status": "expelled"
            })
        
    return {
        "id": current_user.id,
        "email": current_user.email,
        "first_name": current_user.first_name,
        "last_name": current_user.last_name,
        "phone": current_user.phone or "",
        "identifier": current_user.identifier or "",
        "email_verified": bool(current_user.email_verified),
        "organizations": orgs,
        "expelled_organizations": expelled_orgs
    }

@router.get("/invites/{token}")
def get_invite_info(token: str, db: Session = Depends(get_db)):
    invite = find_invite(db, token)
    if not invite:
        raise HTTPException(status_code=404, detail="Invitación inválida o no encontrada")

    # Validar si ya fue utilizada por algún miembro
    used_membership = db.query(OrganizationMembership).filter(
        OrganizationMembership.invited_by_token == invite.token
    ).first()
    if (invite.max_uses and invite.uses_count >= invite.max_uses) or used_membership:
        raise HTTPException(
            status_code=400,
            detail="Esta invitación ya fue utilizada por otra persona. Comunícate con el fundador de la mutual para que te genere una nueva invitación."
        )

    if invite.status != InviteStatus.ACTIVE:
        raise HTTPException(status_code=404, detail="Invitación inválida o inactiva")

    if invite_is_expired(invite, db):
        raise HTTPException(status_code=404, detail="Invitación expirada. Pídele a quien te invitó que te envíe una nueva.")
        
    org = db.query(Organization).filter(Organization.id == invite.organization_id).first()
    
    # Validar si la mutual está llena
    check_can_join_organization(db, invite.organization_id)

    active_count = db.query(OrganizationMembership).filter(
        OrganizationMembership.organization_id == invite.organization_id,
        OrganizationMembership.status == MemberStatus.ACTIVE
    ).count()

    return {
        "organization_name": org.name,
        "organization_id": org.id,
        "token": invite.token,
        "code": format_invite_code(invite.token),
        "member_count": active_count,
        "max_members": get_max_members_per_mutual()
    }

@router.get("")
@router.get("/")
@router.get("/members")
def get_organization_members(
    include_all: bool = False,
    org_member: dict = Depends(get_current_org_member),
    db: Session = Depends(get_db)
):
    if not org_member or not org_member.get("organization"):
        return []
    org_id = org_member["organization"].id
    query = db.query(OrganizationMembership).filter(OrganizationMembership.organization_id == org_id)
    if not include_all:
        query = query.filter(OrganizationMembership.status == MemberStatus.ACTIVE)
    memberships = query.all()
    
    result = []
    for m in memberships:
        user = db.query(User).filter(User.id == m.user_id).first()
        if user:
            result.append({
                "id": user.id,
                "first_name": user.first_name,
                "last_name": user.last_name,
                "email": user.email,
                "role": m.role,
                "status": m.status,
                "joined_at": str(m.joined_at) if m.joined_at else None
            })
    return result

class PushTokenRequest(BaseModel):
    token: str

@router.post("/push-token")
def register_push_token(request: PushTokenRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from models import UserPushToken
    # Si el token ya existe (ej. otro usuario en el mismo dispositivo o re-registro), actualizar dueño
    existing = db.query(UserPushToken).filter(UserPushToken.token == request.token).first()
    if existing:
        if existing.user_id != current_user.id:
            existing.user_id = current_user.id
            db.commit()
    else:
        new_token = UserPushToken(user_id=current_user.id, token=request.token)
        db.add(new_token)
        db.commit()
    return {"message": "Token registrado exitosamente"}

@router.delete("/push-token")
def delete_push_token(token: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from models import UserPushToken
    existing = db.query(UserPushToken).filter(UserPushToken.user_id == current_user.id, UserPushToken.token == token).first()
    if existing:
        db.delete(existing)
        db.commit()
    return {"message": "Token eliminado"}


# ==========================================
# RETIRO VOLUNTARIO Y SOLVENCIA
# ==========================================

@router.get("/organizations/{org_id}/solvencia")
def check_solvency(
    org_id: int,
    target_user_id: Optional[int] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Verifica la solvencia del usuario en la mutual (deudas netas activas por préstamos descontando amortizaciones).
    """
    check_user_id = target_user_id if target_user_id else current_user.id
    from models import LoanRequest, LoanStatus, LoanContribution, LoanRepayment, RepaymentStatus
    from sqlalchemy import func

    active_loans = db.query(LoanRequest).filter(
        LoanRequest.organization_id == org_id,
        LoanRequest.requester_id == check_user_id,
        LoanRequest.status.in_([LoanStatus.FUNDED, LoanStatus.PARTIAL])
    ).all()

    total_debt = 0.0
    for l in active_loans:
        if l.repaid_at is not None:
            continue
        contrib_ids = [c.id for c in db.query(LoanContribution.id).filter(LoanContribution.loan_request_id == l.id).all()]
        if not contrib_ids:
            continue
        total_verified = db.query(func.sum(LoanRepayment.amount_usd)).filter(
            LoanRepayment.contribution_id.in_(contrib_ids),
            LoanRepayment.status == RepaymentStatus.VERIFIED
        ).scalar() or 0.0

        remaining = max(0.0, round(l.amount_usd - total_verified, 2))
        total_debt += remaining

    is_solvent = (total_debt <= 0.01)

    return {
        "user_id": check_user_id,
        "organization_id": org_id,
        "is_solvent": is_solvent,
        "active_debt_usd": round(total_debt, 2),
        "active_loans_count": len(active_loans),
        "detail": "Solvente sin deudas activas" if is_solvent else f"Tiene ${total_debt:,.2f} USD pendientes en préstamos activos"
    }


@router.post("/organizations/{org_id}/withdrawal/request")
def request_withdrawal(
    org_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Procesa la solicitud de retiro voluntario de un miembro.
    Valida previamente la solvencia: no permite el retiro si tiene préstamos activos impagos o compromisos pendientes.
    """
    membership = db.query(OrganizationMembership).filter(
        OrganizationMembership.organization_id == org_id,
        OrganizationMembership.user_id == current_user.id
    ).first()

    if not membership:
        raise HTTPException(status_code=404, detail="No eres miembro de esta mutual.")

    if membership.status in [MemberStatus.WITHDRAWN, MemberStatus.WITHDRAWAL_REQUESTED]:
        raise HTTPException(status_code=400, detail="Ya has solicitado tu retiro o ya no eres miembro activo.")

    # 1. Validación de rol Fundador único (MB-02)
    if membership.role == "founder":
        other_active_members = db.query(OrganizationMembership).filter(
            OrganizationMembership.organization_id == org_id,
            OrganizationMembership.user_id != current_user.id,
            OrganizationMembership.status == MemberStatus.ACTIVE
        ).count()
        if other_active_members > 0:
            raise HTTPException(
                status_code=400,
                detail="Eres el fundador de esta mutual. Antes de retirarte debes delegar o transferir el rol de fundador a otro miembro activo."
            )

    # 2. Validación de Solvencia neta real (CR-05)
    from models import LoanRequest, LoanStatus, LoanContribution, LoanRepayment, RepaymentStatus
    from sqlalchemy import func

    active_loans = db.query(LoanRequest).filter(
        LoanRequest.organization_id == org_id,
        LoanRequest.requester_id == current_user.id,
        LoanRequest.status.in_([LoanStatus.FUNDED, LoanStatus.PARTIAL])
    ).all()

    total_debt = 0.0
    for l in active_loans:
        if l.repaid_at is not None:
            continue
        contrib_ids = [c.id for c in db.query(LoanContribution.id).filter(LoanContribution.loan_request_id == l.id).all()]
        if not contrib_ids:
            continue
        total_verified = db.query(func.sum(LoanRepayment.amount_usd)).filter(
            LoanRepayment.contribution_id.in_(contrib_ids),
            LoanRepayment.status == RepaymentStatus.VERIFIED
        ).scalar() or 0.0

        remaining = max(0.0, round(l.amount_usd - total_verified, 2))
        total_debt += remaining

    if total_debt > 0.01:
        raise HTTPException(
            status_code=400,
            detail=f"No puedes retirarte de la mutual mientras mantengas préstamos activos pendientes de pago (${total_debt:,.2f} USD). Por favor salda tus compromisos antes de salir."
        )

    # 3. Validación de pagos en colectas en proceso (COL-05)
    from models import Colecta, CompromisoColecta, EstadoColecta, EstadoCompromiso
    active_colecta_pending = db.query(CompromisoColecta).join(Colecta).filter(
        Colecta.organization_id == org_id,
        Colecta.estado.in_([EstadoColecta.ACTIVA, EstadoColecta.CERRADA]),
        CompromisoColecta.socio_id == current_user.id,
        CompromisoColecta.estado == EstadoCompromiso.PAGADO
    ).first()
    if active_colecta_pending:
        raise HTTPException(
            status_code=400,
            detail="Tienes aportes a colectas en proceso de validación. Por favor espera a que se concilien antes de retirarte."
        )

    # 4. Procesar retiro
    membership.status = MemberStatus.WITHDRAWN
    db.commit()

    return {
        "message": "Tu retiro voluntario ha sido procesado exitosamente.",
        "status": "withdrawn",
        "organization_id": org_id,
        "user_id": current_user.id
    }


@router.get("/me/balance")
def get_my_personal_balance(
    request: Request,
    scope: str = "active_org",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Retorna el Balance Personal del usuario autenticado (Me deben, Debo, Prometí pagar, Por recibir),
    con desglose entre Préstamos y Colectas y soporte para mutual activa (`active_org`) o todas (`all_orgs`).
    """
    from services.balance_service import compute_user_balance

    norm_scope = "all_orgs" if str(scope).lower().strip() == "all_orgs" else "active_org"
    raw_org = request.headers.get("X-Organization-ID")
    org_id: Optional[int] = None
    if raw_org and str(raw_org).strip().isdigit():
        org_id = int(str(raw_org).strip())

    # Si pidió active_org pero no envió cabecera válida, usar su primera mutual activa
    if norm_scope == "active_org" and org_id is None:
        first_mem = (
            db.query(OrganizationMembership)
            .filter(
                OrganizationMembership.user_id == current_user.id,
                OrganizationMembership.status == MemberStatus.ACTIVE,
            )
            .first()
        )
        if first_mem:
            org_id = first_mem.organization_id

    return compute_user_balance(
        db=db,
        user_id=current_user.id,
        organization_id=org_id,
        scope=norm_scope,
    )


# ==============================================================================
# WEB PUSH (VAPID) PARA PWA EN ANDROID CHROME E iOS SAFARI 16.4+
# ==============================================================================

class WebPushKeys(BaseModel):
    p256dh: str
    auth: str


class WebPushSubscribeRequest(BaseModel):
    endpoint: str
    keys: WebPushKeys
    user_agent: Optional[str] = None


@router.get("/web-push/vapid-public-key")
def get_web_push_vapid_public_key():
    """Retorna la clave pública VAPID para suscribir navegadores PWA (Android/iOS)."""
    from services.notifications import get_vapid_keys
    keys = get_vapid_keys()
    if not keys:
        return {"enabled": False, "public_key": None}
    return {"enabled": True, "public_key": keys["public_key"]}


@router.post("/web-push/subscribe")
def subscribe_web_push(
    req: WebPushSubscribeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Registra o actualiza una suscripción Web Push del dispositivo del usuario."""
    from models import WebPushSubscription

    endpoint = (req.endpoint or "").strip()
    if not endpoint.startswith("https://"):
        raise HTTPException(status_code=400, detail="Endpoint Web Push inválido.")

    existing = db.query(WebPushSubscription).filter(WebPushSubscription.endpoint == endpoint).first()
    if existing:
        existing.user_id = current_user.id
        existing.p256dh = req.keys.p256dh.strip()
        existing.auth = req.keys.auth.strip()
        existing.user_agent = (req.user_agent or "")[:250] or existing.user_agent
        existing.updated_at = utcnow()
    else:
        db.add(
            WebPushSubscription(
                user_id=current_user.id,
                endpoint=endpoint,
                p256dh=req.keys.p256dh.strip(),
                auth=req.keys.auth.strip(),
                user_agent=(req.user_agent or "")[:250] or None,
            )
        )
    db.commit()
    return {"status": "subscribed", "message": "Notificaciones Web Push activadas en este dispositivo."}


@router.delete("/web-push/subscribe")
def unsubscribe_web_push(
    endpoint: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Elimina una suscripción Web Push del usuario."""
    from models import WebPushSubscription
    deleted = (
        db.query(WebPushSubscription)
        .filter(
            WebPushSubscription.user_id == current_user.id,
            WebPushSubscription.endpoint == endpoint.strip(),
        )
        .delete()
    )
    db.commit()
    return {"status": "unsubscribed", "deleted": deleted}


@router.post("/web-push/test")
def test_web_push_notification(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Envía una notificación Web Push de prueba al usuario autenticado."""
    from models import WebPushSubscription
    from services.notifications import notify_users

    count = db.query(WebPushSubscription).filter(WebPushSubscription.user_id == current_user.id).count()
    if count == 0:
        raise HTTPException(status_code=400, detail="Este dispositivo aún no tiene notificaciones Web Push activadas.")

    notify_users(
        db,
        [current_user.id],
        "🔔 Prueba de Notificación Mutual Familiar",
        "¡Listo! Recibirás alertas de préstamos, colectas y asambleas directamente en tu teléfono.",
        data={"tab": "Préstamos", "screen": "Loans", "action": "test_push"},
    )
    return {"status": "sent", "subscriptions": count}


