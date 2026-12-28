import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import {
  Button,
  Checkbox,
  GroupHeading,
  LoadingState,
  NoticePanel,
  PANEL,
  useConfirm,
} from "@termix-ssh/plugin-sdk/ui";
import type { Deploy, Project, Source, Target } from "../shared";
import { refusal, shortCommit, type Api } from "./api";

export function StartPanel({
  api,
  onStarted,
  onUnknown,
}: {
  api: Api;
  onStarted: (deploy: Deploy) => void;
  /** The request got no answer, so the deploy may or may not be running. */
  onUnknown: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [message, setMessage] = useState("");
  const [starting, setStarting] = useState(false);
  // The question that follows accepts Enter, so production needs a tick as well.
  const [armed, setArmed] = useState(false);
  // State updates too late to stop a second click in the same moment.
  const busy = useRef(false);
  const asked = useRef(0);

  useEffect(() => {
    api.get<{ projects: Project[] }>("/projects").then(
      ({ data }) => setProjects(data.projects),
      (error) => setMessage(refusal(error).error ?? t("start.failed")),
    );
  }, [t]);

  const check = useCallback(
    async (projectId: string) => {
      const request = ++asked.current;
      setSource(null);
      try {
        const { data } = await api.get<Source>(
          `/projects/${encodeURIComponent(projectId)}/source`,
        );
        if (request === asked.current) setSource(data);
      } catch (error) {
        if (request === asked.current) {
          setMessage(refusal(error).error ?? t("start.failed"));
        }
      }
    },
    [t],
  );

  const chooseProject = (next: Project) => {
    asked.current++;
    setProject(next);
    setTarget(null);
    setArmed(false);
    setSource(null);
    setMessage("");
  };
  const chooseTarget = (next: Target) => {
    setTarget(next);
    setArmed(false);
    setMessage("");
    void check(project!.id);
  };

  const start = async () => {
    if (busy.current || !project || !target || !source) return;
    if (target.production && !armed) return;
    busy.current = true;
    setStarting(true);
    setMessage("");
    try {
      if (target.production) {
        const yes = await confirm({
          title: t("start.confirmTitle"),
          description: [
            t("start.confirmText", {
              project: project.name,
              target: target.name,
              branch: source.branch,
              commit: shortCommit(source.commit),
              interpolation: { escapeValue: false },
            }),
            source.dirty && t("start.confirmDirty"),
          ]
            .filter(Boolean)
            .join(" "),
          confirmLabel: t("start.confirmButton"),
        });
        if (!yes) return;
      }
      const { data } = await api.post<{ deploy: Deploy }>("/deploys", {
        projectId: project.id,
        targetId: target.id,
        expected: {
          commit: source.commit,
          dirty: source.dirty,
          fingerprint: source.fingerprint,
        },
        confirmProduction: target.production,
      });
      onStarted(data.deploy);
    } catch (error) {
      const { code, error: text } = refusal(error);
      if (code === "start_unknown") {
        onUnknown();
      } else if (code === "source_changed") {
        setMessage(t("start.sourceChanged"));
        await check(project.id);
      } else if (code === "busy") {
        setMessage(t("start.busy"));
      } else {
        setMessage(text ?? t("start.failed"));
      }
    } finally {
      busy.current = false;
      setStarting(false);
      setArmed(false);
    }
  };

  const choice = <T extends { id: string; name: string }>(
    items: T[],
    selected: T | null,
    onChoose: (item: T) => void,
  ) => (
    <div className="flex flex-wrap gap-2 px-3 pb-3">
      {items.map((item) => (
        <Button
          key={item.id}
          size="sm"
          variant={item.id === selected?.id ? "default" : "outline"}
          aria-pressed={item.id === selected?.id}
          disabled={starting}
          onClick={() => onChoose(item)}
        >
          {item.name}
        </Button>
      ))}
    </div>
  );
  const development = project?.targets.filter((item) => !item.production) ?? [];
  const production = project?.targets.filter((item) => item.production) ?? [];

  return (
    <div className="flex flex-col">
      {projects ? (
        <>
          <div className="px-3 py-2">
            <GroupHeading title={t("start.project")} />
          </div>
          {choice(projects, project, chooseProject)}
        </>
      ) : (
        !message && <LoadingState label={t("start.loading")} />
      )}
      {development.length > 0 && (
        <>
          <div className="px-3 pb-2">
            <GroupHeading title={t("start.development")} />
          </div>
          {choice(development, target, chooseTarget)}
        </>
      )}
      {production.length > 0 && (
        <>
          <div className="px-3 pb-2">
            <GroupHeading title={t("start.production")} />
          </div>
          {choice(production, target, chooseTarget)}
        </>
      )}
      {message && <NoticePanel tone="warning" title={message} />}
      {target && (
        <div className={`flex flex-col gap-3 text-xs ${PANEL.body}`}>
          {source ? (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt className="text-muted-foreground">{t("start.branch")}</dt>
                <dd>{source.branch}</dd>
                <dt className="text-muted-foreground">{t("start.commit")}</dt>
                <dd className="font-mono">{shortCommit(source.commit)}</dd>
              </dl>
              <p className={source.dirty ? "text-warning" : ""}>
                {t(source.dirty ? "start.dirty" : "start.clean")}
              </p>
            </>
          ) : (
            !message && <LoadingState compact label={t("start.checking")} />
          )}
          {target.production && (
            <label className="flex items-center gap-2">
              <Checkbox
                aria-label={t("start.arm")}
                checked={armed}
                disabled={!source || starting}
                onCheckedChange={(value) => setArmed(value === true)}
              />
              {t("start.arm")}
            </label>
          )}
          <Button
            size="sm"
            className="self-start"
            disabled={!source || starting || (target.production && !armed)}
            onClick={() => void start()}
          >
            {t(starting ? "start.starting" : "start.submit")}
          </Button>
        </div>
      )}
    </div>
  );
}
