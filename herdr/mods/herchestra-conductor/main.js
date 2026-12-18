import { View, div, image } from "gpui-kit";
import { v_flex } from "gpui-base";
import { agents, run, settings, terminals, theme } from "herdr";

function tooltip(state, count) {
  switch (state) {
    case "blocked": return `페르마타 · ${count}명 확인 필요`;
    case "working": return `연주 중 · ${count}`;
    case "done": return `피날레 · ${count}`;
    default: return "쉼표";
  }
}

function sprite(name, width, height = width) {
  return image(`mods/herchestra-conductor/${name}.svg`).w(width).h(height).flex_none();
}

function stage(state, { width, height }) {
  // Size reports use window pixels. Snap the grid before converting to mod units.
  const zoom = settings().zoom || 1;
  const ensemble = width >= 160 * zoom;
  const scale = Math.floor(Math.min(width / (ensemble ? 60 : 16), height / (ensemble ? 18 : 16))) / zoom;
  if (!scale) return div();
  const size = 16 * scale;
  const pose = div().relative().size(size).flex_none()
    .child(sprite(state, size))
    .when(state === "working", el => el.child(
      div().absolute().top(0).left(0).size(size)
        .loop("opacity", { from: 0, to: 1, period: 880 })
        .child(sprite("downbeat", size))));
  if (!ensemble) return pose;
  return div().relative().w(60 * scale).h(18 * scale).flex_none()
    .child(sprite("stage", 60 * scale, 18 * scale))
    .child(div().absolute().left(22 * scale).top(0).child(pose));
}

export default class Conductor extends View {
  render() {
    const t = theme();
    const list = [...agents()];
    const listed = new Set(list.map(a => a.address));
    // Pane-less workers report to their parent. Only listed agents can
    // have an unseen completion, including workers kept in a pane.
    for (const { address, parent, state, status } of terminals()) {
      if (!parent || state !== "live" || listed.has(address)) continue;
      list.push({ address, status: status === "error" ? "blocked" : status === "done" ? "idle" : status });
    }
    // Herdr changes done to idle once seen. A finale remains clickable even
    // while the conductor is showing the other agents still at work.
    const blocked = list.filter(a => a.status === "blocked");
    const working = list.filter(a => a.status === "working");
    const done = list.filter(a => a.status === "done");
    const target = blocked[0] ?? done[0];
    const state = blocked.length ? "blocked" : working.length ? "working" : done.length ? "done" : "idle";
    return v_flex().id("conductor").size_full().min_w(0)
      .items_center().justify_center()
      .on_size_change((size, cx) => { this.bounds = size; cx.notify(); })
      .tooltip(tooltip(state, blocked.length || working.length || done.length))
      .when(Boolean(target), el => el.cursor_pointer().hover(s => s.bg(t.hover))
        .on_click(() => run(listed.has(target.address) ? "agent.focus" : "terminal.peek", { terminal: target.address })))
      .when(this.bounds, el => el.child(stage(state, this.bounds)));
  }
}
