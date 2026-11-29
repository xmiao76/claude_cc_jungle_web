//! The brief's portable conformance cases, run through the wire layer.
//!
//! Reads `tests/fixtures/desktop-jungle-v2-cases.json`, the one copy of the
//! expected results that the Python oracle, the JavaScript referee and the
//! Arena component's tests also read.

use jungle_game::adjudicate::{apply, legal_moves};
use jungle_game::wire::{PlyMove, Snapshot, WirePiece, ANIMALS};
use jungle_game::{Phase, Side};
use serde_json::Value;

fn fixtures() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../tests/fixtures/desktop-jungle-v2-cases.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixture file"))
        .expect("fixture json")
}

fn piece(label: &str) -> WirePiece {
    let (side, animal) = label.split_once(':').expect("side:animal");
    WirePiece {
        owner: Side::parse(side).expect("side"),
        rank: ANIMALS.iter().position(|a| *a == animal).expect("animal") as u8 + 1,
    }
}

/// A sparse position, Red to move, with the canonical terrain.
fn sparse(board: &Value, quiet: u32) -> Snapshot {
    let mut s = Snapshot::opening(Side::Red);
    s.board = vec![None; 63];
    for (square, label) in board.as_object().unwrap() {
        s.board[square.parse::<usize>().unwrap()] = Some(piece(label.as_str().unwrap()));
    }
    s.no_capture_plies = quiet;
    s
}

fn pair(v: &Value) -> PlyMove {
    PlyMove::new(v[0].as_u64().unwrap() as u8, v[1].as_u64().unwrap() as u8)
}

#[test]
fn legality_cases() {
    let f = fixtures();
    let cases = f["legality"]["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 23);
    for c in cases {
        let name = c[0].as_str().unwrap();
        let s = sparse(&c[1], 0);
        let legal = legal_moves(&s.position().unwrap());
        assert_eq!(
            legal.contains(&pair(&c[2])),
            c[3].as_bool().unwrap(),
            "case {name}"
        );
    }
}

#[test]
fn adjudication_cases() {
    let f = fixtures();
    let cases = f["adjudication"]["cases"].as_array().unwrap();
    assert!(cases.iter().any(|c| c["reason"] == "repetition"));
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let mut s = sparse(&c["board"], c["quietBefore"].as_u64().unwrap() as u32);
        let moves = c["moves"].as_array().unwrap();
        for (i, m) in moves.iter().enumerate() {
            assert_eq!(s.status, Phase::Playing, "{name}: over before ply {i}");
            s = apply(&s, pair(m)).unwrap_or_else(|e| panic!("{name} ply {i}: {e}"));
        }
        assert_eq!(
            s.no_capture_plies as u64,
            c["quietAfter"].as_u64().unwrap(),
            "{name}"
        );
        // Every commit adds exactly one history item and one revision.
        assert_eq!(s.history.len(), moves.len(), "{name}");
        assert_eq!(s.rev as u64, c["rev"].as_u64().unwrap(), "{name}");
        assert_eq!(s.status.name(), c["status"].as_str().unwrap(), "{name}");
        assert_eq!(s.winner.map(Side::name), c["winner"].as_str(), "{name}");
        assert_eq!(s.reason, c["reason"].as_str().unwrap(), "{name}");
        // to-play passes to the opponent, terminal snapshots included.
        assert_eq!(s.to_play.name(), c["toPlay"].as_str().unwrap(), "{name}");
    }
}

#[test]
fn opening_handshake() {
    let f = fixtures();
    let o = &f["opening"];
    for (side, squares) in o["layout"].as_object().unwrap() {
        let s = Snapshot::opening(Side::Red);
        for (animal, square) in squares.as_object().unwrap() {
            let p = s.board[square.as_u64().unwrap() as usize].expect("occupied");
            assert_eq!(p.owner.name(), side);
            assert_eq!(p.animal(), animal);
        }
    }

    let red = Snapshot::opening(Side::Red);
    let legal = legal_moves(&red.position().unwrap());
    assert_eq!(legal.len() as u64, o["legalCount"].as_u64().unwrap());
    assert_eq!(legal[0], pair(&o["redFirst"]["index0"]));
    assert_eq!(legal[23], pair(&o["redFirst"]["index23"]));

    let blue = Snapshot::opening(Side::Blue);
    let blue_legal = legal_moves(&blue.position().unwrap());
    assert_eq!(blue_legal.len() as u64, o["legalCount"].as_u64().unwrap());
    assert_eq!(blue_legal[0], pair(&o["blueFirst"]["index0"]));

    let a = &o["afterRedIndex0"];
    let s1 = apply(&red, legal[0]).unwrap();
    assert_eq!(s1.rev as u64, a["rev"].as_u64().unwrap());
    for sq in a["empty"].as_array().unwrap() {
        assert_eq!(s1.board[sq.as_u64().unwrap() as usize], None);
    }
    for (sq, label) in a["occupied"].as_object().unwrap() {
        assert_eq!(
            s1.board[sq.parse::<usize>().unwrap()],
            Some(piece(label.as_str().unwrap()))
        );
    }
    assert_eq!(
        s1.no_capture_plies as u64,
        a["noCapturePlies"].as_u64().unwrap()
    );
    let hist: Vec<PlyMove> = a["history"].as_array().unwrap().iter().map(pair).collect();
    assert_eq!(s1.history, hist);
    assert_eq!(s1.to_play.name(), a["toPlay"].as_str().unwrap());
    assert_eq!(s1.status, Phase::Playing);
}
