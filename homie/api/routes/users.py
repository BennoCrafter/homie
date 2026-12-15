from fastapi import APIRouter
from pydantic import BaseModel

from homie.api import auth

router = APIRouter(prefix="/users", tags=["users"])


class User(BaseModel):
    name: str
    role: str


class UserIn(User):
    password: str = ""  # empty: keep the current one


@router.get("")
def users() -> list[User]:
    return [User(name=n, role=u["role"]) for n, u in sorted(auth.users().items())]


@router.put("")
def save(body: UserIn) -> list[User]:
    auth.save_user(body.name, body.role, body.password)
    return users()


@router.delete("/{name}")
def delete(name: str) -> list[User]:
    auth.delete_user(name)
    return users()
