import re
import unicodedata
from decimal import Decimal
from uuid import uuid4

from app.applications.models import CriterionMatch
from app.jobs.models import RubricCriterion

SKILL_GROUPS = (
    ("postgresql", "postgres", "postgre sql"),
    ("fastapi", "fast api"), ("react", "reactjs", "react.js", "react js"),
    ("node.js", "nodejs", "node js"), ("vue.js", "vuejs", "vue js"),
    ("next.js", "nextjs", "next js"), ("javascript", "java script"),
    ("typescript", "type script"), ("kubernetes", "k8s"),
    ("amazon web services", "aws"), ("google cloud platform", "gcp"),
    ("c#", "c sharp"), ("ci/cd", "ci cd"),
)
ALIASES = {name: group for group in SKILL_GROUPS for name in group}

PASSAGE_BREAK = re.compile(r"(?<=[.!?])\s+(?=[^\W\d_])|\n[ \t]*\n")
CLAUSE_BREAK = re.compile(r"(?<!\d),|,(?!\d)|;|\b(?:but|however|whereas|except|nhưng|tuy nhiên)\b")
NEGATED_BEFORE = re.compile(
    r"\b(?:no(?:\s+(?:experience|kinh nghiệm))?|chưa|không|thiếu|without|never|not|lack(?:s|ed|ing)?)\b"
)
NEGATED_AFTER = re.compile(r"^\s+(?:(?:was|were|is|are|have|has|had)\s+)?(?:not|never|chưa|không)\b")
UNITS = r"years?|yrs?|months?|mos?|năm|tháng"
DURATION = rf"(?P<amount>\d+(?:[.,]\d+)?)\+?\s*(?P<unit>{UNITS})\b"
LABEL_DURATION = re.compile(r"[\s:()\-–]*\d+(?:\.\d+)?\+?\s*(?:years?|yrs?|months?|mos?|năm|tháng)\b.*$")


def _normalize(text: str) -> str:
    value = unicodedata.normalize("NFKC", text).casefold().replace("\u00ad", "")
    return " ".join(re.sub(r"[-‐‑–—]", " ", value).split())


def _criterion_pattern(criterion: RubricCriterion) -> re.Pattern[str]:
    label = _normalize(criterion.name)
    if criterion.criterion_type == "experience":
        label = LABEL_DURATION.sub("", label).strip()
        label = re.sub(r"^(?:work )?experience (?:with|in) ", "", label)
        label = re.sub(r"^kinh nghiệm (?:với |sử dụng )?", "", label)
        label = label.removesuffix(" experience").removesuffix(" kinh nghiệm").strip()
    names = {label, *(_normalize(alias) for alias in criterion.aliases or [])}
    names.discard("")
    for name in tuple(names):
        names.update(ALIASES.get(name, ()))
    if not names:
        return re.compile(r"(?!)")

    # Try longer variants first when one is a prefix of another, e.g. React and React.js.
    alternatives = "|".join(re.escape(name) for name in sorted(names, key=lambda name: (-len(name), name)))
    skill = rf"(?<![\w+#])(?:{alternatives})(?![\w+#])"
    if criterion.criterion_type != "experience":
        return re.compile(skill)

    after_skill = r"(?:\s+(?:experience|kinh nghiệm))?(?:\s*[:–-]\s*|\s+(?:for\s+)?)"
    before_skill = (
        r"(?:\s+of)?(?:\s+(?:professional\s+)?experience|\s+kinh nghiệm)?\s+"
        r"(?:(?:with|in|using|với|sử dụng|làm việc với)\s+)?"
    )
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
    amount = Decimal((groups["amount"] or groups["leading_amount"]).replace(",", "."))
    unit = groups["unit"] or groups["leading_unit"]
    months = amount * 12 if unit.startswith(("y", "năm")) else amount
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
