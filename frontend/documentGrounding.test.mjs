import assert from "node:assert/strict";
import {
  chunkDocumentText,
  quoteInSource,
  retrieveChunks,
  verifyClaims,
} from "./documentGrounding.mjs";

const doc = `
Heart failure (HF) is a clinical syndrome of reduced cardiac output.
HFrEF is defined by left ventricular ejection fraction below 40 percent.
ACE inhibitors reduce mortality in HFrEF when started after stabilization.

Diuretics relieve congestion but do not improve long-term survival alone.
`.trim();

assert.ok(chunkDocumentText(doc).length >= 1);

const { hits, abstain } = retrieveChunks("What is HFrEF ejection fraction cutoff?", doc);
assert.equal(abstain, false);
assert.ok(hits.length > 0);
assert.ok(hits[0].text.toLowerCase().includes("ejection fraction"));

const verified = verifyClaims(
  [
    {
      text: "HFrEF uses EF below 40%.",
      source_index: 1,
      quote: "HFrEF is defined by left ventricular ejection fraction below 40 percent.",
    },
    {
      text: "Fake claim.",
      source_index: 1,
      quote: "this sentence is not in the chunk",
    },
  ],
  hits,
);
assert.equal(verified.length, 1);
assert.ok(quoteInSource(verified[0].quote, hits[0].text));

console.log("documentGrounding.test.mjs: ok");