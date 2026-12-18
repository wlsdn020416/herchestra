// Adapted from Herdr's toast mod. Keep non-agent messages and actions intact.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, props, closeOverlay, run, theme } from "herdr";

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };
const PHRASES = {
  blocked: "페르마타 — 확인이 필요해요",
  done: "피날레 — 연주를 마쳤어요",
};

// Herdr posts "<program> needs you" or "<program> finished" with a jump
// action. A warning or success level alone can belong to any other mod.
function agentNotice(p) {
  if (!["agent.focus", "pane.focus", "terminal.peek"].includes(p.action?.name)) return null;
  const match = /^(.+) (needs you|finished)$/.exec(p.title);
  if (!match || !agents().some(a => a.address === p.action.args?.terminal)) return null;
  const status = match[2] === "needs you" ? "blocked" : "done";
  return {
    icon: `mods/herchestra-toast/${status}.svg`,
    title: PHRASES[status],
    body: [match[1], p.body].filter(Boolean).join(" · "),
  };
}

export default class Toast extends View {
  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const notice = !login && agentNotice(p);
    const { title, body, icon } = notice || p;
    const size = notice ? 32 : 18;
    const text = (value) => p.fitHeight
      ? div().child(value)
      : div().truncate().child(typeof value === "string" ? value.split("\n", 1)[0] : value);
    return h_flex()
      .id("toast")
      .when(p.fitHeight, (el) => el.w_full().min_h(70).flex_none().py(12))
      .when(!p.fitHeight, (el) => el.size_full())
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(icon ? image(icon).size(size).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(text(login ? `${login[1]} needs a login: run` : title ?? "").font_semibold().text_size(13).text_color(t.foreground))
          .when(!login && Boolean(body), (el) => el.child(text(body).text_size(12).text_color(t.muted)))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))),
      );
  }
}
