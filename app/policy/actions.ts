"use server";

import { compilePolicy } from "@/lib/policy/compile";
import { DEFAULT_POLICY_TEXT } from "@/lib/policy/defaults";
import { saveActivePolicy, type StoredPolicy } from "@/lib/policy/store";

export type CompileActionResult = StoredPolicy & { error?: string };

export async function recompilePolicy(text: string): Promise<CompileActionResult> {
  const policyText = text.trim() || DEFAULT_POLICY_TEXT;
  const { rules, source, error } = await compilePolicy(policyText);
  const saved = await saveActivePolicy({ text: policyText, rules, source });
  return { ...saved, error };
}
