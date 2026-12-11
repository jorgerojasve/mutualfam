"""
MutualFam - Servicio de Balance Personal del Socio
Calcula en tiempo real (fuente única de verdad) los 4 indicadores financieros del usuario:
  1. me_deben       (dinero entregado pendiente de cobro / devolución)
  2. debo           (dinero recibido pendiente de devolver)
  3. prometi_pagar  (compromisos salientes prometidos o con pago en validación)
  4. por_recibir    (compromisos entrantes prometidos por otros o con pago por validar)
"""
from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session

from civiccore.modules.membership.models import (
    User,
    Organization,
    OrganizationMembership,
    MemberStatus,
)
from models import (
    LoanRequest,
    LoanStatus,
    LoanContribution,
    ContributionStatus,
    LoanRepayment,
    RepaymentStatus,
    Colecta,
    EstadoColecta,
    CompromisoColecta,
    EstadoCompromiso,
)
from services.tasa_cambio import get_rate


def _user_display_name(user: Optional[User], fallback: str = "Socio") -> str:
    if not user:
        return fallback
    full = f"{user.first_name or ''} {user.last_name or ''}".strip()
    return full or user.email or fallback


def _empty_bucket() -> Dict[str, Any]:
    return {
        "total_usd": 0.0,
        "loans_usd": 0.0,
        "colectas_usd": 0.0,
        "in_validation_usd": 0.0,
        "count": 0,
        "items": [],
    }


def _finalize_bucket(bucket: Dict[str, Any]) -> Dict[str, Any]:
    bucket["loans_usd"] = round(bucket["loans_usd"], 2)
    bucket["colectas_usd"] = round(bucket["colectas_usd"], 2)
    bucket["total_usd"] = round(bucket["loans_usd"] + bucket["colectas_usd"], 2)
    bucket["in_validation_usd"] = round(bucket["in_validation_usd"], 2)
    bucket["count"] = len(bucket["items"])
    return bucket


def compute_user_balance(
    db: Session,
    user_id: int,
    organization_id: Optional[int] = None,
    scope: str = "active_org",
) -> Dict[str, Any]:
    """
    Calcula el balance personal del socio.
    - Si scope == 'active_org' y organization_id está presente, filtra a esa mutual.
    - Si scope == 'all_orgs' (o no hay organization_id), agrega todas las mutuales activas del socio.
    """
    memberships = (
        db.query(OrganizationMembership)
        .filter(
            OrganizationMembership.user_id == user_id,
            OrganizationMembership.status == MemberStatus.ACTIVE,
        )
        .all()
    )
    member_org_ids = [m.organization_id for m in memberships]

    if scope == "active_org" and organization_id is not None:
        target_org_ids: List[int] = [organization_id] if organization_id in member_org_ids else []
    else:
        target_org_ids = member_org_ids

    orgs_map: Dict[int, str] = {}
    if target_org_ids:
        for org in db.query(Organization).filter(Organization.id.in_(target_org_ids)).all():
            orgs_map[org.id] = org.name

    me_deben = _empty_bucket()
    debo = _empty_bucket()
    prometi_pagar = _empty_bucket()
    por_recibir = _empty_bucket()

    bcv_rate = float(get_rate("bcv") or 36.8)

    if not target_org_ids:
        return {
            "scope": scope,
            "organization_id": organization_id if scope == "active_org" else None,
            "organizations_count": len(member_org_ids),
            "bcv_rate": bcv_rate,
            "net_debt_position_usd": 0.0,
            "me_deben": _finalize_bucket(me_deben),
            "debo": _finalize_bucket(debo),
            "prometi_pagar": _finalize_bucket(prometi_pagar),
            "por_recibir": _finalize_bucket(por_recibir),
        }

    # Cache ligero de usuarios involucrados para nombres legibles
    users_cache: Dict[int, User] = {}

    def get_user_name(uid: Optional[int], fallback: str = "Socio") -> str:
        if not uid:
            return fallback
        if uid not in users_cache:
            users_cache[uid] = db.query(User).filter(User.id == uid).first()
        return _user_display_name(users_cache.get(uid), fallback)

    # =========================================================================
    # 1. PRÉSTAMOS (LoanRequest / LoanContribution / LoanRepayment)
    # =========================================================================
    loans = (
        db.query(LoanRequest)
        .filter(
            LoanRequest.organization_id.in_(target_org_ids),
            LoanRequest.status != LoanStatus.CANCELLED,
        )
        .order_by(LoanRequest.created_at.desc())
        .all()
    )

    loan_ids = [l.id for l in loans]
    loans_by_id = {l.id: l for l in loans}

    if loan_ids:
        contribs = (
            db.query(LoanContribution)
            .filter(LoanContribution.loan_request_id.in_(loan_ids))
            .all()
        )
        contrib_ids = [c.id for c in contribs]
        repayments_by_contrib: Dict[int, List[LoanRepayment]] = {}
        if contrib_ids:
            for r in db.query(LoanRepayment).filter(LoanRepayment.contribution_id.in_(contrib_ids)).all():
                repayments_by_contrib.setdefault(r.contribution_id, []).append(r)

        for c in contribs:
            loan = loans_by_id.get(c.loan_request_id)
            if not loan:
                continue

            org_name = orgs_map.get(loan.organization_id, "Mutual")
            repays = repayments_by_contrib.get(c.id, [])
            verified_repaid = sum(r.amount_usd for r in repays if r.status == RepaymentStatus.VERIFIED)
            pending_repaid = sum(r.amount_usd for r in repays if r.status == RepaymentStatus.PAID)

            # A) Yo soy el APORTANTE (funder_id == user_id) y no es auto-préstamo
            if c.funder_id == user_id and loan.requester_id != user_id:
                counterparty = get_user_name(loan.requester_id)

                # A.1) Ya entregué el dinero y fue verificado -> ME DEBEN
                if c.status in (ContributionStatus.VERIFIED, ContributionStatus.REPAY_NOTIFIED) and loan.status != LoanStatus.REPAID:
                    pending_collect = round(max(0.0, float(c.amount_usd) - float(verified_repaid)), 2)
                    if pending_collect > 0.009:
                        in_val = round(min(pending_collect, float(pending_repaid)), 2)
                        me_deben["loans_usd"] += pending_collect
                        me_deben["in_validation_usd"] += in_val
                        me_deben["items"].append({
                            "source": "loan",
                            "entity_id": loan.id,
                            "organization_id": loan.organization_id,
                            "organization_name": org_name,
                            "title": loan.motive,
                            "counterparty": counterparty,
                            "amount_usd": pending_collect,
                            "in_validation_usd": in_val,
                            "status": "repay_notified" if in_val > 0 else "verified",
                            "status_label": "Devolución por confirmar" if in_val > 0 else "Vigente por cobrar",
                            "due_date": str(loan.estimated_repayment_date) if loan.estimated_repayment_date else None,
                        })

                # A.2) Prometí aportar (o ya notifiqué pago y espera validación) -> PROMETÍ PAGAR
                elif c.status in (ContributionStatus.PLEDGED, ContributionStatus.PAID) and loan.status in (
                    LoanStatus.PENDING,
                    LoanStatus.PARTIAL,
                    LoanStatus.FUNDED,
                ):
                    amt = round(float(c.amount_usd), 2)
                    if amt > 0.009:
                        is_paid_val = c.status == ContributionStatus.PAID
                        prometi_pagar["loans_usd"] += amt
                        if is_paid_val:
                            prometi_pagar["in_validation_usd"] += amt
                        prometi_pagar["items"].append({
                            "source": "loan",
                            "entity_id": loan.id,
                            "organization_id": loan.organization_id,
                            "organization_name": org_name,
                            "title": loan.motive,
                            "counterparty": counterparty,
                            "amount_usd": amt,
                            "in_validation_usd": amt if is_paid_val else 0.0,
                            "status": "paid" if is_paid_val else "pledged",
                            "status_label": "Pago enviado (en validación)" if is_paid_val else "Pendiente de transferir",
                            "due_date": None,
                        })

            # B) Yo soy el SOLICITANTE (requester_id == user_id) y el aporte es de otro socio
            elif loan.requester_id == user_id and c.funder_id != user_id:
                counterparty = get_user_name(c.funder_id)

                # B.1) Ya recibí y verifiqué el aporte -> DEBO
                if c.status in (ContributionStatus.VERIFIED, ContributionStatus.REPAY_NOTIFIED) and loan.status != LoanStatus.REPAID:
                    pending_owe = round(max(0.0, float(c.amount_usd) - float(verified_repaid)), 2)
                    if pending_owe > 0.009:
                        in_val = round(min(pending_owe, float(pending_repaid)), 2)
                        debo["loans_usd"] += pending_owe
                        debo["in_validation_usd"] += in_val
                        debo["items"].append({
                            "source": "loan",
                            "entity_id": loan.id,
                            "organization_id": loan.organization_id,
                            "organization_name": org_name,
                            "title": loan.motive,
                            "counterparty": counterparty,
                            "amount_usd": pending_owe,
                            "in_validation_usd": in_val,
                            "status": "repay_notified" if in_val > 0 else "verified",
                            "status_label": "Devolución en validación" if in_val > 0 else "Pendiente por devolver",
                            "due_date": str(loan.estimated_repayment_date) if loan.estimated_repayment_date else None,
                        })

                # B.2) Me prometieron aportar (o notificaron pago por validar) -> POR RECIBIR
                elif c.status in (ContributionStatus.PLEDGED, ContributionStatus.PAID) and loan.status in (
                    LoanStatus.PENDING,
                    LoanStatus.PARTIAL,
                    LoanStatus.FUNDED,
                ):
                    amt = round(float(c.amount_usd), 2)
                    if amt > 0.009:
                        is_paid_val = c.status == ContributionStatus.PAID
                        por_recibir["loans_usd"] += amt
                        if is_paid_val:
                            por_recibir["in_validation_usd"] += amt
                        por_recibir["items"].append({
                            "source": "loan",
                            "entity_id": loan.id,
                            "organization_id": loan.organization_id,
                            "organization_name": org_name,
                            "title": loan.motive,
                            "counterparty": counterparty,
                            "amount_usd": amt,
                            "in_validation_usd": amt if is_paid_val else 0.0,
                            "status": "paid" if is_paid_val else "pledged",
                            "status_label": "Pago recibido por confirmar" if is_paid_val else "Prometido por socio",
                            "due_date": None,
                        })

    # =========================================================================
    # 2. COLECTAS SOLIDARIAS (Colecta / CompromisoColecta)
    # =========================================================================
    colectas = (
        db.query(Colecta)
        .filter(Colecta.organization_id.in_(target_org_ids))
        .order_by(Colecta.created_at.desc())
        .all()
    )

    for col in colectas:
        org_name = orgs_map.get(col.organization_id, "Mutual")
        gestor_id = col.beneficiario_id or col.proponente_id
        gestor_name = col.beneficiario_nombre or get_user_name(gestor_id)

        for comp in col.compromisos:
            amt = round(float(comp.monto_usd or 0.0), 2)
            if amt <= 0.009:
                continue
            is_self_aporte = (comp.payment_method or "").lower().startswith("aporte propio")

            # Caso 1: Colecta en curso (PROPUESTA o ACTIVA)
            if col.estado in (EstadoColecta.PROPUESTA, EstadoColecta.ACTIVA):
                # 1.A) Mis compromisos pendientes de pago o en validación -> PROMETÍ PAGAR
                if comp.socio_id == user_id and comp.estado in (
                    EstadoCompromiso.PROMETIDO,
                    EstadoCompromiso.NOTIFICADO,
                    EstadoCompromiso.PAGADO,
                ):
                    is_in_val = comp.estado == EstadoCompromiso.PAGADO
                    prometi_pagar["colectas_usd"] += amt
                    if is_in_val:
                        prometi_pagar["in_validation_usd"] += amt
                    prometi_pagar["items"].append({
                        "source": "colecta",
                        "entity_id": col.id,
                        "organization_id": col.organization_id,
                        "organization_name": org_name,
                        "title": col.titulo,
                        "counterparty": gestor_name,
                        "amount_usd": amt,
                        "in_validation_usd": amt if is_in_val else 0.0,
                        "status": comp.estado.value,
                        "status_label": "Pago enviado (en validación)" if is_in_val else "Compromiso pendiente",
                        "due_date": str(col.fecha_pago) if col.fecha_pago else None,
                    })

                # 1.B) Soy el gestor de la colecta y otros socios prometieron aportar -> POR RECIBIR
                if (
                    gestor_id == user_id
                    and comp.socio_id != user_id
                    and comp.estado in (
                        EstadoCompromiso.PROMETIDO,
                        EstadoCompromiso.NOTIFICADO,
                        EstadoCompromiso.PAGADO,
                    )
                ):
                    is_in_val = comp.estado == EstadoCompromiso.PAGADO
                    por_recibir["colectas_usd"] += amt
                    if is_in_val:
                        por_recibir["in_validation_usd"] += amt
                    por_recibir["items"].append({
                        "source": "colecta",
                        "entity_id": col.id,
                        "organization_id": col.organization_id,
                        "organization_name": org_name,
                        "title": col.titulo,
                        "counterparty": get_user_name(comp.socio_id),
                        "amount_usd": amt,
                        "in_validation_usd": amt if is_in_val else 0.0,
                        "status": comp.estado.value,
                        "status_label": "Pago por validar" if is_in_val else "Prometido a tu colecta",
                        "due_date": str(col.fecha_pago) if col.fecha_pago else None,
                    })

            # Caso 2: Colecta CANCELADA con aportes validados pendientes de reembolso
            elif col.estado == EstadoColecta.CANCELADA and comp.estado == EstadoCompromiso.VALIDADO and not is_self_aporte:
                # 2.A) Yo aporté a una colecta de otro gestor y aún no me devuelven -> ME DEBEN
                if comp.socio_id == user_id and gestor_id != user_id:
                    me_deben["colectas_usd"] += amt
                    me_deben["items"].append({
                        "source": "colecta",
                        "entity_id": col.id,
                        "organization_id": col.organization_id,
                        "organization_name": org_name,
                        "title": f"Reembolso: {col.titulo}",
                        "counterparty": gestor_name,
                        "amount_usd": amt,
                        "in_validation_usd": 0.0,
                        "status": "refund_pending",
                        "status_label": "Colecta cancelada (reembolso pendiente)",
                        "due_date": None,
                    })
                # 2.B) Yo gestionaba la colecta cancelada y debo devolver a otro socio -> DEBO
                elif gestor_id == user_id and comp.socio_id != user_id:
                    debo["colectas_usd"] += amt
                    debo["items"].append({
                        "source": "colecta",
                        "entity_id": col.id,
                        "organization_id": col.organization_id,
                        "organization_name": org_name,
                        "title": f"Reembolso: {col.titulo}",
                        "counterparty": get_user_name(comp.socio_id),
                        "amount_usd": amt,
                        "in_validation_usd": 0.0,
                        "status": "refund_pending",
                        "status_label": "Pendiente devolver por cancelación",
                        "due_date": None,
                    })

    _finalize_bucket(me_deben)
    _finalize_bucket(debo)
    _finalize_bucket(prometi_pagar)
    _finalize_bucket(por_recibir)

    return {
        "scope": scope,
        "organization_id": organization_id if scope == "active_org" else None,
        "organizations_count": len(member_org_ids),
        "bcv_rate": bcv_rate,
        "net_debt_position_usd": round(me_deben["total_usd"] - debo["total_usd"], 2),
        "me_deben": me_deben,
        "debo": debo,
        "prometi_pagar": prometi_pagar,
        "por_recibir": por_recibir,
    }
