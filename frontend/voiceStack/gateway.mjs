import { voiceOrchestratorEnabled, handleOrchestratedTurn } from "./orchestrator.mjs";

export { voiceOrchestratorEnabled };

export async function voiceGatewayTextTurn(params) {
  if (!voiceOrchestratorEnabled()) return null;
  try {
    return await handleOrchestratedTurn(params);
  } catch (err) {
    console.error("voice orchestrator failed", err.message);
    return null;
  }
}