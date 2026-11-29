"""Tests for the web_api JSON bridge (protocol v3).

The same assertions run against the shipped Rust bridge in
``rust/crates/jungle-wasm/tests/bridge.rs``. Sides are "red" (this engine's
Color.BLUE, the bottom player) and "blue" (Color.BLACK, the top player).
"""

import json
from pathlib import Path

import pytest

import web_api
from engine.game_state import GameState
from engine.pieces import Animal, Color, make_piece_id


def _call(fn, *args):
    """Invoke a bridge function and parse its JSON envelope."""
    return json.loads(fn(*args))


@pytest.fixture(autouse=True)
def fresh_session():
    """Each test starts from a clean Easy game."""
    web_api.new_game(0)
    yield


def _custom_state(pieces):
    """Install a hand-built position: pieces = [(col, row, color, animal)]."""
    gs = GameState()
    for col, row, color, animal in pieces:
        gs.board.place_piece(col, row, make_piece_id(color, animal))
    web_api._session.gs = gs
    return gs


# ---------------------------------------------------------------------------
# new_game / get_state
# ---------------------------------------------------------------------------

def test_new_game_returns_starting_state():
    res = _call(web_api.new_game, 1)
    assert res["ok"] is True
    state = res["data"]["state"]
    assert len(state["board"]) == 9
    assert all(len(row) == 7 for row in state["board"])
    piece_count = sum(1 for row in state["board"] for pid in row if pid != 0)
    assert piece_count == 16
    assert state["turn"] == "red"
    assert state["firstSide"] == "red"
    assert state["terminal"] is False
    assert state["winner"] is None
    assert state["plyCount"] == 0
    assert state["noCapturePlies"] == 0
    assert state["moves"] == []
    assert len(state["legalMoves"]) == 24
    assert state["captured"] == {"red": [], "blue": []}
    # desktop-jungle-v2 layout: red elephant on 42 = (0,6), blue lion on 0.
    assert state["board"][6][0] == 8
    assert state["board"][0][0] == -7


def test_blue_first_changes_only_who_moves_first():
    red = _call(web_api.new_game, 1, "red")["data"]["state"]
    blue = _call(web_api.new_game, 1, "blue")["data"]["state"]
    assert red["board"] == blue["board"]
    assert blue["turn"] == "blue"
    assert blue["firstSide"] == "blue"
    assert _call(web_api.apply_move, 0, 0, 1, 0)["ok"] is True
    assert _call(web_api.new_game, 1, "black")["ok"] is False


def test_new_game_rejects_bad_difficulty():
    res = _call(web_api.new_game, 5)
    assert res["ok"] is False
    assert "difficulty" in res["error"]


def test_get_state_matches_new_game():
    first = _call(web_api.new_game, 0)["data"]["state"]
    again = _call(web_api.get_state)["data"]["state"]
    assert first == again


def test_engine_info_reports_version():
    res = _call(web_api.engine_info)
    assert res["ok"] is True
    assert res["data"]["engineVersion"]
    assert res["data"]["backend"] == "python"
    assert res["data"]["title"] == "Claude-Opus-5.5 · ClaudeCode"
    assert res["data"]["modelPlatform"] == "official"
    assert res["data"]["rulesId"] == "desktop-jungle-v2"
    assert res["data"]["rulesDigest"] == (
        "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57"
    )
    assert res["data"]["githubUrl"] == "https://github.com/xmiao76/claude_cc_jungle_web"
    for key in ("gameVersion", "model", "codeAgent", "runtime", "rulesDigest"):
        assert res["data"][key]


def test_title_rule_matches_the_brief():
    t = web_api.compose_title
    assert t("Claude-Opus-5.5", "ClaudeCode", "official") == "Claude-Opus-5.5 · ClaudeCode"
    assert t("Claude-Opus-5.5", "ClaudeCode", "") == "Claude-Opus-5.5 · ClaudeCode"
    assert (
        t("Claude-Opus-5.5", "ClaudeCode", "SomeProvider")
        == "Claude-Opus-5.5 · ClaudeCode · SomeProvider"
    )


def test_identity_mirrors_the_committed_release():
    """The oracle's identity is a mirror of the shipped one (metadata.rs);
    the committed release manifest is that build's own info()."""
    manifest = Path(__file__).resolve().parents[2] / "release" / "manifest.json"
    if not manifest.exists():
        pytest.skip("no committed release yet")
    shipped = json.loads(manifest.read_text(encoding="utf-8"))["metadata"]
    info = _call(web_api.engine_info)["data"]
    for key in ("title", "model", "codeAgent", "modelPlatform", "githubUrl",
                "rulesId", "rulesDigest"):
        assert info[key] == shipped.get(key), key


# ---------------------------------------------------------------------------
# apply_move
# ---------------------------------------------------------------------------

def test_apply_legal_move_advances_turn():
    # Red rat at (6,6) = square 48 stepping north to (6,5) is legal at once.
    res = _call(web_api.apply_move, 6, 6, 6, 5)
    assert res["ok"] is True
    state = res["data"]["state"]
    assert state["turn"] == "blue"
    assert state["noCapturePlies"] == 1
    assert state["moves"] == [[48, 41]]
    assert state["history"] == ["1. R Rat G7->G6"]
    assert state["plyCount"] == 1
    assert state["lastMove"] == {"fc": 6, "fr": 6, "tc": 6, "tr": 5,
                                 "captured": 0}
    assert state["board"][5][6] != 0
    assert state["board"][6][6] == 0
    assert len(state["history"]) == 1


def test_apply_illegal_move_is_rejected_and_state_unchanged():
    before = _call(web_api.get_state)["data"]["state"]
    res = _call(web_api.apply_move, 0, 8, 3, 3)
    assert res["ok"] is False
    assert "illegal" in res["error"]
    after = _call(web_api.get_state)["data"]["state"]
    assert before == after


# ---------------------------------------------------------------------------
# ai_move
# ---------------------------------------------------------------------------

def test_ai_move_plays_a_legal_move_and_flips_turn():
    res = _call(web_api.ai_move)
    assert res["ok"] is True
    assert res["data"]["move"] is not None
    state = res["data"]["state"]
    assert state["turn"] == "blue"
    assert state["plyCount"] == 1


def test_ai_move_respects_explicit_budget():
    res = _call(web_api.ai_move, 200)
    assert res["ok"] is True


# ---------------------------------------------------------------------------
# undo
# ---------------------------------------------------------------------------

def test_undo_pops_human_and_ai_plies():
    _call(web_api.apply_move, 6, 6, 6, 5)     # human (Red)
    _call(web_api.ai_move)                    # AI (Blue)
    res = _call(web_api.undo_for_human, "red")
    assert res["ok"] is True
    state = res["data"]["state"]
    assert state["plyCount"] == 0
    assert state["turn"] == "red"


def test_undo_for_a_human_playing_blue_second():
    _call(web_api.ai_move, 50)                # AI (Red) opens
    _call(web_api.apply_move, 0, 0, 1, 0)     # human (Blue)
    _call(web_api.ai_move, 50)                # AI (Red)
    state = _call(web_api.undo_for_human, "blue")["data"]["state"]
    assert state["plyCount"] == 1
    assert state["turn"] == "blue"
    assert _call(web_api.undo_for_human, "purple")["ok"] is False


def test_undo_with_no_history_errors():
    res = _call(web_api.undo_for_human, "red")
    assert res["ok"] is False


# ---------------------------------------------------------------------------
# terminal positions
# ---------------------------------------------------------------------------

def test_den_entry_wins_the_game():
    _custom_state([
        (3, 1, Color.BLUE, Animal.LION),
        (0, 5, Color.BLACK, Animal.RAT),
        (6, 5, Color.BLACK, Animal.CAT),
    ])
    res = _call(web_api.apply_move, 3, 1, 3, 0)   # into Blue's den (square 3)
    assert res["ok"] is True
    state = res["data"]["state"]
    assert state["terminal"] is True
    assert state["winner"] == {"side": "red", "reason": "den"}
    assert state["legalMoves"] == []


def test_capturing_last_piece_wins_by_elimination():
    _custom_state([
        (2, 2, Color.BLUE, Animal.LION),
        (2, 1, Color.BLACK, Animal.CAT),
    ])
    res = _call(web_api.apply_move, 2, 2, 2, 1)
    assert res["ok"] is True
    state = res["data"]["state"]
    assert state["winner"] == {"side": "red", "reason": "elimination"}
    assert state["captured"]["blue"] == ["Cat"]
    assert state["history"] == ["1. R Lion C3->C2 xCat"]
    assert state["noCapturePlies"] == 0


def test_moves_rejected_after_game_over():
    _custom_state([
        (3, 1, Color.BLUE, Animal.LION),
        (0, 5, Color.BLACK, Animal.RAT),
    ])
    _call(web_api.apply_move, 3, 1, 3, 0)
    res = _call(web_api.apply_move, 0, 5, 0, 4)
    assert res["ok"] is False
    assert "over" in res["error"]


# ---------------------------------------------------------------------------
# replay (E2E support)
# ---------------------------------------------------------------------------

def test_replay_applies_move_sequence():
    moves = json.dumps([[6, 6, 6, 5], [0, 2, 0, 3]])
    res = _call(web_api.replay_moves, moves)
    assert res["ok"] is True
    assert res["data"]["applied"] == 2
    assert res["data"]["state"]["plyCount"] == 2


def test_replay_rejects_illegal_sequence():
    moves = json.dumps([[6, 6, 6, 5], [6, 6, 6, 5]])
    res = _call(web_api.replay_moves, moves)
    assert res["ok"] is False
    assert "ply 1" in res["error"]


def test_replay_rejects_malformed_payload():
    res = _call(web_api.replay_moves, "not json")
    assert res["ok"] is False


# ---------------------------------------------------------------------------
# desktop-jungle-v2 results
# ---------------------------------------------------------------------------

def test_immobilization_outranks_the_no_capture_draw():
    # Brief adjudication row 3: R.dog@2, R.cat@7, B.rat@0; 2 -> 1 at 99 quiet.
    gs = _custom_state([
        (2, 0, Color.BLUE, Animal.DOG),
        (0, 1, Color.BLUE, Animal.CAT),
        (0, 0, Color.BLACK, Animal.RAT),
    ])
    gs._halfmove_clock = 99
    state = _call(web_api.apply_move, 2, 0, 1, 0)["data"]["state"]
    assert state["noCapturePlies"] == 100
    assert state["winner"] == {"side": "red", "reason": "immobilization"}


def test_the_hundredth_quiet_ply_draws():
    gs = _custom_state([
        (0, 6, Color.BLUE, Animal.CAT),
        (6, 0, Color.BLACK, Animal.DOG),
    ])
    gs._halfmove_clock = 99
    state = _call(web_api.apply_move, 0, 6, 1, 6)["data"]["state"]
    assert state["winner"] == {"side": None, "reason": "no-capture"}
    assert state["terminal"] is True


def test_the_third_occurrence_draws_and_undo_steps_back_out():
    # The brief's repetition rows: red cat 42, blue dog 6, red to move, 92
    # quiet plies before. The eighth ply repeats the start a third time, which
    # is checked before the hundredth quiet ply it also reaches.
    gs = _custom_state([
        (0, 6, Color.BLUE, Animal.CAT),
        (6, 0, Color.BLACK, Animal.DOG),
    ])
    gs._halfmove_clock = 92
    shuffle = [(0, 6, 1, 6), (6, 0, 5, 0), (1, 6, 0, 6), (5, 0, 6, 0)]
    for i, ply in enumerate(shuffle * 2):
        state = _call(web_api.apply_move, *ply)["data"]["state"]
        if i < 7:
            assert state["winner"] is None, i
    assert state["winner"] == {"side": None, "reason": "repetition"}
    assert state["noCapturePlies"] == 100
    assert state["terminal"] is True
    assert state["legalMoves"] == []
    assert _call(web_api.apply_move, 0, 6, 1, 6)["ok"] is False

    # Undo out of the draw (red, the human, is to move): two plies back.
    state = _call(web_api.undo_for_human, "red")["data"]["state"]
    assert state["plyCount"] == 6
    assert state["winner"] is None
    assert _call(web_api.apply_move, 1, 6, 0, 6)["data"]["state"]["winner"] is None
    state = _call(web_api.apply_move, 5, 0, 6, 0)["data"]["state"]
    assert state["winner"] == {"side": None, "reason": "repetition"}
