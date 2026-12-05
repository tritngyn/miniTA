from fastapi import Request
from starlette.exceptions import HTTPException
from fastapi.routing import APIRoute
from starlette.formparsers import MultiPartException

from app.applications.pdf import MAX_CV_BYTES
from app.errors import AppError


# Allow for form fields, multipart headers and boundaries in addition to the CV.
MAX_SUBMISSION_BYTES = MAX_CV_BYTES + 64 * 1024
LIMIT_MESSAGE = "Application upload exceeds the request size limit."


def submission_too_large() -> AppError:
    return AppError(413, "UPLOAD_TOO_LARGE", LIMIT_MESSAGE, {"cv": LIMIT_MESSAGE})


class BoundedUploadRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def bounded_handler(request: Request):
            declared = request.headers.get("content-length", "")
            if declared.isascii() and declared.isdecimal():
                # Avoid converting an unbounded header value to an integer.
                length = declared.lstrip("0") or "0"
                ceiling = str(MAX_SUBMISSION_BYTES)
                if (len(length), length) > (len(ceiling), ceiling):
                    raise submission_too_large()

            received = 0

            async def bounded_receive():
                nonlocal received
                message = await request.receive()
                if message["type"] == "http.request":
                    received += len(message.get("body", b""))
                    if received > MAX_SUBMISSION_BYTES:
                        # The multipart parser closes any temporary files it
                        # already opened when this exception unwinds.
                        raise MultiPartException(LIMIT_MESSAGE)
                return message

            bounded_request = Request(request.scope, receive=bounded_receive)
            try:
                return await handler(bounded_request)
            except HTTPException as exc:
                if received > MAX_SUBMISSION_BYTES:
                    raise submission_too_large() from exc
                raise

        return bounded_handler
