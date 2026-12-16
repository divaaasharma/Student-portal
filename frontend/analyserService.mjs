/**
 * Student document analyser — same API shape as the Python
 * feature/student-community-channels analyser_service.
 *
 * Upload → extract text → answer only from that material (OpenAI when configured).
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_EXCERPT = 20_000;
const MAX_QUESTION = 2_000;
const PDF_MAGIC = Buffer.from("%PDF");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

const STUDY_SYSTEM =
  "You are a study tutor for a medical student. Explain only what is supported " +
  "by the uploaded document text or image. If the material does not contain the " +
  "answer, say that clearly. Do not invent citations, page numbers, measurements, " +
  "or findings that are not visible in the provided content.";

function uploadRoot() {
  const candidates = [
    process.env.STUDENT_ANALYSER_UPLOAD_DIR,
    process.env.STUDENT_DATA_DIR ? path.join(process.env.STUDENT_DATA_DIR, "analyser") : null,
    path.join(process.cwd(), ".data", "analyser"),
    path.join("/tmp", "dkai-analyser"),
  ].filter(Boolean);
  let lastErr = null;
  for (const candidate of candidates) {
    try {
      const root = path.resolve(candidate);
      fs.mkdirSync(root, { recursive: true });
      fs.accessSync(root, fs.constants.W_OK);
      return root;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("No writable analyser upload directory.");
}

function safeFilename(name) {
  const base = path.basename(String(name || "document")).replace(/\x00/g, "").trim();
  const cleaned = [...base].map((ch) => (/[a-zA-Z0-9._-]/.test(ch) ? ch : "_")).join("");
  return cleaned.replace(/^[._]+|[._]+$/g, "").slice(0, 180) || "document";
}

function looksLikeText(data) {
  if (!data?.length || data.includes(0)) return false;
  try {
    data.toString("utf8");
    return true;
  } catch {
    return false;
  }
}

function contentTypeOf(value) {
  return String(value || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
}

export function validateAnalyserUpload(data, filename, contentType) {
  if (!data?.length) {
    const err = new Error("The file is empty.");
    err.statusCode = 400;
    throw err;
  }
  if (data.length > MAX_BYTES) {
    const err = new Error("File exceeds the 10 MB limit.");
    err.statusCode = 400;
    throw err;
  }
  const safeName = safeFilename(filename);
  const extension = path.extname(safeName).toLowerCase();
  const media = contentTypeOf(contentType);

  if (extension === ".pdf" || media === "application/pdf") {
    if (!data.subarray(0, 4).equals(PDF_MAGIC)) {
      const err = new Error("That PDF looks invalid.");
      err.statusCode = 400;
      throw err;
    }
    return { kind: "pdf", safeName: safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`, mediaType: "application/pdf" };
  }
  if (extension === ".txt" || media === "text/plain") {
    if (!looksLikeText(data)) {
      const err = new Error("That text file could not be read.");
      err.statusCode = 400;
      throw err;
    }
    return { kind: "note", safeName: safeName.endsWith(".txt") ? safeName : `${safeName}.txt`, mediaType: "text/plain" };
  }
  if (extension === ".png" || media === "image/png") {
    if (!data.subarray(0, 8).equals(PNG_MAGIC)) {
      const err = new Error("That PNG looks invalid.");
      err.statusCode = 400;
      throw err;
    }
    return { kind: "image", safeName: safeName.endsWith(".png") ? safeName : `${safeName}.png`, mediaType: "image/png" };
  }
  if (extension === ".jpg" || extension === ".jpeg" || media === "image/jpeg") {
    if (!data.subarray(0, 3).equals(JPEG_MAGIC)) {
      const err = new Error("That JPEG looks invalid.");
      err.statusCode = 400;
      throw err;
    }
    return { kind: "image", safeName: /\.jpe?g$/i.test(safeName) ? safeName : `${safeName}.jpg`, mediaType: "image/jpeg" };
  }
  if (extension === ".webp" || media === "image/webp") {
    const ok = data.length >= 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP";
    if (!ok) {
      const err = new Error("That WebP looks invalid.");
      err.statusCode = 400;
      throw err;
    }
    return { kind: "image", safeName: safeName.endsWith(".webp") ? safeName : `${safeName}.webp`, mediaType: "image/webp" };
  }
  const err = new Error("Upload a PDF, text file, or image (PNG/JPEG/WebP).");
  err.statusCode = 400;
  throw err;
}

export function storeAnalyserFile(data, ownerId, safeName) {
  try {
    const key = path.join(String(ownerId), `${crypto.randomUUID()}_${safeName}`);
    const full = path.join(uploadRoot(), key);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
    return { storageBackend: "disk", storageKey: key, contentBase64: null };
  } catch (err) {
    console.error("analyser disk store failed; keeping inline bytes", err.message);
    return {
      storageBackend: "inline",
      storageKey: null,
      contentBase64: Buffer.from(data).toString("base64"),
    };
  }
}

export function readAnalyserStored(doc) {
  if (doc?.storage_backend === "inline" || doc?.content_base64) {
    return Buffer.from(String(doc.content_base64 || ""), "base64");
  }
  const storageKey = doc?.storage_key;
  if (!storageKey || storageKey.includes("..") || path.isAbsolute(storageKey)) {
    const err = new Error("Document not found");
    err.statusCode = 404;
    throw err;
  }
  const full = path.join(uploadRoot(), storageKey);
  if (!fs.existsSync(full)) {
    const err = new Error("Document not found");
    err.statusCode = 404;
    throw err;
  }
  return fs.readFileSync(full);
}

export function deleteAnalyserStored(doc) {
  if (!doc) return;
  if (doc.storage_backend === "inline" || !doc.storage_key) return;
  if (doc.storage_key.includes("..") || path.isAbsolute(doc.storage_key)) return;
  try {
    fs.unlinkSync(path.join(uploadRoot(), doc.storage_key));
  } catch {
    /* already gone */
  }
}

function extractPdfText(data) {
  // Lightweight PDF text pull (no native deps). Good enough for study notes / text PDFs.
  const raw = data.toString("latin1");
  const chunks = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let match;
  while ((match = streamRe.exec(raw))) {
    const body = match[1];
    if (/FlateDecode|\/Filter/i.test(raw.slice(Math.max(0, match.index - 120), match.index))) {
      continue;
    }
    const text = body.replace(/[^\x09\x0a\x0d\x20-\x7e]/g, " ");
    if (text.trim().length > 20) chunks.push(text);
  }
  // Also harvest literal strings "(...)" near Tj / TJ operators.
  const lit = [];
  const litRe = /\((?:\\.|[^\\)]){2,}\)(?:\s*Tj|\s*')/g;
  while ((match = litRe.exec(raw))) {
    lit.push(
      match[0]
        .replace(/\)\s*Tj$/, "")
        .replace(/\)\s*'$/, "")
        .slice(1)
        .replace(/\\([nrtbf()\\])/g, (_, ch) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" }[ch] || ch)),
    );
  }
  const joined = [...chunks, ...lit].join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return joined.slice(0, MAX_EXCERPT);
}

export async function excerptFromUpload(kind, data) {
  if (kind === "note") {
    return { text: data.toString("utf8").slice(0, MAX_EXCERPT), pageCount: 1 };
  }
  if (kind === "pdf") {
    try {
      // Import the library entry (not package root — root runs a demo PDF on load).
      const mod = await import("pdf-parse/lib/pdf-parse.js");
      const pdfParse = mod.default || mod;
      const parsed = await pdfParse(data);
      const text = String(parsed?.text || "").replace(/\s+\n/g, "\n").trim().slice(0, MAX_EXCERPT);
      return { text: text || extractPdfText(data), pageCount: parsed?.numpages || null };
    } catch (err) {
      console.error("pdf-parse failed; using lightweight extractor", err.message);
      const text = extractPdfText(data);
      return { text, pageCount: null };
    }
  }
  return { text: "", pageCount: null };
}

export function serializeDocument(doc) {
  return {
    id: doc.id,
    filename: doc.filename,
    kind: doc.kind,
    content_type: doc.content_type,
    byte_size: doc.byte_size,
    page_count: doc.page_count ?? null,
    created_at: doc.created_at,
  };
}

export function serializeMessage(message) {
  return {
    id: message.id,
    role: message.role,
    body: message.body,
    created_at: message.created_at,
  };
}

async function openaiChat({ system, userContent }) {
  const key = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim();
  const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.OPENAI_MODEL || process.env.LLM_MODEL || "gpt-4o-mini";
  if (!key) return null;
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 1200,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail.slice(0, 300) || `LLM HTTP ${response.status}`);
  }
  const data = await response.json();
  return data?.choices?.[0]?.message?.content?.trim() || null;
}

function localExcerptAnswer(question, extractedText) {
  const source = (extractedText || "").trim();
  if (!source) {
    return (
      "## Summary\nNo readable text was extracted from this file yet.\n\n" +
      "## Key findings\nUpload a text-based PDF or .txt note so the analyser can read it.\n\n" +
      "## Important concepts\n—"
    );
  }
  const q = String(question || "").toLowerCase();
  const paragraphs = source.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const keywords = q
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 8);
  const scored = paragraphs
    .map((p) => {
      const lower = p.toLowerCase();
      const hits = keywords.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);
      return { p, hits };
    })
    .sort((a, b) => b.hits - a.hits);
  const picks = (scored[0]?.hits ? scored.filter((row) => row.hits > 0) : scored).slice(0, 4).map((row) => row.p);
  const body = picks.join("\n\n").slice(0, 2500);
  if (/overview|summary|key findings|important concepts/i.test(question || "")) {
    const bits = body.split(/\n+/).filter(Boolean);
    return [
      "## Summary",
      bits.slice(0, 3).join(" ") || body,
      "",
      "## Key findings",
      bits.slice(3, 8).map((line) => `- ${line}`).join("\n") || `- ${bits[0] || "See summary."}`,
      "",
      "## Important concepts",
      bits.slice(8, 12).map((line) => `- ${line}`).join("\n") || "- Review the source text for definitions.",
    ].join("\n");
  }
  return body || source.slice(0, 1200);
}

export async function groundedAnswer({ kind, question, extractedText, imageBytes, mediaType }) {
  if (kind === "image") {
    if (!imageBytes?.length) {
      const err = new Error("Document not found");
      err.statusCode = 404;
      throw err;
    }
    const key = (process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "").trim();
    const base = (process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    const model = process.env.OPENAI_MODEL || process.env.LLM_MODEL || "gpt-4o-mini";
    if (!key) {
      return "Image Q&A needs OPENAI_API_KEY on the student portal. Set it on Render, then ask again.";
    }
    const response = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1200,
        messages: [
          { role: "system", content: STUDY_SYSTEM },
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: {
                  url: `data:${mediaType || "image/png"};base64,${imageBytes.toString("base64")}`,
                },
              },
              {
                type: "text",
                text: `Explain this uploaded study image only from what is visible in it.\n\nQuestion: ${question}`,
              },
            ],
          },
        ],
      }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(detail.slice(0, 300) || `LLM HTTP ${response.status}`);
    }
    const data = await response.json();
    const answer = data?.choices?.[0]?.message?.content?.trim();
    if (!answer) {
      const err = new Error("The document assistant returned an empty answer.");
      err.statusCode = 502;
      throw err;
    }
    return answer;
  }

  const source = (extractedText || "").trim() || "[No text could be extracted from this file.]";
  const userContent =
    `Document text:\n${source}\n\nAnswer the question using only this document text.\n\nQuestion: ${question}`;
  try {
    const answer = await openaiChat({ system: STUDY_SYSTEM, userContent });
    if (answer) return answer;
  } catch (err) {
    console.error("analyser llm failed; using local excerpt", err.message);
  }
  return localExcerptAnswer(question, extractedText);
}

/** Parse multipart/form-data and return { fields, file?: { filename, contentType, data } }. */
export function readMultipartUpload(req) {
  return new Promise((resolve, reject) => {
    const header = String(req.headers["content-type"] || "");
    const match = header.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!match) {
      resolve({ fields: {} });
      return;
    }
    const boundary = Buffer.from(`--${(match[1] || match[2] || "").trim()}`);
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("error", reject);
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const fields = {};
      let file = null;
      let start = 0;
      while (start < raw.length) {
        const boundaryAt = raw.indexOf(boundary, start);
        if (boundaryAt < 0) break;
        let partStart = boundaryAt + boundary.length;
        if (raw[partStart] === 0x2d && raw[partStart + 1] === 0x2d) break; // --
        if (raw[partStart] === 0x0d && raw[partStart + 1] === 0x0a) partStart += 2;
        const nextBoundary = raw.indexOf(boundary, partStart);
        if (nextBoundary < 0) break;
        let partEnd = nextBoundary;
        if (raw[partEnd - 2] === 0x0d && raw[partEnd - 1] === 0x0a) partEnd -= 2;
        const part = raw.subarray(partStart, partEnd);
        const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
        if (headerEnd < 0) {
          start = nextBoundary;
          continue;
        }
        const head = part.subarray(0, headerEnd).toString("utf8");
        const body = part.subarray(headerEnd + 4);
        const nameMatch = head.match(/name="([^"]+)"/i);
        const fileMatch = head.match(/filename="([^"]*)"/i);
        const typeMatch = head.match(/Content-Type:\s*([^\r\n]+)/i);
        if (fileMatch && nameMatch) {
          file = {
            field: nameMatch[1],
            filename: fileMatch[1] || "document",
            contentType: typeMatch?.[1]?.trim() || "application/octet-stream",
            data: Buffer.from(body),
          };
        } else if (nameMatch) {
          fields[nameMatch[1]] = body.toString("utf8");
        }
        start = nextBoundary;
      }
      resolve({ fields, file });
    });
  });
}
