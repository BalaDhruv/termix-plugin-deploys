import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { appendLog, emptyLog } from "../../src/frontend/LogView";
import { close, deploy, fakeApi, locales, open, refusal } from "./helpers";

afterEach(async () => {
  vi.useRealTimers();
  await close();
});

async function openLog(api = fakeApi()) {
  api.deploys = [deploy({ status: "running", finishedAt: null })];
  await open(api);
  fireEvent.click(await screen.findByRole("button", { name: locales.tab.log }));
  return screen.findByTestId("deploy-log");
}

describe("log view", () => {
  it("continues from the last position and stops when done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi();
    api.logs = [
      { data: "one\ntw", next: 6, done: false },
      new Error("offline"),
      { data: "o\n", next: 8, done: true },
    ];
    const log = await openLog(api);
    await act(() => vi.advanceTimersByTimeAsync(7000));
    await waitFor(() => expect(log.textContent).toBe("one\ntwo\n"));
    await vi.advanceTimersByTimeAsync(5000);
    const urls = api.get.mock.calls
      .map(([url]) => url)
      .filter((url) => url.includes("/log"));
    expect(urls).toEqual([
      "/deploys/run-1/log?offset=0",
      "/deploys/run-1/log?offset=6",
      "/deploys/run-1/log?offset=6",
    ]);
  });

  it("asks at most every 3 seconds, because Termix audits each request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi();
    api.logs = Array.from({ length: 50 }, () => ({
      data: "",
      next: 0,
      done: false,
    }));
    await openLog(api);
    api.get.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    // Counts the list too: it must not refresh behind an open log.
    expect(api.get.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("stops asking when the log no longer exists", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApi();
    const gone = refusal("not_found", 404);
    api.logs = [gone, gone, gone];
    await openLog(api);
    expect(await screen.findByText(locales.log.gone)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(api.logs).toHaveLength(2);
  });

  it("shows markup as text", async () => {
    const api = fakeApi();
    api.logs = [{ data: "<b>bold</b>\n", next: 12, done: true }];
    const log = await openLog(api);
    await waitFor(() => expect(log.textContent).toContain("<b>bold</b>"));
    expect(log.querySelector("b")).toBeNull();
  });

  it("goes back to the list", async () => {
    await openLog();
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(await screen.findByTestId("deploy-run-1")).toBeTruthy();
  });

  it("keeps the last 5,000 lines", () => {
    const text = Array.from({ length: 6000 }, (_, n) => `line ${n}\n`).join("");
    const half = text.length / 2;
    let log = appendLog(emptyLog, text.slice(0, half));
    log = appendLog(log, text.slice(half));
    expect(log.trimmed).toBe(true);
    const lines = log.text.trimEnd().split("\n");
    expect(lines).toHaveLength(5000);
    expect(lines[0]).toBe("line 1000");
    expect(lines.at(-1)).toBe("line 5999");
    expect(appendLog(emptyLog, "a\nb").trimmed).toBe(false);
  });
});
