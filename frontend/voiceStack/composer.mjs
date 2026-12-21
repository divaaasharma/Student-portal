import { prepareForSpeech, sweetenLocalText } from "../avaPersona.mjs";

export function composeSpokenScript(verifiedOutputs, style) {
  if (!verifiedOutputs.length) {
    return prepareForSpeech("I need a bit more detail. What topic should we focus on?");
  }
  if (verifiedOutputs.length === 1) {
    return prepareForSpeech(sweetenLocalText(verifiedOutputs[0].text));
  }
  const merged = verifiedOutputs.map((row) => row.text).join("\n\n");
  const trimmed = merged.slice(0, style.verbosity === "brief" ? 1200 : 2000);
  return prepareForSpeech(sweetenLocalText(trimmed));
}