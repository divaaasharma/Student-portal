import assert from "node:assert/strict";
import { routeVoiceTurn } from "./router.mjs";
import { verifyAgentOutputs } from "./verifier.mjs";
import { composeSpokenScript } from "./composer.mjs";

const plan = await routeVoiceTurn("quiz me on heart failure", { weak_topics: ["cardiology"] }, null);
assert.ok(plan.agents.includes("quiz"));

const { verified } = verifyAgentOutputs([{ agent: "tutor", text: "Test answer." }], plan);
assert.equal(verified.length, 1);
const spoken = composeSpokenScript(verified, { verbosity: "brief" });
assert.ok(spoken.length > 5);

console.log("voiceStack.test.mjs: ok");