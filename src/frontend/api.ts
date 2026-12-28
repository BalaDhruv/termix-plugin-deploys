import type { TermixApp } from "@termix-ssh/plugin-sdk/frontend";

export type Api = TermixApp["api"];

/** The code and message of a refused request, if the server gave them. */
export function refusal(error: unknown): { code?: string; error?: string } {
  return (
    (error as { response?: { data?: { code?: string; error?: string } } })
      ?.response?.data ?? {}
  );
}

export const shortCommit = (commit: string) => commit.slice(0, 7);
