// Server-side barrel. Client components: import from "@/lib/policy/engine" (pure) instead.
export * from "./types";
export { DEFAULT_RULES, DEFAULT_POLICY_TEXT } from "./defaults";
export { compilePolicy, type CompileResult } from "./compile";
export { checkPolicy } from "./check";
export { evaluate, matchCategory } from "./engine";
export { runLedger, summarize, detectTrips } from "./ledger";
export { lintPolicy, type PolicyWarning } from "./lint";
export { PER_DIEM, cityAt, cityFromName } from "./cities";
export { parseReceipt, Receipt } from "./receipt";
export { getActivePolicy, getActiveRules, saveActivePolicy } from "./store";
export { recordDecision, listDecisions, getDecision, replayDecision, type DecisionSnapshot, type DecisionIndex, type ReplayReport } from "./timemachine";
export { marketQuery, estimateMarket } from "./market";
