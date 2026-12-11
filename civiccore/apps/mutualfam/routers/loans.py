from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List, Optional
from datetime import date

from civiccore.core.database import get_db
from civiccore.modules.membership.models import User
import json
from models import LoanRequest, LoanStatus, LoanContribution, ContributionStatus, UserPaymentConfig, RepaymentStatus, LoanRepayment, utcnow
from routers.membership import get_current_org_member
from services.telegram_bot import send_telegram_notification, send_telegram_photo
from services.realtime import notify_org
from services.notifications import notify_users

router = APIRouter()

class LoanRequestCreate(BaseModel):
    amount_usd: float
    motive: str
    estimated_repayment_date: Optional[date] = None
    accepted_payment_methods: List[str] = []

class RepaymentResponse(BaseModel):
    id: int
    amount_usd: float
    status: str
    payment_method: Optional[str]
    receipt_url: Optional[str]
    reference_text: Optional[str] = None
    rejection_reason: Optional[str] = None

    class Config:
        from_attributes = True

class ContributionResponse(BaseModel):
    id: int
    funder_name: str
    funder_id: int
    amount_usd: float
    status: str
    payment_method: Optional[str]
    receipt_url: Optional[str]
    reference_text: Optional[str] = None
    rejection_reason: Optional[str] = None
    funder_payment_methods_json: str = "{}"
    repayments: List[RepaymentResponse] = []
    
    class Config:
        from_attributes = True

class RejectPaymentRequest(BaseModel):
    motivo: str

class LoanRequestResponse(BaseModel):
    id: int
    amount_usd: float
    motive: str
    estimated_repayment_date: Optional[date]
    status: str
    requester_name: str
    requester_id: int
    
    accepted_payment_methods: List[str] = []
    requester_payment_methods_json: str = "{}"
    
    amount_pledged: float = 0.0
    amount_paid: float = 0.0
    amount_verified: float = 0.0
    contributions: List[ContributionResponse] = []
    
    class Config:
        from_attributes = True

def user_has_payment_methods(user_id: int, db: Session) -> bool:
    """Verifica si el usuario tiene al menos un método de pago configurado y con datos válidos."""
    config = db.query(UserPaymentConfig).filter(UserPaymentConfig.user_id == user_id).first()
    if not config or not config.payment_methods_json:
        return False
    try:
        data = json.loads(config.payment_methods_json)
        if not isinstance(data, dict):
            return False
        for method, val in data.items():
            if method == "Pago Móvil" and isinstance(val, dict):
                if val.get("banco") and val.get("cedula") and val.get("telefono"):
                    return True
            elif method == "Transferencia Bancaria" and isinstance(val, dict):
                cuenta_clean = str(val.get("numero_cuenta") or "").replace(" ", "").replace("-", "")
                if val.get("banco") and len(cuenta_clean) == 20 and val.get("cedula") and val.get("titular"):
                    return True
            elif method in ["Efectivo USD", "efectivo_usd", "Efectivo"] and isinstance(val, dict):
                if val.get("telefono") and (val.get("lugar") or val.get("zona_entrega")):
                    return True
            elif isinstance(val, str) and val.strip():
                return True
            elif isinstance(val, dict) and bool(val):
                return True
        return False
    except Exception:
        return False

@router.post("/", response_model=LoanRequestResponse)
def create_loan_request(
    loan: LoanRequestCreate, 
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")

    if not user_has_payment_methods(org_member["user"].id, db):
        raise HTTPException(
            status_code=400,
            detail="Debes cargar por lo menos un dato de pago antes de pedir prestado o solicitar un préstamo."
        )

    # Validar que no se mezclen métodos de pago en Bolívares con Efectivo USD
    accepted = loan.accepted_payment_methods or []
    has_bs = any(m in ["Pago Móvil", "Transferencia Bancaria", "pago_movil", "transferencia"] for m in accepted)
    has_usd = any(m in ["Efectivo USD", "efectivo_usd", "Efectivo", "efectivo"] for m in accepted)
    if has_bs and has_usd:
        raise HTTPException(
            status_code=400,
            detail="La solicitud de préstamos no puede mezclar métodos de pago en bolívares con métodos de pago en dólares."
        )
        
    new_loan = LoanRequest(
        organization_id=org_member["organization"].id,
        requester_id=org_member["user"].id,
        amount_usd=loan.amount_usd,
        motive=loan.motive,
        estimated_repayment_date=loan.estimated_repayment_date,
        status=LoanStatus.PENDING,
        accepted_payment_methods=json.dumps(loan.accepted_payment_methods)
    )
    db.add(new_loan)
    db.commit()
    db.refresh(new_loan)
    
    # Notificación de Telegram real
    time_text = f"\n📅 Pago estimado: {loan.estimated_repayment_date.strftime('%d/%m/%Y')}" if loan.estimated_repayment_date else ""
    msg = f"🚨 <b>Nueva solicitud de préstamo</b>\n\n👤 {org_member['user'].first_name} solicitó <b>${loan.amount_usd}</b>\n📝 Motivo: {loan.motive}{time_text}"
    send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    
    # Notify other members via Push
    from civiccore.modules.membership.models import OrganizationMembership
    members = db.query(OrganizationMembership).filter(
        OrganizationMembership.organization_id == org_member["organization"].id,
        OrganizationMembership.user_id != org_member["user"].id
    ).all()
    member_ids = [m.user_id for m in members]
    notify_users(
        db,
        member_ids,
        "Nueva solicitud de préstamo",
        f"{org_member['user'].first_name} solicitó ${loan.amount_usd} para {loan.motive}",
        data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": new_loan.id, "loan_id": new_loan.id, "organization_id": new_loan.organization_id, "action": "loan_created"},
    )

    requester_config = db.query(UserPaymentConfig).filter(UserPaymentConfig.user_id == org_member["user"].id).first()
    
    return {
        "id": new_loan.id,
        "amount_usd": new_loan.amount_usd,
        "motive": new_loan.motive,
        "estimated_repayment_date": new_loan.estimated_repayment_date,
        "status": new_loan.status.value,
        "requester_name": f'{org_member["user"].first_name} {org_member["user"].last_name}',
        "requester_id": new_loan.requester_id,
        "accepted_payment_methods": loan.accepted_payment_methods,
        "requester_payment_methods_json": requester_config.payment_methods_json if requester_config else "{}",
        "amount_pledged": 0.0,
        "amount_paid": 0.0,
        "amount_verified": 0.0,
        "contributions": []
    }

@router.get("/", response_model=List[LoanRequestResponse])
def get_loan_requests(
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")

    # CR-03: Evaluar si hay devoluciones con >= 7 días de inacción para auto-verificar
    try:
        from services.repayment_reminders import auto_verify_pending_repayments
        auto_verify_pending_repayments(db)
    except Exception as e:
        pass
        
    loans = db.query(LoanRequest).filter(
        LoanRequest.organization_id == org_member["organization"].id
    ).order_by(LoanRequest.created_at.desc()).all()
    
    response = []
    for l in loans:
        requester = db.query(User).filter(User.id == l.requester_id).first()
        
        db_contribs = db.query(LoanContribution).filter(LoanContribution.loan_request_id == l.id).all()
        contributions = []
        amt_pledged = 0.0
        amt_paid = 0.0
        amt_verified = 0.0
        
        for c in db_contribs:
            funder = db.query(User).filter(User.id == c.funder_id).first()
            funder_config = db.query(UserPaymentConfig).filter(UserPaymentConfig.user_id == funder.id).first() if funder else None
            
            if c.status == ContributionStatus.PLEDGED:
                amt_pledged += c.amount_usd
            elif c.status == ContributionStatus.PAID:
                amt_paid += c.amount_usd
            elif c.status in (ContributionStatus.VERIFIED, ContributionStatus.REPAY_NOTIFIED, ContributionStatus.REPAID):
                amt_verified += c.amount_usd
                
            db_repayments = db.query(LoanRepayment).filter(LoanRepayment.contribution_id == c.id).all()
            repayments_data = []
            for r in db_repayments:
                repayments_data.append({
                    "id": r.id,
                    "amount_usd": r.amount_usd,
                    "status": r.status.value,
                    "payment_method": r.payment_method,
                    "receipt_url": r.receipt_url,
                    "reference_text": r.reference_text,
                    "rejection_reason": getattr(r, "rejection_reason", None)
                })

            contributions.append({
                "id": c.id,
                "funder_name": f'{funder.first_name} {funder.last_name}' if funder else "Desconocido",
                "funder_id": c.funder_id,
                "amount_usd": c.amount_usd,
                "status": c.status.value,
                "payment_method": c.payment_method,
                "receipt_url": c.receipt_url,
                "reference_text": c.reference_text,
                "rejection_reason": getattr(c, "rejection_reason", None),
                "funder_payment_methods_json": funder_config.payment_methods_json if funder_config else "{}",
                "repayments": repayments_data
            })
            
        requester_config = db.query(UserPaymentConfig).filter(UserPaymentConfig.user_id == l.requester_id).first()
        
        try:
            accepted_pm = json.loads(l.accepted_payment_methods)
        except:
            accepted_pm = []

        # Auto-corrección y sincronización del estatus real del préstamo
        total_active = amt_pledged + amt_paid + amt_verified
        if l.status in [LoanStatus.PENDING, LoanStatus.PARTIAL, LoanStatus.FUNDED]:
            if total_active >= (l.amount_usd - 0.001):
                expected_status = LoanStatus.FUNDED
            elif total_active > 0:
                expected_status = LoanStatus.PARTIAL
            else:
                expected_status = LoanStatus.PENDING

            if l.status != expected_status:
                l.status = expected_status
                if expected_status == LoanStatus.FUNDED and not l.funded_at:
                    l.funded_at = utcnow()
                elif expected_status != LoanStatus.FUNDED:
                    l.funded_at = None
                db.commit()
            
        response.append({
            "id": l.id,
            "amount_usd": l.amount_usd,
            "motive": l.motive,
            "estimated_repayment_date": l.estimated_repayment_date,
            "status": l.status.value,
            "requester_name": f'{requester.first_name} {requester.last_name}' if requester else "Desconocido",
            "requester_id": l.requester_id,
            "accepted_payment_methods": accepted_pm,
            "requester_payment_methods_json": requester_config.payment_methods_json if requester_config else "{}",
            "amount_pledged": amt_pledged,
            "amount_paid": amt_paid,
            "amount_verified": amt_verified,
            "contributions": contributions
        })
    return response

@router.delete("/{loan_id}")
def cancel_loan_request(
    loan_id: int,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")
        
    loan = db.query(LoanRequest).filter(
        LoanRequest.id == loan_id,
        LoanRequest.organization_id == org_member["organization"].id
    ).first()
    
    if not loan:
        raise HTTPException(status_code=404, detail="Préstamo no encontrado")
        
    if loan.requester_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="No puedes cancelar un préstamo que no solicitaste")
        
    if loan.status in [LoanStatus.REPAID, LoanStatus.CANCELLED]:
        raise HTTPException(status_code=400, detail="Este préstamo ya se encuentra finalizado o cancelado.")

    # CR-01: Permitir cancelar préstamos si no tienen ningún aporte transferido o verificado
    paid_or_verified = db.query(LoanContribution).filter(
        LoanContribution.loan_request_id == loan.id,
        LoanContribution.status.in_([
            ContributionStatus.PAID,
            ContributionStatus.VERIFIED,
            ContributionStatus.REPAY_NOTIFIED,
            ContributionStatus.REPAID
        ])
    ).first()

    if paid_or_verified:
        raise HTTPException(
            status_code=400, 
            detail="No puedes cancelar un préstamo que ya cuenta con aportes transferidos o verificados."
        )

    # Eliminar promesas pendientes no pagadas
    pledged_contribs = db.query(LoanContribution).filter(
        LoanContribution.loan_request_id == loan.id,
        LoanContribution.status == ContributionStatus.PLEDGED
    ).all()
    for p in pledged_contribs:
        db.delete(p)
        
    loan.status = LoanStatus.CANCELLED
    db.commit()
    
    msg = f"❌ <b>Solicitud Cancelada</b>\n\n👤 {org_member['user'].first_name} ha cancelado su solicitud de ${loan.amount_usd}."
    send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    return {"message": "Préstamo cancelado exitosamente"}

class ContributionCreate(BaseModel):
    amount_usd: float

class ContributionNotify(BaseModel):
    payment_method: str
    receipt_url: Optional[str] = None
    reference_text: Optional[str] = None

@router.post("/{loan_id}/contribute")
def contribute_to_loan(
    loan_id: int,
    contrib: ContributionCreate,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")

    if not user_has_payment_methods(org_member["user"].id, db):
        raise HTTPException(
            status_code=400,
            detail="Debes cargar por lo menos un dato de pago antes de aportar a un préstamo."
        )
        
    loan = db.query(LoanRequest).filter(
        LoanRequest.id == loan_id,
        LoanRequest.organization_id == org_member["organization"].id
    ).first()
    
    if not loan:
        raise HTTPException(status_code=404, detail="Préstamo no encontrado")

    from sqlalchemy import func
    total_current = db.query(func.sum(LoanContribution.amount_usd)).filter(
        LoanContribution.loan_request_id == loan.id,
        LoanContribution.status != ContributionStatus.REJECTED
    ).scalar() or 0.0

    if total_current >= (loan.amount_usd - 0.001) or loan.status in [LoanStatus.REPAID, LoanStatus.CANCELLED]:
        raise HTTPException(status_code=400, detail="Este préstamo ya no acepta aportes porque ya está 100% fondeado.")

    remaining = loan.amount_usd - total_current
    if contrib.amount_usd <= 0:
        raise HTTPException(status_code=400, detail="El monto del aporte debe ser mayor a 0.")

    if contrib.amount_usd > (remaining + 0.001):
        raise HTTPException(
            status_code=400,
            detail=f"El monto a aportar (${contrib.amount_usd:.2f}) supera el restante por fondear (${max(0.0, remaining):.2f})."
        )
        
    existing_contrib = db.query(LoanContribution).filter(
        LoanContribution.loan_request_id == loan.id,
        LoanContribution.funder_id == org_member["user"].id,
        LoanContribution.status == ContributionStatus.PLEDGED
    ).first()

    if existing_contrib:
        existing_contrib.amount_usd += contrib.amount_usd
        new_contrib = existing_contrib
    else:
        new_contrib = LoanContribution(
            loan_request_id=loan.id,
            funder_id=org_member["user"].id,
            amount_usd=contrib.amount_usd,
            status=ContributionStatus.PLEDGED
        )
        db.add(new_contrib)

    db.commit()
    db.refresh(new_contrib)
    
    # Recalcular sumatoria real de aportes en la base de datos
    total_contributed = db.query(func.sum(LoanContribution.amount_usd)).filter(
        LoanContribution.loan_request_id == loan.id,
        LoanContribution.status != ContributionStatus.REJECTED
    ).scalar() or 0.0
    
    if total_contributed >= (loan.amount_usd - 0.001):
        loan.status = LoanStatus.FUNDED
        loan.funded_at = utcnow()
    else:
        loan.status = LoanStatus.PARTIAL
        
    db.commit()
    
    msg = f"✅ <b>¡Nuevo Aporte Prometido!</b>\n\n👤 {org_member['user'].first_name} se comprometió a aportar <b>${contrib.amount_usd}</b> al préstamo de {loan.motive}."
    send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    
    notify_users(
        db,
        [loan.requester_id],
        "Nuevo aporte prometido",
        f"{org_member['user'].first_name} prometió aportar ${contrib.amount_usd} a tu préstamo.",
        data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": loan.id, "loan_id": loan.id, "organization_id": loan.organization_id, "action": "pledge_created"},
    )
    
    return {"message": "Aporte prometido exitosamente", "contribution_id": new_contrib.id}

@router.delete("/contributions/{contrib_id}")
def cancel_contribution(
    contrib_id: int,
    org_member: dict = Depends(get_current_org_member),
    db: Session = Depends(get_db)
):
    contrib = db.query(LoanContribution).filter(LoanContribution.id == contrib_id).first()
    if not contrib:
        raise HTTPException(status_code=404, detail="Aporte no encontrado")

    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    is_funder = (contrib.funder_id == org_member["user"].id)
    is_borrower = (loan and loan.requester_id == org_member["user"].id)
        
    if not is_funder and not is_borrower:
        raise HTTPException(status_code=403, detail="Solo el aportante o el solicitante del préstamo pueden cancelar este aporte")
        
    if contrib.status != ContributionStatus.PLEDGED:
        raise HTTPException(status_code=400, detail="Solo se pueden cancelar aportes prometidos que no hayan sido pagados")
    
    amount = contrib.amount_usd
    db.delete(contrib)
    db.commit()
    
    # Recalcular estatus del préstamo
    if loan:
        from sqlalchemy import func
        total_contributed = db.query(func.sum(LoanContribution.amount_usd)).filter(
            LoanContribution.loan_request_id == loan.id,
            LoanContribution.status != ContributionStatus.REJECTED
        ).scalar() or 0.0
        
        if total_contributed >= loan.amount_usd:
            loan.status = LoanStatus.FUNDED
        elif total_contributed > 0:
            loan.status = LoanStatus.PARTIAL
        else:
            loan.status = LoanStatus.PENDING
            
        db.commit()
        
    msg = f"❌ <b>Aporte Cancelado</b>\n\n👤 {org_member['user'].first_name} ha cancelado su promesa de aporte de <b>${amount}</b>."
    send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    return {"message": "Aporte cancelado exitosamente"}

@router.post("/contributions/{contrib_id}/notify_payment")
def notify_payment(
    contrib_id: int,
    notify: ContributionNotify,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")

    if not user_has_payment_methods(org_member["user"].id, db):
        raise HTTPException(
            status_code=400,
            detail="Debes cargar por lo menos un dato de pago antes de notificar pagos."
        )
        
    contrib = db.query(LoanContribution).filter(LoanContribution.id == contrib_id).first()
    if not contrib:
        raise HTTPException(status_code=404, detail="Aporte no encontrado")
        
    if contrib.funder_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="Solo el aportante puede notificar el pago")
        
    if contrib.status != ContributionStatus.PLEDGED:
        raise HTTPException(status_code=400, detail="Solo se puede notificar pago de aportes prometidos")
        
    contrib.status = ContributionStatus.PAID
    contrib.payment_method = notify.payment_method
    contrib.receipt_url = notify.receipt_url
    contrib.reference_text = notify.reference_text
    db.commit()
    
    msg = f"💸 <b>¡Pago Notificado!</b>\n\n👤 {org_member['user'].first_name} ha pagado su aporte de <b>${contrib.amount_usd}</b>."
    if notify.reference_text:
        msg += f"\n📝 Referencia: {notify.reference_text}"
        
    if notify.receipt_url:
        import os
        from routers.upload import UPLOADS_DIR
        filename = os.path.basename(notify.receipt_url)
        photo_path = os.path.join(UPLOADS_DIR, filename)
        if not os.path.exists(photo_path):
            photo_path = f".{notify.receipt_url}"
        if os.path.exists(photo_path):
            send_telegram_photo(msg, photo_path)
        else:
            send_telegram_notification(msg)
    else:
        send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    
    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    if loan:
        notify_users(
            db,
            [loan.requester_id],
            "Pago notificado",
            f"{org_member['user'].first_name} ha notificado el pago de ${contrib.amount_usd}.",
            data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": loan.id, "loan_id": loan.id, "organization_id": loan.organization_id, "action": "payment_notified"},
        )
        
    return {"message": "Pago notificado exitosamente"}

@router.post("/contributions/{contrib_id}/verify_payment")
def verify_payment(
    contrib_id: int,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")
        
    contrib = db.query(LoanContribution).filter(LoanContribution.id == contrib_id).first()
    if not contrib:
        raise HTTPException(status_code=404, detail="Aporte no encontrado")
        
    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    if not loan or loan.requester_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="Solo el solicitante del préstamo puede verificar los pagos")
        
    if contrib.status != ContributionStatus.PAID:
        raise HTTPException(status_code=400, detail="Solo se pueden verificar aportes que hayan notificado pago")
        
    contrib.status = ContributionStatus.VERIFIED
    db.commit()
    
    msg = f"👍 <b>¡Pago Verificado!</b>\n\n👤 {org_member['user'].first_name} confirmó recibir el aporte de <b>${contrib.amount_usd}</b>."
    send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    
    notify_users(
        db,
        [contrib.funder_id],
        "Pago verificado",
        f"{org_member['user'].first_name} confirmó recibir tu aporte de ${contrib.amount_usd}.",
        data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": contrib.loan_request_id, "loan_id": contrib.loan_request_id, "organization_id": org_member["organization"].id, "action": "payment_verified"},
    )
    
    return {"message": "Pago verificado exitosamente"}

@router.post("/contributions/{contrib_id}/reject_payment")
def reject_contribution_payment(
    contrib_id: int,
    req: RejectPaymentRequest,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")
        
    contrib = db.query(LoanContribution).filter(LoanContribution.id == contrib_id).first()
    if not contrib:
        raise HTTPException(status_code=404, detail="Aporte no encontrado")
        
    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    if not loan or loan.requester_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="Solo el solicitante del préstamo puede rechazar los pagos de aporte")
        
    if contrib.status != ContributionStatus.PAID:
        raise HTTPException(status_code=400, detail="Solo se pueden rechazar aportes en validación de pago")

    motivo = req.motivo.strip()
    if not motivo:
        raise HTTPException(status_code=400, detail="Debe indicar el motivo por el cual rechaza el pago")

    # Regresar a PLEDGED para que el aportante pueda corregir y reenviar comprobante
    contrib.status = ContributionStatus.PLEDGED
    contrib.rejection_reason = motivo
    contrib.rejection_date = utcnow()
    contrib.receipt_url = None
    contrib.reference_text = None
    contrib.payment_method = None
    db.commit()

    funder = db.query(User).filter(User.id == contrib.funder_id).first()
    funder_name = funder.first_name if funder else "Socio"

    msg = (
        f"⚠️ <b>Pago de Aporte No Verificado</b>\n\n"
        f"👤 El solicitante {org_member['user'].first_name} indicó que no ha recibido el aporte de <b>${contrib.amount_usd}</b> de {funder_name}.\n"
        f"📝 Motivo: <i>{motivo}</i>\n"
        f"El aporte regresó a estado prometido para que el socio pueda verificar y reenviar el pago."
    )
    send_telegram_notification(msg)
    notify_users(
        db,
        [contrib.funder_id],
        "⚠️ Pago de aporte no recibido",
        f"{org_member['user'].first_name} indicó que no recibió tu aporte de ${contrib.amount_usd}. Motivo: \"{motivo}\". Puedes notificar el pago nuevamente.",
        data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": loan.id, "loan_id": loan.id, "organization_id": loan.organization_id, "type": "payment_rejected", "action": "payment_rejected"}
    )
    notify_org(org_member["organization"].id, "LOANS_CHANGED", {"loan_id": loan.id})
    return {"message": "Pago rechazado exitosamente"}

class RepaymentNotify(BaseModel):
    amount_usd: float
    payment_method: str
    receipt_url: Optional[str] = None
    reference_text: Optional[str] = None

@router.post("/contributions/{contrib_id}/repay")
def notify_return_payment(
    contrib_id: int,
    repay: RepaymentNotify,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")

    if not user_has_payment_methods(org_member["user"].id, db):
        raise HTTPException(
            status_code=400,
            detail="Debes cargar por lo menos un dato de pago antes de devolver un préstamo."
        )
        
    contrib = db.query(LoanContribution).filter(LoanContribution.id == contrib_id).first()
    if not contrib:
        raise HTTPException(status_code=404, detail="Aporte no encontrado")
        
    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    if not loan or loan.requester_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="Solo el solicitante del préstamo puede devolver pagos")
        
    if contrib.status not in (ContributionStatus.VERIFIED, ContributionStatus.REPAY_NOTIFIED):
        raise HTTPException(status_code=400, detail="Solo se puede devolver aportes que hayan sido validados por ti")

    # Validación de correspondencia de moneda en la devolución:
    # Las devoluciones de dólares en efectivo deben ser en dólares en efectivo.
    contrib_pm = (contrib.payment_method or "").strip()
    is_cash_usd_contrib = contrib_pm in ["Efectivo USD", "efectivo_usd", "Efectivo", "efectivo"]
    if not is_cash_usd_contrib and not contrib_pm:
        try:
            loan_accepted = json.loads(loan.accepted_payment_methods or "[]")
            is_cash_usd_contrib = (loan_accepted == ["Efectivo USD"])
        except Exception:
            is_cash_usd_contrib = False

    repay_pm = (repay.payment_method or "").strip()
    is_cash_usd_repay = repay_pm in ["Efectivo USD", "efectivo_usd", "Efectivo", "efectivo"]

    if is_cash_usd_contrib and not is_cash_usd_repay:
        raise HTTPException(
            status_code=400,
            detail="Las devoluciones de aportes en dólares en efectivo deben ser en dólares en efectivo."
        )
    if not is_cash_usd_contrib and is_cash_usd_repay:
        raise HTTPException(
            status_code=400,
            detail="Las devoluciones de aportes en bolívares deben realizarse mediante métodos en bolívares (Pago Móvil o Transferencia Bancaria)."
        )

    # Validar monto ya reportado o verificado para permitir devoluciones parciales
    total_repaid_so_far = db.query(func.sum(LoanRepayment.amount_usd)).filter(
        LoanRepayment.contribution_id == contrib.id,
        LoanRepayment.status.in_([RepaymentStatus.PAID, RepaymentStatus.VERIFIED])
    ).scalar() or 0.0

    remaining = round(contrib.amount_usd - total_repaid_so_far, 2)
    if remaining <= 0:
        raise HTTPException(
            status_code=400,
            detail=f"Este aporte ya cuenta con devoluciones reportadas por el total (${contrib.amount_usd} USD)."
        )

    if repay.amount_usd > (remaining + 0.05):
        raise HTTPException(
            status_code=400,
            detail=f"El monto a devolver (${repay.amount_usd} USD) excede el saldo restante pendiente por devolver (${remaining} USD)."
        )
        
    new_repay = LoanRepayment(
        contribution_id=contrib.id,
        amount_usd=repay.amount_usd,
        payment_method=repay.payment_method,
        receipt_url=repay.receipt_url,
        reference_text=repay.reference_text,
        status=RepaymentStatus.PAID
    )
    db.add(new_repay)
    
    contrib.status = ContributionStatus.REPAY_NOTIFIED
    db.commit()
    
    funder = db.query(User).filter(User.id == contrib.funder_id).first()
    msg = f"💸 <b>¡Devolución Notificada!</b>\n\n👤 {org_member['user'].first_name} ha notificado la devolución de <b>${repay.amount_usd}</b> a {funder.first_name}."
    
    if repay.reference_text:
        msg += f"\n📝 Referencia: {repay.reference_text}"
        
    if repay.receipt_url:
        import os
        from routers.upload import UPLOADS_DIR
        filename = os.path.basename(repay.receipt_url)
        photo_path = os.path.join(UPLOADS_DIR, filename)
        if not os.path.exists(photo_path):
            photo_path = f".{repay.receipt_url}"
        if os.path.exists(photo_path):
            send_telegram_photo(msg, photo_path)
        else:
            send_telegram_notification(msg)
    else:
        send_telegram_notification(msg)
    
    notify_org(org_member["organization"].id, "LOANS_CHANGED")
    
    notify_users(
        db,
        [contrib.funder_id],
        "Devolución notificada",
        f"{org_member['user'].first_name} reportó la devolución de ${repay.amount_usd}.",
        data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": contrib.loan_request_id, "loan_id": contrib.loan_request_id, "organization_id": org_member["organization"].id, "action": "repayment_notified"},
    )
    
    return {"message": "Devolución notificada exitosamente"}

@router.post("/repayments/{repay_id}/verify")
def verify_return_payment(
    repay_id: int,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")
        
    repay = db.query(LoanRepayment).filter(LoanRepayment.id == repay_id).first()
    if not repay:
        raise HTTPException(status_code=404, detail="Devolución no encontrada")
        
    contrib = db.query(LoanContribution).filter(LoanContribution.id == repay.contribution_id).first()
    
    if contrib.funder_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="Solo el aportante puede verificar que recibió la devolución")
        
    if repay.status != RepaymentStatus.PAID:
        raise HTTPException(status_code=400, detail="Esta devolución ya fue procesada")
        
    from datetime import datetime, timezone
    repay.status = RepaymentStatus.VERIFIED
    repay.verified_at = datetime.now(timezone.utc)
    
    # Flush para que el SUM en la DB tome en cuenta este repayment ya verificado
    db.flush()
    
    from sqlalchemy import func
    total_verified = db.query(func.sum(LoanRepayment.amount_usd)).filter(
        LoanRepayment.contribution_id == contrib.id,
        LoanRepayment.status == RepaymentStatus.VERIFIED
    ).scalar() or 0.0
    
    if total_verified >= (contrib.amount_usd - 0.05):
        contrib.status = ContributionStatus.REPAID
    else:
        pending_repay = db.query(LoanRepayment).filter(
            LoanRepayment.contribution_id == contrib.id,
            LoanRepayment.status == RepaymentStatus.PAID
        ).first()
        if not pending_repay:
            contrib.status = ContributionStatus.VERIFIED
        else:
            contrib.status = ContributionStatus.REPAY_NOTIFIED
        
    db.commit()
    
    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    all_contribs = db.query(LoanContribution).filter(
        LoanContribution.loan_request_id == loan.id,
        LoanContribution.status != ContributionStatus.REJECTED
    ).all()
    
    all_repaid = True
    for c in all_contribs:
        if c.status != ContributionStatus.REPAID:
            all_repaid = False
            break

    has_unvalidated_repayment = False
    if all_repaid and len(all_contribs) > 0:
        contrib_ids = [c.id for c in all_contribs]
        unvalidated = db.query(LoanRepayment).filter(
            LoanRepayment.contribution_id.in_(contrib_ids),
            LoanRepayment.status == RepaymentStatus.PAID
        ).first()
        has_unvalidated_repayment = unvalidated is not None
            
    if all_repaid and len(all_contribs) > 0 and not has_unvalidated_repayment:
        loan.status = LoanStatus.REPAID
        loan.repaid_at = datetime.now(timezone.utc)
        db.commit()
        msg = f"🎉 <b>¡Préstamo Saldado!</b>\n\n👤 El préstamo de {loan.amount_usd} de la mutual ha sido devuelto en su totalidad."
        send_telegram_notification(msg)
        notify_users(
            db,
            [loan.requester_id],
            "Préstamo saldado",
            f"Tu préstamo de ${loan.amount_usd} ha sido saldado en su totalidad.",
            data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": loan.id, "loan_id": loan.id, "organization_id": loan.organization_id, "action": "loan_repaid"},
        )
    else:
        msg = f"👍 <b>¡Devolución Verificada!</b>\n\n👤 {org_member['user'].first_name} confirmó recibir <b>${repay.amount_usd}</b>."
        send_telegram_notification(msg)
        notify_users(
            db,
            [loan.requester_id],
            "Devolución verificada",
            f"{org_member['user'].first_name} confirmó recibir tu devolución de ${repay.amount_usd}.",
            data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": loan.id, "loan_id": loan.id, "organization_id": loan.organization_id, "action": "repayment_verified"},
        )
    
    notify_org(loan.organization_id, "LOANS_CHANGED", {"loan_id": loan.id})
    return {"message": "Devolución verificada exitosamente"}


@router.post("/repayments/{repay_id}/reject")
def reject_return_payment(
    repay_id: int,
    req: RejectPaymentRequest,
    org_member: dict = Depends(get_current_org_member), 
    db: Session = Depends(get_db)
):
    if not org_member["organization"]:
        raise HTTPException(status_code=400, detail="Debe seleccionar una mutual familiar.")
        
    repay = db.query(LoanRepayment).filter(LoanRepayment.id == repay_id).first()
    if not repay:
        raise HTTPException(status_code=404, detail="Devolución no encontrada")
        
    contrib = db.query(LoanContribution).filter(LoanContribution.id == repay.contribution_id).first()
    if not contrib or contrib.funder_id != org_member["user"].id:
        raise HTTPException(status_code=403, detail="Solo el aportante/acreedor puede rechazar una devolución")
        
    if repay.status != RepaymentStatus.PAID:
        raise HTTPException(status_code=400, detail="Esta devolución ya fue procesada o rechazada previamente")

    motivo = req.motivo.strip()
    if not motivo:
        raise HTTPException(status_code=400, detail="Debe indicar el motivo por el cual rechaza la devolución")

    repay.status = RepaymentStatus.REJECTED
    repay.rejection_reason = motivo
    repay.rejected_at = utcnow()
    db.flush()

    # Verificar si quedan otras devoluciones pendientes en PAID
    pending_repay = db.query(LoanRepayment).filter(
        LoanRepayment.contribution_id == contrib.id,
        LoanRepayment.status == RepaymentStatus.PAID
    ).first()

    if not pending_repay:
        # Verificar si hay saldo restante verificado
        total_verified = db.query(func.sum(LoanRepayment.amount_usd)).filter(
            LoanRepayment.contribution_id == contrib.id,
            LoanRepayment.status == RepaymentStatus.VERIFIED
        ).scalar() or 0.0

        if total_verified >= (contrib.amount_usd - 0.05):
            contrib.status = ContributionStatus.REPAID
        else:
            contrib.status = ContributionStatus.VERIFIED

    db.commit()

    loan = db.query(LoanRequest).filter(LoanRequest.id == contrib.loan_request_id).first()
    msg = (
        f"⚠️ <b>Devolución No Verificada</b>\n\n"
        f"👤 {org_member['user'].first_name} indicó que no ha recibido la devolución de <b>${repay.amount_usd}</b>.\n"
        f"📝 Motivo: <i>{motivo}</i>\n"
        f"El saldo vuelve a figurar pendiente para que el prestatario pueda corregir el pago."
    )
    send_telegram_notification(msg)
    if loan:
        notify_users(
            db,
            [loan.requester_id],
            "⚠️ Devolución no recibida",
            f"{org_member['user'].first_name} indicó que no recibió la devolución de ${repay.amount_usd}. Motivo: \"{motivo}\". Por favor verifica tus datos de pago.",
            data={"tab": "Préstamos", "screen": "Loans", "entity_type": "loan", "entity_id": loan.id, "loan_id": loan.id, "organization_id": loan.organization_id, "type": "repayment_rejected", "action": "repayment_rejected"}
        )
        notify_org(loan.organization_id, "LOANS_CHANGED", {"loan_id": loan.id})

    return {"message": "Devolución rechazada exitosamente"}


@router.post("/check-reminders")
def trigger_repayment_reminders(force: bool = False, db: Session = Depends(get_db)):
    """Ejecuta la verificación y envío de recordatorios push de vencimiento de préstamos."""
    from services.repayment_reminders import check_and_send_repayment_reminders
    return check_and_send_repayment_reminders(db, force=force)

