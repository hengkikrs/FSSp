from __future__ import annotations
from enum import Enum


class AssistantState(str, Enum):
    DISCONNECTED = "DISCONNECTED"
    DEVICE_DETECTED = "DEVICE_DETECTED"
    DEVICE_AUTHORIZED = "DEVICE_AUTHORIZED"
    SHOPEE_OPENED_BY_USER = "SHOPEE_OPENED_BY_USER"
    SESSION_VALIDATED = "SESSION_VALIDATED"
    ARMED = "ARMED"
    ACTION_DISPATCHED = "ACTION_DISPATCHED"
    WAITING_FOR_USER_REVIEW = "WAITING_FOR_USER_REVIEW"
    USER_CONFIRMED_RESULT = "USER_CONFIRMED_RESULT"
    FAILED_OR_CANCELLED = "FAILED_OR_CANCELLED"


ALLOWED_TRANSITIONS: dict[AssistantState, set[AssistantState]] = {
    AssistantState.DISCONNECTED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SHOPEE_OPENED_BY_USER,
    },
    AssistantState.DEVICE_DETECTED: {
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SHOPEE_OPENED_BY_USER,
    },
    AssistantState.DEVICE_AUTHORIZED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.SHOPEE_OPENED_BY_USER,
    },
    AssistantState.SHOPEE_OPENED_BY_USER: {
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SESSION_VALIDATED,
    },
    AssistantState.SESSION_VALIDATED: {
        AssistantState.SHOPEE_OPENED_BY_USER,
        AssistantState.ARMED,
    },
    AssistantState.ARMED: {
        AssistantState.SESSION_VALIDATED,
        AssistantState.ACTION_DISPATCHED,
    },
    AssistantState.ACTION_DISPATCHED: {
        AssistantState.WAITING_FOR_USER_REVIEW,
    },
    AssistantState.WAITING_FOR_USER_REVIEW: {
        AssistantState.USER_CONFIRMED_RESULT,
    },
    AssistantState.USER_CONFIRMED_RESULT: {
        AssistantState.SHOPEE_OPENED_BY_USER,
        AssistantState.SESSION_VALIDATED,
    },
    AssistantState.FAILED_OR_CANCELLED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.DEVICE_AUTHORIZED,
        AssistantState.SHOPEE_OPENED_BY_USER,
        AssistantState.SESSION_VALIDATED,
    },
}


def can_transition(current: AssistantState, target: AssistantState) -> bool:
    if target in {AssistantState.DISCONNECTED, AssistantState.FAILED_OR_CANCELLED}:
        return True
    return target in ALLOWED_TRANSITIONS.get(current, set())
