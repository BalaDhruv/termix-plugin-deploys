import { Rocket } from "lucide-react";
import type { TermixApp } from "@termix-ssh/plugin-sdk/frontend";
import { createDeploysTab } from "./DeploysTab";

const TAB_ID = "deploys";

export function activate(app: TermixApp): void {
  app.registerRailItem({
    id: TAB_ID,
    icon: Rocket,
    titleKey: "tab.title",
    kind: "tab",
    permission: "use",
  });
  app.registerTab(TAB_ID, createDeploysTab(app), {
    icon: Rocket,
    titleKey: "tab.title",
    singleton: true,
    hostless: true,
  });
}
