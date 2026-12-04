from io import BytesIO

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from app.errors import AppError

MAX_CV_BYTES = 5_000_000


def validate_cv(content: bytes) -> None:
    if content.startswith(b"%PDF-") and len(content) <= MAX_CV_BYTES:
        try:
            reader = PdfReader(BytesIO(content), strict=True)
            if not reader.is_encrypted and any(page.extract_text().strip() for page in reader.pages):
                return
        except (PyPdfError, ValueError, TypeError, KeyError, IndexError, RecursionError):
            pass
    message = "Upload one readable PDF with selectable text (up to 5 MB)."
    raise AppError(422, "INVALID_PDF", message, {"cv": message})
