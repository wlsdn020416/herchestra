import { View, div, image } from "gpui-kit";
import { v_flex } from "gpui-base";
import { agents, layout, run, theme } from "herdr";

function caption(state, count) {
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

function stage(state, width) {
  // Use whole multiples of the pixel grids. The rail only shows the soloist.
  const ensemble = width >= 160;
  const scale = Math.min(4, Math.floor((width - 8) / (ensemble ? 60 : 16)));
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
    const width = layout()?.children?.find(node => node.id === "sidebar")?.size?.px ?? 268;
    const list = agents();
    // Herdr changes done to idle once seen. A finale remains clickable even
    // while the conductor is showing the other agents still at work.
    const blocked = list.filter(a => a.status === "blocked");
    const working = list.filter(a => a.status === "working");
    const done = list.filter(a => a.status === "done");
    const target = blocked[0] ?? done[0];
    const state = blocked.length ? "blocked" : working.length ? "working" : done.length ? "done" : "idle";
    const label = caption(state, blocked.length || working.length || done.length);
    return v_flex().id("conductor").size_full().overflow_hidden()
      .items_center().justify_center().gap(5)
      .when(Boolean(target), el => el.cursor_pointer().hover(s => s.bg(t.hover))
        .on_click(() => run("agent.focus", { terminal: target.address })))
      .when(width < 160, el => el.tooltip(label))
      .child(stage(state, width))
      .when(width >= 160, el => el.child(div().text_size(12).font_semibold()
        .text_color(state === "idle" ? t.muted : t[state]).child(label)));
  }
}
