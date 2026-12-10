from __future__ import annotations
from enum import Enum


class AssistantState(str, Enum):
    DISCONNECTED = "DISCONNECTED"
    DEVICE_DETECTED = "DEVICE_DETECTED"
    SHOPEE_OPENED = "SHOPEE_OPENED"
    AUTO_RUNNING = "AUTO_RUNNING"
    WAITING_FOR_CAPTCHA = "WAITING_FOR_CAPTCHA"
    ORDER_PLACED = "ORDER_PLACED"
    WAITING_FOR_USER = "WAITING_FOR_USER"
    FAILED_OR_CANCELLED = "FAILED_OR_CANCELLED"


ALLOWED_TRANSITIONS: dict[AssistantState, set[AssistantState]] = {
    AssistantState.DISCONNECTED: {AssistantState.DEVICE_DETECTED},
    AssistantState.DEVICE_DETECTED: {AssistantState.SHOPEE_OPENED, AssistantState.AUTO_RUNNING},
    AssistantState.SHOPEE_OPENED: {AssistantState.DEVICE_DETECTED, AssistantState.AUTO_RUNNING},
    AssistantState.AUTO_RUNNING: {
        AssistantState.WAITING_FOR_CAPTCHA,
        AssistantState.ORDER_PLACED,
        AssistantState.WAITING_FOR_USER,
    },
    AssistantState.WAITING_FOR_CAPTCHA: {AssistantState.AUTO_RUNNING},
    AssistantState.ORDER_PLACED: {AssistantState.DEVICE_DETECTED, AssistantState.SHOPEE_OPENED},
    AssistantState.WAITING_FOR_USER: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.SHOPEE_OPENED,
        AssistantState.AUTO_RUNNING,
    },
    AssistantState.FAILED_OR_CANCELLED: {
        AssistantState.DEVICE_DETECTED,
        AssistantState.SHOPEE_OPENED,
        AssistantState.AUTO_RUNNING,
    },
}


def can_transition(current: AssistantState, target: AssistantState) -> bool:
    if target in {AssistantState.DISCONNECTED, AssistantState.FAILED_OR_CANCELLED}:
        return True
    return target in ALLOWED_TRANSITIONS.get(current, set())
