import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { close, deploy, fakeApi, locales, open } from "./helpers";

afterEach(async () => {
  vi.useRealTimers();
  await close();
});

const button = (name: string) => screen.findByRole("button", { name });

describe("Deploys tab", () => {
  it("registers the tab and rail item behind the permission", async () => {
    const { rendered } = await open();
    expect(rendered.registered.tabs()).toEqual(["deploys"]);
    expect(rendered.registered.railItems()).toEqual([
      expect.objectContaining({ id: "deploys", permission: "deploys.use" }),
    ]);
  });

  it("shows the details of a deploy", async () => {
    const api = fakeApi();
    api.deploys = [
      deploy({ dirty: true, production: true, status: "failed", exitCode: 3 }),
    ];
    await open(api);
    const row = await screen.findByTestId("deploy-run-1");
    for (const text of ["fake / ok", "failed", "6m 42s", "abc1234", "bala"]) {
      expect(row.textContent).toContain(text);
    }
    expect(row.textContent).toContain(locales.tab.dirty);
    expect(row.textContent).toContain(locales.tab.production);
    expect(row.textContent).not.toContain("abc1234def");
  });

  it("shows an empty history", async () => {
    await open();
    expect(await screen.findByText(locales.tab.empty)).toBeTruthy();
  });

  it("says when the runner is down, and blocks new deploys", async () => {
    const api = fakeApi();
    api.runnerOnline = false;
    api.deploys = [deploy()];
    await open(api);
    expect(await screen.findByText(locales.tab.offline)).toBeTruthy();
    expect(screen.getByTestId("deploy-run-1")).toBeTruthy();
    const start = (await button(locales.tab.deploy)) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
  });

  it.each([
    ["bad_token", locales.tab.badToken],
    ["not_configured", locales.tab.notConfigured],
  ])("explains %s instead of calling it unreachable", async (code, text) => {
    const api = fakeApi();
    api.runnerOnline = false;
    api.runnerError = code;
    await open(api);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText(locales.tab.offline)).toBeNull();
  });

  it("asks before stopping, and only offers it for a running deploy", async () => {
    const api = fakeApi();
    api.deploys = [
      deploy({ status: "running", finishedAt: null, exitCode: null }),
      deploy({ id: "run-2" }),
    ];
    await open(api);
    await screen.findByTestId("deploy-run-1");
    const stops = screen.getAllByRole("button", { name: locales.tab.stop });
    expect(stops).toHaveLength(1);
    fireEvent.click(stops[0]);
    expect(await screen.findByText(locales.stop.description)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(await button(locales.stop.confirm));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/deploys/run-1/stop"),
    );
  });

  it("always shows Log and Stop, not only while the pointer is on the row", async () => {
    const api = fakeApi();
    api.deploys = [deploy({ status: "running", finishedAt: null })];
    await open(api);
    const row = await screen.findByTestId("deploy-run-1");
    for (const name of [locales.tab.log, locales.tab.stop]) {
      const button = within(row).getByRole("button", { name });
      // The kit hides a row's tray until hover, and the rows below then move.
      expect(button.closest('[class*="group-hover"]')).toBeNull();
    }
  });

  it("refreshes the list every 5 seconds only while a deploy runs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi();
    api.deploys = [deploy({ status: "running", finishedAt: null })];
    await open(api);
    await screen.findByTestId("deploy-run-1");
    const count = () =>
      api.get.mock.calls.filter(([url]) => url === "/deploys").length;
    const before = count();
    api.deploys = [deploy()];
    await act(() => vi.advanceTimersByTimeAsync(5100));
    expect(count()).toBe(before + 1);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(count()).toBe(before + 1);
  });
});
