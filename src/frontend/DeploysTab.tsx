import { Rocket, ScrollText, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  useTranslation,
  type TabProps,
  type TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import {
  BackButton,
  Button,
  EmptyState,
  ListBadge,
  ListRow,
  ListRowAction,
  LoadingState,
  NoticePanel,
  PanelFrame,
  PanelList,
  PanelShell,
  RefreshButton,
  StatusBadge,
  useConfirm,
} from "@termix-ssh/plugin-sdk/ui";
import type { Deploy } from "../shared";
import { refusal, shortCommit, type Api } from "./api";
import { LogView } from "./LogView";
import { StartPanel } from "./StartPanel";

const LIST_INTERVAL_MS = 5000;

type View = { name: "list" } | { name: "start" } | { name: "log"; id: string };

export function duration(deploy: Deploy, now = Date.now()): string {
  const end = deploy.finishedAt ? Date.parse(deploy.finishedAt) : now;
  const seconds = Math.max(
    0,
    Math.round((end - Date.parse(deploy.startedAt)) / 1000),
  );
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function DeployRow({
  api,
  deploy,
  onLog,
  onChanged,
}: {
  api: Api;
  deploy: Deploy;
  onLog: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [error, setError] = useState("");

  const stop = async () => {
    const yes = await confirm({
      title: t("stop.title"),
      description: t("stop.description"),
      confirmLabel: t("stop.confirm"),
    });
    if (!yes) return;
    setError("");
    try {
      await api.post(`/deploys/${deploy.id}/stop`);
    } catch (cause) {
      setError(refusal(cause).error ?? t("stop.failed"));
    }
    onChanged();
  };

  return (
    <ListRow
      data-testid={`deploy-${deploy.id}`}
      title={`${deploy.projectId} / ${deploy.targetId}`}
      badges={
        <>
          <StatusBadge
            state={deploy.status}
            tone={deploy.status === "running" ? "info" : undefined}
          >
            {t(`status.${deploy.status}`)}
          </StatusBadge>
          {deploy.production && (
            <ListBadge tone="warning">{t("tab.production")}</ListBadge>
          )}
          {deploy.dirty && <ListBadge tone="muted">{t("tab.dirty")}</ListBadge>}
        </>
      }
      meta={[
        new Date(deploy.startedAt).toLocaleString(),
        duration(deploy),
        [deploy.branch, shortCommit(deploy.commit)].filter(Boolean).join(" "),
        t("tab.startedBy", { user: deploy.user }),
      ].join(" · ")}
      // Not `actions`: those hide until hover and move the rows below, so a
      // click on Stop could miss.
      trailing={
        <>
          <ListRowAction label={t("tab.log")} onClick={onLog}>
            <ScrollText className="size-3.5" />
          </ListRowAction>
          {deploy.status === "running" && (
            <ListRowAction
              label={t("tab.stop")}
              tone="destructive"
              onClick={() => void stop()}
            >
              <Square className="size-3.5" />
            </ListRowAction>
          )}
        </>
      }
    >
      {error && <p className="text-xs text-destructive">{error}</p>}
    </ListRow>
  );
}

export function createDeploysTab({ api }: TermixApp) {
  return function DeploysTab({ isVisible }: TabProps) {
    const { t } = useTranslation();
    const [view, setView] = useState<View>({ name: "list" });
    const [deploys, setDeploys] = useState<Deploy[] | null>(null);
    const [runnerOnline, setRunnerOnline] = useState(true);
    const [runnerError, setRunnerError] = useState<string>();
    const [failed, setFailed] = useState(false);
    const [notice, setNotice] = useState("");
    const [loading, setLoading] = useState(false);
    const latest = useRef(0);

    const load = useCallback(async () => {
      const request = ++latest.current;
      setLoading(true);
      try {
        const { data } = await api.get<{
          deploys: Deploy[];
          runnerOnline: boolean;
          runnerError?: string;
        }>("/deploys");
        // A slow, older answer must not replace a newer one.
        if (request !== latest.current) return;
        setDeploys(data.deploys);
        setRunnerOnline(data.runnerOnline);
        setRunnerError(data.runnerError);
        setFailed(false);
      } catch {
        if (request === latest.current) setFailed(true);
      } finally {
        if (request === latest.current) setLoading(false);
      }
    }, []);

    useEffect(() => {
      if (isVisible) void load();
    }, [isVisible, load]);

    const running = deploys?.some((deploy) => deploy.status === "running");
    useEffect(() => {
      // Not behind an open log: the log reports its own end.
      if (!isVisible || !running || view.name !== "list") return;
      const timer = setInterval(() => void load(), LIST_INTERVAL_MS);
      return () => clearInterval(timer);
    }, [isVisible, running, load, view.name]);

    const toList = () => {
      setView({ name: "list" });
      void load();
    };
    const shown =
      view.name === "log"
        ? deploys?.find((deploy) => deploy.id === view.id)
        : undefined;
    const title =
      view.name === "start"
        ? t("start.title")
        : shown
          ? t("log.title", {
              project: shown.projectId,
              target: shown.targetId,
              interpolation: { escapeValue: false },
            })
          : t("tab.title");

    return (
      <PanelFrame>
        <PanelShell
          icon={<Rocket className="size-4" />}
          title={title}
          status={
            shown && (
              <StatusBadge
                state={shown.status}
                tone={shown.status === "running" ? "info" : undefined}
              >
                {t(`status.${shown.status}`)}
              </StatusBadge>
            )
          }
          leading={
            view.name !== "list" ? <BackButton onClick={toList} /> : undefined
          }
          scroll={view.name !== "log"}
          actions={
            view.name === "list" ? (
              <>
                <RefreshButton
                  label={t("tab.refresh")}
                  loading={loading}
                  onClick={() => void load()}
                />
                <Button
                  size="sm"
                  disabled={!runnerOnline || failed}
                  onClick={() => {
                    setNotice("");
                    setView({ name: "start" });
                  }}
                >
                  {t("tab.deploy")}
                </Button>
              </>
            ) : undefined
          }
        >
          {!runnerOnline && (
            <NoticePanel
              tone="warning"
              title={t(
                runnerError === "bad_token"
                  ? "tab.badToken"
                  : runnerError === "not_configured"
                    ? "tab.notConfigured"
                    : "tab.offline",
              )}
            />
          )}
          {failed && (
            <NoticePanel tone="destructive" title={t("tab.loadFailed")} />
          )}
          {notice && view.name === "list" && (
            <NoticePanel tone="warning" title={notice} />
          )}
          {view.name === "start" && (
            <StartPanel
              api={api}
              onUnknown={() => {
                setNotice(t("start.unknown"));
                toList();
              }}
              onStarted={(deploy) => {
                setDeploys((current) => [deploy, ...(current ?? [])]);
                setView({ name: "log", id: deploy.id });
                void load();
              }}
            />
          )}
          {view.name === "log" && (
            <LogView
              key={view.id}
              api={api}
              id={view.id}
              active={isVisible}
              onDone={() => void load()}
            />
          )}
          {view.name === "list" &&
            (deploys === null ? (
              !failed && <LoadingState />
            ) : deploys.length === 0 ? (
              <EmptyState icon={Rocket} title={t("tab.empty")} />
            ) : (
              <PanelList>
                {deploys.map((deploy) => (
                  <DeployRow
                    key={deploy.id}
                    api={api}
                    deploy={deploy}
                    onLog={() => setView({ name: "log", id: deploy.id })}
                    onChanged={() => void load()}
                  />
                ))}
              </PanelList>
            ))}
        </PanelShell>
      </PanelFrame>
    );
  };
}
