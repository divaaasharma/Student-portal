/**
 * OpenAlex lookup for Student Portal Evidence Core (Render Node API).
 * Prefer OPENALEX_API_KEY; otherwise OPENALEX_MAILTO / NCBI_EMAIL for the polite pool.
 */

const API = "https://api.openalex.org";
const USAGE = { day: "", count: 0 };

export class OpenAlexError extends Error {
  constructor(message) {
    super(message);
    this.name = "OpenAlexError";
  }
}

function dailyBudget() {
  const n = Number(process.env.OPENALEX_DAILY_BUDGET || 80);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 80;
}

function charge() {
  const today = new Date().toISOString().slice(0, 10);
  if (USAGE.day !== today) {
    USAGE.day = today;
    USAGE.count = 0;
  }
  if (USAGE.count >= dailyBudget()) {
    throw new OpenAlexError("The daily OpenAlex budget is used. Try again tomorrow.");
  }
  USAGE.count += 1;
}

function authParams() {
  const key = String(process.env.OPENALEX_API_KEY || "").trim();
  const mailto = String(process.env.OPENALEX_MAILTO || process.env.NCBI_EMAIL || "student-portal@dkaitech.com").trim();
  if (key) return { api_key: key };
  if (mailto) return { mailto };
  throw new OpenAlexError("Set OPENALEX_API_KEY or OPENALEX_MAILTO before searching papers.");
}

export function openalexKey(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const tail = text.replace(/\/+$/, "").split("/").pop() || "";
  if (!/^W\d+$/.test(tail)) return null;
  return tail;
}

function reconstructAbstract(inverted) {
  if (!inverted || typeof inverted !== "object") return "";
  const slots = [];
  for (const [word, positions] of Object.entries(inverted)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (Number.isInteger(position)) slots.push([position, String(word)]);
    }
  }
  slots.sort((a, b) => a[0] - b[0]);
  return slots.map(([, word]) => word).join(" ");
}

function isPreprint(work) {
  if (String(work.type || "") === "preprint") return true;
  const location = work.primary_location && typeof work.primary_location === "object" ? work.primary_location : {};
  const version = String(location.version || "");
  const source = location.source && typeof location.source === "object" ? location.source : {};
  const host = String(source.display_name || "").toLowerCase();
  return version === "submittedVersion" || ["arxiv", "medrxiv", "biorxiv", "ssrn"].some((name) => host.includes(name));
}

export function normalizeWork(payload) {
  const key = openalexKey(String(payload?.id || ""));
  if (!key) return null;
  const location = payload.primary_location && typeof payload.primary_location === "object" ? payload.primary_location : {};
  const doi = String(payload.doi || "").trim() || null;
  const year = payload.publication_year;
  return {
    openalex_id: key,
    title: String(payload.display_name || "Untitled work").trim().slice(0, 500),
    year: Number.isInteger(year) ? year : null,
    doi: doi ? doi.slice(0, 255) : null,
    landing_url: String(location.landing_page_url || payload.id || "").slice(0, 2000) || null,
    is_preprint: isPreprint(payload),
    abstract: reconstructAbstract(payload.abstract_inverted_index).slice(0, 20000),
  };
}

async function getJson(path, params = {}) {
  charge();
  const auth = authParams();
  const query = new URLSearchParams({ ...auth, ...params });
  const ua = auth.mailto ? `DKAI-EvidenceCore/1.0 (mailto:${auth.mailto})` : "DKAI-EvidenceCore/1.0";
  const url = `${API}${path}?${query}`;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": ua } });
      if (res.status === 404) {
        const err = new OpenAlexError("Work not found.");
        err.status = 404;
        throw err;
      }
      if (res.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (!res.ok) throw new OpenAlexError(`OpenAlex could not be reached (HTTP ${res.status}).`);
      const payload = await res.json();
      if (!payload || typeof payload !== "object") throw new OpenAlexError("OpenAlex returned an unexpected response.");
      return payload;
    } catch (err) {
      lastErr = err;
      if (err instanceof OpenAlexError && err.status !== 429) throw err;
      if (!(err instanceof OpenAlexError) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
    }
  }
  const detail = lastErr?.message ? `OpenAlex could not be reached (${lastErr.message}).` : "OpenAlex could not be reached.";
  throw lastErr instanceof OpenAlexError ? lastErr : new OpenAlexError(detail);
}

export async function getWork(openalexId) {
  const raw = String(openalexId || "").trim();
  if (/^PMID:\d+$/i.test(raw)) {
    const pmid = raw.split(":")[1];
    const rows = await searchPubMedFallback(pmid + "[pmid]", 1);
    return rows.find((row) => row.openalex_id === `PMID:${pmid}`) || rows[0] || null;
  }
  const key = openalexKey(openalexId);
  if (!key) return null;
  try {
    const payload = await getJson(`/works/${key}`, {});
    const work = normalizeWork(payload);
    if (!work || work.openalex_id !== key) return null;
    return work;
  } catch (err) {
    if (err instanceof OpenAlexError && err.status === 404) return null;
    throw err;
  }
}

export async function searchWorks(query, perPage = 8) {
  const payload = await getJson("/works", {
    search: String(query || "").slice(0, 300),
    "per-page": String(Math.max(1, Math.min(perPage, 10))),
    filter: "type:article|preprint|review",
  });
  const found = [];
  for (const row of payload.results || []) {
    if (!row || typeof row !== "object") continue;
    const work = normalizeWork(row);
    if (!work) continue;
    if (!process.env.OPENALEX_API_KEY) {
      await new Promise((r) => setTimeout(r, 150));
    }
    const confirmed = await getWork(work.openalex_id);
    if (!confirmed || confirmed.openalex_id !== work.openalex_id) continue;
    found.push(confirmed);
  }
  return found;
}

/** Lightweight claim check from abstracts when Bedrock/PDF pipeline is unavailable. */
export function appraiseFromAbstracts(question, works) {
  const q = String(question || "").toLowerCase();
  const terms = q
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 12);
  const supported = [];
  const ideas = [];
  const unsupported = [];

  for (const work of works) {
    const abstract = String(work.abstract || "");
    const hay = `${work.title || ""} ${abstract}`.toLowerCase();
    const hits = terms.filter((t) => hay.includes(t));
    if (hits.length >= 2 && abstract) {
      const quote = abstract.slice(0, 280).trim();
      supported.push({
        label: work.is_preprint ? "author_interpretation" : "published_finding",
        text: `Related finding in ${work.openalex_id}: ${work.title}`,
        quote,
        reason: `Matched terms from your question in the OpenAlex abstract (${hits.slice(0, 4).join(", ")}). Verify the full paper before citing clinically.`,
        openalex_id: work.openalex_id,
      });
    }
  }

  if (supported.length === 0) {
    unsupported.push({
      label: "unsupported",
      text: String(question || "Claim").slice(0, 500),
      quote: null,
      reason: "No matching passage was found in the selected OpenAlex abstracts. Upload the PDF or refine the question.",
      openalex_id: null,
    });
  }

  ideas.push({
    label: "ai_idea",
    text: "Cross-check the selected papers on PubMed and read methods/results before using this in coursework or clinic.",
    quote: null,
    reason: "Study suggestion only — not a published result.",
    openalex_id: null,
  });

  return {
    claims: [...supported, ...ideas, ...unsupported],
    appraisal: { supported, ideas, unsupported },
  };
}

async function searchPubMedFallback(query, perPage = 8) {
  const tool = String(process.env.NCBI_EMAIL || process.env.OPENALEX_MAILTO || "student-portal@dkaitech.com").trim();
  const common = `tool=dkai_student_portal&email=${encodeURIComponent(tool)}`;
  const searchUrl =
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=${perPage}&sort=relevance&term=${encodeURIComponent(String(query || "").slice(0, 300))}&${common}`;
  const searchRes = await fetch(searchUrl, { headers: { accept: "application/json" } });
  if (!searchRes.ok) throw new OpenAlexError(`PubMed search failed (HTTP ${searchRes.status}).`);
  const searchJson = await searchRes.json();
  const ids = searchJson?.esearchresult?.idlist || [];
  if (!ids.length) return [];
  const summaryUrl =
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}&${common}`;
  const summaryRes = await fetch(summaryUrl, { headers: { accept: "application/json" } });
  if (!summaryRes.ok) throw new OpenAlexError(`PubMed summary failed (HTTP ${summaryRes.status}).`);
  const summaryJson = await summaryRes.json();
  const result = summaryJson?.result || {};
  const works = [];
  for (const pmid of ids) {
    const row = result[pmid];
    if (!row || typeof row !== "object") continue;
    const yearRaw = String(row.pubdate || "").match(/\d{4}/)?.[0];
    works.push({
      openalex_id: `PMID:${pmid}`,
      title: String(row.title || `PubMed ${pmid}`).replace(/\s+/g, " ").trim().slice(0, 500),
      year: yearRaw ? Number(yearRaw) : null,
      doi: null,
      landing_url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      is_preprint: false,
      abstract: [row.fulljournalname, row.source, row.pubdate].filter(Boolean).join(" · ").slice(0, 20000),
    });
  }
  return works;
}

export async function searchEvidenceWorks(query, perPage = 8) {
  try {
    return await searchWorks(query, perPage);
  } catch (err) {
    console.error("openalex primary search failed, trying PubMed", err.message);
    try {
      return await searchPubMedFallback(query, perPage);
    } catch (fallbackErr) {
      console.error("pubmed fallback failed", fallbackErr.message);
      throw err instanceof OpenAlexError ? err : new OpenAlexError(fallbackErr.message || "Evidence search failed.");
    }
  }
}
