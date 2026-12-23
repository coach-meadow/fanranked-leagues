import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React, { type MouseEvent, type ReactElement } from "react";
import { GoProLink, type GoProLinkProps } from "./GoProLink";

// The test build compiles JSX to React.createElement (client/src/test/render.ts does the same).
(globalThis as { React?: typeof React }).React = React;

const g = globalThis as unknown as { window?: unknown };
afterEach(() => { delete g.window; });

function fakeWindow() {
  const gtag: unknown[][] = [];
  const goals: unknown[][] = [];
  g.window = {
    location: { pathname: "/streamers" },
    gtag: (...args: unknown[]) => gtag.push(args),
    minilytics: (...args: unknown[]) => goals.push(args),
  };
  return { gtag, goals };
}

/** The element GoProLink renders (a wouter Link), without mounting it. */
function rendered(props: GoProLinkProps): ReactElement<{ href: string; onClick: (e: MouseEvent<HTMLAnchorElement>) => void; className?: string }> {
  const inner = (GoProLink as unknown as { render: (p: GoProLinkProps, ref: null) => ReactElement }).render;
  return inner(props, null) as ReturnType<typeof rendered>;
}

test("a click counts as a Go Pro click in Google Analytics and Minilytics, with its placement", () => {
  const { gtag, goals } = fakeWindow();
  const el = rendered({ placement: "streamers_drivers", variant: "cell", children: "Go Pro" });
  el.props.onClick({} as MouseEvent<HTMLAnchorElement>);
  const params = { placement: "streamers_drivers", variant: "cell", page_path: "/streamers" };
  assert.deepEqual(gtag, [["event", "go_pro_click", params]]);
  assert.deepEqual(goals, [["goal", "go_pro_click", params]]);
});

test("opens /supporter by default, keeps a given href and still runs the caller's onClick", () => {
  fakeWindow();
  assert.equal(rendered({ placement: "league_lock" }).props.href, "/supporter");
  let parentClicks = 0;
  const el = rendered({ placement: "board_over_cap", href: "/supporter?src=board_over_cap", className: "x", onClick: () => { parentClicks++; } });
  assert.equal(el.props.href, "/supporter?src=board_over_cap");
  assert.equal(el.props.className, "x");
  el.props.onClick({} as MouseEvent<HTMLAnchorElement>);
  assert.equal(parentClicks, 1);
});
