import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { close, deploy, fakeApi, locales, open, refusal } from "./helpers";

afterEach(close);

const click = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const submit = () =>
  screen.getByRole("button", {
    name: locales.start.submit,
  }) as HTMLButtonElement;

async function choose(target: string, api = fakeApi()) {
  await open(api);
  await screen.findByText(locales.tab.empty);
  await click(locales.tab.deploy);
  await click("Fake project");
  await click(target);
  return api;
}
const ready = () => waitFor(() => expect(submit().disabled).toBe(false));
const body = (confirmProduction: boolean, targetId: string) => ({
  projectId: "fake",
  targetId,
  expected: { commit: "abc1234def5678", dirty: false, fingerprint: "f1" },
  confirmProduction,
});

describe("start panel", () => {
  it("shows what will be deployed before it can start", async () => {
    const api = fakeApi();
    api.source.dirty = true;
    let release = () => {};
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url) => {
      if (url.endsWith("/source")) {
        await new Promise<void>((resolve) => (release = resolve));
      }
      return answer(url);
    });
    await choose("ok", api);
    await screen.findByText(locales.start.checking);
    expect(submit().disabled).toBe(true);
    release();
    await ready();
    expect(screen.getByText("main")).toBeTruthy();
    expect(screen.getByText("abc1234")).toBeTruthy();
    expect(screen.getByText(locales.start.dirty)).toBeTruthy();
  });

  it("starts a development target without a second question", async () => {
    const api = await choose("ok");
    await ready();
    fireEvent.click(submit());
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/deploys", body(false, "ok")),
    );
    // The new deploy's log opens by itself.
    expect(await screen.findByTestId("deploy-log")).toBeTruthy();
  });

  it("names the target and commit before a production deploy", async () => {
    const api = await choose("web");
    await screen.findByText("abc1234");
    // Enter pressed twice must not be enough, so Start needs a tick first.
    expect(submit().disabled).toBe(true);
    const tick = () =>
      fireEvent.click(
        screen.getByRole("checkbox", { name: locales.start.arm }),
      );
    tick();
    await ready();
    fireEvent.click(submit());
    await screen.findByText(locales.start.confirmTitle);
    expect(
      screen.getByText(/Fake project \/ web, branch main, commit abc1234\./),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() =>
      expect(screen.queryByText(locales.start.confirmTitle)).toBeNull(),
    );
    expect(api.post).not.toHaveBeenCalled();
    await waitFor(() => expect(submit().disabled).toBe(true));
    tick();
    fireEvent.click(submit());
    await click(locales.start.confirmButton);
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/deploys", body(true, "web")),
    );
  });

  it("sends one request when clicked twice", async () => {
    const api = fakeApi();
    api.post.mockImplementation(() => new Promise(() => {}));
    await choose("ok", api);
    await ready();
    const start = submit();
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  });

  it("shows the new code when it changed, and does not retry", async () => {
    const api = fakeApi();
    api.post.mockRejectedValue(refusal("source_changed"));
    await choose("ok", api);
    await ready();
    api.source.commit = "fff9999aaaa";
    fireEvent.click(submit());
    expect(await screen.findByText(locales.start.sourceChanged)).toBeTruthy();
    expect(await screen.findByText("fff9999")).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("goes back to the list when it is unknown whether it started", async () => {
    const api = fakeApi();
    api.post.mockRejectedValue(refusal("start_unknown", 503));
    await choose("ok", api);
    await ready();
    api.deploys = [deploy({ status: "running", finishedAt: null })];
    fireEvent.click(submit());
    expect(await screen.findByText(locales.start.unknown)).toBeTruthy();
    expect(await screen.findByTestId("deploy-run-1")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: locales.start.submit }),
    ).toBeNull();
  });

  it("explains other refusals", async () => {
    const api = fakeApi();
    api.post.mockRejectedValueOnce(refusal("busy"));
    api.post.mockRejectedValueOnce(refusal("not_ready"));
    await choose("ok", api);
    await ready();
    fireEvent.click(submit());
    expect(await screen.findByText(locales.start.busy)).toBeTruthy();
    fireEvent.click(submit());
    expect(await screen.findByText("runner says not_ready")).toBeTruthy();
  });
});
