from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import get_db
from app.models import Membership, User
from app.services.auth import find_session_user

DB = Annotated[Session, Depends(get_db)]
CSRF_HEADER = "X-Rostaroo-CSRF"


def cookie_name() -> str:
    return "__Host-rostaroo_session" if get_settings().session_cookie_secure else "rostaroo_session"


def require_trusted_origin(request: Request) -> None:
    if (
        request.headers.get("origin") not in get_settings().cors_origins
        or request.headers.get(CSRF_HEADER) != "1"
    ):
        raise HTTPException(status_code=403, detail="Request origin could not be verified.")


def current_user(request: Request, db: DB) -> User:
    user = find_session_user(db, request.cookies.get(cookie_name()))
    if user is None:
        raise HTTPException(status_code=401, detail="Please log in.")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def organisation_role(organisation_id: UUID, user: CurrentUser, db: DB) -> str:
    role = db.scalar(
        select(Membership.role).where(
            Membership.organisation_id == organisation_id, Membership.user_id == user.id
        )
    )
    if role is None:
        raise HTTPException(status_code=404, detail="Organisation was not found.")
    return role


OrganisationRole = Annotated[str, Depends(organisation_role)]


def team_management_role(role: OrganisationRole) -> str:
    if role not in {"owner", "manager"}:
        raise HTTPException(status_code=403, detail="Team management requires an owner or manager.")
    return role


TeamManagement = Annotated[str, Depends(team_management_role)]
