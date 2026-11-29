// One Arena seat: a single component instance, alone in its own Worker.
//
// The host compiles the entrant once and posts the generated bindings source
// plus the compiled core modules here; this worker instantiates them with
// `display.present` as the only import. A missed deadline is handled by the
// host terminating this worker, which is exactly what the Arena does.

let game = null;
let presented = 0;
let lastFrame = null;

async function load({ jsSource, cores }) {
  const url = URL.createObjectURL(new Blob([jsSource], { type: 'text/javascript' }));
  const module = await import(url);
  URL.revokeObjectURL(url);
  const byPath = new Map(cores);
  const getCoreModule = (path) => {
    const m = byPath.get(path) ?? [...byPath].find(([k]) => k.endsWith(path) || path.endsWith(k))?.[1];
    if (!m) throw new Error(`unknown core module ${path}`);
    return m;
  };
  const display = {
    present(width, height, rgba) {
      presented++;
      lastFrame = { width, height, rgba: Uint8Array.from(rgba) };
    },
  };
  const root = await module.instantiate(getCoreModule, {
    'jungle:arena/display': display,
    'jungle:arena/display@1.0.0': display,
  });
  game = root.game ?? root['jungle:arena/game@1.0.0'];
  if (!game) throw new Error('component does not export jungle:arena/game');
}

// Every error reports whose fault it is. Anything thrown while the entrant is
// being instantiated or called is the entrant's (a trap, or invalid data lifted
// from it); a bad request is the host's.
self.onmessage = async ({ data }) => {
  const { id, op } = data;
  let kind = 'entrant';
  try {
    let reply = {};
    if (op === 'load') {
      await load(data);
    } else if (op === 'info') {
      reply.value = game.info();
    } else if (op === 'init') {
      game.init(data.settings);
    } else if (op === 'choose') {
      reply.value = game.chooseMove(data.snapshot, data.legal, data.budget);
    } else if (op === 'render') {
      const before = presented;
      lastFrame = null;
      game.render(data.snapshot, data.flipped, data.progress);
      reply = { presented: presented - before, frame: lastFrame };
      if (lastFrame) {
        self.postMessage({ id, ok: true, ...reply }, [lastFrame.rgba.buffer]);
        return;
      }
    } else {
      kind = 'host';
      throw new Error(`unknown op ${op}`);
    }
    self.postMessage({ id, ok: true, ...reply });
  } catch (e) {
    if (!game && op !== 'load') kind = 'host';
    self.postMessage({ id, ok: false, kind, error: String(e?.message ?? e) });
  }
};
