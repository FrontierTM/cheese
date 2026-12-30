import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PacketDetailTabs } from "@/renderer/features/monitor/detail/PacketDetailTabs";

describe("PacketDetailTabs", () => {
  test("hides the Render tab when the selected packet has no render", () => {
    const markup = renderToStaticMarkup(
      createElement(PacketDetailTabs, {
        activeTab: "json",
        onTabChange: () => {},
        matchesForPacket: null,
        showRender: false,
      }),
    );
    expect(markup).not.toContain('id="detail-tab-render"');
    expect(markup).toContain('id="detail-tab-json"');
  });

  test("shows the Render tab when render is available", () => {
    const markup = renderToStaticMarkup(
      createElement(PacketDetailTabs, {
        activeTab: "render",
        onTabChange: () => {},
        matchesForPacket: null,
        showRender: true,
      }),
    );
    expect(markup).toContain('id="detail-tab-render"');
    expect(markup).toContain('aria-selected="true"');
  });
});
