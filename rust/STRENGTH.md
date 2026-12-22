# Strength log

Every search or evaluation change that was measured, whether or not it shipped.
Kept because the failures are the useful half: this project's history is full of
plausible ideas that lost strength, and a change with no entry here is a change
nobody has actually tested.

## How to measure

```bash
cd rust
RUSTFLAGS=-Ctarget-cpu=native cargo build --profile lab -p jungle-lab
target/lab/jungle-lab match --a new:rfp_margin=90 --b new --nodes 20000 --pairs 1000 --sprt 0:5
```

An engine is `new` (the shipped network), `new@file.jnn`, `new@hce` (the
hand-written evaluation) or `v4` (the 4.0.0 engine, frozen in `jungle-search`),
then any parameter overrides after a colon. Openings are 6 or 7 random plies;
every opening is played twice with the colours swapped, and the interval comes
from the variance between those pairs. Tables are cleared before every move of a
node-budget game, as the Arena's stateless `choose-move` requires.

**Pick the budget to match the claim.** `--nodes` is deterministic, immune to
what else the machine is doing, and exactly the limit the Arena sets. It is blind
to anything that only changes *how fast* nodes are searched: price that with
`jungle-lab bench`, or `--movetime`, which is the site's limit.

**Read the interval, not the percentage, and use enough games.** The old
engine's `use_see_prune` read +15 at 600 games and +6 [−4, +16] at 2000:
nothing changed but the sample.

Exact release files, any entrant's included, meet in `tools/arena-match.mjs`.

## 5.0: a new engine

The 4.0.0 engine was tuned to a standstill (see *Where the remaining headroom was
not*, below), and it lost to another entrant. 5.0 replaces it. `jungle-search` and
`jungle-eval` stay in the workspace, frozen, as the opponent `v4`.

**What is new**

- **A learned evaluation** (`jungle-engine/src/nnue.rs`): 16 pieces × 63 squares
  seen from both sides → 2 × 256 → 16 → 32 → 1, with separate output layers for
  four stages of the game. 592 KB, compiled into both builds. Integer
  accumulators and `f32` layers evaluated in one fixed order, so native and
  WebAssembly agree to the bit.
- **Exact den tactics** (`tactics.rs`): the last plies of a den race are decided
  by inspection, at no cost in nodes.
- **A search built for a node budget** (`search/`): principal-variation search
  with a table probed in quiescence too, late-move reductions, null move, reverse
  futility, razoring, late-move, futility, history and exchange pruning, singular
  extensions, continuation and correction histories.
- **A lab** (`jungle-lab`): self-play data, a CPU trainer, a match runner with a
  sequential test on pair scores, and a parameter tuner.

**How the network is made.** The engine plays itself at 1500 nodes a move from
random openings, a quarter of them with one to six animals removed from each side.
Quiet positions with no den race are kept with the search's score and the game's
result; the network learns 0.7 of the one and 0.3 of the other. Each round's
network plays the next round's games. The first round was labelled by the
hand-written evaluation, so nothing here was learned from another program.

**Round by round** (20,000 nodes, `jungle-lab match`)

| A | B | Games | A: W / D / L | Elo [95%] |
|---|---|---|---|---|
| new search, old hand-written evaluation | 4.0.0 | 1000 | 425 / 494 / 81 | **+125 [+110, +140]** |
| network 0 (12M positions, labelled by hand-written) | same search, hand-written | 400 | 275 / 109 / 16 | **+268 [+240, +300]** |
| network 0 | 4.0.0 | 400 | 340 / 55 / 5 | **+421 [+381, +472]** |
| network 1 (14M, labelled by network 0) | network 0 | 600 | 335 / 213 / 52 | **+178 [+156, +202]** |
| network 2 (28M, rounds 1 and 2) | network 1 | 800 | 195 / 574 / 31 | **+72 [+60, +84]** |
| network 3 (rounds 2 and 3) | network 2 | 800 | 183 / 578 / 39 | **+63 [+51, +76]** |
| **network 4, shipped** (rounds 3 and 4) | network 3 | 800 | 110 / 627 / 63 | **+20 [+10, +31]** |

**Tried and not shipped**

| Change | Games | A: W / D / L | Elo [95%] | |
|---|---|---|---|---|
| 5 epochs instead of 16 (network 1) | 800 | 101 / 621 / 78 | +10 [−2, +22] | inconclusive; kept, being the cheaper |
| Merge repeated, mirrored and colour-swapped positions before training | 300 | 14 / 267 / 19 | −6 [−19, +7] | removed |
| Twice the width (512) | 300 | 24 / 249 / 27 | −3 [−20, +13] | not used; it is also slower |
| Network 3 trained on all three rounds instead of the last two, vs network 2 | 800 | 144 / 626 / 30 | +50 [+39, +61] | the last two gave +63 |
| 31 search constants tuned together (SPSA, 9000 iterations at 5k nodes) | 900 | 7 / 881 / 12 | −2 [−5, +1] | defaults kept |
| Contempt 25 (a draw counts as slightly lost), vs 0 | 300 | 8 / 288 / 4 | +5 [−2, +11] | inconclusive |
| Contempt 25 against 4.0.0 | 400 | 388 / 11 / 1 | contempt 0 scored 387 / 13 / 0 | nothing gained; stays 0 |

The rounds are levelling off: +178, +72, +63, +20. The engine now draws about
eight in ten games against its own previous network, so self-matches measure small
changes poorly, while games against other programs are nearly all decided.

**Speed.** `jungle-lab bench new`: 735k positions a second, native. The same
engine in WebAssembly went from 278k to 396k with SIMD (both under load); the
site's smoke test measures about 600k. At equal *time* (100 ms a move,
native), 5.0 beats 4.0.0 180 / 19 / 1 in 200 games, **+503 [+440, +596]**,
although 4.0.0 searches several times as many positions.

**The release file against every entrant at hand** (`tools/arena-match.mjs`:
the exact `.wasm` files, hard, six random opening plies, colour-swapped pairs)

These were played by the file with SHA-256 `691d5eec…`, built while 5.0.0 was
still named Claude-Opus-5.5. The shipped file, `fee9ca0e…`, differs from it in
one byte, the last digit of the name.

| Opponent | Nodes | Games | W / D / L | Score | Elo [95%] | 4.0.0's score, 80 games |
|---|---|---|---|---|---|---|
| Claude-Opus-5.5 · ClaudeCode 4.0.0 | 5,000 | 400 | 381 / 16 / 3 | 97.3% | **+619 [+553, +726]** | |
| Claude-Opus-5.5 · ClaudeCode 4.0.0 | 20,000 | 400 | 383 / 14 / 3 | 97.5% | **+636 [+566, +752]** | |
| Claude-Opus-5.5 · ClaudeCode 4.0.0 | 100,000 | 80 | 75 / 5 / 0 | 96.9% | **+597 [+488, +899]** | |
| `gpt-6-3-astra-codex` 2.1.0 | 20,000 | 200 | 184 / 14 / 2 | 95.5% | **+531 [+460, +645]** | −98 [−169, −34] |
| `gpt-6-2-astra-codex` 2.0.0 | 20,000 | 200 | 195 / 3 / 2 | 98.3% | **+700 [+585, +1116]** | |
| `glm-5-4-claudecode` 3.0.0 | 20,000 | 200 | 193 / 6 / 1 | 98.0% | **+676 [+576, +919]** | +215 [+145, +304] |
| `grok-4-7-grokbuild` 2.0.0 | 20,000 | 200 | 192 / 7 / 1 | 97.8% | **+655 [+561, +864]** | +117 [+55, +188] |
| `deepseek-v4-1-flash-deepseek-harness` 2.0.0 | 20,000 | 200 | 197 / 3 / 0 | 99.3% | **+849 [+717, no upper bound]** | +75 [+18, +137] |

At scores this lopsided the Elo figure is soft; the score and the lower bound
are what to read. These opponents were only played against: no code, network or
data of theirs is in this engine.

**The site's easier levels.** Easy and Medium look 2 and 5 plies ahead and stray
from the best move at random (`Level::whim`). With the new evaluation that made
them shuffle: of 20 games of each level against itself, somebody won 1 on Easy
and none on Medium. Drawing the whims anew each ply and disliking repeats brought
that to 12 and 6 of 40, the rest ending after a hundred quiet plies. A bonus for
advancing that grows with those plies settles it:

| Bonus per row and quiet ply | Easy won, of 40 | Medium won, of 40 |
|---|---|---|
| 0 | 12 | 6 |
| **1/2, shipped** | 39 | 39 |
| 5/4 | 40 | 38 |
| 5/2 | 40 | 27 |
| 5 | 38 | 20 |

Medium scores 35 of 40 points against Easy. Hard and the Arena entrant have none
of this.

## Before 5.0: the `jungle-search` engine

Everything below was measured on the engine shipped up to 4.0.0, with `jungle
match` (`cargo run --release -p jungle-cli --bin jungle -- match --a
use_iir=true --nodes 25000 --games 1000`). That engine is frozen now. Its
lessons about sample size hold; its verdicts on single techniques do not carry
over, because they depend on the evaluation and the search around them.

### Results

Baseline for every row is `SearchParams::default()` at the time of the run.

| Change | Budget | Games | Score | Elo [95%] | Shipped |
|---|---|---|---|---|---|
| *(sanity)* shipped tuning vs `--b-baseline` | 8k nodes | 400 | 63.1% | **+93 [+64, +124]** | — |
| `use_improving` | 25k nodes | 600 | 52.7% | +19 [+0, +37] | — |
| `use_improving` | 25k nodes | **2000** | 53.7% | **+26 [+15, +36]** | **yes** |
| `use_see_prune` | 25k nodes | 600 | 52.2% | +15 [−4, +34] | — |
| `use_see_prune` | 25k nodes | **2000** | 50.8% | +6 [−4, +16] | no |
| `use_see_prune` + `use_improving` | 25k nodes | 2000 | 53.1% | +22 [+12, +32] | no |
| `use_iir` | 25k nodes | 1000 | 47.9% | **−15 [−30, −0]** | no |
| `use_iir`, `iir_min_depth=8` | 25k nodes | 1000 | 49.2% | −6 [−20, +9] | no |
| `use_lmr_log` | 25k nodes | 600 | 47.2% | **−20 [−39, −1]** | no |
| `use_tt_eval` | 25k nodes | 1000 | 50.0% | −0 [−14, +14] | — |
| `use_tt_eval` | **3 s clock** | bench | — | **+4.6% nps**, identical nodes | **yes** |
| `use_capture_history` | 25k nodes | 2000 | 50.5% | +4 [−7, +14] | no |
| `use_cont_history` | 25k nodes | 2000 | 49.5% | −3 [−13, +7] | no |
| `use_capture_history` + `use_cont_history` | 25k nodes | 2000 | 50.0% | −0 [−10, +10] | no |
| *(replication)* new default vs `use_improving=false` | 25k nodes | 1200 | 52.6% | **+18 [+5, +31]** | — |
| *(A/A control)* default vs default | 25k nodes | 400 | 50.0% | −0 [−23, +23] | — |
| `Limits::exact_nodes` (v3.0, Arena only) | 3M nodes, startpos | bench ×3 | — | 2,494k vs 2,481k nps, polled vs exact: **no measurable cost** | Arena only |
| `Limits::full_movetime` (v3.1, site Hard only) | — | — | — | inert without `movetime`, so no `--nodes` match can see it (`tests/movetime.rs` pins that); a time-management rule the brief requires, not a tuning claim | site Hard |
| *(sanity, v2 rules)* shipped tuning vs `--b-baseline` | 8k nodes | 400 | 66.5% | **+119 [+91, +149]** | — |
| `use_search_repetition` (v4.0, v2 rules) | 25k nodes | 2000 | 50.2% | +2 [−8, +11] | no |

#### v3.0: the `desktop-jungle-v1` rules, and the Arena's node ceiling

**Every row above was measured under the old rules.** v3.0 adopted the Jungle
Arena's `desktop-jungle-v1` profile in both engines. A piece on an enemy trap is
now rank 0 as an *attacker* too; before, only as a defender. And immobilization
now outranks the 100-ply no-capture draw. This is a rules change, not a tuning
change. The search did not change behind a flag, so no A/B row exists for it.
Positions with a trapped attacker are rare, so the old conclusions should hold,
but treat the table as a baseline from before the change. Re-measure anything
that depends on trap play.

Two search controls arrived with it, both on `Limits`, so neither touches a
`SearchParams` default or any `--nodes` match:

- **`exact_nodes`** makes the node budget a hard ceiling. It counts the root on
  every `search_root`, including aspiration re-searches, and refuses a node
  *before* counting it once the budget is spent. The default polled limit can
  overrun by up to 2047 nodes. That stays the default, because A/B matches
  depend on it (`tests/budget.rs` pins both behaviours). Priced natively at 3M
  nodes from the start position, in three rounds: polled 2,173 / 2,469 / 2,481k
  nps, exact 2,298 / 2,486 / 2,494k nps. That is within noise; the check is one
  comparison per node.
- **`root_moves`** restricts the root to the Arena referee's legal list, and
  orders it. Ties in move ordering fall to the earlier move, so a seeded shuffle
  of this list is how `jungle_game::Policy` varies play while staying
  deterministic.

The Arena policy is depth-capped per level, with the same caps as the site:
Easy 3, Medium 5, Hard unlimited. Within a level it is bounded only by nodes.
How strong the Arena entrant is at each visitor budget (1k–500k nodes) has
**not** been measured against other entrants yet.

#### v3.1: Hard thinks for exactly its second (2026-11-22)

The brief now fixes the standalone game's Hard level at **one second per move**,
measured from the shell's request with worker messaging inside it, and lets it
answer sooner only for a forced move or a proven result. Two changes, neither a
`SearchParams` default:

- **`Limits::full_movetime`.** Iterative deepening normally declines to start an
  iteration it predicts will not finish (1.5 × the last one). Under this flag it
  keeps deepening until the deadline, which the search polls every 2048 nodes,
  and takes the move from the deepest search, the interrupted iteration
  counting once its first root move is done (the existing rule). Single-move
  and mate exits stay. The flag is inert without a `movetime`, so every
  `--nodes` row above and the Arena policy are unaffected; `tests/movetime.rs`
  pins both the full spend and the inertness.
- **The budget itself went from 2.5 s to 1 s.** That is less search per move for
  standalone Hard: in Chromium the opening search went from depth 15 (4.2M
  nodes) to the figures in `docs/RELEASE.md`. It is the brief's rule, so it was
  not A/B tested; nothing about the Arena entrant changed.

#### v4.0: the `desktop-jungle-v2` rules — threefold repetition (2026-11-28)

The Arena's rules moved to `desktop-jungle-v2`: v1 plus a **draw on the third
occurrence of a position** (the 63 squares and the side to move, counted over
the whole game), checked after immobilization and before the no-capture limit.
From this release on, **`jungle match` adjudicates it too**, so every row from
here on is measured under the rules the Arena's referee applies. Rows above it
were measured with games that could only end by den, elimination,
immobilization or 100 quiet plies.

- **Sanity under the new rules.** Shipped tuning against `--b-baseline` (every
  optional heuristic off), 8k nodes, 400 games: +119 [+91, +149] (it was +93
  [+64, +124] under v1). The instrument still tells a stronger engine from a
  weaker one.
- **`use_search_repetition`** ports the Python engine's search rule
  (`_is_search_draw`): a repeat on the current search path scores as a draw, and
  so does a position the game had already reached *twice* before the root (its
  third occurrence ends the game), but a position seen only once before the root
  does not. The default is the vendored two-fold check, which scores any
  once-seen position as a draw. 2000 games at 25k nodes: **+2 [−8, +11]**,
  inconclusive. Left off, so the default search is unchanged. Two-fold is the
  more conservative rule, and with the game's history visible to the search
  (below) it already steers clear of repetitions when ahead and toward them
  when behind; the finer rule finds nothing measurable to add.
- **What the search sees.** The Arena hands `choose-move` a snapshot with the
  full move history. Since v4.0 `Snapshot::position()` rebuilds the positions
  since the last capture by walking the board back through the quiet plies of
  that history, instead of replaying from the opening; only those can repeat
  the current one, and a synthetic start (a referee's sparse board) now carries
  its keys too. For real games the search's inputs are identical, so no
  decision changed: 987 decisions recorded from the 3.1.0 code over 329 real
  positions, many with repeats in their history, are pinned by
  `jungle-game/tests/choose_baseline.rs`.

#### Release against the previous version (the brief's strength report)

`tools/arena-match.mjs`: the exact release binaries, component against
component through jco, refereed by the JavaScript referee under
`desktop-jungle-v2`, `hard`, each pair from the same 6 random opening plies with
the colours swapped. 3.1.0 is `release/jungle-claude-3.1.0.wasm` from commit
`4bf38e8` (SHA-256 `df630c97…3e2b`).

| A | B | Budget | Games | A: W / D / L | Score | Elo [95%] | Endings |
|---|---|---|---|---|---|---|---|
| 4.0.0 (`4e41fead…`) | 3.1.0 | 5k nodes | 400 (200 pairs) | 156 / 88 / 156 | 50.0% | 0 [0, 0] | den 312, repetition 86, no-capture 2 |
| 4.0.0 (`4e41fead…`) | 3.1.0 | 20k nodes | 200 (100 pairs) | 47 / 106 / 47 | 50.0% | 0 [0, 0] | den 94, repetition 82, no-capture 24 |

The interval is taken over pairs (a pair's two games share an opening, so
they are not independent): every pair split exactly — one win each, or two
draws — so there is no spread at all (counting games as independent would
give ±30 and ±33). That is what it must be: with the flag left off, the two
binaries choose the same move in every real position (the baseline test
above), so they play the same games. 4.0.0's changes are the
rules (it knows a third repetition ends the game, which the referee enforces on
both), the identity and the release format, not its strength. 3.1.0 reports
`desktop-jungle-v1` and is no longer admitted by the Arena, so this tool is the
only place the two can meet.

**Headroom this exposes.** Under v2, repetition ends 22% of these games at 5k
nodes and 41% at 20k: two equal engines often settle into a cycle neither will
leave. An engine that can tell a repeatable "equal" position from a winning
plan — evaluation that values progress, or a small contempt for draws when
ahead — has something to gain there that the v1 rules never offered. Untested;
measure before shipping, as always.

### Evaluation

| Change | Budget | Games | Score | Elo [95%] | Shipped |
|---|---|---|---|---|---|
| `pv1=250` (Rat premium) | 25k nodes | 2000 | 48.5% | **−10 [−20, +0]** | no |
| `pv1=400` (Rat premium) | 25k nodes | 2000 | 49.7% | −2 [−13, +9] | no |
| `pv1=300,pv8=700` (Rat up, Elephant down) | 25k nodes | 2000 | 48.7% | **−9 [−20, +2]** | no |

Net: **two of seven ship.** Five are standard, well-proven techniques — and four
of those five are things the Python engine implemented, measured, and shipped —
that come out neutral or negative here.

### Why so little of the Python engine's later work transfers

Worth writing down, because the obvious next move is to keep porting v1.4–v1.6
features and the evidence says not to.

Those features were measured on a search running at 25–30k nodes per second and
reaching depth 8–10. This one runs at 2.4M and reaches 16–17. That is not the
same tree with more of it: at depth 16 the transposition table is dense, move
ordering is already good enough that most nodes fail high on the first move, and
the marginal ordering information a second or third history table can add has
largely been extracted already. Techniques that buy their keep by *improving
ordering* have much less left to buy at this speed.

The one that did transfer, `use_improving`, is not an ordering heuristic — it
changes *how much* gets pruned, and that scales with depth rather than being
consumed by it.

The implication for the remaining headroom: prefer changes that alter what the
search knows (evaluation) or how much of it runs (parallelism) over further
refinements to what it looks at first.

### `use_see_prune` — and why 600 games was not enough

The clearest lesson in the table. At 600 games it read +15 Elo and looked worth
shipping; at 2000 it read +6 [−4, +16], indistinguishable from zero. Nothing
changed but the sample.

The pair test settles it independently: `use_see_prune` *with* `use_improving`
scored +22, **less** than `use_improving` alone at +26. A component contributing
real Elo does not make the total go down. Left off.

Retry worth trying before writing the idea off: quiescence already declines
losing captures, so the main-search version only pays off where a losing capture
survives ordering into the shallow depths — which `see_prune_max_depth=3` may
simply not reach often enough to matter. A larger `see_prune_max_depth` is the
obvious variant.

### `use_tt_eval` — reuse the transposition table's stored static evaluation

Exactly neutral at fixed nodes, which is the expected and correct result: it
changes no decision, only the work done to reach it. A node-limited match cannot
see a speedup by construction.

Priced instead with `bench --params`, which is what that option exists for:

```
use_tt_eval=false   20,240,183 nodes in 7.14s = 2,835,863 nps
use_tt_eval=true    20,240,183 nodes in 6.82s = 2,966,410 nps
```

**+4.6%, and the node counts are byte-identical** — which is the whole argument.
Identical nodes at an identical time budget means the same tree was searched to
the same depth; only the work per node fell. There is no strength risk to weigh
against the gain, so this ships without a match.

Worth noting regardless of the outcome: the `eval` slot was being *written* and
never read, and it was being written as `0` at principal-variation nodes, which
never compute a static evaluation. Reading that back would have been
indistinguishable from a genuine dead-level position. The slot now stores
`EVAL_NONE` where no evaluation exists.

### `use_iir` — internal iterative reduction

Negative, and the interval excludes parity. This is a standard, well-proven
technique in chess engines, which is exactly why it is worth recording that it
does not work here as implemented: Jungle's branching factor is low and the
transposition table is large relative to the tree, so "no stored move" is weaker
evidence of an uninteresting node than it is in chess.

The current form reduces at every node type once `depth >= iir_min_depth`, PV
nodes included. Before concluding the idea is wrong rather than the tuning,
retry with a higher `iir_min_depth` and with PV nodes excluded.

### `use_lmr_log` — the log-based reduction matrix

Negative, and the interval excludes parity. The Python engine adopted this in
v1.5 and it is the usual shape in chess engines, so the interesting question is
why the integer-step `1 + depth/6 + idx/6` it replaces does better here.

Most likely because the log table reduces *harder* early: at depth 8, move 5 it
gives 2 plies where the step formula gives 1. With Jungle's low branching factor
the move list is short, so "late move" arrives sooner in absolute terms than the
table's shape assumes. A scaled variant (`ln(d)*ln(i)/2.5`, or a larger
`lmr_moves_before` alongside it) is the obvious retry.

### `use_improving` — static-evaluation trend against two plies ago

Implementing this surfaced a bug worth recording, because the first version of it
would have measured something meaningless. Only nodes that compute a static
evaluation wrote to the per-ply stack, so a principal-variation node left the
slot holding a value from an unrelated earlier line, and a node two plies below
compared itself against a different game. The stack is now cleared to `EVAL_NONE`
on entry at every node, and `improving` is false whenever the comparison point is
unknown.

### Piece values — the linear table survives its own disclaimer

`params.rs` says of `PIECE_VALUES = [0, 100, ..., 800]`:

> This misprices Jungle — rank order is not value order, since the Rat kills the
> Elephant, swims, and blocks leaps — but a Rat-premium alternative was tried and
> measured, inconclusively, worse.

That earlier attempt was inconclusive because it was run at forty games, where the
interval is about ±100 Elo. Re-run properly at 2000 games across three variants,
it is not inconclusive: **every Rat premium tested is neutral to negative.**

The likely reason is double-counting. What makes the Rat special is positional,
and the evaluation already pays for it where it actually applies:
`rat_adjacent_to_enemy_elephant` (+60) for the threat, and
`rat_in_water + rat_blocks_river` (+75) for swimming and blocking leaps. Raising
its *material* value adds that premium a second time, everywhere — including the
many positions where the Rat is doing none of those things — and it feeds static
exchange evaluation and delta pruning too, making the search reluctant to trade a
Rat it should happily trade.

The disclaimer in `params.rs` is still true as a statement about Jungle. It is not
a defect in this table, because the mispricing is already corrected elsewhere.

### Where the remaining headroom was not

Fifteen properly-powered matches now say the same thing: this engine's *parameters*
are at or near a local optimum, and single-flag or single-weight changes are not
finding anything. Seven search techniques, three material tables, and the two
strongest results in the whole table are `use_improving` (+26) and a 4.6% speedup.

That is a result, not a failure to find one. It means the remaining gains are
structural rather than parametric:

- **Parallelism.** Nothing here is threaded. Lazy SMP is worth roughly +60–100 Elo
  at four threads, and unlike everything in the table above it is not a guess —
  more search is more strength. It needs a lock-free transposition table and, for
  the browser, a nightly toolchain and cross-origin isolation.
- **A learned evaluation.** All sixteen pieces are unique, so an NNUE input of
  16 × 63 = 1008 features has a trivially incremental accumulator over
  make/unmake. This is the only change on the table that could plausibly beat
  everything else combined, and the only one that is a project rather than a
  patch.
- **An opening book.** Narrow — it only affects the first dozen plies — but the
  engine can now search a position for a minute where it gets one second in play.
