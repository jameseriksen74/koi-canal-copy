import { RULES_VERSION, type InputLog } from "@koi/engine";

export const SERVER = process.env.EXPO_PUBLIC_API_URL ?? "https://koi.tethadam.com";

export interface Score { id: number; name: string; score: number; level: number }
export interface Run { runId: string | null; seed: number }

async function request<T>(path: string, timeout: number, body?: unknown): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeout);
  try {
    const response = await fetch(SERVER + path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new ServerError(data?.error);
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Carries a message from the server that can be shown to the player. */
export class ServerError extends Error {}

/** Asks the server for a ranked game. Without one the game still plays, but can't be saved. */
export async function requestRun(): Promise<Run> {
  try {
    const run = await request<Run & { rules: number }>("/api/runs", 4000, {});
    if (run.rules === RULES_VERSION) return run;
  } catch { /* Offline or too slow. */ }
  return { runId: null, seed: Math.floor(Math.random() * 2 ** 32) };
}

export async function topScores(): Promise<Score[]> {
  return (await request<{ scores: Score[] }>("/api/scores", 10_000)).scores;
}

export function saveScore(runId: string, name: string, inputs: InputLog) {
  return request<{ id: number; rank: number; scores: Score[] }>("/api/scores", 15_000, { runId, name, inputs });
}

export function reportScore(id: number) {
  return request<{ ok: true }>("/api/scores/report", 10_000, { id });
}
