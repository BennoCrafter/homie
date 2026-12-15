from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from homie.api import auth

router = APIRouter(prefix="/auth", tags=["auth"])


class AuthState(BaseModel):
    name: str  # "" for a guest
    role: str  # guest, user, admin
    setup_needed: bool  # no admin yet: the first visitor makes one


class Credentials(BaseModel):
    name: str
    password: str


def _set_cookie(response: Response, token: str) -> None:
    response.set_cookie(auth.COOKIE, token, max_age=auth.SESSION_DAYS * 86400, httponly=True, samesite="strict")


def _state(name: str, role: str) -> AuthState:
    return AuthState(name=name, role=role, setup_needed=not auth.any_admin())


@router.get("")
def state(request: Request) -> AuthState:
    return _state(request.state.user, request.state.role)


@router.post("/setup")
def setup(body: Credentials, response: Response) -> AuthState:
    token = auth.setup(body.name, body.password)
    if not token:
        raise HTTPException(409, "There is an admin already")
    _set_cookie(response, token)
    return _state(*auth.who(token))


@router.post("/login")
def login(body: Credentials, request: Request, response: Response) -> AuthState:
    try:
        token = auth.login(body.name, body.password, request.client.host if request.client else "")
    except PermissionError as error:
        raise HTTPException(429, str(error)) from None
    if not token:
        raise HTTPException(401, "Wrong name or password")
    _set_cookie(response, token)
    return _state(*auth.who(token))


@router.post("/logout")
def logout(request: Request, response: Response) -> AuthState:
    auth.logout(request.cookies.get(auth.COOKIE, ""))
    response.delete_cookie(auth.COOKIE)
    return _state("", "guest")
