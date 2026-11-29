"""The brief's portable conformance cases, run against the Python oracle.

`tests/fixtures/desktop-jungle-v2-cases.json` holds the 23 legality rows, the
nine adjudication rows (three of them multi-ply repetition sequences) and the
opening handshake from `jungle_prompt.md`. The
Rust engine (`jungle-core/tests/conformance.rs`), the JavaScript referee and the
Arena component all run the same file, so the four implementations are held to
one copy of the expected results rather than four transcriptions of it.

Wire squares are ``row * 7 + col``; wire ``red`` is this engine's
``Color.BLUE`` (the bottom side, den 59) and wire ``blue`` is ``Color.BLACK``.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from engine.pieces import Animal, Color
from tools.positions import make_gs

FIXTURES = json.loads(
    (Path(__file__).resolve().parents[1] / "fixtures" / "desktop-jungle-v2-cases.json")
    .read_text(encoding="utf-8")
)

SIDE = {"red": Color.BLUE, "blue": Color.BLACK}
WIRE = {Color.BLUE: "red", Color.BLACK: "blue"}
ANIMAL = {a.name.lower(): a for a in Animal}


def _cr(square: int) -> tuple[int, int]:
    return square % 7, square // 7


def _position(board: dict[str, str], turn: Color = Color.BLUE, quiet: int = 0):
    specs = []
    for square, label in board.items():
        side, animal = label.split(":")
        col, row = _cr(int(square))
        specs.append((col, row, SIDE[side], ANIMAL[animal]))
    gs = make_gs(*specs, turn=turn)
    gs._halfmove_clock = quiet
    return gs


def _pairs(gs) -> list[tuple[int, int]]:
    """Legal moves as wire pairs, in the referee's (src, dst) order."""
    return sorted((m.fr * 7 + m.fc, m.tr * 7 + m.tc) for m in gs.legal_moves())


def _move(gs, src: int, dst: int):
    for m in gs.legal_moves():
        if (m.fr * 7 + m.fc, m.tr * 7 + m.tc) == (src, dst):
            return m
    raise AssertionError(f"{src}->{dst} is not legal here")


def _status(gs) -> tuple[str, str | None, str]:
    """(status, winner, reason) in the brief's wire vocabulary."""
    if gs.result is not None:
        winner = gs.result.winner
        loser = Color.BLACK if winner == Color.BLUE else Color.BLUE
        reason = "elimination" if gs.board.alive_count(loser) == 0 else "den"
        return "won", WIRE[winner], reason
    if not gs.legal_moves():
        winner = Color.BLACK if gs.turn == Color.BLUE else Color.BLUE
        return "won", WIRE[winner], "immobilization"
    if gs.repetition_count() >= 3:
        return "drawn", None, "repetition"
    if gs.is_50_move_draw():
        return "drawn", None, "no-capture"
    return "playing", None, ""


@pytest.mark.parametrize("case", FIXTURES["legality"]["cases"], ids=lambda c: c[0])
def test_legality(case):
    name, board, (src, dst), expected = case
    gs = _position(board)
    assert ((src, dst) in _pairs(gs)) == expected, name


@pytest.mark.parametrize("case", FIXTURES["adjudication"]["cases"], ids=lambda c: c["name"])
def test_adjudication(case):
    gs = _position(case["board"], quiet=case["quietBefore"])
    for i, (src, dst) in enumerate(case["moves"]):
        assert _status(gs)[0] == "playing", f"over before ply {i}"
        gs.apply_move(_move(gs, src, dst))
    assert gs._halfmove_clock == case["quietAfter"]
    # Every commit adds exactly one history item.
    assert len(gs.history) == len(case["moves"]) == case["rev"]
    assert WIRE[gs.turn] == case["toPlay"]
    assert _status(gs) == (case["status"], case["winner"], case["reason"])


def test_opening_handshake():
    opening = FIXTURES["opening"]
    gs = make_gs(turn=Color.BLUE)
    gs.new_game()
    for side, squares in opening["layout"].items():
        for animal, square in squares.items():
            col, row = _cr(square)
            pid = gs.board.get(col, row)
            assert abs(pid) == ANIMAL[animal] and (pid > 0) == (side == "red"), (side, animal)

    red = _pairs(gs)
    assert len(red) == opening["legalCount"]
    assert list(red[0]) == opening["redFirst"]["index0"]
    assert list(red[23]) == opening["redFirst"]["index23"]

    blue_first = make_gs(turn=Color.BLACK)
    blue_first.new_game()
    blue_first.turn = Color.BLACK
    blue = _pairs(blue_first)
    assert len(blue) == opening["legalCount"]
    assert list(blue[0]) == opening["blueFirst"]["index0"]

    after = opening["afterRedIndex0"]
    gs.apply_move(_move(gs, *red[0]))
    for square in after["empty"]:
        assert gs.board.get(*_cr(square)) == 0
    for square, label in after["occupied"].items():
        side, animal = label.split(":")
        pid = gs.board.get(*_cr(int(square)))
        assert abs(pid) == ANIMAL[animal] and (pid > 0) == (side == "red")
    assert gs._halfmove_clock == after["noCapturePlies"]
    assert WIRE[gs.turn] == after["toPlay"]
    assert _status(gs)[0] == after["status"]
