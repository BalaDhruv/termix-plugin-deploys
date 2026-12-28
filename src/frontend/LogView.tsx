import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import type { LogChunk } from "../shared";
import { refusal, type Api } from "./api";

const MAX_LINES = 5000;
// Termix writes an audit entry for each request, so asking more often would
// push older entries, such as sign-ins, out of its log.
const INTERVAL_MS = 3000;

export interface LogText {
  text: string;
  trimmed: boolean;
}
export const emptyLog: LogText = { text: "", trimmed: false };

/** Adds text and keeps only the last lines, so a huge log cannot slow the page. */
export function appendLog(log: LogText, data: string): LogText {
  const lines = (log.text + data).split("\n");
  // The part after the last line break is an unfinished line, not a full one.
  const extra = lines.length - 1 - MAX_LINES;
  if (extra <= 0) return { text: lines.join("\n"), trimmed: log.trimmed };
  return { text: lines.slice(extra).join("\n"), trimmed: true };
}

export function LogView({
  api,
  id,
  active,
  onDone,
}: {
  api: Api;
  id: string;
  active: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [log, setLog] = useState(emptyLog);
  const [retrying, setRetrying] = useState(false);
  const [gone, setGone] = useState(false);
  const position = useRef({ next: 0, done: false });
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (!active || position.current.done) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      let wait = INTERVAL_MS;
      try {
        const { data } = await api.get<LogChunk>(
          `/deploys/${id}/log?offset=${position.current.next}`,
        );
        if (stopped) return;
        position.current = { next: data.next, done: data.done };
        setRetrying(false);
        if (data.data) {
          setLog((current) => appendLog(current, data.data));
          // More may be waiting: a long log arrives in several pieces.
          if (data.data.length > 50_000) wait = 0;
        }
        if (data.done) {
          done.current();
          return;
        }
      } catch (error) {
        if (stopped) return;
        if (refusal(error).code === "not_found") {
          position.current.done = true;
          setRetrying(false);
          setGone(true);
          return;
        }
        setRetrying(true);
      }
      timer = setTimeout(() => void read(), wait);
    };
    void read();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [api, id, active]);

  useLayoutEffect(() => {
    if (follow.current && box.current) {
      box.current.scrollTop = box.current.scrollHeight;
    }
  }, [log]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {log.trimmed && (
        <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
          {t("log.trimmed")}
        </p>
      )}
      {retrying && (
        <p className="border-b border-border px-3 py-2 text-xs text-destructive">
          {t("log.retrying")}
        </p>
      )}
      {gone && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t("log.gone")}
        </p>
      )}
      {!log.text && !retrying && !gone && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t("log.empty")}
        </p>
      )}
      <pre
        ref={box}
        data-testid="deploy-log"
        className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap"
        onScroll={({ currentTarget: el }) => {
          // Follow the end only while the reader is already there.
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {log.text}
      </pre>
    </div>
  );
}
