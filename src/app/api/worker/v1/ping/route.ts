import { WORKER_CONTRACT_VERSION } from "../../../../../modules/worker/contract";
import { workerGate, workerJson } from "../../../../../modules/worker/auth";

/** LH-082: the local reader checks it can reach the app and that both speak the same contract. */
export async function GET(request: Request) {
  const refused = workerGate(request);
  if (refused) return refused;
  return workerJson({ contractVersion: WORKER_CONTRACT_VERSION });
}
