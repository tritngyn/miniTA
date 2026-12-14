import re
import unicodedata
from decimal import Decimal
from uuid import uuid4

from app.applications.models import CriterionMatch
from app.jobs.models import RubricCriterion

PASSAGE_BREAK = re.compile(r"(?<=[.!?])\s+(?=[A-Z])|\n[ \t]*\n")
CLAUSE_BREAK = re.compile(r"[,;]|\b(?:but|however|whereas|except)\b")
NEGATED_BEFORE = re.compile(
    r"\b(?:no(?:\s+experience)?|without|never|not|lack(?:s|ed|ing)?)\b"
)
NEGATED_AFTER = re.compile(r"^\s+(?:(?:was|were|is|are|have|has|had)\s+)?(?:not|never)\b")
DURATION = r"(?P<amount>\d+(?:\.\d+)?)\+?\s*(?P<unit>years?|yrs?|months?|mos?)\b"
LABEL_DURATION = re.compile(r"[\s:()\-–]*\d+(?:\.\d+)?\+?\s*(?:years?|yrs?|months?|mos?)\b.*$")


def _normalize(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _criterion_pattern(criterion: RubricCriterion) -> re.Pattern[str]:
    label = _normalize(criterion.name)
    if criterion.criterion_type == "experience":
        label = LABEL_DURATION.sub("", label).strip()
        label = re.sub(r"^(?:work )?experience (?:with|in) ", "", label)
        label = label.removesuffix(" experience").strip()
    names = {label, *(_normalize(alias) for alias in criterion.aliases or [])}
    names.discard("")
    if not names:
        return re.compile(r"(?!)")

    # Try longer variants first when one is a prefix of another, e.g. React and React.js.
    alternatives = "|".join(re.escape(name) for name in sorted(names, key=lambda name: (-len(name), name)))
    skill = rf"(?<![\w+#])(?:{alternatives})(?![\w+#])"
    if criterion.criterion_type != "experience":
        return re.compile(skill)

    after_skill = r"(?:\s+experience)?(?:\s*[:–-]\s*|\s+(?:for\s+)?)"
    before_skill = r"(?:\s+of)?(?:\s+(?:professional\s+)?experience)?\s+(?:(?:with|in|using)\s+)?"
    return re.compile(
        rf"{skill}{after_skill}{DURATION}|"
        rf"{DURATION.replace('amount', 'leading_amount').replace('unit', 'leading_unit')}"
        rf"{before_skill}{skill}"
    )


def _is_evidence(clause: str, match: re.Match[str], criterion: RubricCriterion) -> bool:
    if NEGATED_BEFORE.search(clause[:match.start()]) or NEGATED_AFTER.search(clause[match.end():]):
        return False
    if criterion.criterion_type != "experience":
        return True
    groups = match.groupdict()
    amount = Decimal(groups["amount"] or groups["leading_amount"])
    unit = groups["unit"] or groups["leading_unit"]
    months = amount * 12 if unit.startswith("y") else amount
    return criterion.min_months is not None and months >= criterion.min_months


def match_criteria(
    text: str, criteria: list[RubricCriterion]
) -> tuple[Decimal, list[CriterionMatch]]:
    """Evaluate each approved criterion and retain verbatim supporting passages."""
    passages = [
        (passage, CLAUSE_BREAK.split(_normalize(passage)))
        for passage in PASSAGE_BREAK.split(text)
        if passage.strip()
    ]
    score = Decimal("0.00")
    evidence_rows = []
    for criterion in criteria:
        pattern = _criterion_pattern(criterion)
        excerpt = next((
            passage for passage, clauses in passages
            if any(_is_evidence(clause, match, criterion)
                   for clause in clauses for match in pattern.finditer(clause))
        ), None)
        if excerpt is not None:
            score += criterion.weight
        evidence_rows.append(CriterionMatch(
            id=f"evidence_{uuid4().hex}",
            rubric_criterion_id=criterion.id,
            criterion_label=criterion.name,
            criterion_type_snapshot=criterion.criterion_type,
            weight_percent_snapshot=criterion.weight,
            outcome="Matched" if excerpt is not None else "Missing",
            evidence_excerpt=excerpt,
            evidence_not_found=excerpt is None,
            display_order=criterion.display_order,
        ))
    return score, evidence_rows
