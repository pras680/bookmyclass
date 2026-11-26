import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "../../..");

function parseEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const fileEnv = {
  ...parseEnvFile(resolve(REPO_ROOT, "web/.env")),
  ...parseEnvFile(resolve(REPO_ROOT, ".env.e2e")),
};

function required(name: string): string {
  const value = process.env[name] ?? fileEnv[name];
  if (!value) {
    throw new Error(`${name} is not set — run scripts/e2e-accounts.sh (creates .env.e2e) and check web/.env`);
  }
  return value;
}

export const SUPABASE_URL = required("VITE_SUPABASE_URL");
export const SUPABASE_ANON_KEY = required("VITE_SUPABASE_ANON_KEY");

export type Role = "coach" | "student1" | "student2";

export const ACCOUNTS: Record<Role, { email: string; password: string; name: string }> = {
  coach: { email: required("E2E_COACH_EMAIL"), password: required("E2E_COACH_PASSWORD"), name: "E2E Coach" },
  student1: { email: required("E2E_STUDENT1_EMAIL"), password: required("E2E_STUDENT1_PASSWORD"), name: "E2E Student One" },
  student2: { email: required("E2E_STUDENT2_EMAIL"), password: required("E2E_STUDENT2_PASSWORD"), name: "E2E Student Two" },
};

export const authStatePath = (role: Role) => resolve(HERE, `../.auth/${role}.json`);
