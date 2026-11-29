"""JSON bridge between the JS Web Worker and the Jungle engine/AI.

Every public function returns a JSON string with the envelope
{"ok": bool, "data": ..., "error": str | None} so the JS side never has
to hold PyProxy objects — only plain strings cross the boundary.

The module owns a single game session (one worker == one game at a time),
mirroring the desktop Controller's wiring of GameState + two AIPlayers.

Protocol v3, in the ``desktop-jungle-v2`` vocabulary, shape for shape with the
shipped Rust bridge (``rust/crates/jungle-wasm/src/session.rs``): sides are
``"red"`` (this engine's ``Color.BLUE``, the bottom player) and ``"blue"``
(``Color.BLACK``, the top player); piece ids are ``+rank`` red, ``-rank`` blue;
results are ``{"side", "reason"}`` with the reasons ``den``, ``elimination``,
``immobilization``, ``repetition`` and ``no-capture``. The Rust bridge adds one call this one
does not have, ``aiMoveNodes`` (the Arena entrant's node-budget policy).
"""

from __future__ import annotations

import json

import config
from engine.board import Move
from engine.game_state import GameState
from engine.pieces import (
    ANIMAL_NAMES,
    Color,
    piece_id_animal,
    piece_id_color,
)
from ai.minimax import AIPlayer

# Per-difficulty AI time budgets (ms): one second per move at every level, as
# the site (session.rs MOVE_TIME_LIMIT_MS). Only Hard (2) uses iterative
# deepening, so only its entry matters for search cutoff; the others are
# safety caps passed through to get_best_move.
AI_TIME_BUDGET_MS = {0: 1000, 1: 1000, 2: 1000}

_WIN_REASON_DEN = "den"
_WIN_REASON_ELIMINATION = "elimination"
_WIN_REASON_IMMOBILIZATION = "immobilization"
_DRAW_REASON_REPETITION = "repetition"
_DRAW_REASON_NO_CAPTURE = "no-capture"

# The identity the shipped build reports (rust/crates/jungle-game/src/
# metadata.rs is its one source). This oracle mirrors it so the two bridges
# answer engine_info alike; tests/python/test_web_api.py checks the mirror
# against the committed release manifest.
_MODEL = "Claude-Opus-5.5"
_CODE_AGENT = "ClaudeCode"
_MODEL_PLATFORM = "official"
_GITHUB_URL = "https://github.com/xmiao76/claude_cc_jungle_web"
_RULES_ID = "desktop-jungle-v2"
_RULES_DIGEST = "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57"


def compose_title(model: str, code_agent: str, platform: str) -> str:
    """The brief's title: ``<model> · <code-agent>``, plus `` · <platform>``
    when the platform is neither empty nor ``official``; parts trimmed."""
    parts = [model.strip(), code_agent.strip()]
    if platform.strip() and platform.strip() != "official":
        parts.append(platform.strip())
    return " · ".join(parts)

# Wire side names for this engine's colours.
_SIDE = {Color.BLUE: "red", Color.BLACK: "blue"}
_COLOR = {"red": Color.BLUE, "blue": Color.BLACK}


class _Session:
    """Holds the authoritative game state and the two AI players."""

    def __init__(self) -> None:
        self.gs = GameState()
        self.gs.new_game()
        self.difficulty = 1
        self.first_side = "red"
        self.ai_players: dict[Color, AIPlayer] = {}

    def start(self, difficulty: int, first_side: str = "red") -> None:
        self.difficulty = difficulty
        self.first_side = first_side
        self.gs.new_game()
        # Choosing who moves first changes only who moves first.
        self.gs.turn = _COLOR[first_side]
        # Fresh AIPlayer per color, like the desktop controller: separate
        # transposition tables and time banks per side.
        self.ai_players = {
            Color.BLUE: AIPlayer(Color.BLUE, difficulty),
            Color.BLACK: AIPlayer(Color.BLACK, difficulty),
        }


_session = _Session()


# ---------------------------------------------------------------------------
# Envelope helpers
# ---------------------------------------------------------------------------

def _ok(data: dict) -> str:
    return json.dumps({"ok": True, "data": data, "error": None})


def _err(message: str) -> str:
    return json.dumps({"ok": False, "data": None, "error": message})


# ---------------------------------------------------------------------------
# State serialization
# ---------------------------------------------------------------------------

def _move_dict(move: Move) -> dict:
    return {
        "fc": move.fc, "fr": move.fr, "tc": move.tc, "tr": move.tr,
        "captured": move.captured,
    }


def _winner_dict(gs: GameState) -> dict | None:
    """Terminal result with a reason string, or None if the game continues.

    The desktop-jungle-v2 order: den, elimination, immobilization, then the
    repetition and no-capture draws.
    """
    if gs.result is not None:
        winner = gs.result.winner
        loser = Color.BLACK if winner == Color.BLUE else Color.BLUE
        # Den before elimination, as the brief orders them (only a constructed
        # position can have both: a den entry never captures).
        den = config.DEN_BLACK if loser == Color.BLACK else config.DEN_BLUE
        occupant = gs.board.get(*den)
        on_den = occupant != 0 and (occupant > 0) == (winner == Color.BLUE)
        reason = _WIN_REASON_DEN if on_den else _WIN_REASON_ELIMINATION
        return {"side": _SIDE[winner], "reason": reason}
    if not gs.legal_moves():
        winner = Color.BLACK if gs.turn == Color.BLUE else Color.BLUE
        return {"side": _SIDE[winner], "reason": _WIN_REASON_IMMOBILIZATION}
    if gs.repetition_count() >= 3:
        return {"side": None, "reason": _DRAW_REASON_REPETITION}
    if gs.is_50_move_draw():
        return {"side": None, "reason": _DRAW_REASON_NO_CAPTURE}
    return None


def _captured_lists(gs: GameState) -> dict:
    """Animals each side has LOST, in capture order (for the side panel)."""
    lost: dict[str, list[str]] = {"red": [], "blue": []}
    for move in gs.history:
        if move is None or not move.captured:
            continue
        lost[_SIDE[piece_id_color(move.captured)]].append(
            ANIMAL_NAMES[piece_id_animal(move.captured)])
    return lost


def _square(col: int, row: int) -> int:
    """Wire square: ``row * 7 + col``."""
    return row * config.COLS + col


def _format_move(move: Move, mover_pid: int, number: int) -> str:
    """``"12. R Lion A1->A2 xDog"`` (R red, B blue), as the Rust bridge."""
    tag = "R" if piece_id_color(mover_pid) == Color.BLUE else "B"
    name = ANIMAL_NAMES[piece_id_animal(mover_pid)]
    text = (f"{number}. {tag} {name} {chr(65 + move.fc)}{move.fr + 1}"
            f"->{chr(65 + move.tc)}{move.tr + 1}")
    if move.captured:
        text += f" x{ANIMAL_NAMES[piece_id_animal(move.captured)]}"
    return text


def _state_dict(gs: GameState) -> dict:
    board_rows = [
        [gs.board.get(c, r) for c in range(config.COLS)]
        for r in range(config.ROWS)
    ]
    winner = _winner_dict(gs)
    last = None
    for move in reversed(gs.history):
        if move is not None:
            last = _move_dict(move)
            break
    played = [(m, pid) for m, pid in zip(gs.history, gs.mover_history) if m is not None]
    return {
        "board": board_rows,           # board[row][col] -> piece id (+red, -blue)
        "turn": _SIDE[gs.turn],
        "firstSide": _session.first_side,
        "plyCount": len(gs.history),
        "noCapturePlies": gs._halfmove_clock,
        "legalMoves": [] if winner else [_move_dict(m) for m in gs.legal_moves()],
        "history": [_format_move(m, pid, i + 1) for i, (m, pid) in enumerate(played)],
        "moves": [[_square(m.fc, m.fr), _square(m.tc, m.tr)] for m, _ in played],
        "lastMove": last,
        "winner": winner,
        "terminal": winner is not None,
        "captured": _captured_lists(gs),
    }


# ---------------------------------------------------------------------------
# Public API (called from the worker)
# ---------------------------------------------------------------------------

def engine_info() -> str:
    import sys
    return _ok({
        "title": compose_title(_MODEL, _CODE_AGENT, _MODEL_PLATFORM),
        "gameVersion": config.VERSION,
        "model": _MODEL,
        "codeAgent": _CODE_AGENT,
        "modelPlatform": _MODEL_PLATFORM,
        "githubUrl": _GITHUB_URL,
        "engineVersion": config.VERSION,
        "runtime": f"CPython {sys.version.split()[0]} (test oracle)",
        "rulesId": _RULES_ID,
        "rulesDigest": _RULES_DIGEST,
        "backend": "python",
    })


def new_game(difficulty: int, first_side: str = "red") -> str:
    difficulty = int(difficulty)
    if difficulty not in (0, 1, 2):
        return _err(f"invalid difficulty: {difficulty}")
    if first_side not in _COLOR:
        return _err(f"invalid first side: {first_side}")
    _session.start(difficulty, first_side)
    return _ok({"state": _state_dict(_session.gs)})


def get_state() -> str:
    return _ok({"state": _state_dict(_session.gs)})


def apply_move(fc: int, fr: int, tc: int, tr: int) -> str:
    """Apply a move for the side to move. The move must be legal."""
    gs = _session.gs
    if _winner_dict(gs) is not None:
        return _err("game is over")
    fc, fr, tc, tr = int(fc), int(fr), int(tc), int(tr)
    move = next(
        (m for m in gs.legal_moves()
         if m.fc == fc and m.fr == fr and m.tc == tc and m.tr == tr),
        None,
    )
    if move is None:
        return _err(f"illegal move: ({fc},{fr}) -> ({tc},{tr})")
    mover_pid = gs.board.get(fc, fr)
    gs.apply_move(move)
    return _ok({
        "move": _move_dict(move),
        "moverPid": mover_pid,
        "state": _state_dict(gs),
    })


def ai_move(time_budget_ms: int | None = None) -> str:
    """Search and apply the best move for the side to move."""
    gs = _session.gs
    if _winner_dict(gs) is not None:
        return _err("game is over")
    ai = _session.ai_players.get(gs.turn)
    if ai is None:
        return _err("no game in progress (call new_game first)")
    budget = int(time_budget_ms) if time_budget_ms is not None else \
        AI_TIME_BUDGET_MS[_session.difficulty]
    move = ai.get_best_move(gs.copy(), time_budget_ms=budget)
    if move is None:
        return _err("AI found no legal move")
    mover_pid = gs.board.get(move.fc, move.fr)
    gs.apply_move(move)
    return _ok({
        "move": _move_dict(move),
        "moverPid": mover_pid,
        "state": _state_dict(gs),
    })


def undo_for_human(human_side: str) -> str:
    """Undo so the human is on move again (mirrors the desktop controller).

    Pops the AI reply and the human's move when both exist, or a single ply
    when rolling back from a game-over position.
    """
    gs = _session.gs
    if not gs.history:
        return _err("nothing to undo")
    if human_side not in _COLOR:
        return _err(f"invalid side: {human_side}")
    human = _COLOR[human_side]
    if gs.turn == human and len(gs.history) >= 2:
        gs.undo_move()
        gs.undo_move()
    else:
        gs.undo_move()
        if gs.history and gs.turn != human:
            gs.undo_move()
    return _ok({"state": _state_dict(gs)})


def replay_moves(moves_json: str) -> str:
    """Apply a sequence of [fc, fr, tc, tr] moves (test/E2E support).

    Stops at the first illegal move or terminal position and reports how
    many plies were applied.
    """
    try:
        moves = json.loads(moves_json)
    except (TypeError, ValueError) as exc:
        return _err(f"bad moves payload: {exc}")
    gs = _session.gs
    applied = 0
    for entry in moves:
        if _winner_dict(gs) is not None:
            break
        fc, fr, tc, tr = (int(v) for v in entry[:4])
        move = next(
            (m for m in gs.legal_moves()
             if m.fc == fc and m.fr == fr and m.tc == tc and m.tr == tr),
            None,
        )
        if move is None:
            return _err(
                f"illegal move at ply {applied}: ({fc},{fr}) -> ({tc},{tr})"
            )
        gs.apply_move(move)
        applied += 1
    return _ok({"applied": applied, "state": _state_dict(gs)})
