"""
Membership Module Models
"""
from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, Enum, JSON, ForeignKey
from datetime import datetime, timezone
import enum
from ...core.database import Base

def utcnow():
    return datetime.now(timezone.utc)

class MemberStatus(str, enum.Enum):
    PENDING = "pending"
    ACTIVE = "active"
    SUSPENDED = "suspended"
    INACTIVE = "inactive"
    WITHDRAWAL_REQUESTED = "withdrawal_requested"
    WITHDRAWN = "withdrawn"
    EXPELLED = "expelled"
    ON_APPEAL = "on_appeal"
    DECEASED = "deceased"
    MOROSO_BAJA = "moroso_baja"

class InviteStatus(str, enum.Enum):
    ACTIVE = "active"
    EXPIRED = "expired"
    REVOKED = "revoked"
    USED = "used"

class Organization(Base):
    __tablename__ = "organizations"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    description = Column(String(255), nullable=True)
    
    founder_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    grace_period_ends_at = Column(DateTime, nullable=True)
    
    created_at = Column(DateTime, default=utcnow)
    is_active = Column(Boolean, default=True)

    def __repr__(self):
        return f"<Organization {self.id} - {self.name}>"

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(150), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    first_name = Column(String(100), nullable=False)
    last_name = Column(String(100), nullable=False)
    phone = Column(String(20), nullable=True)
    identifier = Column(String(30), nullable=True, index=True)
    email_verified = Column(Boolean, default=False)
    email_verified_at = Column(DateTime, nullable=True)
    password_changed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    def __repr__(self):
        return f"<User {self.email}>"

class OrganizationMembership(Base):
    __tablename__ = "organization_memberships"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    organization_id = Column(Integer, ForeignKey("organizations.id"), nullable=False)
    role = Column(String(50), default="member") # e.g. "admin", "member"
    status = Column(Enum(MemberStatus), default=MemberStatus.ACTIVE)
    joined_at = Column(DateTime, default=utcnow)
    invited_by_token = Column(String(64), nullable=True)

    def __repr__(self):
        return f"<OrganizationMembership User:{self.user_id} Org:{self.organization_id} Role:{self.role}>"

class OrganizationInvite(Base):
    __tablename__ = "organization_invites"

    id = Column(Integer, primary_key=True, index=True)
    organization_id = Column(Integer, ForeignKey("organizations.id"), nullable=False)
    created_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    
    proposal_id = Column(Integer, nullable=True) 

    token = Column(String(64), unique=True, nullable=False, index=True)
    max_uses = Column(Integer, nullable=True)
    uses_count = Column(Integer, default=0)
    expires_at = Column(DateTime, nullable=True)
    status = Column(Enum(InviteStatus), default=InviteStatus.ACTIVE)

    created_at = Column(DateTime, default=utcnow)



class Member(Base):
    __tablename__ = "members"

    id = Column(Integer, primary_key=True, index=True)
    # Generic identifier (could be National ID, Passport, Student ID)
    identifier = Column(String(50), unique=True, nullable=False, index=True)
    email = Column(String(150), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    
    # Basic info
    first_name = Column(String(100), nullable=False)
    last_name = Column(String(100), nullable=False)
    phone = Column(String(20))
    
    # Status and role
    status = Column(Enum(MemberStatus), default=MemberStatus.PENDING)
    role = Column(String(50), default="member") # Configurable role via string, e.g. "admin", "founder", "member"
    
    # Extensible field for domain-specific attributes (e.g. 'department' for scientists, 'reputation' for mutuals)
    extra_fields = Column(JSON, default=dict)
    
    # Audit
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)
    
    # Optional multi-tenant field
    organization_id = Column(Integer, nullable=True, index=True)

    def __repr__(self):
        return f"<Member {self.identifier} - {self.first_name} {self.last_name}>"

class MemberWithdrawalRequest(Base):
    __tablename__ = "member_withdrawal_requests"

    id = Column(Integer, primary_key=True, index=True)
    member_id = Column(Integer, ForeignKey("members.id"), nullable=False)
    requested_at = Column(DateTime, default=utcnow)
    effective_at = Column(DateTime, nullable=False)
    status = Column(String(50), default="pending")  # pending, executed, cancelled
    cancellation_reason = Column(String(255), nullable=True)

class MemberExpulsionProcess(Base):
    __tablename__ = "member_expulsion_processes"

    id = Column(Integer, primary_key=True, index=True)
    target_member_id = Column(Integer, ForeignKey("members.id"), nullable=False)
    proposal_id = Column(Integer, nullable=False)  # We don't want a hard foreign key to governance from membership
    appeal_deadline = Column(DateTime, nullable=False)
    appeal_notes = Column(String(500), nullable=True)
    final_status = Column(String(50), default="on_appeal")  # on_appeal, expelled, appeal_won

class OrganizationEvent(Base):
    __tablename__ = "organization_events"

    id = Column(Integer, primary_key=True, index=True)
    event_type = Column(String(50), nullable=False)  # division, fusion
    proposal_id = Column(Integer, nullable=False)
    initiated_at = Column(DateTime, default=utcnow)
    completed_at = Column(DateTime, nullable=True)
    status = Column(String(50), default="in_progress")  # in_progress, completed, failed
    metadata_ = Column("metadata", JSON, default=dict)



