// Serves the recorded MARS runs in recordings/ (made by bin/record_mars_demo.py).
(function () {
  "use strict";

  const reviver = (k, v) => (v === "Infinity" ? Infinity : v === "-Infinity" ? -Infinity : v === "NaN" ? NaN : v);
  const files = new Map();

  function load(name) {
    if (!files.has(name)) {
      const file = fetch(`recordings/${name}.json`).then(async (res) => {
        if (!res.ok) throw new Error(`could not download recordings/${name}.json (${res.status})`);
        return JSON.parse(await res.text(), reviver);
      });
      file.catch(() => files.delete(name));
      files.set(name, file);
    }
    return files.get(name);
  }

  // Undo delta() of the recorder: the initial instance plus the recorded edits.
  function restore(base, { edits, schedule }) {
    const data = { ...base, schedule };
    for (const [key, changed] of Object.entries(edits)) {
      data[key] = structuredClone(base[key]);
      const shape = [];
      for (let x = data[key]; Array.isArray(x); x = x[0]) shape.push(x.length);
      for (const [flat, value] of changed) {
        let rest = flat;
        const index = shape.map((_, k) => {
          const stride = shape.slice(k + 1).reduce((a, b) => a * b, 1);
          const i = Math.floor(rest / stride);
          rest %= stride;
          return i;
        });
        const last = index.pop();
        index.reduce((row, i) => row[i], data[key])[last] = value;
      }
    }
    return data;
  }

  window.marsReplay = {
    engine: () => load("engine"),
    instance: async (preset) => (await load(preset)).instance,
    async run(preset, pathway, code) {
      const { instance, runs } = await load(preset);
      const run = runs[`${pathway}\n${code}`];
      if (!run) throw new Error("this run is not among the recorded ones");
      const out = structuredClone(run); // the page edits what it gets
      if (run.data_after) out.data_after = restore(instance.data, run.data_after);
      if (run.accepted) out.accepted = { ...run.accepted, data: restore(instance.data, run.accepted.data), examples: [] };
      return out;
    },
  };
})();
