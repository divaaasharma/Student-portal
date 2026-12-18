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

const RESEARCH_DISCLAIMER =
  "Educational study aid only. Claims are kept only when their citation was retrieved from PubMed or another medical source. This is not a diagnosis or clinical advice.";

function mailtoTool() {
  return (process.env.NCBI_EMAIL || process.env.OPENALEX_MAILTO || "student-portal@dkaitech.com").trim();
}

function ncbiCommon() {
  const key = String(process.env.NCBI_API_KEY || "").trim();
  const base = `tool=dkai_student_portal&email=${encodeURIComponent(mailtoTool())}`;
  return key ? `${base}&api_key=${encodeURIComponent(key)}` : base;
}

function decodeXmlText(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

async function attachPubMedAbstracts(sources) {
  const ids = sources.map((source) => source.pmid).filter(Boolean);
  if (!ids.length) return sources;
  const url =
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}&${ncbiCommon()}`;
  const response = await fetch(url, { headers: { accept: "application/xml" } });
  if (!response.ok) return sources;
  const xml = await response.text();
  const abstracts = new Map();
  for (const chunk of xml.split(/<PubmedArticle[\s>]/)) {
    const pmid = chunk.match(/<PMID[^>]*>(\d+)<\/PMID>/)?.[1];
    if (!pmid) continue;
    const block = chunk.match(/<Abstract>([\s\S]*?)<\/Abstract>/)?.[1] || "";
    const text = [...block.matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)]
      .map((match) => {
        const label = match[1].match(/Label="([^"]+)"/)?.[1];
        const body = decodeXmlText(match[2]);
        if (!body) return "";
        return label ? `${label}: ${body}` : body;
      })
      .filter(Boolean)
      .join(" ");
    if (text) abstracts.set(pmid, text.slice(0, 2000));
  }
  return sources.map((source) => {
    const abstract = source.pmid ? abstracts.get(String(source.pmid)) : "";
    return abstract ? { ...source, content: abstract } : source;
  });
}

async function searchPubMed(query) {
  const common = ncbiCommon();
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
  try {
    return await attachPubMedAbstracts(sources);
  } catch (err) {
    console.error("pubmed abstract fetch failed", err.message);
    return sources;
  }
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

function canonicalSourceKey(url) {
  try {
    const parsed = new URL(url);
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith("www.")) host = host.slice(4);
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${host}${path}`;
  } catch {
    return "";
  }
}

function publicSource(source) {
  return {
    title: source.title || "Medical source",
    url: source.url,
    published: source.published || null,
  };
}

function sourceIndex(sources) {
  const indexed = new Map();
  for (const source of sources) {
    const key = canonicalSourceKey(source?.url);
    if (key) indexed.set(key, source);
  }
  return indexed;
}

function citedSource(url, indexed) {
  const source = indexed.get(canonicalSourceKey(url));
  return source ? publicSource(source) : null;
}

function groundedClaims(items, indexed) {
  const kept = [];
  const seen = new Set();
  for (const item of items || []) {
    if (!item || typeof item !== "object") continue;
    const text = String(item.text || "").replace(/\s+/g, " ").trim();
    const source = citedSource(item.url, indexed);
    if (!text || !source) continue;
    const key = `${canonicalSourceKey(source.url)} ${text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ text, source });
  }
  return kept;
}

function protocolHeading(value) {
  const text = String(value || "").trim().toLowerCase();
  if (text.includes("introduction")) return "Introduction";
  if (text.includes("method")) return "Methods";
  if (text.includes("result")) return "Results";
  if (text.includes("discussion")) return "Discussion";
  return null;
}

function parseJsonObject(text) {
  const raw = String(text || "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const snippet = raw.slice(start, end + 1).replace(/,(\s*[}\]])/g, "$1");
  try {
    const data = JSON.parse(snippet);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function sourcePrompt(query, sources) {
  const numbered = sources
    .map(
      (source, index) =>
        `[${index + 1}] ${source.title}\nURL: ${source.url}\n${String(source.content || "").slice(0, 1200)}`,
    )
    .join("\n\n");
  return `Sources:\n${numbered}\n\nQuestion: ${query}`;
}

async function completeResearchJson(system, userText) {
  const key = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim();
  if (!key) return null;
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    "",
  );
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.STUDENT_SEARCH_MODEL || "gpt-4o-mini",
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userText },
      ],
    }),
  });
  if (!response.ok) return null;
  const data = await response.json();
  return parseJsonObject(data?.choices?.[0]?.message?.content || "");
}

function groundSynthesis(data, sources) {
  const indexed = sourceIndex(sources);
  const synthesis = {
    consensus: groundedClaims(data?.consensus, indexed),
    controversies: groundedClaims(data?.controversies, indexed),
    gaps: groundedClaims(data?.gaps, indexed),
  };
  if (!synthesis.consensus.length && !synthesis.controversies.length && !synthesis.gaps.length) return null;
  return { synthesis, protocol: null };
}

function groundProtocol(data, sources) {
  const indexed = sourceIndex(sources);
  const picoRaw = data?.pico && typeof data.pico === "object" ? data.pico : {};
  const pico = {};
  for (const key of ["population", "intervention", "comparison", "outcome"]) {
    const text = String(picoRaw[key] || "").replace(/\s+/g, " ").trim();
    if (!text) return null;
    pico[key] = text;
  }
  const order = { Introduction: 0, Methods: 1, Results: 2, Discussion: 3 };
  const sections = [];
  for (const item of data?.sections || []) {
    if (!item || typeof item !== "object") continue;
    const heading = protocolHeading(item.heading);
    const text = String(item.text || "").replace(/\s+/g, " ").trim();
    const sectionSources = [];
    const seen = new Set();
    for (const url of item.urls || []) {
      const source = citedSource(url, indexed);
      if (!source) continue;
      const key = canonicalSourceKey(source.url);
      if (seen.has(key)) continue;
      seen.add(key);
      sectionSources.push(source);
    }
    if (!heading || !text || !sectionSources.length) continue;
    sections.push({ heading, text, sources: sectionSources });
  }
  sections.sort((left, right) => order[left.heading] - order[right.heading]);
  if (!sections.length) return null;
  return { synthesis: null, protocol: { pico, sections } };
}

function fallbackSynthesis(sources) {
  return {
    synthesis: {
      consensus: sources.map((source) => {
        const excerpt = String(source.content || "").replace(/\s+/g, " ").trim().slice(0, 500);
        return {
          text: excerpt || source.title,
          source: publicSource(source),
        };
      }),
      controversies: [],
      gaps: [],
    },
    protocol: null,
  };
}

function fallbackProtocol(query, sources) {
  return {
    synthesis: null,
    protocol: {
      pico: {
        population: "Population described in the retrieved studies.",
        intervention: query.slice(0, 300),
        comparison: "Comparison arm reported by the retrieved studies.",
        outcome: "Primary outcome reported by the retrieved studies.",
      },
      sections: [
        {
          heading: "Introduction",
          text: `Start from these ${sources.length} retrieved paper${sources.length === 1 ? "" : "s"}. Use their stated populations, comparisons, and outcomes.`,
          sources: sources.slice(0, 5).map(publicSource),
        },
      ],
    },
  };
}

const SYNTHESIS_SYSTEM =
  "You write a literature synthesis for a medical student. Use only the numbered sources. " +
  "Return one JSON object and nothing else. Keys: title, consensus, controversies, gaps. " +
  "Each of those three arrays contains objects with keys text and url. " +
  "The url must be copied exactly from a source. " +
  "consensus states points of agreement. controversies states disagreements. gaps states open questions. " +
  "Drop any statement you cannot tie to a source URL. Do not invent citations.";

const PROTOCOL_SYSTEM =
  "You draft a study protocol outline for a medical student. Use only the numbered sources. " +
  "Return one JSON object and nothing else. Keys: title, pico, sections. " +
  "pico has keys population, intervention, comparison, outcome. " +
  "sections is an array of objects with keys heading, text, and urls. " +
  "heading is one of Introduction, Methods, Results, Discussion. " +
  "Every url must be copied exactly from a source. " +
  "Omit a section you cannot support with at least one source URL. Do not invent citations.";

async function draftGroundedBrief(mode, query, sources) {
  const system = mode === "protocol" ? PROTOCOL_SYSTEM : SYNTHESIS_SYSTEM;
  const prompt = sourcePrompt(query, sources);
  let data = await completeResearchJson(system, prompt);
  if (!data) return null;
  let grounded = mode === "protocol" ? groundProtocol(data, sources) : groundSynthesis(data, sources);
  if (grounded) return { title: String(data.title || "").replace(/\s+/g, " ").trim(), body: grounded };
  data = await completeResearchJson(
    "Return one valid JSON object and nothing else. Keep the same content and source URLs.",
    JSON.stringify(data).slice(0, 6000),
  );
  if (!data) return null;
  grounded = mode === "protocol" ? groundProtocol(data, sources) : groundSynthesis(data, sources);
  if (!grounded) return null;
  return { title: String(data.title || "").replace(/\s+/g, " ").trim(), body: grounded };
}

async function retrieveMedicalSources(query) {
  let pubmed = [];
  let tavily = [];
  let pubmedFailed = false;
  try {
    pubmed = await searchPubMed(query);
  } catch (err) {
    pubmedFailed = true;
    console.error("pubmed search failed", err.message);
  }
  try {
    tavily = await searchTavily(query);
  } catch (err) {
    console.error("tavily search failed", err.message);
  }
  return {
    sources: mergeSources(pubmed, tavily),
    pubmedCount: pubmed.length,
    pubmedFailed,
  };
}

function emptyResearch(accepted, notice, query, mode) {
  return { accepted, notice, query, mode, brief: null };
}

export async function buildResearchBrief(rawQuery, rawMode) {
  const mode = rawMode === "protocol" ? "protocol" : "synthesis";
  const query = String(rawQuery || "").replace(/\s+/g, " ").trim();
  if (!query) return emptyResearch(false, "Enter a medical research question.", "", mode);
  if (query.length > MAX_QUERY_CHARS) return emptyResearch(false, "That question is too long.", query, mode);
  if (!isMedicalQuery(query)) {
    return emptyResearch(false, "This feature only answers medical and healthcare questions.", query, mode);
  }

  const retrieved = await retrieveMedicalSources(query);
  if (!retrieved.sources.length) {
    return emptyResearch(
      true,
      retrieved.pubmedFailed
        ? "PubMed could not be reached. Try again in a moment."
        : "No medical sources were found for this question.",
      query,
      mode,
    );
  }

  let drafted = null;
  try {
    drafted = await draftGroundedBrief(mode, query, retrieved.sources);
  } catch (err) {
    console.error("research brief synthesize failed", err.message);
  }
  const body = drafted?.body || (mode === "protocol" ? fallbackProtocol(query, retrieved.sources) : fallbackSynthesis(retrieved.sources));
  const title = drafted?.title || query.slice(0, 180);
  const pubmedCount = retrieved.sources.filter((source) => /pubmed\.ncbi\.nlm\.nih\.gov/i.test(source.url)).length;
  const sourceLabel = `${retrieved.sources.length} retrieved source${retrieved.sources.length === 1 ? "" : "s"}`;
  return {
    accepted: true,
    notice: drafted
      ? `Cited brief from ${sourceLabel} (${pubmedCount} PubMed).`
      : pubmedCount > 0
        ? `PubMed returned ${pubmedCount} paper${pubmedCount === 1 ? "" : "s"}. Claims quote the retrieved records.`
        : `Retrieved ${sourceLabel}. Claims quote the retrieved records.`,
    query,
    mode,
    brief: {
      title,
      sources: retrieved.sources.map(publicSource),
      body,
      disclaimer: RESEARCH_DISCLAIMER,
    },
  };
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

  const retrieved = await retrieveMedicalSources(query);
  const sources = retrieved.sources;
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
