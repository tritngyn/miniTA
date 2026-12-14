from collections.abc import Iterator
from io import BytesIO

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from app.errors import AppError

MAX_CV_BYTES = 5_000_000


def selectable_pages(content: bytes) -> Iterator[str]:
    if not content.startswith(b"%PDF-") or len(content) > MAX_CV_BYTES:
        raise ValueError("Invalid PDF header or size.")
    reader = PdfReader(BytesIO(content), strict=True)
    if reader.is_encrypted:
        raise ValueError("Encrypted PDF.")
    for page in reader.pages:
        yield page.extract_text()


def validate_cv(content: bytes) -> None:
    try:
        if any(page.strip() for page in selectable_pages(content)):
            return
    except (PyPdfError, ValueError, TypeError, KeyError, IndexError, RecursionError):
        pass
    message = "Upload one readable PDF with selectable text (up to 5 MB)."
    raise AppError(422, "INVALID_PDF", message, {"cv": message})
