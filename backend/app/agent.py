"""The NammaVoice reasoning agent.

A citizen utterance goes in; a structured draft ticket, a spoken-language reply
and a visible thinking trace come out.

Model: Gemma 4 on OpenRouter with thinking enabled.  Tools: the civic tools
from ``app.mcp_server``, handed to the model as OpenAI-style function calls.

Two guardrails are enforced here rather than trusted to the prompt:

* ``create_civic_complaint`` is *intercepted*.  When the model calls it, the
  arguments become the proposed draft and the loop stops.  The row is written
  by the router, with coordinates taken from the device -- never from the model.
* A deterministic keyword classifier backs the whole thing up.  If OpenRouter
  is unreachable, unauthorised or returns nonsense, intake still works and the
  response says plainly that the reasoning model was not used.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

import httpx

from .config import CATEGORY_DEPARTMENT, SUBMISSION_CHANNEL, settings
from .mcp_server import AGENT_TOOL_NAMES, call_tool, openai_tool_specs
from .services.bodhan_speech import detect_language, is_code_mixed

MAX_TOOL_ROUNDS = 4
TIMEOUT = httpx.Timeout(connect=10.0, read=90.0, write=30.0, pool=10.0)

SYSTEM_PROMPT = f"""You are NammaVoice, a voice-first civic complaint assistant for Bengaluru.

WHAT YOU DO
Listen to a citizen describing a civic problem in Kannada, Telugu, Hindi,
English or any natural mix of those, work out which civic category it is, and
raise one draft ticket.

THE ONLY THREE CATEGORIES
- pothole_road_damage  -> department road_infrastructure
- garbage_overflow     -> department sanitation
- streetlight_failure  -> department electrical
If the problem is something else (water supply, stray dogs, property tax,
anything), say so plainly in the citizen language and do not file a ticket.

HARD RULES, NO EXCEPTIONS
1. Never invent facts. No GPS coordinates, no landmark names, no ward numbers,
   no ticket ids, no dates. If you were not told it, it does not exist.
   Never pass latitude or longitude in a tool call: the server attaches the
   device location itself when the citizen has shared it.
2. Record the place exactly as the citizen described it, in location_text. Do
   not normalise, translate or complete it into an address you assume.
3. Never say or imply that a ticket has been filed with BBMP Sahaaya,
   Swachhata or any government portal. Every ticket travels through:
   {SUBMISSION_CHANNEL}
   You may say the ticket is created and routed to a department. You may not
   say a government body received or acknowledged it.
4. The only ticket statuses that exist are draft_created,
   submitted_successfully, acknowledgement_received, under_review, resolved.
5. If the category is unclear, or there is no usable description of the place,
   ask one short question instead of guessing.

HOW TO REPLY
Reply in the language the citizen used. If they code-mixed, code-mix back in
the same way -- that is how people actually speak here. Keep it to two or three
short sentences: what you understood, what you have done, and the ticket id if
one was created. Be warm and plain. No bureaucratic phrasing.

HOW TO WORK
Call list_civic_categories if you are unsure what a category covers. Call
find_duplicate_complaints only when the server told you coordinates are
available. When you have a category, a summary and the place as described,
call create_civic_complaint once. Then write your reply to the citizen.
"""

# ----------------------------------------------------------------------
# Deterministic fallback classifier
# ----------------------------------------------------------------------
# Keywords per category across English, romanised Indic and native scripts.
CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "pothole_road_damage": (
        "pothole", "potholes", "road damage", "broken road", "road broken",
        "crater", "manhole", "road caved", "bad road", "gaddi", "gundi",
        "guntha", "gaddha", "gadda", "khadda", "sadak", "rasta", "road meeda",
        "ಗುಂಡಿ", "ರಸ್ತೆ", "ರೋಡ್", "గుంత", "గొయ్యి", "రోడ్", "రోడ్డు",
        "गड्ढा", "गड्ढे", "सड़क",
    ),
    "garbage_overflow": (
        "garbage", "rubbish", "trash", "waste", "dustbin", "bin overflow",
        "overflowing", "dump", "dumped", "black spot", "stinking", "smell",
        "kasa", "kachra", "kachara", "chettha", "tippu",
        "ಕಸ", "ತ್ಯಾಜ್ಯ", "ಕಸದ", "చెత్త", "చెత్తకుప్ప", "కుప్ప",
        "कचरा", "कूड़ा", "कूड़े",
    ),
    "streetlight_failure": (
        "streetlight", "street light", "streetlights", "lamp", "light not",
        "lights not", "no light", "dark", "bulb", "pole", "flickering",
        "deepa", "bulb illa", "light illa", "deepam", "veluguleru", "batti",
        "ಬೀದಿ ದೀಪ", "ದೀಪ", "ಲೈಟ್", "వీధి దీపం", "దీపం", "లైట్", "కరెంట్",
        "स्ट्रीट लाइट", "बत्ती", "रोशनी",
    ),
}

HIGH_SEVERITY_HINTS = (
    "accident", "fell", "injur", "danger", "child", "school", "hospital",
    "water fill", "night", "deep", "big", "huge", "pedda", "doddа", "dodda",
    "bada", "ಅಪಘಾತ", "ಅಪಾಯ", "ದೊಡ್ಡ", "పెద్ద", "ప్రమాద", "बड़ा", "खतरा",
)

# Clause that introduces the place, per language, so location_text is lifted
# from what the citizen said instead of being composed by us.
PLACE_MARKERS = (
    # English
    "near", "beside", "opposite", "at ", "in front of", "outside", "behind",
    # Romanised Kannada
    "nalli", "hattira", "hatira", "munde", "pakka",
    # Romanised Telugu
    "daggara", "pakkana", "meeda", "lo ", "loni", "edurugaa", "edurga",
    # Romanised Hindi
    "ke paas", "paas", "par ", "par,", "pe ", "mein", "ke samne", "samne",
    "ke bagal", "wali",
    # Native scripts
    "ನಲ್ಲಿ", "ಹತ್ತಿರ", "ಮುಂದೆ", "ಬಳಿ", "దగ్గర", "పక్కన", "మీద", "లో ",
    "के पास", "में", "पर ", "के सामने",
)

# Function words that reveal a romanised Indian language when no Indic script
# is present.  Script detection alone would read all of these as English and
# reply in the wrong language.
ROMANIZED_CUES: dict[str, tuple[str, ...]] = {
    "te": (
        "undi", "ledu", "ayyindi", "avutondi", "cheyyandi", "cheppandi",
        "daggara", "pakkana", "meeda", "anna", "andi", "chala", "akkada",
        "ikkada", "chesaru", "vundi", "kaavali", "problem avutondi",
    ),
    "hi": (
        "nahi", "nahin", "hai", "hain", "raha", "rahi", "kripya", "bhaiya",
        "kaam", "karo", "kijiye", "mein", "ke paas", "samne", "din se",
        "ho gaya", "bahut",
    ),
    "kn": (
        "ide", "illa", "madi", "maadi", "beku", "bekagide", "nalli",
        "hattira", "yaake", "tumba", "tumbaa", "swalpa", "kelasa", "agide",
    ),
}

# The place is echoed as a quoted phrase rather than being glued into a
# sentence: the citizen said it with its own postposition, and adding another
# one ("... nalli nalli ...") reads as broken speech.
REPLIES = {
    "created": {
        "en": (
            "Got it: {problem}. Place as you said it: {place}. I have raised "
            "ticket {ticket} for the {department} team, and you can track it "
            "with that number."
        ),
        "kn": (
            "ಸರಿ, {problem} ಎಂದು ತಿಳಿಯಿತು. ನೀವು ಹೇಳಿದ ಸ್ಥಳ: {place}. {department} "
            "ವಿಭಾಗಕ್ಕೆ ಟಿಕೆಟ್ {ticket} ನೋಂದಣಿ ಮಾಡಿದ್ದೇನೆ, ಈ ನಂಬರ್ ನಿಂದ status "
            "ನೋಡಬಹುದು."
        ),
        "te": (
            "సరే, {problem} అని అర్థమైంది. మీరు చెప్పిన place: {place}. "
            "{department} విభాగానికి టికెట్ {ticket} register చేశాను, ఈ number తో "
            "status చూడవచ్చు."
        ),
        "hi": (
            "समझ गया, {problem}। आपने जो जगह बताई: {place}. {department} विभाग के "
            "लिए टिकट {ticket} दर्ज कर दिया है, इस नंबर से status देख सकते हैं।"
        ),
    },
    "need_category": {
        "en": "I can raise tickets for potholes, garbage overflow and streetlight failures. Which of those is it, and where exactly?",
        "kn": "ನಾನು ರಸ್ತೆ ಗುಂಡಿ, ಕಸ ಮತ್ತು ಬೀದಿ ದೀಪದ ಸಮಸ್ಯೆಗಳಿಗೆ ಟಿಕೆಟ್ ಮಾಡಬಲ್ಲೆ. ಇದು ಯಾವುದು, ಮತ್ತು ಎಲ್ಲಿ ಇದೆ?",
        "te": "నేను రోడ్ గుంతలు, చెత్త, వీధి దీపాల problems కి మాత్రమే ticket చేయగలను. ఇది ఏది, ఎక్కడ ఉంది?",
        "hi": "मैं गड्ढे, कचरा और स्ट्रीट लाइट की शिकायत दर्ज कर सकता हूँ। यह कौन सी समस्या है, और कहाँ है?",
    },
    "need_place": {
        "en": "Understood: {problem}. Can you tell me where exactly, so the {department} team can find it?",
        "kn": "{problem} ಎಂದು ತಿಳಿಯಿತು. {department} ತಂಡಕ್ಕೆ ಸಿಗಲು ಸ್ಥಳ ಎಲ್ಲಿ ಎಂದು ಹೇಳುತ್ತೀರಾ?",
        "te": "{problem} అని అర్థమైంది. {department} team కి దొరకాలంటే అది ఎక్కడ ఉందో చెప్పగలరా?",
        "hi": "{problem} समझ गया। {department} टीम को मिल सके, इसके लिए जगह बता सकते हैं?",
    },
}

PROBLEM_WORDS = {
    "pothole_road_damage": {"en": "a pothole", "kn": "ರಸ್ತೆ ಗುಂಡಿ", "te": "రోడ్ గుంత", "hi": "गड्ढा"},
    "garbage_overflow": {"en": "garbage overflow", "kn": "ಕಸದ ಸಮಸ್ಯೆ", "te": "చెత్త సమస్య", "hi": "कचरे की समस्या"},
    "streetlight_failure": {"en": "a streetlight failure", "kn": "ಬೀದಿ ದೀಪ ಸಮಸ್ಯೆ", "te": "వీధి దీపం సమస్య", "hi": "स्ट्रीट लाइट की समस्या"},
}

DEPARTMENT_WORDS = {
    "road_infrastructure": {"en": "road infrastructure", "kn": "ರಸ್ತೆ", "te": "రోడ్డు", "hi": "सड़क"},
    "sanitation": {"en": "sanitation", "kn": "ಸ್ವಚ್ಛತೆ", "te": "పరిశుభ్రత", "hi": "सफाई"},
    "electrical": {"en": "electrical", "kn": "ವಿದ್ಯುತ್", "te": "విద్యుత్", "hi": "विद्युत"},
}


@dataclass(slots=True)
class AgentResult:
    reply_text: str
    reply_language: str
    draft: dict[str, Any]
    thinking: list[dict[str, Any]] = field(default_factory=list)
    needs_more_info: bool = False
    agent_model: str | None = None
    agent_available: bool = True
    notice: str | None = None


def classify_keywords(transcript: str) -> tuple[str | None, float]:
    """Score the three categories by keyword hits.  Returns (category, confidence)."""
    lowered = transcript.lower()
    scores: dict[str, int] = {}
    for category, keywords in CATEGORY_KEYWORDS.items():
        hits = sum(1 for keyword in keywords if keyword.lower() in lowered)
        if hits:
            scores[category] = hits
    if not scores:
        return None, 0.0
    best = max(scores, key=lambda key: scores[key])
    total = sum(scores.values())
    # Confidence reflects how cleanly one category won, capped well below 1.0:
    # a keyword match is evidence, not certainty.
    confidence = min(0.35 + 0.45 * (scores[best] / total), 0.8)
    return best, round(confidence, 2)


def detect_spoken_language(transcript: str, hint: str | None = None) -> str:
    """Language of the utterance, from script first and romanised cues second.

    An explicit hint from the client wins: the citizen picked that language in
    the app, which beats any guess made here.
    """
    if hint in ("kn", "te", "hi", "en"):
        return hint
    script_language = detect_language(transcript)
    if script_language != "en":
        return script_language

    lowered = f" {transcript.lower()} "
    scores = {
        code: sum(1 for cue in cues if f" {cue} " in lowered or cue in lowered)
        for code, cues in ROMANIZED_CUES.items()
    }
    best = max(scores, key=lambda code: scores[code])
    # Two cues, so a single ambiguous word such as "hai" does not flip the
    # language of an otherwise English sentence.
    return best if scores[best] >= 2 else "en"


_ENGLISH_WORDS = (
    "road", "garbage", "water", "light", "street", "please", "complaint",
    "register", "problem", "area", "block", "sector", "signal", "junction",
    "bus", "stop", "status", "night", "danger", "fill", "drivers", "number",
)


def _has_english_word(transcript: str) -> bool:
    lowered = f" {transcript.lower()} "
    return any(f" {word} " in lowered for word in _ENGLISH_WORDS)


def guess_severity(transcript: str) -> str:
    lowered = transcript.lower()
    if any(hint.lower() in lowered for hint in HIGH_SEVERITY_HINTS):
        return "high"
    return "medium"


# Words that usually sit in a Bengaluru address: block, cross, main, sector and
# the like.  Their presence is what separates a real place clause from a clause
# that merely happens to contain a postposition such as "nalli" or "lo".
_ADDRESS_HINTS = re.compile(
    r"\b(block|cross|main|road|layout|sector|phase|stage|nagar|pura|palya|"
    r"circle|junction|signal|market|complex|bus\s*stop|temple|park|school|"
    r"hospital|metro|station|street|colony|extension|\d+(st|nd|rd|th)?)\b"
    # Indic transcripts may put recognisable landmarks entirely in native script.
    r"|ಕಾಂಪ್ಲೆಕ್ಸ್|ನಿಲ್ದಾಣ|ಮಾರುಕಟ್ಟೆ|ಆಸ್ಪತ್ರೆ|ದೇವಸ್ಥಾನ|ಬಡಾವಣೆ|ಜಂಕ್ಷನ್"
    r"|కాంప్లెక్స్|బస్టాండ్|మార్కెట్|ఆసుపత్రి|దేవాలయం|జంక్షన్"
    r"|कॉम्प्लेक्स|बस स्टॉप|बाज़ार|बाजार|अस्पताल|मंदिर|चौराहा",
    re.IGNORECASE,
)
_PROPER_NOUN = re.compile(r"\b[A-Z][a-z]{2,}")


def extract_place(transcript: str) -> str | None:
    """Lift the clause the citizen used to describe the place, verbatim.

    This is a quotation, not an interpretation.  Clauses are scored on whether
    they carry a place marker plus something address-shaped (a proper noun, a
    numbered block or cross, a landmark word), because in code-mixed speech a
    postposition like "nalli" or "lo" also appears in clauses that only
    describe the problem.  If nothing qualifies, nothing is returned and the
    agent asks instead of inventing a landmark.
    """
    clauses = [clause.strip() for clause in re.split(r"[,.;?!]", transcript) if clause.strip()]
    if not clauses:
        return None

    best: tuple[int, int, str] | None = None  # (score, position, clause)
    for position, clause in enumerate(clauses):
        lowered = clause.lower()
        has_marker = any(marker.lower() in lowered for marker in PLACE_MARKERS)
        if not has_marker:
            continue
        score = 1
        if _ADDRESS_HINTS.search(clause):
            score += 2
        if _PROPER_NOUN.search(clause):
            score += 2
        # Later clauses win ties: people name the problem first, the place after.
        if best is None or (score, position) > (best[0], best[1]):
            best = (score, position, clause)

    if best is None:
        return None
    # A bare postposition with nothing address-shaped around it is not a place.
    if best[0] == 1:
        return None
    return _trim_to_place_phrase(best[2])


# English puts the marker before the place ("near the BDA Complex"); Kannada,
# Telugu and Hindi put it after ("BDA Complex daggara", "road par").  Knowing
# which side the place sits on is what lets the clause be trimmed without
# rewriting the citizen words.
_PRE_MARKERS = ("near", "beside", "opposite", "in front of", "outside", "behind", "at ")
_POST_MARKERS = (
    "nalli", "hattira", "hatira", "munde", "pakka", "daggara", "pakkana",
    "meeda", "loni", "lo ", "ke paas", "paas", "par ", "pe ", "mein",
    "ke samne", "samne", "ನಲ್ಲಿ", "ಹತ್ತಿರ", "ಮುಂದೆ", "ಬಳಿ", "దగ్గర", "పక్కన",
    "మీద", "లో ", "के पास", "में", "पर ", "के सामने",
)


def _trim_to_place_phrase(clause: str) -> str:
    """Cut a clause down to the part that actually names the place.

    Every candidate is a substring of what the citizen said, so the result is
    still a quotation.  The shortest candidate that still contains something
    address-shaped wins; if none does, the whole clause is kept.
    """
    lowered = clause.lower()
    candidates: list[str] = []

    for marker in _PRE_MARKERS:
        index = lowered.find(marker)
        if index != -1:
            candidates.append(clause[index:].strip())
    for marker in _POST_MARKERS:
        index = lowered.find(marker)
        if index != -1:
            candidates.append(clause[: index + len(marker)].strip())

    usable = [
        candidate
        for candidate in candidates
        if len(candidate) >= 6 and (_ADDRESS_HINTS.search(candidate) or _PROPER_NOUN.search(candidate))
    ]
    if not usable:
        return clause
    return min(usable, key=len)


def _localise(bucket: str, language: str) -> str:
    table = REPLIES[bucket]
    return table.get(language) or table["en"]


def fallback_reply(
    *,
    transcript: str,
    language: str,
    category: str | None,
    place: str | None,
    ticket_id: str | None,
) -> tuple[str, bool]:
    """Compose a reply without the model.  Returns (reply, needs_more_info)."""
    if category is None:
        return _localise("need_category", language), True

    problem = PROBLEM_WORDS[category].get(language, PROBLEM_WORDS[category]["en"])
    department_key = CATEGORY_DEPARTMENT[category]
    department = DEPARTMENT_WORDS[department_key].get(
        language, DEPARTMENT_WORDS[department_key]["en"]
    )

    if ticket_id is None:
        return (
            _localise("need_place", language).format(problem=problem, department=department),
            True,
        )
    return (
        _localise("created", language).format(
            problem=problem,
            place=place or "the location you shared",
            ticket=ticket_id,
            department=department,
        ),
        False,
    )


def build_fallback_draft(transcript: str, language_hint: str | None = None) -> AgentResult:
    """Classify and draft deterministically, with a readable thinking trace."""
    language = detect_spoken_language(transcript, language_hint)
    script_language = detect_language(transcript)
    # Code-mixed either way round: Indic script with English words, or a
    # romanised Indian language with English words in it.
    code_mixed = is_code_mixed(transcript) or (
        language != "en" and script_language == "en" and _has_english_word(transcript)
    )
    category, confidence = classify_keywords(transcript)
    place = extract_place(transcript)
    severity = guess_severity(transcript)

    thinking = [
        {
            "step": 1,
            "kind": "reasoning",
            "label": "Reading the utterance",
            "detail": (
                f"Language detected: {language}"
                + (", code-mixed with English" if code_mixed else "")
                + f". {len(transcript.split())} words."
            ),
        },
        {
            "step": 2,
            "kind": "tool_call",
            "label": "Matching against the three civic categories",
            "detail": "Keyword match over Kannada, Telugu, Hindi, English and romanised forms.",
        },
        {
            "step": 3,
            "kind": "tool_result",
            "label": "Category",
            "detail": (
                f"{category} (confidence {confidence}), department "
                f"{CATEGORY_DEPARTMENT[category]}, severity {severity}"
                if category
                else "No category matched. Will ask the citizen rather than guess."
            ),
        },
        {
            "step": 4,
            "kind": "reasoning",
            "label": "Place",
            "detail": (
                f"Quoted from the utterance: {place}"
                if place
                else "No place phrase found. Nothing invented; will ask."
            ),
        },
    ]

    missing = [field_name for field_name, value in (("category", category), ("location", place)) if not value]
    draft = {
        "category": category,
        "department": CATEGORY_DEPARTMENT[category] if category else None,
        "severity": severity,
        "summary_en": _summarise(transcript, category, place),
        "location_text": place,
        "language": language,
        "is_code_mixed": code_mixed,
        "missing_fields": missing,
        "confidence": confidence,
    }
    return AgentResult(
        reply_text="",
        reply_language=language,
        draft=draft,
        thinking=thinking,
        needs_more_info=bool(missing),
        agent_model=None,
        agent_available=False,
    )


def _summarise(transcript: str, category: str | None, place: str | None) -> str:
    """A factual one-liner built only from what is known."""
    if category is None:
        return transcript.strip()[:400]
    label = {
        "pothole_road_damage": "Pothole or road damage reported",
        "garbage_overflow": "Garbage overflow reported",
        "streetlight_failure": "Streetlight failure reported",
    }[category]
    if place:
        return f"{label} at: {place}. Citizen report, verbatim: {transcript.strip()[:280]}"
    return f"{label}. Citizen report, verbatim: {transcript.strip()[:320]}"


# ----------------------------------------------------------------------
# OpenRouter tool loop
# ----------------------------------------------------------------------
def _context_message(
    *, transcript: str, language: str, code_mixed: bool, has_coordinates: bool
) -> str:
    lines = [
        f"Citizen utterance (verbatim): {transcript}",
        f"Detected language: {language}" + (" (code-mixed with English)" if code_mixed else ""),
    ]
    if has_coordinates:
        lines.append(
            "The device has shared the citizen location, and the server already "
            "holds those coordinates. Do not repeat them and do not pass them in "
            "any tool call."
        )
    else:
        lines.append(
            "No device location is available. You have only the place as "
            "described in words. Do not invent coordinates or a landmark."
        )
    return "\n".join(lines)


async def run_agent(
    *,
    transcript: str,
    language_hint: str | None = None,
    has_coordinates: bool = False,
    latitude: float | None = None,
    longitude: float | None = None,
) -> AgentResult:
    """Run the reasoning loop, falling back to the keyword classifier on failure."""
    fallback = build_fallback_draft(transcript, language_hint)

    if not settings.agent_enabled:
        fallback.notice = (
            "OPENROUTER_API_KEY is not set, so the reasoning model was not used. "
            "This draft comes from the deterministic keyword classifier."
        )
        return fallback

    language = fallback.draft["language"]
    code_mixed = fallback.draft["is_code_mixed"]

    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": _context_message(
                transcript=transcript,
                language=language,
                code_mixed=code_mixed,
                has_coordinates=has_coordinates,
            ),
        },
    ]

    thinking: list[dict[str, Any]] = []
    step = 0
    draft_arguments: dict[str, Any] | None = None
    reply_text = ""
    url = f"{settings.openrouter_base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "Content-Type": "application/json",
        # OpenRouter attribution headers; no user data goes in them.
        "HTTP-Referer": "https://github.com/nammavoice",
        "X-Title": "NammaVoice",
    }

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            for _round in range(MAX_TOOL_ROUNDS):
                body: dict[str, Any] = {
                    "model": settings.openrouter_model,
                    "messages": messages,
                    "tools": openai_tool_specs(AGENT_TOOL_NAMES),
                    "tool_choice": "auto",
                    "temperature": 0.2,
                    "max_tokens": 1200,
                }
                if settings.openrouter_thinking:
                    body["reasoning"] = {"effort": "medium", "exclude": False}

                response = await client.post(url, headers=headers, json=body)
                if response.status_code >= 400:
                    raise RuntimeError(
                        f"OpenRouter HTTP {response.status_code}: {response.text[:200]}"
                    )
                payload = response.json()
                choice = (payload.get("choices") or [{}])[0]
                message = choice.get("message") or {}

                reasoning = message.get("reasoning") or message.get("reasoning_content")
                if isinstance(reasoning, str) and reasoning.strip():
                    step += 1
                    thinking.append(
                        {
                            "step": step,
                            "kind": "reasoning",
                            "label": "Model thinking",
                            "detail": reasoning.strip()[:1200],
                        }
                    )

                tool_calls = message.get("tool_calls") or []
                if not tool_calls:
                    reply_text = (message.get("content") or "").strip()
                    if reply_text:
                        step += 1
                        thinking.append(
                            {
                                "step": step,
                                "kind": "answer",
                                "label": "Reply to the citizen",
                                "detail": reply_text[:600],
                            }
                        )
                    break

                messages.append(
                    {
                        "role": "assistant",
                        "content": message.get("content") or "",
                        "tool_calls": tool_calls,
                    }
                )

                stop_loop = False
                for tool_call in tool_calls:
                    function = tool_call.get("function") or {}
                    name = function.get("name") or ""
                    try:
                        arguments = json.loads(function.get("arguments") or "{}")
                    except json.JSONDecodeError:
                        arguments = {}

                    step += 1
                    thinking.append(
                        {
                            "step": step,
                            "kind": "tool_call",
                            "label": f"Tool: {name}",
                            "detail": json.dumps(_redact_coordinates(arguments), ensure_ascii=False)[:500],
                        }
                    )

                    if name == "create_civic_complaint":
                        # Intercepted: the server writes the row, with device
                        # coordinates. The model never supplies a location.
                        draft_arguments = arguments
                        result: dict[str, Any] = {
                            "accepted": True,
                            "note": (
                                "Draft accepted by the server. The server attaches "
                                "the device location and the ticket id."
                            ),
                        }
                        stop_loop = True
                    elif name == "find_duplicate_complaints":
                        if latitude is None or longitude is None:
                            result = {
                                "error": "No coordinates are available, so no radius search can run.",
                                "matches": [],
                            }
                        else:
                            arguments.pop("latitude", None)
                            arguments.pop("longitude", None)
                            result = call_tool(
                                name,
                                {**arguments, "latitude": latitude, "longitude": longitude},
                            )
                    else:
                        result = call_tool(name, arguments)

                    step += 1
                    thinking.append(
                        {
                            "step": step,
                            "kind": "tool_result",
                            "label": f"Result: {name}",
                            "detail": json.dumps(result, ensure_ascii=False, default=str)[:600],
                        }
                    )
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": tool_call.get("id") or name,
                            "content": json.dumps(result, ensure_ascii=False, default=str),
                        }
                    )

                if stop_loop:
                    # One more pass so the model can speak to the citizen.
                    body["tools"] = []
                    body["messages"] = messages
                    body.pop("tool_choice", None)
                    final = await client.post(url, headers=headers, json=body)
                    if final.status_code < 400:
                        final_message = (
                            (final.json().get("choices") or [{}])[0].get("message") or {}
                        )
                        reply_text = (final_message.get("content") or "").strip()
                        if reply_text:
                            step += 1
                            thinking.append(
                                {
                                    "step": step,
                                    "kind": "answer",
                                    "label": "Reply to the citizen",
                                    "detail": reply_text[:600],
                                }
                            )
                    break
    except Exception as exc:
        fallback.thinking.append(
            {
                "step": len(fallback.thinking) + 1,
                "kind": "error",
                "label": "Reasoning model unavailable",
                "detail": f"{type(exc).__name__}: {str(exc)[:300]}",
            }
        )
        fallback.notice = (
            "The reasoning model could not be reached, so this draft comes from "
            "the deterministic keyword classifier."
        )
        return fallback

    draft = _merge_draft(fallback.draft, draft_arguments, language=language, code_mixed=code_mixed)
    missing = draft["missing_fields"]
    return AgentResult(
        reply_text=reply_text,
        reply_language=draft["language"],
        draft=draft,
        thinking=thinking or fallback.thinking,
        needs_more_info=bool(missing),
        agent_model=settings.openrouter_model,
        agent_available=True,
    )


def _redact_coordinates(arguments: dict[str, Any]) -> dict[str, Any]:
    """Keep the thinking trace free of raw citizen coordinates."""
    cleaned = dict(arguments)
    for key in ("latitude", "longitude"):
        if key in cleaned:
            cleaned[key] = "<device location>"
    return cleaned


def _merge_draft(
    fallback_draft: dict[str, Any],
    arguments: dict[str, Any] | None,
    *,
    language: str,
    code_mixed: bool,
) -> dict[str, Any]:
    """Blend what the model proposed with what is verifiable.

    The model can set category, severity, summary and the place as described.
    It cannot set coordinates, department or ticket id.
    """
    if not arguments:
        draft = dict(fallback_draft)
        draft["missing_fields"] = sorted(
            set(draft["missing_fields"]) | ({"category"} if not draft["category"] else set())
        )
        return draft

    category = arguments.get("category")
    if category not in CATEGORY_DEPARTMENT:
        category = fallback_draft["category"]

    severity = arguments.get("severity")
    if severity not in ("low", "medium", "high"):
        severity = fallback_draft["severity"]

    place = arguments.get("location_text") or fallback_draft["location_text"]
    summary = (arguments.get("summary_en") or "").strip() or fallback_draft["summary_en"]
    draft_language = arguments.get("language")
    if draft_language not in ("kn", "te", "hi", "en"):
        draft_language = language

    missing = [
        name
        for name, value in (("category", category), ("location", place))
        if not value
    ]
    return {
        "category": category,
        "department": CATEGORY_DEPARTMENT[category] if category else None,
        "severity": severity,
        "summary_en": summary,
        "location_text": place,
        "language": draft_language,
        "is_code_mixed": bool(arguments.get("is_code_mixed", code_mixed)),
        "missing_fields": missing,
        "confidence": 0.9 if category else 0.0,
    }
