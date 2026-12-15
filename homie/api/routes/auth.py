from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from homie.api import auth

router = APIRouter(prefix="/auth", tags=["auth"])


class AuthState(BaseModel):
    password_set: bool
    logged_in: bool


class Password(BaseModel):
    password: str


def _set_cookie(response: Response, token: str) -> None:
    # no Secure flag: the portal is plain http on the LAN (Caddy may add TLS in front)
    response.set_cookie(auth.COOKIE, token, max_age=auth.SESSION_DAYS * 86400, httponly=True, samesite="strict")


@router.get("")
def state(request: Request) -> AuthState:
    return AuthState(password_set=auth.password_set(), logged_in=auth.valid(request.cookies.get(auth.COOKIE)))


@router.post("/setup")
def setup(body: Password, response: Response) -> AuthState:
    token = auth.set_password(body.password)
    if not token:
        raise HTTPException(409, "A password is set already")
    _set_cookie(response, token)
    return AuthState(password_set=True, logged_in=True)


@router.post("/login")
def login(body: Password, request: Request, response: Response) -> AuthState:
    try:
        token = auth.login(body.password, request.client.host if request.client else "")
    except PermissionError as error:
        raise HTTPException(429, str(error)) from None
    if not token:
        raise HTTPException(401, "Wrong password")
    _set_cookie(response, token)
    return AuthState(password_set=True, logged_in=True)


@router.post("/logout")
def logout(request: Request, response: Response) -> AuthState:
    auth.logout(request.cookies.get(auth.COOKIE, ""))
    response.delete_cookie(auth.COOKIE)
    return AuthState(password_set=True, logged_in=False)
