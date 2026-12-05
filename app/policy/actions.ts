"use server";

import { z } from "zod";
import { compilePolicy } from "@/lib/policy/compile";
import { DEFAULT_POLICY_TEXT } from "@/lib/policy/defaults";
import { saveActivePolicy, type StoredPolicy } from "@/lib/policy/store";

export type CompileActionResult = StoredPolicy & { error?: string };

const Input = z.string().max(4000);

export async function recompilePolicy(text: unknown): Promise<CompileActionResult> {
  const parsed = Input.safeParse(text);
  const policyText = (parsed.success ? parsed.data : "").trim() || DEFAULT_POLICY_TEXT;
  const { rules, source, warnings, error } = await compilePolicy(policyText);
  const saved = await saveActivePolicy({ text: policyText, rules, source, warnings });
  return { ...saved, error };
}
