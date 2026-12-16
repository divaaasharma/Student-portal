"""Evidence search for medical students. Citations come only from allowlisted hits."""

from __future__ import annotations

import json
import os
import re
from urllib.parse import urlparse

from fastapi import HTTPException, status

from src.llm.claude_client_factory import (
    bedrock_message_text,
    get_bedrock_client,
    resolve_bedrock_model_id,
)
from modules.student.schemas import serialize_search_response

MAX_QUERY_CHARS = 1000
MAX_ANSWERS = 10
MEDICAL_ONLY_NOTICE = "This feature only answers medical and healthcare questions."
NO_SOURCES_NOTICE = "No medical sources were found for this question."
NO_GROUNDED_NOTICE = "No grounded medical points could be cited from the sources retrieved."

# Registrable hosts Tavily may return. Subdomains of these hosts are kept.
MEDICAL_DOMAINS = (
    "pubmed.ncbi.nlm.nih.gov",
    "ncbi.nlm.nih.gov",
    "nih.gov",
    "nlm.nih.gov",
    "medlineplus.gov",
    "who.int",
    "cdc.gov",
    "cochranelibrary.com",
    "cochrane.org",
    "nice.org.uk",
    "bmj.com",
    "nejm.org",
    "thelancet.com",
    "jamanetwork.com",
    "mayoclinic.org",
    "merckmanuals.com",
    "cancer.gov",
    "nhs.uk",
    "aafp.org",
    "heart.org",
    "idsociety.org",
    "radiopaedia.org",
    "nature.com",
)

_GREETING = re.compile(
    r"^(?:hi|hello|hey|howdy|yo|sup|thanks|thank you|"
    r"good (?:morning|afternoon|evening)|"
    r"how are you(?: doing)?|how(?:'| i)s it going|"
    r"what(?:'| i)s up|who are you|what are you)"
    r"[.!? ]*$",
    re.IGNORECASE,
)
_GREETING_START = re.compile(
    r"^(?:hi|hello|hey|howdy|yo|sup|thanks|thank you)\b",
    re.IGNORECASE,
)
_OFF_TOPIC = re.compile(
    r"\b(?:movie|movies|film|films|netflix|box office|celebrity|celebrities|"
    r"song|songs|lyrics|album|tv show|oscar|grammy|actor|actress|"
    r"capital of|who won|world cup|super bowl|olympics|weather|"
    r"recipe|horoscope|zodiac|stock price|bitcoin|crypto|"
    r"tell me a joke|jokes?|chit-?chat|small talk|"
    r"how are you|how(?:'| i)s it going|what(?:'| i)s up|who are you|"
    r"trending)\b",
    re.IGNORECASE,
)
_CLINICAL_INTENT = re.compile(
    r"\b(?:mechanism|pathophysiolog\w*|diagnos\w*|differential|treatments?|"
    r"management|doses?|dosage|dosing|contraindicat\w*|adverse effects?|"
    r"side effects?|guidelines?|symptoms?|etiolog\w*|aetiolog\w*|prognosis|"
    r"pharmacolog\w*|anatom\w*|physiolog\w*|workup|screening|therap\w*)\b",
    re.IGNORECASE,
)
_MEDICAL = re.compile(
    r"\b(?:diabet\w*|insulin|metformin|glucose|hypoglyc\w*|hyperglyc\w*|"
    r"ketoacidosis|hypertension|hypotens\w*|heart|cardiac|cardio\w*|"
    r"myocard\w*|arrhythmi\w*|angina|atherosclero\w*|kidney|renal|nephro\w*|"
    r"liver|hepat\w*|lung|pulmonary|pulmon\w*|asthma|copd|pneumonia|"
    r"respirat\w*|brain|cerebral|neuro\w*|seizure|stroke|meningitis|"
    r"cancers?|tumou?rs?|oncol\w*|carcinoma|lymphoma|leukemi\w*|leukaemi\w*|"
    r"metastas\w*|infections?|infectious|sepsis|antibiotics?|antimicrob\w*|"
    r"antivirals?|vaccin\w*|immuniz\w*|immunis\w*|immune|immunolog\w*|"
    r"bacteria|bacterial|viruses?|viral|fungal|parasites?|pathogens?|"
    r"pharmac\w*|drugs?|medications?|medicines?|receptors?|enzymes?|"
    r"hormones?|antibod\w*|antigens?|cytokines?|anatom\w*|physiolog\w*|"
    r"biochem\w*|patholog\w*|histolog\w*|embryolog\w*|microbiolog\w*|"
    r"epidemiolog\w*|public health|nursing|midwif\w*|symptoms?|syndromes?|"
    r"diseases?|diagnos\w*|clinical|patients?|therap\w*|treatments?|"
    r"surger\w*|surgical|biopsy|inflammat\w*|fractures?|anemi\w*|anaemi\w*|"
    r"blood|platelets?|hemoglobi\w*|haemoglobi\w*|leukocyt\w*|erythrocyt\w*|"
    r"bones?|muscles?|nerves?|arter(?:y|ies)|veins?|vascular|"
    r"genomes?|genetic|genes?|proteins?|metaboli\w*|krebs|"
    r"mri|ecg|ekg|ultrasound|radiolog\w*|ct scan|placebo|cohort|"
    r"randomi[sz]ed|meta-analysis|guidelines?|contraindicat\w*|adverse|"
    r"screening|mortality|morbidity|incidence|prevalence|risk factors?|"
    r"mbbs|usmle|plab|analges\w*|anesthes\w*|anaesthes\w*|opioids?|"
    r"nsaids?|ssris?|statins?|beta blockers?|ace inhibitors?|"
    r"pregnan\w*|obstetric\w*|gyn[ae]ecolog\w*|p[ae]diatric\w*|geriatr\w*|"
    r"psychiatr\w*|dermat\w*|gastro\w*|endocrin\w*|rheumat\w*|"
    r"h[ae]matolog\w*|ophthalm\w*|otolaryng\w*|urolog\w*|orthop\w*|"
    r"trauma|wounds?|icu|cholesterol|lipids?|thyroid|cortisol|"
    r"adrenaline|epinephrine|dopamine|serotonin|tuberculosis|malaria|"
    r"hiv|covid|influenza|hepatitis|osteoporosis|arthritis|autoimmune|"
    r"electrolytes?|anaphylaxis|antihypertens\w*|anticoagulant\w*|"
    r"antiplatelet\w*|pathophysiolog\w*|etiolog\w*|aetiolog\w*|prognosis|"
    r"apoptosis|mitosis|stem cells?|healthcare|health care|medical|"
    r"medicine|clinical trials?|physicians?|doctors?|hospitals?|"
    r"prescriptions?|milligrams?|mmol|mental health|occupational health|"
    r"emergency medicine|pain|shock|seizures?)\b",
    re.IGNORECASE,
)

SEARCH_SYSTEM = (
    "You write study notes for a medical student. Use only the numbered sources. "
    "Return a JSON array and nothing else. Each item has keys point and url. "
    "The url must be copied exactly from a source. Write at most one point per source, "
    "at most 10 items. Each point must be a complete statement supported by that source. "
    "Do not invent citations, statistics, or sources. If a source does not support a point, omit it."
)


def is_medical_query(query: str) -> bool:
    """True when the text is a healthcare question. Greetings and trivia are not."""
    text = " ".join((query or "").lower().split())
    if not text or _GREETING.match(text):
        return False
    clinical = _CLINICAL_INTENT.search(text) is not None
    if _GREETING_START.match(text) and not clinical:
        return False
    if _OFF_TOPIC.search(text) and not clinical:
        return False
    return _MEDICAL.search(text) is not None


def _hostname(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def host_allowed(url: str) -> bool:
    host = _hostname(url)
    if not host:
        return False
    return any(host == domain or host.endswith("." + domain) for domain in MEDICAL_DOMAINS)


def canonical_source_key(url: str) -> str:
    parsed = urlparse((url or "").strip())
    host = _hostname(url)
    path = (parsed.path or "").rstrip("/")
    query = f"?{parsed.query}" if parsed.query else ""
    return f"{host}{path}{query}"


def _published(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def filter_retrieved(results: list) -> list[dict]:
    """Keep allowlisted hits and cap the list at 10."""
    kept: list[dict] = []
    seen: set[str] = set()
    for item in results or []:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url or not host_allowed(url):
            continue
        key = canonical_source_key(url)
        if not key or key in seen:
            continue
        seen.add(key)
        kept.append(
            {
                "title": str(item.get("title") or "").strip(),
                "url": url,
                "content": str(item.get("content") or "").strip(),
                "published": _published(item.get("published_date") or item.get("published")),
            }
        )
        if len(kept) == MAX_ANSWERS:
            break
    return kept


def _tavily_client():
    key = os.getenv("TAVILY_API_KEY", "").strip()
    if not key:
        return None
    try:
        from tavily import TavilyClient
    except Exception:
        return None
    return TavilyClient(api_key=key)


def retrieve_medical_sources(query: str) -> list[dict]:
    """Search Tavily on the medical allowlist. Never widen to the open web."""
    client = _tavily_client()
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Medical search is unavailable.",
        )
    try:
        response = client.search(
            query=query,
            search_depth="advanced",
            max_results=MAX_ANSWERS,
            include_answer=False,
            include_raw_content=False,
            include_domains=list(MEDICAL_DOMAINS),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Medical search is unavailable.",
        ) from exc
    results = response.get("results", []) if isinstance(response, dict) else []
    return filter_retrieved(results)


def parse_model_points(text: str) -> list[dict]:
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.IGNORECASE)
        raw = re.sub(r"\s*```$", "", raw)
    start = raw.find("[")
    end = raw.rfind("]")
    if start < 0 or end < start:
        return []
    try:
        data = json.loads(raw[start : end + 1])
    except json.JSONDecodeError:
        return []
    if not isinstance(data, list):
        return []
    points: list[dict] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        points.append(
            {
                "point": str(item.get("point") or "").strip(),
                "url": str(item.get("url") or "").strip(),
            }
        )
    return points


def synthesize_points(query: str, sources: list[dict]) -> list[dict]:
    """Ask Bedrock for points. Callers still drop any URL that was not retrieved."""
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Medical search is unavailable.",
        )
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    numbered = []
    for index, source in enumerate(sources, start=1):
        excerpt = (source.get("content") or "")[:2000]
        numbered.append(f"[{index}] {source.get('title') or 'Untitled'}\nURL: {source['url']}\n{excerpt}")
    prompt = "Sources:\n" + "\n\n".join(numbered) + f"\n\nQuestion: {query}\n\nJSON array:"
    try:
        response = client.messages.create(
            model=model,
            max_tokens=1800,
            temperature=0.1,
            system=SEARCH_SYSTEM,
            messages=[{"role": "user", "content": prompt}],
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Medical search could not complete.",
        ) from exc
    return parse_model_points(bedrock_message_text(response))


def ground_answers(points: list[dict], sources: list[dict]) -> list[dict]:
    """Keep one point per retrieved URL. Invented URLs are dropped."""
    by_key = {canonical_source_key(source["url"]): source for source in sources}
    answers: list[dict] = []
    seen: set[str] = set()
    for point in points or []:
        if not isinstance(point, dict):
            continue
        key = canonical_source_key(str(point.get("url") or ""))
        source = by_key.get(key)
        text = str(point.get("point") or "").strip()
        if source is None or not text or key in seen:
            continue
        seen.add(key)
        answers.append(
            {
                "point": text,
                "source": {
                    "title": source.get("title") or "Medical source",
                    "url": source["url"],
                    "published": source.get("published"),
                },
            }
        )
        if len(answers) == MAX_ANSWERS:
            break
    return answers


def search_medical(query: str | None) -> dict:
    text = (query or "").strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Enter a medical question.")
    if len(text) > MAX_QUERY_CHARS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That question is too long.")
    if not is_medical_query(text):
        return serialize_search_response(
            accepted=False,
            notice=MEDICAL_ONLY_NOTICE,
            query=text,
            answers=[],
        )
    sources = retrieve_medical_sources(text)
    if not sources:
        return serialize_search_response(
            accepted=True,
            notice=NO_SOURCES_NOTICE,
            query=text,
            answers=[],
        )
    answers = ground_answers(synthesize_points(text, sources), sources)
    return serialize_search_response(
        accepted=True,
        notice=None if answers else NO_GROUNDED_NOTICE,
        query=text,
        answers=answers,
    )
