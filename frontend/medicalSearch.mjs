/**
 * Evidence-based medical search for the Student Portal.
 * Prefer PubMed (NCBI E-utilities, no key). Optionally enrich with Tavily
 * and OpenAI grounding when those keys are present on Render.
 */

const MAX_ANSWERS = 8;
const MAX_QUERY_CHARS = 1000;

const MEDICAL_DOMAINS = [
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
  "nature.com",
];

const CLINICAL =
  /\b(?:mechanism|pathophysiolog\w*|diagnos\w*|differential|treatments?|management|doses?|dosage|dosing|contraindicat\w*|adverse effects?|side effects?|guidelines?|symptoms?|etiolog\w*|prognosis|pharmacolog\w*|anatom\w*|physiolog\w*|workup|screening|therap\w*|heart failure|anemia|asthma|ace inhibitors?)\b/i;

const MEDICAL =
  /\b(?:diabet\w*|heart|cardiac|cardio\w*|kidney|renal|liver|hepat\w*|lung|pulmonary|asthma|pneumonia|brain|neuro\w*|cancer|infection|sepsis|antibiotic|vaccine|pharmac\w*|drug|medication|medicine|symptom|disease|diagnos\w*|clinical|patient|therap\w*|anemi\w*|blood|pathophysiolog\w*|hypertension|myocard\w*|ace inhibitors?|nsaids?|statins?|mbbs|usmle|healthcare|medical|medicine)\b/i;

function isMedicalQuery(query) {
  const text = String(query || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (/^(?:hi|hello|hey|thanks|thank you)[.!? ]*$/i.test(text)) return false;
  return CLINICAL.test(text) || MEDICAL.test(text);
}

function hostAllowed(url) {
  try {
    let host = new URL(url).hostname.toLowerCase();
    if (host.startsWith("www.")) host = host.slice(4);
    return MEDICAL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function mailtoTool() {
  return (process.env.NCBI_EMAIL || process.env.OPENALEX_MAILTO || "student-portal@dkaitech.com").trim();
}

async function searchPubMed(query) {
  const tool = mailtoTool();
  const common = `tool=dkai_student_portal&email=${encodeURIComponent(tool)}`;
  const searchUrl =
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=${MAX_ANSWERS}&sort=relevance&term=${encodeURIComponent(query)}&${common}`;
  const searchRes = await fetch(searchUrl, { headers: { accept: "application/json" } });
  if (!searchRes.ok) throw new Error(`PubMed search HTTP ${searchRes.status}`);
  const searchJson = await searchRes.json();
  const ids = searchJson?.esearchresult?.idlist || [];
  if (!ids.length) return [];

  const summaryUrl =
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}&${common}`;
  const summaryRes = await fetch(summaryUrl, { headers: { accept: "application/json" } });
  if (!summaryRes.ok) throw new Error(`PubMed summary HTTP ${summaryRes.status}`);
  const summaryJson = await summaryRes.json();
  const result = summaryJson?.result || {};
  const sources = [];
  for (const pmid of ids) {
    const row = result[pmid];
    if (!row || typeof row !== "object") continue;
    const title = String(row.title || "").replace(/\s+/g, " ").trim() || `PubMed ${pmid}`;
    const journal = String(row.fulljournalname || row.source || "").trim();
    const published = String(row.pubdate || row.epubdate || "").trim() || null;
    const authors = Array.isArray(row.authors)
      ? row.authors
          .slice(0, 3)
          .map((a) => a.name)
          .filter(Boolean)
          .join(", ")
      : "";
    const content = [authors && `Authors: ${authors}`, journal && `Journal: ${journal}`, published && `Published: ${published}`]
      .filter(Boolean)
      .join(". ");
    sources.push({
      title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      content,
      published,
      pmid: String(pmid),
    });
  }
  return sources;
}

async function searchTavily(query) {
  const key = (process.env.TAVILY_API_KEY || "").trim();
  if (!key) return [];
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      query,
      search_depth: "advanced",
      max_results: MAX_ANSWERS,
      include_answer: false,
      include_raw_content: false,
      include_domains: MEDICAL_DOMAINS,
    }),
  });
  if (!response.ok) return [];
  const data = await response.json();
  const kept = [];
  const seen = new Set();
  for (const item of data.results || []) {
    const url = String(item.url || "").trim();
    if (!url || !hostAllowed(url) || seen.has(url)) continue;
    seen.add(url);
    kept.push({
      title: String(item.title || "Medical source").trim(),
      url,
      content: String(item.content || "").trim(),
      published: item.published_date ? String(item.published_date) : null,
    });
    if (kept.length >= MAX_ANSWERS) break;
  }
  return kept;
}

async function synthesizeWithOpenAI(query, sources) {
  const key = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim();
  if (!key || !sources.length) return null;
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const numbered = sources
    .map(
      (s, i) =>
        `[${i + 1}] ${s.title}\nURL: ${s.url}\n${String(s.content || "").slice(0, 1200)}`,
    )
    .join("\n\n");
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.STUDENT_SEARCH_MODEL || "gpt-4o-mini",
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content:
            "You write study notes for a medical student. Use only the numbered sources. " +
            "Return a JSON array only. Each item has keys point and url. " +
            "Copy url exactly from a source. At most one point per source, at most 8 items. " +
            "Do not invent citations.",
        },
        {
          role: "user",
          content: `Sources:\n${numbered}\n\nQuestion: ${query}\n\nJSON array:`,
        },
      ],
    }),
  });
  if (!response.ok) return null;
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content || "";
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end < start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((row) => row && typeof row === "object")
      .map((row) => ({
        point: String(row.point || "").trim(),
        url: String(row.url || "").trim(),
      }))
      .filter((row) => row.point && row.url);
  } catch {
    return null;
  }
}

function groundAnswers(points, sources) {
  const byUrl = new Map(sources.map((s) => [s.url, s]));
  const answers = [];
  const seen = new Set();
  for (const point of points || []) {
    const source = byUrl.get(point.url);
    if (!source || !point.point || seen.has(point.url)) continue;
    seen.add(point.url);
    answers.push({
      point: point.point,
      source: {
        title: source.title || "PubMed",
        url: source.url,
        published: source.published || null,
      },
    });
    if (answers.length >= MAX_ANSWERS) break;
  }
  return answers;
}

function fallbackAnswers(sources) {
  return sources.slice(0, MAX_ANSWERS).map((source) => ({
    point: source.content
      ? `${source.title} — ${source.content.slice(0, 280)}`
      : source.title,
    source: {
      title: source.title || "PubMed",
      url: source.url,
      published: source.published || null,
    },
  }));
}

function mergeSources(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const item of list || []) {
      if (!item?.url || seen.has(item.url)) continue;
      seen.add(item.url);
      out.push(item);
      if (out.length >= MAX_ANSWERS) return out;
    }
  }
  return out;
}

export async function runMedicalSearch(rawQuery) {
  const query = String(rawQuery || "").replace(/\s+/g, " ").trim();
  if (!query) {
    return { accepted: false, notice: "Enter a medical search query.", query: "", answers: [] };
  }
  if (query.length > MAX_QUERY_CHARS) {
    return { accepted: false, notice: "That question is too long.", query, answers: [] };
  }
  if (!isMedicalQuery(query)) {
    return {
      accepted: false,
      notice: "This feature only answers medical and healthcare questions.",
      query,
      answers: [],
    };
  }

  let pubmed = [];
  let tavily = [];
  try {
    pubmed = await searchPubMed(query);
  } catch (err) {
    console.error("pubmed search failed", err.message);
  }
  try {
    tavily = await searchTavily(query);
  } catch (err) {
    console.error("tavily search failed", err.message);
  }

  // Prefer PubMed citations first so students see pubmed.ncbi.nlm.nih.gov links.
  const sources = mergeSources(pubmed, tavily);
  if (!sources.length) {
    return {
      accepted: true,
      notice: "No medical sources were found for this question.",
      query,
      answers: [],
    };
  }

  let answers = [];
  try {
    const points = await synthesizeWithOpenAI(query, sources);
    if (points?.length) answers = groundAnswers(points, sources);
  } catch (err) {
    console.error("search synthesize failed", err.message);
  }
  if (!answers.length) answers = fallbackAnswers(sources);

  const pubmedCount = answers.filter((a) => /pubmed\.ncbi\.nlm\.nih\.gov/i.test(a.source.url)).length;
  return {
    accepted: true,
    notice:
      pubmedCount > 0
        ? `Showing ${answers.length} grounded point${answers.length === 1 ? "" : "s"} (${pubmedCount} PubMed).`
        : `Showing ${answers.length} grounded medical source${answers.length === 1 ? "" : "s"}.`,
    query,
    answers,
  };
}
