"""Extract and classify scoring-relevant sections from structured or free-text JDs."""

from dataclasses import dataclass
import re
from typing import Literal
import unicodedata

SectionKind = Literal["required", "preferred", "responsibilities", "excluded"]
SourceMode = Literal["structured", "extracted", "manual_required"]


@dataclass(frozen=True)
class JdScoringContext:
    """Structured scoring inputs extracted from a job for AI rubric drafting."""

    source_mode: SourceMode
    required_qualifications: str
    preferred_qualifications: str
    responsibilities: str
    excluded_headings: list[str]
    warnings: list[str]
    raw_fallback_description: str | None = None

    @property
    def has_structured_sections(self) -> bool:
        return self.source_mode in ("structured", "extracted")

    def prompt_text(self) -> str:
        """Render the exact user content sent to the rubric model."""
        if not self.has_structured_sections and self.raw_fallback_description is not None:
            return self.raw_fallback_description

        blocks: list[str] = []
        if self.required_qualifications.strip():
            blocks.append(f"[REQUIRED QUALIFICATIONS]\n{self.required_qualifications.strip()}")
        if self.preferred_qualifications.strip():
            blocks.append(f"[PREFERRED QUALIFICATIONS]\n{self.preferred_qualifications.strip()}")
        if self.responsibilities.strip():
            blocks.append(
                "[RESPONSIBILITIES - CONTEXT ONLY; DO NOT CREATE MANDATORY CRITERIA SOLELY FROM THIS SECTION]\n"
                f"{self.responsibilities.strip()}"
            )
        return "\n\n".join(blocks)


# Ordered carefully so more specific patterns match before broad ones.
_SECTION_PATTERNS: list[tuple[SectionKind, re.Pattern[str]]] = [
    (
        "preferred",
        re.compile(
            r"^(?:"
            r"preferred(?:\s+(?:qualifications?|skills?|experience|requirements?))?|"
            r"nice[\s-]+to[\s-]+haves?|"
            r"good[\s-]+to[\s-]+haves?|"
            r"bonus(?:\s+(?:points?|skills?|qualifications?))?|"
            r"plus(?:\s+(?:points?|skills?))?|"
            r"additional\s+(?:qualifications?|skills?)|"
            r"desired(?:\s+(?:qualifications?|skills?))?|"
            r"what\s+makes\s+you\s+stand\s+out|"
            r"điểm\s+cộng|"
            r"(?:yêu\s+cầu|kỹ\s+năng)\s+ưu\s+tiên|"
            r"ưu\s+tiên"
            r")$"
        ),
    ),
    (
        "required",
        re.compile(
            r"^(?:"
            r"(?:minimum|basic|required|core|key|mandatory)\s+(?:qualifications?|requirements?|skills?)|"
            r"requirements?(?:\s+(?:&|and)\s+(?:qualifications?|skills?))?|"
            r"qualifications?(?:\s+(?:&|and)\s+(?:skills?|requirements?))?|"
            r"must[\s-]+haves?|"
            r"what\s+you(?:'ll|\s+will)?\s+(?:bring|need)|"
            r"what\s+we(?:'re|\s+are)\s+looking\s+for|"
            r"who\s+you\s+are|"
            r"skills?\s+(?:&|and)\s+(?:experience|qualifications?)|"
            r"technical\s+(?:requirements?|skills?)|"
            r"yêu\s+cầu(?:\s+(?:bắt\s+buộc|công\s+việc|ứng\s+viên|chuyên\s+môn))?|"
            r"tiêu\s+chí\s+bắt\s+buộc|"
            r"điều\s+kiện\s+ứng\s+tuyển|"
            r"kỹ\s+năng\s+yêu\s+cầu"
            r")$"
        ),
    ),
    (
        "responsibilities",
        re.compile(
            r"^(?:"
            r"(?:key|main|core|primary)?\s*responsibilities|"
            r"what\s+you(?:'ll|\s+will)\s+(?:do|work\s+on|learn|be\s+doing)|"
            r"your\s+(?:role|responsibilities|impact|day[\s-]+to[\s-]+day)|"
            r"the\s+(?:role|opportunity|position)|"
            r"job\s+(?:duties|responsibilities|summary|description)|"
            r"role\s+overview|"
            r"key\s+tasks|"
            r"mô\s+tả\s+công\s+việc|"
            r"nhiệm\s+vụ(?:\s+chính)?|"
            r"trách\s+nhiệm(?:\s+chính)?|"
            r"bạn\s+sẽ\s+làm\s+gì|"
            r"công\s+việc\s+chính"
            r")$"
        ),
    ),
    (
        "excluded",
        re.compile(
            r"^(?:"
            r"about(?:\s+(?:us|the\s+company|the\s+team|\w+(?:\s+\w+){0,3}))|"
            r"who\s+we\s+are|"
            r"our\s+(?:company|mission|values|culture|story|team)|"
            r"company\s+(?:overview|profile|culture)|"
            r"why\s+(?:join\s+us|work\s+(?:with|at)\s+us|[\w\s]{1,25})|"
            r"(?:benefits?|perks?)(?:\s+(?:&|and)\s+(?:perks?|benefits?|compensation))?|"
            r"what\s+we\s+offer|"
            r"compensation(?:\s+(?:&|and)\s+benefits?)?|"
            r"salary(?:\s+(?:&|and)\s+benefits?)?|"
            r"how\s+to\s+apply|"
            r"application\s+(?:process|instructions?)|"
            r"interview\s+process|"
            r"equal\s+(?:opportunity|employment)(?:\s+.*)?|"
            r"diversity(?:\s+(?:&|and)\s+inclusion)?|"
            r"privacy(?:\s+(?:notice|policy))?|"
            r"legal(?:\s+notice)?|"
            r"về\s+(?:chúng\s+tôi|công\s+ty)|"
            r"giới\s+thiệu\s+công\s+ty|"
            r"(?:quyền\s+lợi|phúc\s+lợi)(?:\s+và\s+(?:đãi\s+ngộ|phúc\s+lợi))?|"
            r"chế\s+độ\s+đãi\s+ngộ|"
            r"(?:hướng\s+dẫn|cách\s+thức)\s+(?:ứng\s+tuyển|nộp\s+hồ\s+sơ)|"
            r"chính\s+sách(?:\s+.*)?"
            r")$"
        ),
    ),
]

_MARKDOWN_HEADING_PREFIX = re.compile(r"^\s{0,3}(?:#{1,6}\s+|\d+\.\s+|[-*•]\s+)?")
_BOLD_WRAPPER = re.compile(r"^\*\*(.+)\*\*$|^__(.+)__$")


def _normalize_heading_candidate(line: str) -> str:
    stripped = unicodedata.normalize("NFKC", line).strip()
    if not stripped or len(stripped) > 100:
        return ""
    stripped = _MARKDOWN_HEADING_PREFIX.sub("", stripped).strip()
    match = _BOLD_WRAPPER.fullmatch(stripped)
    if match:
        stripped = (match.group(1) or match.group(2) or "").strip()
    stripped = stripped.rstrip(":：-–— ").strip()
    return " ".join(stripped.casefold().split())


def classify_heading(line: str) -> tuple[SectionKind, str] | None:
    """Return (section_kind, clean_label) when a line matches a recognized JD heading."""
    raw_stripped = line.strip()
    if not raw_stripped:
        return None
    # Sentences with terminal punctuation or long bullets are body content, not headings.
    if len(raw_stripped) > 90 or raw_stripped.endswith(".") or raw_stripped.endswith(";"):
        return None
    normalized = _normalize_heading_candidate(raw_stripped)
    if not normalized:
        return None
    for kind, pattern in _SECTION_PATTERNS:
        if pattern.fullmatch(normalized):
            label = _MARKDOWN_HEADING_PREFIX.sub("", raw_stripped).strip()
            match = _BOLD_WRAPPER.fullmatch(label)
            if match:
                label = (match.group(1) or match.group(2) or "").strip()
            label = label.rstrip(":：-–— ").strip()
            return kind, label
    return None


def extract_jd_scoring_context(
    description: str,
    *,
    required_qualifications: str | None = None,
    preferred_qualifications: str | None = None,
    responsibilities: str | None = None,
) -> JdScoringContext:
    """Resolve structured scoring fields or extract sections from a legacy free-text JD."""
    req_saved = (required_qualifications or "").strip()
    pref_saved = (preferred_qualifications or "").strip()
    resp_saved = (responsibilities or "").strip()

    if req_saved or pref_saved:
        return JdScoringContext(
            source_mode="structured",
            required_qualifications=req_saved,
            preferred_qualifications=pref_saved,
            responsibilities=resp_saved,
            excluded_headings=[],
            warnings=[],
        )

    cleaned_desc = description.strip()
    sections: dict[SectionKind, list[str]] = {
        "required": [],
        "preferred": [],
        "responsibilities": [],
        "excluded": [],
    }
    excluded_headings: list[str] = []
    current_kind: SectionKind | None = None
    unclassified_heading_count = 0

    for line in cleaned_desc.splitlines():
        classified = classify_heading(line)
        if classified is not None:
            current_kind, label = classified
            if current_kind == "excluded" and label not in excluded_headings:
                excluded_headings.append(label)
            continue

        # Detect possible non-standard heading (short Title/ALLCAPS line ending with ':' or '#').
        stripped = line.strip()
        if (
            stripped
            and len(stripped) <= 60
            and (stripped.startswith("#") or stripped.endswith(":"))
            and not stripped.startswith(("-", "*", "•"))
        ):
            unclassified_heading_count += 1
            current_kind = None
            continue

        if current_kind is not None:
            sections[current_kind].append(line)

    req_extracted = "\n".join(sections["required"]).strip()
    pref_extracted = "\n".join(sections["preferred"]).strip()
    resp_extracted = "\n".join(sections["responsibilities"]).strip()

    if req_extracted or pref_extracted:
        warnings: list[str] = []
        if unclassified_heading_count > 0:
            warnings.append(
                "Some non-standard headings were skipped. Review and adjust the extracted scoring passages before generating."
            )
        return JdScoringContext(
            source_mode="extracted",
            required_qualifications=req_extracted,
            preferred_qualifications=pref_extracted,
            responsibilities=resp_extracted,
            excluded_headings=excluded_headings,
            warnings=warnings,
        )

    warnings = [
        "Could not confidently identify standard Requirements or Preferred headings in this job description. "
        "Select or paste the exact scoring requirements below before generating an AI draft."
    ]
    return JdScoringContext(
        source_mode="manual_required",
        required_qualifications=cleaned_desc,
        preferred_qualifications="",
        responsibilities=resp_extracted,
        excluded_headings=excluded_headings,
        warnings=warnings,
        raw_fallback_description=cleaned_desc,
    )
