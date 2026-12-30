(function () {
  "use strict";

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "style") el.style.cssText = v;
        else if (k === "html") el.innerHTML = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") el[k] = v;
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of kids.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
    for (const c of kids.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const $ = (sel, root = document) => root.querySelector(sel);
  function fill(el, ...kids) {
    el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  }
  const f1 = (x) => (x === null || x === undefined ? "–" : Number.isNaN(x) ? "NaN" : !Number.isFinite(x) ? (x > 0 ? "inf" : "-inf") : x.toFixed(1));
  const fd = (x) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `${x < 0 ? "-" : "+"}${Math.abs(x).toFixed(1)}`);
  const fv = (x) => (typeof x !== "number" ? String(x) : Number.isInteger(x) ? String(x) : f1(x));
  const fpct = (x) => (x === null || x === undefined || Number.isNaN(x) ? "–" : x.toFixed(2));
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b || a + "s"}`;
  const listRepr = (arr) => `[${(arr || []).join(", ")}]`;
  function highlightPy(code) {
    const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const re =
      /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|\b(\d+(?:\.\d+)?)\b|\b(data|float|int|index|insert|pop|append|if|else|elif|and|or|not|in)\b/g;
    let out = "",
      last = 0,
      m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      if (m[1]) out += `<span class="str">${esc(m[1])}</span>`;
      else if (m[2]) out += `<span class="num">${esc(m[2])}</span>`;
      else out += `<span class="kw">${esc(m[3])}</span>`;
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }
  const codeBlock = (code) => h("pre", { class: "code", html: highlightPy(code || "") });
  function niceStep(span, target) {
    if (!(Number.isFinite(span) && span > 0)) return 1;
    const raw = span / Math.max(1, target);
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / p;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p;
  }
  function jobMentionSpans(text) {
    const re = /\bjobs?\s+#?(\d+)/gi;
    const out = [];
    let m;
    while ((m = re.exec(text || ""))) out.push({ start: m.index, end: m.index + m[0].length, job: parseInt(m[1], 10) });
    return out;
  }

  const errText = (e) => (e && e.message ? e.message : String(e));

  class Nd {
    constructor(shape, dtype, flat) {
      this.shape = shape;
      this.dtype = dtype;
      this.data = flat;
      this.strides = shape.map((_, k) => shape.slice(k + 1).reduce((a, b) => a * b, 1));
    }
    static fromNested(nested, dtype) {
      const shape = [];
      for (let x = nested; Array.isArray(x); x = x[0]) shape.push(x.length);
      return new Nd(shape, dtype, shape.length ? nested.flat(shape.length - 1) : [nested]);
    }
    at(...idx) {
      let o = 0;
      for (let k = 0; k < idx.length; k++) o += idx[k] * this.strides[k];
      return this.data[o];
    }
    put(idx, v) {
      let o = 0;
      for (let k = 0; k < idx.length; k++) o += idx[k] * this.strides[k];
      this.data[o] = v;
    }
    clone() {
      return new Nd(this.shape.slice(), this.dtype, this.data.slice());
    }
  }
  const DATA_KEYS = ["processing_time", "due", "ready", "setup_time", "precedence", "machine_eligibility", "priority"];
  const sortedMap = (obj, f) =>
    new Map(
      Object.keys(obj)
        .map(Number)
        .sort((a, b) => a - b)
        .map((m) => [m, f(obj[m])])
    );
  function dataFromServer(o) {
    const d = { env_params: o.env_params, _meta: o._meta || {} };
    for (const k of DATA_KEYS) d[k] = Nd.fromNested(o[k], (o._dtypes || {})[k] || "float64");
    d.schedule = o.schedule ? sortedMap(o.schedule, (seq) => seq.slice()) : null;
    return d;
  }
  const timedFromServer = (o) => (o ? sortedMap(o, (jobs) => jobs.map((x) => x.slice())) : null);
  const seqOf = (timed) => new Map([...timed].map(([m, jobs]) => [m, jobs.map((x) => x[0])]));
  const dims = (d) => [d.processing_time.shape[0], d.processing_time.shape[1]];
  function resultFromServer(j, dataBefore) {
    j.schedule_before = timedFromServer(j.schedule_before);
    j.schedule_after = timedFromServer(j.schedule_after);
    j.data_before = dataBefore;
    j.data_after = j.data_after ? dataFromServer(j.data_after) : null;
    j.stages = j.stages || [];
    for (const st of j.stages) if (st.id === "explain" && st.status === "skipped") st.detail.reason = "no language model was run for this recording";
    j.levels = j.levels || [];
    return j;
  }

  const DIRECTIVES = [
    "Apply minimal repairs while maintaining the current schedule.",
    "Use the existing scheduling algorithm to create a new schedule.",
  ];
  const PRESETS = [
    {
      id: "paper40",
      label: "Paper setting, multi-cascade",
      desc: "10 machines · 100 jobs · 40 precedence edges",
      n_m: 10,
      n_j: 100,
      n_edges: 40,
      seed: 0,
    },
    { id: "paper", label: "Paper setting", desc: "10 machines · 100 jobs · no precedence", n_m: 10, n_j: 100, n_edges: 0, seed: 0 },
    { id: "small", label: "Small, readable", desc: "4 machines · 16 jobs · 6 precedence edges", n_m: 4, n_j: 16, n_edges: 6, seed: 3 },
    { id: "ood", label: "Out-of-distribution size", desc: "20 machines · 200 jobs · no precedence", n_m: 20, n_j: 200, n_edges: 0, seed: 0 },
  ];
  const S = {
    engine: null,
    versions: [],
    cur: 0,
    result: null,
    live: null,
    running: false,
    preset: PRESETS[0].id,
    notice: null,
    view: "diff",
    selected: null,
    find: "",
    zoom: 1,
    showSetup: true,
    showTardy: false,
    pathway: "auto",
    chainShowAll: false,
    dialog: null,
  };
  const curV = () => S.versions[S.cur];

  function makeVersion(desc, label, query, result) {
    return {
      data: dataFromServer(desc.data),
      timed: timedFromServer(desc.timed),
      metrics: desc.metrics,
      examples: desc.examples || [],
      label,
      query,
      result,
    };
  }

  async function runQuery(input, opts) {
    opts = opts || {};
    if (S.running || S.cur > 0) return;
    const mode = "code";
    const pathway = S.pathway;
    const v = curV();
    S.running = true;
    S.live = { query: input, mode };
    S.result = null;
    S.notice = null;
    S.selected = null;
    S.chainShowAll = false;
    renderAll();
    let res;
    try {
      res = resultFromServer(await window.marsReplay.run(S.preset, pathway, input), v.data);
    } catch (e) {
      res = { query: input, mode, backend: mode, stages: [], levels: [], status: "server_error", error: errText(e) };
    }
    res.example = !!opts.example;
    S.running = false;
    S.live = null;
    S.result = res;
    renderAll();
  }
  function failureCopy(r) {
    if (r.status === "server_error") return ["bad", "Could not show this run.", `${r.error}.`];
    if (r.status === "error") {
      const st = (r.stages || []).find((x) => x.id === r.error_stage);
      const multiRerun = /ValueError: .* is not in list/.test(r.error || "") && r.requires_scheduler && (r.levels || []).includes("schedule");
      return [
        "bad",
        `Running the modification code raised an exception${st ? ` (${st.label})` : ""}.`,
        `${r.error}${multiRerun ? " The scheduler re-run rebuilt every machine sequence before the schedule-level edit was applied, so the positions that edit refers to no longer exist. Choose Repair for schedule-level edits." : ""}`,
      ];
    }
    return (
      {
        rejected: [
          "bad",
          "MARS rejected the request.",
          "request_validator found errors in the code, so nothing was applied. The Pipeline panel lists them.",
        ],
        infeasible: [
          "bad",
          "No feasible timing exists for the edited sequences.",
          r.requires_scheduler
            ? "The schedule-level edit was applied to the sequences the scheduler had just rebuilt, and the result contradicts the precedence constraints, so the semi-active repair did not converge."
            : "The semi-active repair did not converge: the requested machine sequences and the precedence constraints contradict each other. Try Reschedule instead of Repair.",
        ],
        no_code: ["warn", "Nothing to run.", "Type a modification code first, or pick an example below."],
      }[r.status] || ["bad", `Status: ${r.status}`, r.error || ""]
    );
  }
  function acceptResult() {
    const r = S.result;
    if (!r || r.status !== "ok") return;
    S.versions = S.versions.slice(0, S.cur + 1);
    S.versions.push(makeVersion(r.accepted, r.query, r.query, r));
    S.cur = S.versions.length - 1;
    S.result = null;
    S.selected = null;
    renderAll();
  }
  function discardResult() {
    S.result = null;
    S.notice = null;
    S.selected = null;
    renderAll();
  }

  function newBaseline(desc, label) {
    S.versions = [makeVersion(desc, label, null, null)];
    S.cur = 0;
    S.result = null;
    S.notice = null;
    S.selected = null;
    S.find = "";
  }
  function instanceSummary(v) {
    const d = v.data;
    const [nM, nJ] = dims(d);
    let edges = 0;
    for (let i = 0; i < d.precedence.data.length; i++) if (d.precedence.data[i] === 1) edges++;
    const meta = d._meta || {};
    return { nM, nJ, edges, seed: meta.seed, source: meta.source, scheduler: meta.scheduler.toUpperCase() };
  }

  function renderHeader() {
    const v = curV();
    const sm = instanceSummary(v);
    fill(
      $("#topctl"),
      h(
        "button",
        { class: "chip-btn", type: "button", onclick: () => openDialog("instance"), title: "Choose a scheduling instance" },
        h("span", { class: "k" }, "Instance"),
        h(
          "span",
          { class: "num" },
          `${sm.nM} × ${sm.nJ}${sm.edges ? ` · ${sm.edges} prec.` : ""}${sm.seed !== undefined && sm.source === "generate_random_instance" ? ` · seed ${sm.seed}` : ""}`
        ),
        h("span", { class: "muted" }, "Change")
      ),
      h("a", { class: "chip-btn", href: "../publications/mars-multi-agent-rescheduling/" }, "Paper summary"),
      h("button", { class: "chip-btn", type: "button", onclick: () => openDialog("about") }, "About")
    );
  }

  function renderComposer() {
    const root = $("#composer");
    if (!root.dataset.built) {
      root.dataset.built = "1";
      const ta = h("textarea", {
        id: "q",
        rows: "3",
        readonly: true,
        "aria-label": "Modification code of the chosen example",
        onkeydown: (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            onRunClick();
          }
        },
      });
      const runBtn = h("button", { id: "runbtn", class: "run-btn", type: "button", onclick: onRunClick }, "Run");
      root.append(
        h("div", { class: "row" }, ta, runBtn),
        h("div", { id: "qerr", class: "err", hidden: true }, "Pick an example below first."),
        h(
          "div",
          { class: "opts" },
          h(
            "span",
            { class: "seg", role: "group", "aria-label": "Rescheduling pathway", id: "pathseg" },
            ...[
              ["auto", "By level"],
              ["repair", "Repair"],
              ["rerun", "Reschedule"],
            ].map(([id, label]) => h("button", { type: "button", "data-p": id, onclick: () => setPathway(id) }, label))
          ),
          h("span", { class: "muted", id: "kbd" }, "Ctrl/⌘ + Enter to run")
        ),
        h("p", { class: "muted", id: "asrequest", style: "margin: 0; font-size: var(--fs-s)" }),
        h("div", { class: "examples", id: "examples" })
      );
    }
    const ta = $("#q");
    ta.classList.add("code");
    ta.placeholder = "Pick an example below";
    for (const b of $("#pathseg").querySelectorAll("button")) {
      const p = b.dataset.p;
      b.setAttribute("aria-pressed", String(p === S.pathway));
      b.title = {
        auto: "Machine-level edits regenerate the schedule, others repair it (paper Sec. 5.1)",
        repair: "Keep the machine sequences and re-time them",
        rerun: "Re-run the scheduler on the edited instance",
      }[p];
    }
    const ex = curV().examples.find((e) => e.code === ta.value);
    $("#asrequest").textContent = ex ? `As a natural-language request: “${DIRECTIVES.reduce((q, d) => q.replace(d, ""), ex.query).trim()}”` : "";
    $("#runbtn").disabled = S.running || S.cur > 0;
    renderExamples();
  }
  function setPathway(p) {
    S.pathway = p;
    renderComposer();
  }
  function onRunClick() {
    const q = $("#q").value.trim();
    if (!q) {
      $("#qerr").hidden = false;
      return;
    }
    runQuery(q);
  }
  const EX_LABEL = {
    precedence: "precedence",
    "processing-time-change": "processing time",
    "setup-time-change": "setup time",
    "due-date-change": "due date",
    "ready-time-change": "ready time",
    "priority-change": "hot lot",
    "fixed-machine": "fix to machine",
    "machine-restricted": "machine down",
    "job-swap-same-machine": "swap",
    "job-swap-different-machines": "swap across",
    "job-insert-same-machine": "move",
    "job-insert-different-machines": "move across",
  };
  function renderExamples() {
    const examples = curV().examples;
    const kids = [];
    const chip = (label, code, pathway) =>
      h(
        "button",
        {
          class: "ex",
          type: "button",
          title: `${code}\n\n(${pathway === "rerun" ? "Reschedule" : "Repair"})`,
          onclick: () => {
            $("#q").value = code;
            $("#qerr").hidden = true;
            setPathway(pathway);
          },
        },
        label
      );
    for (const [lvl, label] of [
      ["job", "Job"],
      ["machine", "Machine"],
      ["schedule", "Schedule"],
    ]) {
      const group = examples.filter((ex) => ex.level === lvl);
      if (group.length) kids.push(h("span", { class: "grp" }, label), ...group.map((ex) => chip(EX_LABEL[ex.type], ex.code, ex.pathway)));
    }
    const sw = examples.find((e) => e.type === "job-swap-same-machine");
    const dd = examples.find((e) => e.type === "due-date-change");
    if (sw && dd) kids.push(h("span", { class: "grp" }, "Combined"), chip("two requests", `${dd.code}\n---\n${sw.code}`, "repair"));
    fill($("#examples"), ...kids);
  }

  function renderBanner() {
    const root = $("#banner");
    const r = S.result;
    if (S.running) {
      fill(root, h("div", { class: "banner info" }, h("span", null, "Loading the recorded run…")));
      return;
    }
    if (S.notice) {
      const [kind, title, body] = S.notice;
      fill(
        root,
        h(
          "div",
          { class: `banner ${kind}` },
          h("span", null, h("b", null, title, " "), body),
          h("span", { class: "acts" }, h("button", { class: "btn", type: "button", onclick: () => ((S.notice = null), renderBanner()) }, "Dismiss"))
        )
      );
      return;
    }
    if (!r) {
      fill(
        root,
        h(
          "div",
          { class: "banner info" },
          h(
            "span",
            null,
            S.cur === 0
              ? "Showing the initial schedule (v0). Pick an example above."
              : `Showing accepted schedule v${S.cur}. The recorded runs start from v0: choose v0 under Versions to try another example.`
          )
        )
      );
      return;
    }
    const vNext = S.cur + 1;
    if (r.status === "ok") {
      const ma = r.metrics_after || {},
        mb = r.metrics_before || {};
      const n = ma.affected_jobs_count || 0;
      const feas = r.feasibility && !r.feasibility.ok;
      const ex = r.explain_error;
      fill(
        root,
        h(
          "div",
          { class: `banner ${feas || ex ? "warn" : "ok"}` },
          h(
            "span",
            null,
            h("b", null, r.example ? "Example run. " : "", `Proposed schedule v${vNext} (${r.requires_scheduler ? "regenerated" : "repaired"}): `),
            `${plural(n, "job")} start${n === 1 ? "s" : ""} at a different time or on a different machine; makespan ${f1(mb.makespan)} → ${f1(ma.makespan)}.`,
            feas ? h("span", null, " ", h("b", null, plural(r.feasibility.total, "constraint violation")), " in the result (see Metrics).") : null,
            ex ? h("span", null, " ", h("b", null, "The explanation failed: "), ex) : null,
            r.example ? h("span", { class: "muted" }, " Pick another example above.") : null
          ),
          h(
            "span",
            { class: "acts" },
            h("button", { class: "btn primary", type: "button", onclick: acceptResult }, `Accept as v${vNext}`),
            h("button", { class: "btn", type: "button", onclick: discardResult }, "Discard")
          )
        )
      );
      return;
    }
    const [kind, title, body] = failureCopy(r);
    fill(
      root,
      h(
        "div",
        { class: `banner ${kind}` },
        h("span", null, h("b", null, title, " "), body),
        h("span", { class: "acts" }, h("button", { class: "btn", type: "button", onclick: discardResult }, "Dismiss"))
      )
    );
  }

  function stageSummary(st) {
    const d = st.detail || {};
    const id = st.id.replace(/_\d+$/, "");
    if (st.status === "skipped") return h("div", { class: "sum" }, d.reason || "skipped");
    if (st.status === "running") return h("div", { class: "sum muted" }, "running…");
    if (d.error) return h("div", { class: "sum", style: "color: var(--bad)" }, d.error);
    const more = (title, text) => (text ? h("details", { class: "more" }, h("summary", null, title), h("pre", null, text)) : null);
    switch (id) {
      case "input":
        return h(
          "div",
          { class: "sum" },
          (d.codes || []).map((c, k) =>
            h(
              "div",
              null,
              (d.codes || []).length > 1 ? h("div", { class: "muted" }, `edit ${k + 1}`) : null,
              codeBlock(c),
              h("span", { class: "pill intent" }, `${["job", "machine", "schedule"].indexOf(d.levels[k])} · ${d.levels[k]} level`)
            )
          ),
          h("div", null, h("span", { class: `pill ${d.rerun ? "intent" : ""}` }, d.rerun ? "1 · regenerate" : "0 · repair"), " ", d.note || ""),
          d.patched ? h("div", { style: "color: var(--warn)" }, d.patched) : null,
          h("div", { class: "muted" }, "Level read from the data fields the code touches; no model ran.")
        );
      case "classify_rerun":
        return h(
          "div",
          { class: "sum" },
          h("span", { class: `pill ${d.value ? "intent" : ""}` }, d.value ? "1 · regenerate" : "0 · repair"),
          d.value ? "re-run the scheduler on the modified instance" : "keep sequences, re-time them",
          d.patched ? h("div", { style: "color: var(--warn)" }, d.patched) : null,
          d.note ? h("div", { class: "muted" }, d.note) : null,
          more("Prompt and raw reply", d.prompt ? `${d.prompt}\n--- reply ---\n${d.raw}` : null)
        );
      case "split":
        return h(
          "div",
          { class: "sum" },
          `${plural((d.requests || []).length, "atomic request")}`,
          h(
            "ol",
            { class: "errlist", style: "color: var(--ink-2)" },
            (d.requests || []).map((r) => h("li", null, r))
          ),
          more("Prompt and raw reply", d.prompt ? `${d.prompt}\n--- reply ---\n${d.raw}` : null)
        );
      case "classify_level":
        return h(
          "div",
          { class: "sum" },
          h("span", { class: "pill intent" }, `${["job", "machine", "schedule"].indexOf(d.value)} · ${d.value} level`),
          d.note ? h("span", { class: "muted" }, d.note) : null,
          more("Prompt and raw reply", d.prompt ? `${d.prompt}\n--- reply ---\n${d.raw}` : null)
        );
      case "codegen": {
        const shots = d.fewshot;
        return h(
          "div",
          { class: "sum" },
          codeBlock(d.code),
          h("div", { class: "muted" }, `${d.n_fewshot} few-shot examples from the ${d.level} pool`, d.note ? ` · ${d.note}` : ""),
          shots && shots.length
            ? h(
                "details",
                { class: "more" },
                h("summary", null, "Few-shot examples"),
                h("pre", null, shots.map((ex) => `### Request:\n${ex.question}\n### Code:\n${ex.code}`).join("\n\n"))
              )
            : null,
          more("Full ICL prompt", d.prompt),
          d.raw && d.raw !== d.code ? more("Raw model reply", d.raw) : null
        );
      }
      case "validate": {
        const errs = d.errors || [];
        return h(
          "div",
          { class: "sum" },
          d.ok
            ? h("span", { class: "pill ok" }, errs.length ? `passed · ${plural(errs.length, "warning")}` : "passed")
            : h("span", { class: "pill bad" }, `rejected · ${plural(errs.filter((e) => e.severity === "error").length, "error")}`),
          errs.length
            ? h(
                "ul",
                { class: "errlist" },
                errs.map((e) => h("li", { class: e.severity === "error" ? "e" : "w" }, `${e.code}: ${e.message}`))
              )
            : null
        );
      }
      case "exec_instance": {
        const diff = d.diff || [];
        if (!diff.length) return h("div", { class: "sum muted" }, d.note || "no parameter changed");
        const shown = diff
          .slice(0, 8)
          .map((x) =>
            h(
              "div",
              { class: "mono", style: "font-size: var(--fs-xs)" },
              `${x.key}${x.index.length ? `[${x.index.join("][")}]` : ""}: ${fv(x.before)} → ${fv(x.after)}`
            )
          );
        return h(
          "div",
          { class: "sum" },
          `${plural(diff.length, "parameter")} changed`,
          shown,
          diff.length > 8 ? h("div", { class: "muted" }, `+ ${diff.length - 8} more`) : null
        );
      }
      case "scheduler": {
        const rule = String(d.rule || "atcs").toUpperCase();
        return h(
          "div",
          { class: "sum" },
          rule === "SA"
            ? "simulated annealing on the modified instance"
            : `${rule} dispatching on the modified instance${rule === "ATCS" ? " · k1 = 2, k2 = 1" : ""}`,
          d.note
            ? h(
                "div",
                { style: "color: var(--warn)" },
                d.note,
                d.unscheduled && d.unscheduled.length ? `: ${d.unscheduled.slice(0, 12).join(", ")}${d.unscheduled.length > 12 ? ", …" : ""}` : ""
              )
            : null
        );
      }
      case "exec_schedule":
        return h("div", { class: "sum muted" }, d.note || "sequence edits applied to data['schedule']");
      case "repair":
        return h(
          "div",
          { class: "sum" },
          d.converged ? h("span", { class: "pill ok" }, "converged") : h("span", { class: "pill bad" }, "did not converge"),
          d.converged ? `${plural(d.affected || 0, "job")} changed · depth ${d.depth}` : "",
          h(
            "div",
            { class: "muted" },
            `direct_job_ids = ${listRepr(d.direct_job_ids)}`,
            d.new_constraints && d.new_constraints.length ? ` · ${plural(d.new_constraints.length, "user-requested constraint")}` : ""
          )
        );
      case "feasibility":
        return h(
          "div",
          { class: "sum" },
          d.ok ? h("span", { class: "pill ok" }, "feasible") : h("span", { class: "pill warn" }, `${plural(d.total, "violation")}`),
          h("span", { class: "muted" }, "display check, not part of MARS")
        );
      case "explain":
        return h(
          "div",
          { class: "sum" },
          d.chars ? `about ${plural(Math.max(1, Math.round(d.chars / 5.7)), "word")}` : "",
          d.note ? h("div", { class: "muted" }, d.note) : null,
          more("Explainer prompt", d.prompt ? (d.system ? `${d.system}\n\n---\n\n` : "") + d.prompt : null)
        );
      case "audit": {
        const a = d.audit || {};
        const f = d.faithfulness;
        const b = (ok, label) => h("span", { class: `pill ${ok === null || ok === undefined ? "" : ok ? "ok" : "bad"}` }, label);
        return h(
          "div",
          { class: "sum" },
          b(a.structure_ok, "structure"),
          b(a.coverage_ok, "coverage"),
          b(a.soundness_ok, "soundness"),
          b(a.replay_ok, "replay"),
          f
            ? h(
                "div",
                { class: "muted" },
                `explanation: recall ${fpct(f.recall)} · precision ${fpct(f.precision)} · ${plural(f.n_hallucinated, "id")} outside the change set`
              )
            : null
        );
      }
    }
    return h("div", { class: "sum" }, d.note || "");
  }
  function stageTime(ms) {
    return ms === null || ms === undefined ? "" : ms < 1 ? "<1 ms" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
  }
  function renderTrace() {
    const root = $("#trace");
    if (S.running) {
      fill(
        root,
        h(
          "div",
          { class: "body" },
          h("div", { class: "muted", style: "font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: .06em" }, "Request sent"),
          h(
            "div",
            { class: "mono", style: "font-size: var(--fs-xs); margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere" },
            S.live.query
          ),
          h("p", { class: "muted", style: "font-size: var(--fs-s)" }, "Loading the recorded run…")
        )
      );
      return;
    }
    const stages = S.result ? S.result.stages || [] : [];
    if (!stages.length) {
      fill(
        root,
        h(
          "div",
          { class: "body muted", style: "font-size: var(--fs-s)" },
          "Each stage of MARS appears here when a request runs: validation, execution, the scheduler or the repair, the causal chain, and the audits."
        )
      );
      return;
    }
    const r = S.result;
    const who = r.mode === "code" ? "none: the modification code was given directly (MARS runs from Exec(C, ·) onward)" : "the MARS models";
    fill(
      root,
      h(
        "div",
        { class: "body", style: "padding-bottom: 0" },
        h("div", { class: "muted", style: "font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: .06em" }, "Request sent"),
        h(
          "div",
          {
            class: r.mode === "code" ? "mono" : null,
            style: `font-size: var(--fs-${r.mode === "code" ? "xs" : "s"}); margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere`,
          },
          r.query
        ),
        h("div", { class: "muted", style: "font-size: var(--fs-xs); margin-top: 6px" }, `Model roles: ${who}`)
      ),
      h(
        "ol",
        { class: "trace" },
        stages.map((st) =>
          h(
            "li",
            { class: `stage ${st.status}` },
            h("span", { class: "dot", "aria-hidden": "true" }),
            h("div", { class: "ttl" }, h("span", null, st.label), h("span", { class: "ms" }, stageTime(st.ms))),
            stageSummary(st)
          )
        )
      )
    );
  }

  function ganttModel() {
    const v = curV();
    const r = S.result && S.result.status === "ok" ? S.result : null;
    if (!r)
      return {
        mode: "single",
        before: null,
        after: v.timed,
        dataB: v.data,
        dataA: v.data,
        cs: null,
        direct: new Set(),
        chainNodes: new Map(),
        feas: null,
      };
    const chainNodes = new Map();
    (function walk(nodes) {
      for (const n of nodes || []) {
        chainNodes.set(n.job_id, n);
        walk(n.children);
      }
    })(r.causal_chain ? r.causal_chain.direct_changes : []);
    const bad = new Set();
    if (r.feasibility) for (const list of Object.values(r.feasibility.violations)) for (const x of list) if (x.job !== undefined) bad.add(x.job);
    return {
      mode: S.view,
      before: r.schedule_before,
      after: r.schedule_after,
      dataB: r.data_before,
      dataA: r.data_after,
      cs: r.change_set,
      direct: new Set(r.direct_job_ids || []),
      chainNodes,
      feas: bad,
    };
  }
  function buildGanttTools() {
    const tools = $("#gantt-tools");
    if (tools.dataset.built) return;
    tools.dataset.built = "1";
    fill(
      tools,
      h(
        "span",
        { class: "seg", role: "group", "aria-label": "Gantt view", id: "viewseg" },
        ...[
          ["before", "Before"],
          ["after", "After"],
          ["diff", "Diff"],
        ].map(([id, label]) => h("button", { type: "button", "data-v": id, onclick: () => ((S.view = id), renderGantt()) }, label))
      ),
      h(
        "label",
        null,
        h("input", { type: "checkbox", id: "showsetup", checked: S.showSetup, onchange: (e) => ((S.showSetup = e.target.checked), renderGantt()) }),
        "setups"
      ),
      h(
        "label",
        null,
        h("input", { type: "checkbox", id: "showtardy", checked: S.showTardy, onchange: (e) => ((S.showTardy = e.target.checked), renderGantt()) }),
        "lateness"
      ),
      h(
        "label",
        null,
        "zoom",
        h("input", {
          type: "range",
          id: "zoom",
          min: "1",
          max: "4",
          step: "0.25",
          value: String(S.zoom),
          "aria-label": "Zoom the time axis",
          oninput: (e) => ((S.zoom = Number(e.target.value)), renderGantt()),
        })
      ),
      h(
        "label",
        null,
        "job",
        h("input", {
          type: "search",
          id: "findjob",
          inputmode: "numeric",
          placeholder: "#",
          "aria-label": "Find a job by id",
          oninput: (e) => {
            S.find = e.target.value.trim().replace(/^#|^j/i, "");
            const j = /^\d+$/.test(S.find) ? parseInt(S.find, 10) : null;
            S.selected = j;
            renderGantt();
            renderChain();
            renderExplanation();
          },
        })
      )
    );
  }
  function renderGantt() {
    const body = $("#gantt");
    const gm = ganttModel();
    const hasResult = gm.mode !== "single";
    buildGanttTools();
    for (const b of document.querySelectorAll("#viewseg button")) {
      b.disabled = !hasResult;
      b.setAttribute("aria-pressed", String(hasResult && S.view === b.dataset.v));
    }
    const fj = $("#findjob");
    if (fj && document.activeElement !== fj && fj.value !== S.find) fj.value = S.find;
    const mode = gm.mode;
    const showBefore = mode === "diff";
    const primary = mode === "before" ? gm.before : gm.after;
    const dataP = mode === "before" ? gm.dataB : gm.dataA;
    const machines = new Set();
    for (const sch of [gm.before, gm.after]) if (sch) for (const m of sch.keys()) machines.add(m);
    const mlist = [...machines].sort((a, b) => a - b);
    let maxT = 1;
    for (const sch of [gm.before, gm.after])
      if (sch)
        for (const [, jobs] of sch) for (const [, st, e] of jobs) maxT = Math.max(maxT, Number.isFinite(e) ? e : Number.isFinite(st) ? st + 1 : 0);
    const LBL = 58,
      AX = 24;
    const avail = Math.max(320, (body.clientWidth || 900) - 2);
    const plotW = Math.max(240, (avail - LBL - 14) * S.zoom);
    const px = plotW / (maxT * 1.02);
    const laneB = showBefore ? 7 : 0;
    const laneA = 20;
    const rowH = showBefore ? 42 : 32;
    const W = LBL + plotW + 14;
    const H = AX + mlist.length * rowH + 8;
    const X = (t) => LBL + (Number.isFinite(t) ? Math.min(t, maxT * 1.02) : maxT * 1.02) * px;
    const svg = s("svg", {
      width: W,
      height: H,
      viewBox: `0 0 ${W} ${H}`,
      class: "gantt",
      role: "img",
      "aria-label": `Gantt chart of ${mlist.length} machines`,
    });
    svg.append(
      s(
        "defs",
        null,
        s(
          "pattern",
          { id: "hatch-setup", width: "4", height: "4", patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
          s("line", { x1: "0", y1: "0", x2: "0", y2: "4", class: "hatchline" })
        ),
        s(
          "pattern",
          { id: "hatch-down", width: "6", height: "6", patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
          s("line", { x1: "0", y1: "0", x2: "0", y2: "6", class: "hatchdown" })
        ),
        s(
          "marker",
          { id: "arrow-cons", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" },
          s("path", { d: "M2 1L8 5L2 9", fill: "none", style: "stroke: var(--cons)", "stroke-width": "1.6" })
        ),
        s(
          "marker",
          { id: "arrow-ink", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" },
          s("path", { d: "M2 1L8 5L2 9", fill: "none", style: "stroke: var(--ink-2)", "stroke-width": "1.6" })
        )
      )
    );
    const step = niceStep(maxT, Math.max(4, Math.round(plotW / 90)));
    const axis = s("g", { class: "axis" });
    for (let t = 0, k = 0; t <= maxT * 1.02 && k < 400; t += step, k++) {
      axis.append(
        s("line", { x1: X(t), x2: X(t), y1: AX - 4, y2: H - 4 }),
        s("text", { x: X(t), y: AX - 9, "text-anchor": "middle" }, String(Math.round(t * 100) / 100))
      );
    }
    svg.append(axis);
    const rowY = new Map();
    mlist.forEach((m, i) => rowY.set(m, AX + i * rowH));
    const affected = new Set(gm.cs ? gm.cs.affected_jobs : []);
    const sel = S.selected;
    const posOf = (sched) => {
      const out = new Map();
      if (sched) for (const [m, jobs] of sched) for (const [j, st, en] of jobs) out.set(j, { m, st, en });
      return out;
    };
    const posA = posOf(primary),
      posB = posOf(gm.before);
    const [, nJp] = dims(dataP);
    mlist.forEach((m, i) => {
      const y = rowY.get(m);
      svg.append(s("rect", { x: 0, y, width: W, height: rowH, class: `rowbg${i % 2 ? " alt" : ""}` }));
      let down = true;
      for (let j = 0; j < nJp; j++)
        if (dataP.machine_eligibility.at(m, j) === 1) {
          down = false;
          break;
        }
      if (down) svg.append(s("rect", { x: LBL, y: y + 2, width: plotW, height: rowH - 4, class: "down" }));
      svg.append(
        s("text", { x: 8, y: y + (showBefore ? 27 : 20), class: "mlabel" }, `M${m}`),
        down ? s("text", { x: 8, y: y + (showBefore ? 38 : 30), class: "mlabel", style: "fill: var(--bad); font-size: 9px" }, "down") : null
      );
    });
    if (showBefore && gm.before) {
      for (const [m, jobs] of gm.before) {
        const y = rowY.get(m) + 3;
        for (const [j, st, en] of jobs) {
          const cls = gm.direct.has(j) ? "dir" : affected.has(j) ? "chg" : "";
          svg.append(s("g", { class: `ghost ${cls}` }, s("rect", { x: X(st), y, width: Math.max(1, X(en) - X(st) - 1), height: laneB, rx: 1.5 })));
        }
      }
    }
    const aOff = showBefore ? 3 + laneB + 3 : 6;
    const term = S.find || "";
    for (const [m, jobs] of primary) {
      const y = rowY.get(m) + aOff;
      jobs.forEach(([j, st, en], pos) => {
        if (S.showSetup && pos > 0) {
          const prev = jobs[pos - 1][0];
          const su = dataP.setup_time.at(m, prev, j);
          if (su > 0) {
            const x0 = Math.max(X(jobs[pos - 1][2]), X(st - su));
            const wpx = X(st) - x0;
            if (wpx > 1) svg.append(s("rect", { x: x0, y: y + 3, width: wpx, height: laneA - 6, class: "setup" }));
          }
        }
        const isDir = mode !== "single" && gm.direct.has(j);
        const isChg = mode !== "single" && mode !== "before" && affected.has(j);
        const cls = [
          "job",
          isDir ? "dir" : isChg ? "chg" : "",
          sel === j ? "sel" : "",
          gm.feas && gm.feas.has(j) && mode !== "before" ? "bad" : "",
          term && String(j) !== term && sel !== null && sel !== j ? "dim" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const wpx = Math.max(1.5, X(en) - X(st) - 1);
        const g = s("g", { class: cls, "data-job": j }, s("rect", { class: "b", x: X(st), y, width: wpx, height: laneA, rx: 3 }));
        if (wpx >= 18) g.append(s("text", { x: X(st) + wpx / 2, y: y + 14, "text-anchor": "middle" }, wpx >= 30 ? `J${j}` : String(j)));
        svg.append(g);
        if (S.showTardy) {
          const due = dataP.due.at(j);
          if (en > due + 1e-9) {
            const x0 = X(Math.max(st, due));
            svg.append(s("rect", { x: x0, y: y + laneA - 2.5, width: Math.max(1, X(en) - x0 - 1), height: 2.5, class: "late" }));
          }
        }
      });
    }
    if (showBefore && gm.before) {
      const moved = [...posA].filter(([j, a]) => posB.has(j) && posB.get(j).m !== a.m).map(([j]) => j);
      const few = moved.length <= 12;
      for (const j of moved) {
        if (!(few || gm.direct.has(j) || j === sel)) continue;
        const a = posA.get(j),
          b = posB.get(j);
        const x1 = X((b.st + b.en) / 2),
          y1 = rowY.get(b.m) + 3 + laneB / 2;
        const x2 = X(a.st) + 2,
          y2 = rowY.get(a.m) + aOff + (y1 < rowY.get(a.m) ? 0 : laneA);
        const cy = (y1 + y2) / 2;
        svg.append(
          s("path", {
            d: `M${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`,
            class: `move${gm.direct.has(j) ? " dir" : ""}`,
            "marker-end": "url(#arrow-cons)",
          })
        );
      }
    }
    if (sel !== null && posA.has(sel)) {
      const a = posA.get(sel);
      const y0 = rowY.get(a.m) + aOff - 2,
        y1 = y0 + laneA + 4;
      const due = dataP.due.at(sel);
      const rd = dataP.ready.at(sel);
      svg.append(
        s("line", { x1: X(due), x2: X(due), y1: y0, y2: y1, class: "due" }),
        s("text", { x: X(due) + 3, y: y0 - 1, style: "fill: var(--bad); font-size: 9px" }, `due ${f1(due).replace(/\.0$/, "")}`)
      );
      if (rd > 0) svg.append(s("line", { x1: X(rd), x2: X(rd), y1: y0, y2: y1, class: "ready" }));
      const link = (from, to) => {
        const p = posA.get(from),
          q = posA.get(to);
        if (!p || !q) return;
        const x1 = X(p.en),
          yA = rowY.get(p.m) + aOff + laneA / 2,
          x2 = X(q.st),
          yB = rowY.get(q.m) + aOff + laneA / 2;
        svg.append(
          s("path", { d: `M${x1} ${yA} C ${x1 + 18} ${yA}, ${x2 - 18} ${yB}, ${x2} ${yB}`, class: "prec", "marker-end": "url(#arrow-ink)" })
        );
      };
      for (let i = 0; i < nJp; i++) {
        if (dataP.precedence.at(i, sel) === 1) link(i, sel);
        if (dataP.precedence.at(sel, i) === 1) link(sel, i);
      }
    }
    const tip = h("div", { class: "tip", hidden: true });
    const wrap = h("div", { class: "gwrap" }, h("div", { class: "gscroll" }, svg), tip);
    const describe = (j) => {
      const a = posA.get(j),
        b = posB.get(j);
      const lines = [h("div", null, h("b", null, `Job ${j}`), a ? ` · M${a.m}` : "")];
      if (a) lines.push(h("div", { class: "mono" }, `${f1(a.st)} – ${f1(a.en)}  (p ${f1(a.en - a.st).replace(/\.0$/, "")})`));
      const due = dataP.due.at(j);
      lines.push(
        h(
          "div",
          { class: "mono" },
          `ready ${f1(dataP.ready.at(j))} · due ${f1(due).replace(/\.0$/, "")}${a && a.en > due ? ` · late ${f1(a.en - due)}` : ""}`
        )
      );
      if (b && a && mode !== "single" && (b.m !== a.m || Math.abs(b.st - a.st) > 1e-6))
        lines.push(h("div", { class: "mono" }, `was M${b.m} ${f1(b.st)} – ${f1(b.en)} (Δ ${fd(a.st - b.st)})`));
      const node = gm.chainNodes.get(j);
      if (node && mode !== "single") lines.push(h("div", null, node.cause));
      return lines;
    };
    svg.addEventListener("mousemove", (e) => {
      const g = e.target.closest && e.target.closest("g.job");
      if (!g) {
        tip.hidden = true;
        return;
      }
      const j = Number(g.dataset.job);
      fill(tip, ...describe(j));
      tip.hidden = false;
      const rect = wrap.getBoundingClientRect();
      let x = e.clientX - rect.left + 14,
        y = e.clientY - rect.top + 14;
      if (x + 260 > rect.width) x = Math.max(0, e.clientX - rect.left - 270);
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
    });
    svg.addEventListener("mouseleave", () => (tip.hidden = true));
    svg.addEventListener("click", (e) => {
      const g = e.target.closest && e.target.closest("g.job");
      selectJob(g ? Number(g.dataset.job) : null);
    });
    const kids = [wrap];
    if (sel !== null && (posA.has(sel) || posB.has(sel))) {
      const node = gm.chainNodes.get(sel);
      const a = posA.get(sel);
      kids.push(
        h(
          "div",
          { class: "selcard" },
          h("b", null, `Job ${sel}`),
          a ? h("span", { class: "mono num" }, `M${a.m} · ${f1(a.st)} – ${f1(a.en)}`) : h("span", { class: "muted" }, "not in this schedule"),
          node && mode !== "single"
            ? h("span", null, node.cause)
            : mode !== "single"
              ? h("span", { class: "muted" }, "unchanged by this request")
              : null,
          h("button", { class: "btn small", type: "button", onclick: () => selectJob(null) }, "Clear")
        )
      );
    }
    fill(body, ...kids);
    fill(
      $("#legend"),
      ...(mode === "single"
        ? [
            h("span", null, h("i", { class: "sw unch" }), "job (current schedule)"),
            h("span", null, h("i", { class: "sw setup" }), "sequence-dependent setup"),
            h("span", { class: "muted" }, "Click a job for its due date and precedence links."),
          ]
        : [
            h("span", null, h("i", { class: "sw unch" }), "unchanged"),
            h("span", null, h("i", { class: "sw chg" }), "changed by the cascade"),
            h("span", null, h("i", { class: "sw dir" }), "direct_job_ids (user-requested)"),
            mode === "diff" ? h("span", null, h("i", { class: "sw ghost" }), "position before the request") : null,
            h("span", null, h("i", { class: "sw setup" }), "setup"),
            h(
              "span",
              { class: "muted" },
              mode === "diff"
                ? "Thin lane: before. Thick lane: after."
                : mode === "before"
                  ? "Schedule before the request."
                  : "Schedule after the request."
            ),
          ])
    );
  }
  function selectJob(j) {
    S.selected = S.selected === j ? null : j;
    if (S.selected === null) S.find = "";
    renderGantt();
    renderChain();
    renderExplanation();
  }

  function renderExplanation() {
    const root = $("#expl");
    const r = S.result;
    const text = !S.running && r && r.explanation;
    if (!text) {
      let msg;
      if (S.running) msg = "The explanation appears here when the pipeline reaches the explainer.";
      else if (r && r.status === "ok" && r.explain_error) msg = `No explanation: ${r.explain_error}`;
      else if (r && r.status === "ok")
        msg =
          "The written explanation comes from the MARS explainer (LLaMA-3.1-8B-Instruct), which was not run for this recording. The causal chain on the right, which grounds that explanation, shows why every job moved.";
      else if (r && r.status !== "ok") msg = "No explanation: the request did not produce a new schedule.";
      else
        msg =
          "The explainer's account of the change appears here, grounded in the causal chain. Job ids it names are checked against the jobs that actually changed.";
      fill(root, h("p", { class: "muted", style: "margin: 0; font-size: var(--fs-s)" }, msg));
      return;
    }
    const affected = new Set(r.change_set ? r.change_set.affected_jobs : []);
    const direct = new Set(r.direct_job_ids || []);
    const spans = jobMentionSpans(text);
    const frag = h("div", { class: "expl" });
    let last = 0;
    const pushText = (t) => {
      const parts = t.split(/(^|\n)(SUMMARY:|DIRECT CHANGES:|CASCADING EFFECTS:|IMPACT:|\*\*[A-Z ]+:?\*\*|#+ [^\n]+)/);
      for (const p of parts) {
        if (!p) continue;
        if (/^(SUMMARY:|DIRECT CHANGES:|CASCADING EFFECTS:|IMPACT:)$/.test(p)) frag.append(h("span", { class: "sec" }, p));
        else if (/^\*\*[A-Z ]+:?\*\*$/.test(p)) frag.append(h("span", { class: "sec" }, p.replace(/\*/g, "")));
        else if (/^#+ /.test(p)) frag.append(h("span", { class: "sec" }, p.replace(/^#+ /, "")));
        else frag.append(document.createTextNode(p.replace(/\*\*/g, "")));
      }
    };
    for (const sp of spans) {
      pushText(text.slice(last, sp.start));
      const known = affected.has(sp.job);
      const isDirect = direct.has(sp.job);
      const done = r.status === "ok";
      const cls = `mention${isDirect ? " direct" : done && !known ? " halluc" : ""}`;
      const title = !done
        ? `Job ${sp.job}`
        : known
          ? `Job ${sp.job} changed${isDirect ? " (named in the request)" : ""}`
          : isDirect
            ? `Job ${sp.job} was named in the request but its start and machine did not change, so score_faithfulness counts it outside the change set`
            : `Job ${sp.job} did not change: it is outside the change set`;
      frag.append(h("button", { class: cls, type: "button", title, onclick: () => selectJob(sp.job) }, text.slice(sp.start, sp.end)));
      last = sp.end;
    }
    pushText(text.slice(last));
    const kids = [frag];
    if (r.faithfulness) {
      const f = r.faithfulness;
      kids.push(
        h(
          "div",
          { class: "ground" },
          h("span", { class: "k" }, "Grounding (score_faithfulness)"),
          h("span", { class: `pill ${f.recall === 1 ? "ok" : f.recall >= 0.5 ? "warn" : "bad"}` }, `recall ${fpct(f.recall)}`),
          h("span", { class: "pill" }, `${f.n_mentioned - f.n_hallucinated} of ${f.n_affected} changed jobs named`),
          h("span", { class: `pill ${f.n_hallucinated ? "bad" : "ok"}` }, `${plural(f.n_hallucinated, "id")} outside the change set`),
          f.missed && f.missed.length
            ? h("span", { class: "muted" }, `not named: ${f.missed.slice(0, 10).join(", ")}${f.missed.length > 10 ? "…" : ""}`)
            : null
        )
      );
      const st = (r.stages || []).find((x) => x.id === "explain");
      const ed = (st && st.detail) || {};
      if (ed.examples_label)
        kids.push(
          h(
            "div",
            { style: "margin-top: 8px" },
            h(
              "span",
              { class: `pill ${ed.examples === "teacher" ? "ok" : "warn"}` },
              ed.examples === "provisional" ? "Examples: provisional" : ed.examples === "teacher" ? "Examples: teacher" : "Examples: none (zero-shot)"
            ),
            " ",
            h(
              "span",
              { class: "muted", style: "font-size: var(--fs-xs)" },
              ed.examples_label + (ed.example_types && ed.example_types.length ? ` · shown: ${ed.example_types.join(", ")}` : "")
            )
          )
        );
      kids.push(
        h(
          "div",
          { class: "muted", style: "font-size: var(--fs-xs); margin-top: 8px" },
          "Written by the MARS explainer.",
          ed.prompt
            ? h(
                "details",
                { class: "more" },
                h("summary", null, "Show the explainer prompt"),
                h("pre", null, (ed.system ? ed.system + "\n\n---\n\n" : "") + ed.prompt)
              )
            : null,
          ed.full_prompt
            ? h("details", { class: "more" }, h("summary", null, "Show the full model input (with the example)"), h("pre", null, ed.full_prompt))
            : null
        )
      );
    }
    fill(root, ...kids);
  }

  function whyText(n) {
    const tag = n.binding_is_new ? h("span", { class: "pill intent" }, "user-requested constraint") : null;
    switch (n.change_type) {
      case "direct_cross_machine_move":
      case "indirect_cross_machine_move":
        return [
          h(
            "span",
            { class: "why" },
            `moved M${n.prev_machine_id} → M${n.machine_id}${n.change_type.startsWith("direct") ? " (requested)" : " (re-dispatch)"}`
          ),
          tag,
        ];
      case "direct_position_change":
      case "indirect_position_shift":
        return [h("span", { class: "why" }, `position ${n.prev_position} → ${n.curr_position} on M${n.machine_id}`), tag];
      case "shifted_by_precedence":
        return [h("span", { class: "why" }, `waits for predecessor J${n.cause_job_id}`), tag];
      case "shifted_by_machine_sequence":
        return [h("span", { class: "why" }, `follows J${n.cause_job_id} on M${n.machine_id}`), tag];
      case "constrained_by_ready_time":
        return [h("span", { class: "why" }, `held by its ready time`), tag];
      default:
        return [h("span", { class: "why" }, `shifted on M${n.machine_id}`), tag];
    }
  }
  function renderChain() {
    const root = $("#chain");
    const r = S.result;
    if (!r || r.status !== "ok" || !r.causal_chain) {
      fill(
        root,
        h(
          "p",
          { class: "muted", style: "margin: 0; font-size: var(--fs-s)" },
          "BuildCausalChain links every changed job to the constraint that now binds its start: the previous job on its machine, a predecessor, its ready time, or a re-dispatch by the scheduler."
        )
      );
      return;
    }
    const chain = r.causal_chain;
    const direct = new Set(r.direct_job_ids || []);
    let count = 0;
    const LIMIT = S.chainShowAll ? Infinity : 120;
    const build = (nodes) =>
      h(
        "ul",
        null,
        nodes.map((n) => {
          if (count >= LIMIT) return null;
          count++;
          const d = n.prev_start === null || n.prev_start === undefined ? null : n.curr_start - n.prev_start;
          return h(
            "li",
            null,
            h(
              "div",
              {
                class: `node${S.selected === n.job_id ? " sel" : ""}`,
                role: "button",
                tabindex: "0",
                onclick: () => selectJob(n.job_id),
                onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), selectJob(n.job_id)),
              },
              h("span", { class: `jid${direct.has(n.job_id) ? " dir" : ""}` }, `J${n.job_id}`),
              d !== null && Math.abs(d) > 1e-9 ? h("span", { class: `dt ${d > 0 ? "later" : "earlier"}` }, fd(d)) : null,
              ...whyText(n)
            ),
            n.children && n.children.length ? build(n.children) : null
          );
        })
      );
    const tree = build(chain.direct_changes);
    tree.className = "chain";
    tree.style.borderLeft = "0";
    tree.style.paddingLeft = "0";
    tree.style.marginLeft = "0";
    const total = chain.total_affected_jobs;
    fill(
      root,
      h(
        "div",
        { class: "root", style: "font-size: var(--fs-s); margin-bottom: 6px" },
        h("span", { class: `pill ${chain.modification_method === "rerun" ? "intent" : ""}` }, chain.modification_method),
        ` ${plural(total, "job")} in the chain · depth ${chain.max_depth} · ${plural(chain.direct_changes.length, "root")}`
      ),
      total ? tree : h("p", { class: "muted", style: "margin: 0; font-size: var(--fs-s)" }, "No job changed machine, position or timing."),
      total > LIMIT
        ? h(
            "button",
            { class: "btn small", type: "button", style: "margin-top: 8px", onclick: () => ((S.chainShowAll = true), renderChain()) },
            `Show all ${total}`
          )
        : null,
      r.causal_chain_compressed && r.causal_chain_compressed.truncated
        ? h(
            "p",
            { class: "muted", style: "font-size: var(--fs-xs); margin: 8px 0 0" },
            `The explainer sees the first ${r.causal_chain_compressed.shown_jobs} nodes (compress_causal_chain, 40 jobs / depth 10).`
          )
        : null
    );
  }

  function renderMetrics() {
    const root = $("#metrics");
    const r = S.result;
    const v = curV();
    const mb = r && r.metrics_before ? r.metrics_before : v.metrics;
    const ma = r && r.status === "ok" ? r.metrics_after : null;
    const rows = [
      ["Makespan", "makespan"],
      ["Total tardiness", "total_tardiness"],
      ["Weighted tardiness", "total_weighted_tardiness"],
      ["Tardy jobs", "num_tardy_jobs", true],
      ["Max tardiness", "max_tardiness"],
      ["Total idle time", "total_idle_time"],
    ];
    const fmtv = (x, int) => (int ? String(x) : f1(x));
    const body = rows.map(([label, k, int]) => {
      const b = mb[k],
        a = ma ? ma[k] : null;
      const d = ma && !Number.isNaN(a) && !Number.isNaN(b) ? a - b : null;
      return h(
        "tr",
        null,
        h("td", null, label),
        h("td", null, fmtv(b, int)),
        h("td", null, ma ? fmtv(a, int) : "–"),
        h(
          "td",
          { class: d === null || Math.abs(d) < 1e-9 ? "" : d > 0 ? "up" : "down" },
          d === null ? "–" : int ? (d > 0 ? `+${d}` : String(d)) : fd(d)
        )
      );
    });
    const kids = [
      h(
        "div",
        { class: "tblwrap" },
        h(
          "table",
          { class: "mtable" },
          h("thead", null, h("tr", null, h("th", null, "Metric"), h("th", null, "Before"), h("th", null, "After"), h("th", null, "Δ"))),
          h("tbody", null, body)
        )
      ),
    ];
    if (ma) {
      kids.push(
        h(
          "div",
          { class: "tblwrap", style: "margin-top: 10px" },
          h(
            "table",
            { class: "mtable" },
            h("thead", null, h("tr", null, h("th", null, "Stability"), h("th", null, ""))),
            h(
              "tbody",
              null,
              h("tr", null, h("td", null, "Affected jobs"), h("td", null, String(ma.affected_jobs_count))),
              h("tr", null, h("td", null, "Total displacement Σ|Δstart|"), h("td", null, f1(ma.total_displacement))),
              h("tr", null, h("td", null, "Mean displacement per job"), h("td", null, ma.schedule_stability.toFixed(3))),
              h(
                "tr",
                null,
                h("td", null, "Machines touched"),
                h("td", null, ma.affected_machines.length ? ma.affected_machines.map((m) => `M${m}`).join(" ") : "none")
              )
            )
          )
        )
      );
      if (Number.isNaN(ma.total_weighted_tardiness))
        kids.push(
          h(
            "p",
            { class: "muted", style: "font-size: var(--fs-xs); margin: 8px 0 0" },
            "Weighted tardiness is NaN: the request set a priority to float('inf'), and compute_schedule_metrics multiplies a tardiness of 0 by that weight."
          )
        );
      const a = r.audit || {};
      const pill = (ok, label) => h("span", { class: `pill ${ok === null || ok === undefined ? "" : ok ? "ok" : "bad"}` }, label);
      kids.push(
        h(
          "div",
          { class: "checks" },
          h("span", { class: "muted", style: "font-size: var(--fs-xs)" }, "Causal-chain audit"),
          pill(a.structure_ok, "structure"),
          pill(a.coverage_ok, "coverage"),
          pill(a.soundness_ok, "soundness"),
          pill(a.replay_ok, "replay")
        )
      );
      const fz = r.feasibility;
      if (fz) {
        kids.push(
          h(
            "div",
            { class: "checks" },
            h("span", { class: "muted", style: "font-size: var(--fs-xs)" }, "Feasibility (display check)"),
            fz.ok ? pill(true, "eligibility, ready, precedence, setup gaps, coverage") : pill(false, plural(fz.total, "violation"))
          )
        );
        if (!fz.ok) {
          const items = [];
          for (const [k, list] of Object.entries(fz.violations)) for (const x of list) items.push(h("li", null, `${k}: ${x.msg}`));
          kids.push(
            h("ul", { class: "vlist" }, items.slice(0, 40)),
            items.length > 40 ? h("div", { class: "muted", style: "font-size: var(--fs-xs)" }, `+ ${items.length - 40} more`) : null
          );
          if (r.levels.includes("machine") && !r.requires_scheduler)
            kids.push(
              h(
                "p",
                { class: "muted", style: "font-size: var(--fs-xs); margin: 6px 0 0" },
                "On the repair pathway the sequences are kept, so jobs stay on a machine the request made ineligible. Choose Reschedule, or turn on the forced-regeneration variant in Models."
              )
            );
        }
      }
    }
    fill(root, ...kids);
  }

  function renderHistory() {
    const root = $("#history");
    const kids = S.versions.map((v, i) =>
      h(
        "button",
        {
          class: "ver",
          type: "button",
          "aria-current": String(i === S.cur),
          title: v.query || v.label,
          onclick: () => {
            if (S.running) return;
            S.cur = i;
            S.result = null;
            S.notice = null;
            S.selected = null;
            renderAll();
          },
        },
        h("span", { class: "v" }, `v${i}`),
        i === 0 ? v.label : v.query
      )
    );
    if (S.result && S.result.status === "ok")
      kids.push(h("span", { class: "ver proposed" }, h("span", { class: "v" }, `v${S.cur + 1}?`), "proposed — accept or discard"));
    fill(root, ...kids);
  }

  function renderFooter() {
    const { python, numpy } = S.engine;
    fill(
      $("#foot"),
      h("span", null, `Recorded runs of the Python MARS code (Python ${python}, NumPy ${numpy}).`),
      h("span", null, `No language model · scheduler ${instanceSummary(curV()).scheduler}`)
    );
  }

  function renderAll() {
    if (!curV()) return;
    renderHeader();
    renderComposer();
    renderBanner();
    renderTrace();
    renderGantt();
    renderExplanation();
    renderChain();
    renderMetrics();
    renderHistory();
    renderFooter();
  }

  function openDialog(kind) {
    S.dialog = { kind };
    renderDialog();
  }
  function closeDialog() {
    S.dialog = null;
    fill($("#dlg"));
  }
  function renderDialog() {
    const host = $("#dlg");
    if (!S.dialog) return fill(host);
    const { kind } = S.dialog;
    const content = kind === "instance" ? instanceDialog() : aboutDialog();
    const ov = h(
      "div",
      { class: "overlay", onclick: (e) => e.target === ov && closeDialog(), onkeydown: (e) => e.key === "Escape" && closeDialog() },
      content
    );
    fill(host, ov);
    const first = ov.querySelector("[data-autofocus]") || ov.querySelector("button, input, select, textarea");
    if (first) first.focus();
  }
  function dialogShell(title, tabs, body, footer) {
    return h(
      "div",
      { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": title },
      h("header", null, h("h2", null, title), h("button", { class: "btn", type: "button", onclick: closeDialog, "aria-label": "Close" }, "Close")),
      tabs,
      h("div", { class: "dbody" }, body),
      footer
    );
  }
  function showErr(el, text) {
    el.textContent = text;
    el.hidden = false;
    el.scrollIntoView({ block: "nearest" });
  }
  function instanceDialog() {
    const err = h("div", { class: "err", role: "alert", hidden: true });
    const choose = async (p) => {
      err.hidden = true;
      try {
        await loadPreset(p);
      } catch (e) {
        showErr(err, errText(e));
        return;
      }
      $("#q").value = "";
      closeDialog();
      renderAll();
    };
    const body = [
      h(
        "div",
        { class: "presets" },
        PRESETS.map((p) =>
          h(
            "button",
            { class: "preset", type: "button", onclick: () => choose(p) },
            h("b", null, p.label),
            h("span", null, `${p.desc} · seed ${p.seed}`)
          )
        )
      ),
      h(
        "p",
        { class: "muted", style: "margin: 0; font-size: var(--fs-s); max-width: 72ch" },
        "Random instances: processing times 2–9, due dates 5–29, setup times 0–4, ready times and priorities 0, every machine eligible, plus an acyclic precedence graph with the stated number of edges. The ATCS scheduler builds v0 and is also used when a request regenerates the schedule."
      ),
      err,
    ];
    return dialogShell("Instance", null, body, h("footer", null, h("span", { class: "note" }, "Choosing an instance starts a new v0.")));
  }

  function aboutDialog() {
    const body = h(
      "div",
      { class: "about" },
      h(
        "p",
        null,
        "MARS answers what-if questions about a production schedule. A language model turns the request into Python code that edits the instance or the machine sequences; the scheduler regenerates the schedule, or a semi-active repair keeps the sequences and re-times them; BuildCausalChain traces every job that moved back to the constraint that moved it; and an explainer describes the cascade, grounded in that chain."
      ),
      h("h3", null, "What runs where"),
      h(
        "ul",
        null,
        h(
          "li",
          null,
          "Every result here was computed beforehand by the Python MARS code: the schedules, request validation, execution of the modification code, the semi-active repair, BuildCausalChain, the metrics and the audits. This page replays those recorded runs, so requests are limited to the listed examples."
        ),
        h(
          "li",
          null,
          "The language models (the two classifiers, the code generator and the explainer) were not run. Each example starts from its modification code, and MARS runs from executing that code onward."
        )
      ),
      h("p", null, "The feasibility check and the request examples are display helpers, not part of MARS.")
    );
    return dialogShell("About", null, body, h("footer", null, h("button", { class: "btn primary", type: "button", onclick: closeDialog }, "Close")));
  }

  function bootMessage(kind, title, body) {
    fill($("#banner"), h("div", { class: `banner ${kind}` }, h("span", null, h("b", null, title, " "), body)));
  }
  async function loadPreset(p) {
    const desc = await window.marsReplay.instance(p.id);
    S.preset = p.id;
    newBaseline(desc, `${p.label} · seed ${p.seed}`);
  }
  async function boot() {
    bootMessage("info", "Loading", "the first instance…");
    try {
      S.engine = await window.marsReplay.engine();
      await loadPreset(PRESETS[0]);
    } catch (e) {
      bootMessage("bad", "Could not load the demo.", `Reload the page to try again. (${errText(e)})`);
      return;
    }
    renderAll();
    window.addEventListener("resize", () => {
      clearTimeout(boot._rt);
      boot._rt = setTimeout(renderGantt, 120);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && S.dialog) closeDialog();
    });
    const ex = curV().examples.find((e) => e.type === "processing-time-change") || curV().examples[0];
    if (ex) {
      $("#q").value = ex.code;
      setPathway(ex.pathway);
      runQuery(ex.code, { example: true });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
