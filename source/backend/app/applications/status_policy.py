from app.applications.staff_schemas import ApplicationStatus


ALLOWED_TRANSITIONS: dict[
    ApplicationStatus, tuple[ApplicationStatus, ...]
] = {
    "Applied": ("Under Review", "Rejected"),
    "Under Review": ("Shortlisted", "Rejected"),
    "Shortlisted": ("Hired", "Rejected"),
    "Hired": (),
    "Rejected": (),
}


def get_allowed_transitions(
    current_status: ApplicationStatus,
) -> list[ApplicationStatus]:
    """Return valid target statuses for the current status."""

    return list(ALLOWED_TRANSITIONS.get(current_status, ()))


def is_transition_allowed(
    current_status: ApplicationStatus,
    target_status: ApplicationStatus,
) -> bool:
    """Check whether an official status transition is permitted."""

    return target_status in get_allowed_transitions(current_status)
