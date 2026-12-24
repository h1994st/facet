// Trace: <div class="f-trace" data-f-trace="trace.json"> becomes a step-by-step player for how
// memory (or any table of labeled values) changes: the rows on one side; Back, Next and Reset, a
// track of step buttons and the current step on the other. With an empty data-f-trace the data is
// the element's own <script type="application/json">. The data:
//   {
//     "chainLabel": "The list",                          // optional, over each step's chain
//     "legend": [["write", "just written"], ["read", "…"], ["mark", "…"]],         // optional
//     "tagTones": { "sp": "warning" },                   // optional; a tag is "info" otherwise
//     "sections": [{ "title": "Stack", "rows": [{ "key": "a", "label": "0x10", "value": "0", "note": "" }] }],
//     "phases": [{ "label": "Set up", "tone": "info", "steps": [ step, … ] }]
//   }
// and each step (only title is required):
//   {
//     "label": "push", "title": "…", "body": "…", "note": "…", "code": "…",
//     "values": [["sp", "0x10", true]],                  // name, value, changed
//     "chain": [{ "label": "head", "sub": "0x10", "tone": "info", "style": "dashed" }],
//     "set": { "a": ["1", "new note", true] },           // value, note, quiet (no highlight)
//     "read": ["a"], "mark": ["a"], "dim": ["a"], "tags": { "a": "sp" }
//   }
// Steps add up: each one lists only the rows it changes. Tones are info, success, warning and
// danger; a chain node's style is dashed or plain (no box). A row without a value shows a dash.
// Strings are HTML, so load only data you wrote.
// Keys, while focus is inside: ArrowLeft and ArrowRight. The buttons are Chinese under lang="zh".
// The data is checked before the page is touched: with bad data, or none, the element keeps its
// own content (put a fallback there) and a warning names the problem.
const TEXT = {
  en: { back: "← Back", next: "Next →", reset: "Reset", step: (i, n) => `Step ${i} / ${n}` },
  zh: { back: "← 上一步", next: "下一步 →", reset: "重来", step: (i, n) => `第 ${i} / ${n} 步` },
};
const done = new WeakSet();

const el = (tag, cls, html = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  node.innerHTML = html;
  return node;
};
const tone = (t) => (t ? ` data-tone="${t}"` : "");

function check(data) {
  if (!Array.isArray(data?.sections) || !Array.isArray(data.phases))
    throw new Error("the data needs sections and phases");
  const keys = new Set(data.sections.flatMap((s) => s.rows.map((r) => r.key)));
  const steps = data.phases.flatMap((p) => p.steps);
  if (!steps.length) throw new Error("the data has no steps");
  steps.forEach((s, i) => {
    if (!s.title) throw new Error(`step ${i + 1} has no title`);
    const used = [s.set, s.tags].flatMap((o) => Object.keys(o ?? {}));
    for (const key of used.concat(s.read ?? [], s.mark ?? [], s.dim ?? []))
      if (!keys.has(key)) throw new Error(`step ${i + 1}: no row "${key}"`);
  });
  return steps;
}

// The rows after each step: Map of key to [value, note].
function addUp(data, steps) {
  let now = new Map(data.sections.flatMap((s) => s.rows.map((r) => [r.key, [r.value, r.note]])));
  return steps.map((s) => {
    now = new Map(now);
    for (const [key, [value, note]] of Object.entries(s.set ?? {})) now.set(key, [value, note]);
    return now;
  });
}

function rowHtml(data, step, now, { key, label }) {
  const [value, note] = now.get(key);
  const set = step.set?.[key];
  const state = step.read?.includes(key)
    ? " is-read"
    : set && !set[2]
      ? " is-write"
      : step.mark?.includes(key)
        ? " is-mark"
        : "";
  const dim = value == null || step.dim?.includes(key) ? " is-dim" : "";
  const tag = step.tags?.[key];
  return (
    `<div class="f-trace__row${state}${dim}"><span class="f-trace__label">${label}</span>` +
    `<span class="f-trace__value">${value ?? "—"}</span>` +
    `<span class="f-trace__note">${note ?? ""}</span>` +
    (tag ? `<span class="f-trace__tag"${tone(data.tagTones?.[tag] ?? "info")}>${tag}</span>` : "") +
    "</div>"
  );
}

const chainHtml = (chain) =>
  chain
    .map(
      (n) =>
        `<span class="f-trace__node${n.style ? ` f-trace__node--${n.style}` : ""}"${tone(n.tone)}>` +
        `${n.label}${n.sub ? `<small>${n.sub}</small>` : ""}</span>`,
    )
    .join('<span aria-hidden="true">→</span>');

const stepHtml = (step, count) => {
  const values = (step.values ?? [])
    .map(([k, v, on]) => `<div><dt>${k}</dt><dd${on ? ' class="is-changed"' : ""}>${v}</dd></div>`)
    .join("");
  return (
    `<p class="f-trace__count">${count}${step.label ? ` · ${step.label}` : ""}</p>` +
    `<p class="f-trace__title">${step.title}</p>` +
    (step.code ? `<div class="f-trace__code">${step.code}</div>` : "") +
    (values ? `<dl class="f-trace__values">${values}</dl>` : "") +
    (step.body ? `<p>${step.body}</p>` : "") +
    (step.note ? `<p class="f-trace__aside">${step.note}</p>` : "")
  );
};

// Fills root with the player and returns the function that puts its own content back.
function mount(root, data) {
  const steps = check(data);
  const rowsAt = addUp(data, steps);
  const text = root.closest("[lang]")?.lang.startsWith("zh") ? TEXT.zh : TEXT.en;
  let at = 0;

  const button = (cls, label, go) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", () => show(go()));
    return b;
  };
  const back = button("f-btn", text.back, () => at - 1);
  const next = button("f-btn", text.next, () => at + 1);
  const controls = el("div", "f-trace__controls");
  controls.append(
    back,
    next,
    button("f-btn f-btn--quiet", text.reset, () => 0),
  );

  // One group of step buttons per phase, as wide as its share of the steps.
  const track = el("div", "f-trace__track");
  const dots = [];
  for (const phase of data.phases) {
    const group = el("div", "f-trace__phase");
    if (phase.tone) group.dataset.tone = phase.tone;
    group.style.setProperty("--_steps", phase.steps.length);
    const list = el("div", "f-trace__dots");
    for (const step of phase.steps) {
      const i = dots.length;
      const dot = button("f-trace__dot", "", () => i);
      dot.title = step.label ?? step.title;
      dot.setAttribute("aria-label", `${text.step(i + 1, steps.length)}: ${dot.title}`);
      dots.push(dot);
      list.append(dot);
    }
    group.append(list, el("span", "f-trace__phase-label", phase.label));
    track.append(group);
  }

  const chainBox = el("div", "f-trace__chainbox");
  if (data.chainLabel) chainBox.append(el("p", "f-trace__chain-label", data.chainLabel));
  const chain = el("div", "f-trace__chain");
  chainBox.append(chain);
  const panel = el("div", "f-trace__panel");
  panel.setAttribute("aria-live", "polite");
  const side = el("div", "f-trace__side");
  side.append(controls, track, chainBox, panel);

  const memory = el("div", "f-trace__memory");
  if (data.legend) {
    const items = data.legend.map(([kind, label]) => `<span class="is-${kind}">${label}</span>`);
    memory.append(el("p", "f-trace__legend", items.join("")));
  }
  const rows = el("div", "f-trace__rows");
  memory.append(rows);

  function show(i) {
    at = Math.max(0, Math.min(steps.length - 1, i));
    const step = steps[at];
    rows.innerHTML = data.sections
      .map(
        (s) =>
          `<p class="f-trace__section">${s.title}</p>` +
          s.rows.map((r) => rowHtml(data, step, rowsAt[at], r)).join(""),
      )
      .join("");
    chainBox.hidden = !step.chain;
    chain.innerHTML = chainHtml(step.chain ?? []);
    panel.innerHTML = stepHtml(step, text.step(at + 1, steps.length));
    // aria-disabled, not disabled: a disabled button would drop the focus, and the arrow keys.
    back.setAttribute("aria-disabled", at === 0);
    next.setAttribute("aria-disabled", at === steps.length - 1);
    dots.forEach((d, k) =>
      k === at ? d.setAttribute("aria-current", "step") : d.removeAttribute("aria-current"),
    );
  }

  const onKey = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    show(at + by);
  };
  show(0);
  const stage = el("div", "f-trace__stage");
  stage.append(memory, side);
  const own = [...root.childNodes];
  root.replaceChildren(stage);
  root.addEventListener("keydown", onKey);
  return () => {
    root.removeEventListener("keydown", onKey);
    root.replaceChildren(...own);
  };
}

async function load(root, signal) {
  const url = root.dataset.fTrace;
  if (!url) {
    const own = root.querySelector('script[type="application/json"]');
    if (!own) throw new Error("no data-f-trace URL and no JSON script");
    return JSON.parse(own.textContent);
  }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

export function init(root = document) {
  const off = [];
  for (const trace of root.querySelectorAll("[data-f-trace]")) {
    if (done.has(trace)) continue;
    done.add(trace);
    const stop = new AbortController();
    let unmount = () => {};
    load(trace, stop.signal)
      .then((data) => {
        if (!stop.signal.aborted) unmount = mount(trace, data);
      })
      .catch((err) => {
        if (!stop.signal.aborted)
          console.warn("facet trace: bad data, keeping the element's own content.", err);
      });
    off.push(() => {
      stop.abort();
      unmount();
      done.delete(trace);
    });
  }
  return () => off.forEach((f) => f());
}
