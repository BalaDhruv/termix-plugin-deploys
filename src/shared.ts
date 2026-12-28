export type DeployStatus =
  "running" | "success" | "failed" | "stopped" | "interrupted";

export interface Source {
  branch: string;
  commit: string;
  dirty: boolean;
  /** Changes whenever the content of an uncommitted file does. */
  fingerprint: string;
}

/** What the person saw. The runner refuses to start if it no longer matches. */
export type Expected = Omit<Source, "branch">;

export interface Target {
  id: string;
  name: string;
  production: boolean;
}

export interface Project {
  id: string;
  name: string;
  targets: Target[];
}

export interface Deploy extends Omit<Source, "fingerprint"> {
  id: string;
  projectId: string;
  targetId: string;
  production: boolean;
  user: string;
  status: DeployStatus;
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface LogChunk {
  data: string;
  next: number;
  done: boolean;
}
