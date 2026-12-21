/**
 * Grounded document Q&A: retrieve relevant chunks, model outputs claims with quotes,
 * drop any claim whose quote is not a literal substring of the retrieved chunk.
 */
const CHUNK_CHARS = 900;
const CHUNK_OVERLAP = 140;
const TOP_K = 5;
const MIN_BEST_SCORE = 0.08;
const MIN_HIT_SCORE = 0.1;

const STOP = new Set(
  "a an the and or but if in on at to for of is are was were be been being have has had do does did will would can could should may might from with about into than that this these those it its as by not".split(
    " ",
  ),
);

const ABSTAIN =
  "I could not find enough in this document to answer that safely. Try rephrasing, naming a heading from the file, or ask for an overview of a section that appears in the PDF.";

const CLAIM_SYSTEM =
  "You answer medical study questions using ONLY the numbered source chunks. " +
  "Return one JSON object and nothing else. Shape: {\"claims\":[{\"text\":\"...\",\"source_index\":1,\"quote\":\"...\"}]}. " +
  "Rules: source_index matches a chunk number. quote MUST be copied exactly from that chunk (contiguous words). " +
  "text is a short study answer supported only by quote. At most 5 claims. " +
  "If chunks do not contain the answer, return {\"claims\":[]}.";

function normalize(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function keywords(question) {
  return [
    ...new Set(
      normalize(question)
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  ];
}

export function chunkDocumentText(raw) {
  const text = normalize(raw);
  if (!text) return [];
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let buffer = "";

  function flush() {
    const piece = normalize(buffer);
    if (piece.length >= 40) chunks.push(piece);
    buffer = "";
  }

  for (const para of paragraphs.length ? paragraphs : [text]) {
    if (!buffer) {
      buffer = para;
    } else if (`${buffer} ${para}`.length <= CHUNK_CHARS) {
      buffer = `${buffer}\n\n${para}`;
    } else {
      flush();
      buffer = para;
    }
    while (buffer.length > CHUNK_CHARS) {
      const slice = buffer.slice(0, CHUNK_CHARS);
      chunks.push(slice);
      buffer = buffer.slice(CHUNK_CHARS - CHUNK_OVERLAP);
    }
  }
  flush();
  if (!chunks.length && text) chunks.push(text.slice(0, CHUNK_CHARS));
  return chunks.map((body, index) => ({ index, text: body }));
}

export function scoreChunk(question, chunkText) {
  const keys = keywords(question);
  if (!keys.length) return 0.05;
  const lower = chunkText.toLowerCase();
  let hits = 0;
  for (const key of keys) {
    if (lower.includes(key)) hits += 1;
  }
  const density = hits / keys.length;
  const lengthPenalty = Math.min(1, chunkText.length / 200);
  return density * 0.85 + lengthPenalty * 0.15;
}

export function retrieveChunks(question, extractedText, { topK = TOP_K } = {}) {
  const chunks = chunkDocumentText(extractedText);
  if (!chunks.length) {
    return { hits: [], abstain: true, reason: "empty_document" };
  }
  const scored = chunks
    .map((chunk) => ({ ...chunk, score: scoreChunk(question, chunk.text) }))
    .sort((left, right) => right.score - left.score);
  const best = scored[0]?.score ?? 0;
  if (best < MIN_BEST_SCORE) {
    return { hits: [], abstain: true, reason: "low_relevance" };
  }
  const hits = scored.filter((row) => row.score >= MIN_HIT_SCORE).slice(0, topK);
  return { hits: hits.length ? hits : [scored[0]], abstain: false, reason: null };
}

export function quoteInSource(quote, sourceText) {
  const q = normalize(quote);
  const src = String(sourceText || "");
  if (!q || !src) return false;
  if (src.includes(quote) || src.includes(q)) return true;
  return src.toLowerCase().includes(q.toLowerCase());
}

export function verifyClaims(claims, hits) {
  const byOrdinal = new Map(hits.map((h, i) => [i + 1, h]));
  const kept = [];
  const seen = new Set();

  for (const raw of claims || []) {
    if (!raw || typeof raw !== "object") continue;
    const text = normalize(raw.text);
    const quote = normalize(raw.quote);
    const sourceIndex = Number(raw.source_index);
    if (!text || !quote || !Number.isFinite(sourceIndex)) continue;
    const hit = byOrdinal.get(sourceIndex);
    if (!hit) continue;
    if (!quoteInSource(quote, hit.text)) continue;
    const key = `${sourceIndex}:${quote.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({
      text,
      quote,
      source_index: sourceIndex,
      chunk_index: hit.index,
      score: hit.score,
    });
  }
  return kept;
}

export function localClaimsFromHits(question, hits) {
  const keys = keywords(question);
  const claims = [];
  for (const hit of hits.slice(0, 2)) {
    const sentences = hit.text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    const ranked = sentences
      .map((sentence) => {
        const lower = sentence.toLowerCase();
        const score = keys.reduce((n, k) => n + (lower.includes(k) ? 1 : 0), 0);
        return { sentence, score };
      })
      .sort((a, b) => b.score - a.score);
    const pick = (ranked[0]?.score ? ranked.filter((r) => r.score > 0) : ranked).slice(0, 2);
    for (const row of pick) {
      const quote = row.sentence.slice(0, 320);
      if (!quoteInSource(quote, hit.text)) continue;
      claims.push({
        text: row.sentence.slice(0, 500),
        quote,
        source_index: hits.indexOf(hit) + 1,
        chunk_index: hit.index,
        score: hit.score,
      });
    }
  }
  return claims.slice(0, 4);
}

function parseClaimsJson(text) {
  const raw = String(text || "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  try {
    const data = JSON.parse(raw.slice(start, end + 1));
    return Array.isArray(data?.claims) ? data.claims : [];
  } catch {
    return [];
  }
}

function formatAnswer(verified, hits) {
  const lines = ["## Answer", ""];
  for (const claim of verified) {
    lines.push(claim.text);
    lines.push("");
  }
  lines.push("## Grounded excerpts", "");
  for (const claim of verified) {
    lines.push(`> “${claim.quote}”`);
    lines.push("");
  }
  lines.push("## Source coverage", "");
  lines.push(
    `Retrieved ${hits.length} passage${hits.length === 1 ? "" : "s"} from this document (${verified.length} verified claim${verified.length === 1 ? "" : "s"}).`,
  );
  lines.push("");
  lines.push("_Study aid only — not clinical advice. Answers are limited to the uploaded file._");
  return lines.join("\n").trim();
}

export async function answerFromSharedDocument({
  question,
  extractedText,
  openaiChat,
  temperature = 0,
}) {
  const q = normalize(question);
  if (!q) return ABSTAIN;

  const { hits, abstain } = retrieveChunks(q, extractedText);
  if (abstain || !hits.length) return ABSTAIN;

  const sourcesBlock = hits
    .map((hit, ordinal) => `[${ordinal + 1}] (chunk ${hit.index + 1}, score ${hit.score.toFixed(2)})\n${hit.text}`)
    .join("\n\n");

  let verified = [];
  if (openaiChat) {
    try {
      const raw = await openaiChat({
        system: CLAIM_SYSTEM,
        userContent: `Sources:\n${sourcesBlock}\n\nQuestion: ${q}\n\nJSON:`,
        temperature,
        max_tokens: 900,
      });
      verified = verifyClaims(parseClaimsJson(raw), hits);
    } catch (err) {
      console.error("grounded document llm failed", err.message);
    }
  }

  if (!verified.length) {
    verified = verifyClaims(localClaimsFromHits(q, hits), hits);
  }

  if (!verified.length) return ABSTAIN;
  return formatAnswer(verified, hits);
}

export { ABSTAIN as GROUNDED_DOCUMENT_ABSTAIN };