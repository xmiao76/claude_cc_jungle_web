//! Every search constant, by name, so any of them can be overridden in a match
//! (`jungle-lab match --a new:rfp_margin=90`) or tuned (`jungle-lab spsa`).
//! What was measured, and what it was worth, is in `rust/STRENGTH.md`.

/// One tunable: its name, default, and the range a tuner may explore.
#[derive(Clone, Copy, Debug)]
pub struct Tunable {
    pub name: &'static str,
    pub default: i32,
    pub min: i32,
    pub max: i32,
}

macro_rules! params {
    ($($(#[$doc:meta])* $name:ident = $default:expr, $min:expr, $max:expr;)*) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub struct Params {
            $($(#[$doc])* pub $name: i32,)*
        }

        impl Default for Params {
            fn default() -> Params {
                Params { $($name: $default,)* }
            }
        }

        impl Params {
            pub const TUNABLES: &'static [Tunable] = &[
                $(Tunable { name: stringify!($name), default: $default, min: $min, max: $max },)*
            ];

            pub fn get(&self, name: &str) -> Option<i32> {
                match name {
                    $(stringify!($name) => Some(self.$name),)*
                    _ => None,
                }
            }

            pub fn set(&mut self, name: &str, value: i32) -> bool {
                match name {
                    $(stringify!($name) => self.$name = value,)*
                    _ => return false,
                }
                true
            }
        }
    };
}

params! {
    /// Initial half-width of the aspiration window.
    asp_delta = 24, 5, 100;
    asp_min_depth = 4, 2, 8;

    /// Reverse futility: fail high when this far above beta, per ply of depth.
    rfp_margin = 70, 20, 200;
    rfp_improving = 50, 0, 150;
    rfp_depth = 7, 0, 12;
    /// Razoring: drop to captures only when this far below alpha, per ply.
    razor_margin = 220, 60, 600;
    razor_depth = 3, 0, 6;

    /// Null move: base reduction, depth divisor, eval-over-beta divisor.
    nmp_base = 3, 1, 6;
    nmp_div = 4, 2, 10;
    nmp_eval_div = 180, 60, 500;
    nmp_depth = 3, 1, 8;
    /// Withheld with fewer own pieces than this: zugzwang is common in Jungle.
    nmp_pieces = 3, 1, 9;

    /// Internal reduction of nodes with no table move, from this depth.
    iir_depth = 4, 2, 20;

    /// Late-move pruning: quiet moves tried is `lmp_base + depth^2 * lmp_mult / 100`.
    lmp_base = 4, 0, 12;
    lmp_mult = 100, 20, 300;
    lmp_depth = 6, 0, 12;
    /// Futility: skip quiets when eval + base + depth * mult stays below alpha.
    fut_base = 110, 0, 300;
    fut_mult = 80, 20, 250;
    fut_depth = 6, 0, 10;
    /// Skip quiets whose history is below `-hist_prune * depth`.
    hist_prune = 3000, 500, 10000;
    hist_prune_depth = 4, 0, 8;
    /// Skip captures losing more than this per ply, and quiets that hang a piece.
    see_capture = 90, 10, 300;
    see_quiet = 60, 5, 300;
    see_depth = 6, 0, 10;

    /// Late-move reductions, in 1/1024 ply: `base + ln(depth) * ln(index) * mult`.
    lmr_base = 512, 0, 2048;
    lmr_mult = 480, 100, 1000;
    lmr_depth = 3, 2, 5;
    lmr_index = 2, 1, 5;
    lmr_pv = 1024, 0, 2048;
    lmr_cut = 1024, 0, 2560;
    lmr_improving = 512, 0, 1536;
    lmr_capture = 1024, 0, 2048;
    lmr_history = 8192, 2048, 32768;

    /// Singular extension: a table move much better than every alternative is
    /// searched deeper; one that is not alone prunes the node.
    se_depth = 6, 3, 12;
    se_margin = 24, 4, 80;
    se_double = 30, 4, 200;

    /// Extend a forced reply to a den threat by this much, in 1/1024 ply.
    threat_ext = 1024, 0, 1024;

    /// Quiescence: skip captures that cannot reach alpha even if free.
    delta_margin = 180, 40, 500;

    /// History bonus: `min(mult * depth, max)`.
    hist_mult = 160, 40, 400;
    hist_max = 1600, 400, 4000;
    /// Weight of the continuation histories in ordering, in 1/128.
    cont_weight = 128, 0, 256;

    /// How far the correction history may move an evaluation, in 1/128.
    corr_weight = 64, 0, 192;

    /// Exchange values. Neural evaluation does not need them; ordering does.
    pv_rat = 420, 100, 900;
    pv_cat = 150, 50, 500;
    pv_dog = 200, 50, 600;
    pv_wolf = 260, 50, 700;
    pv_leopard = 330, 100, 900;
    pv_tiger = 620, 200, 1100;
    pv_lion = 700, 200, 1200;
    pv_elephant = 700, 200, 1200;

    /// Score of a draw for the side the search plays for, negated.
    contempt = 0, -200, 200;
}

impl Params {
    /// Exchange value by rank, 1 (rat) to 8 (elephant); index 0 unused.
    pub fn piece_values(&self) -> [i32; 9] {
        [
            0,
            self.pv_rat,
            self.pv_cat,
            self.pv_dog,
            self.pv_wolf,
            self.pv_leopard,
            self.pv_tiger,
            self.pv_lion,
            self.pv_elephant,
        ]
    }

    /// Apply `name=value,name=value`. Reports the first bad token.
    pub fn apply(&mut self, spec: &str) -> Result<(), String> {
        for token in spec.split(',').map(str::trim).filter(|t| !t.is_empty()) {
            let (name, value) = token
                .split_once('=')
                .ok_or_else(|| format!("expected name=value, got {token:?}"))?;
            let value = value
                .parse()
                .map_err(|_| format!("bad value {value:?} for {name}"))?;
            if !self.set(name, value) {
                return Err(format!("unknown parameter {name:?}"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_default_lies_in_its_range_and_round_trips() {
        let mut p = Params::default();
        for t in Params::TUNABLES {
            assert!(t.min <= t.default && t.default <= t.max, "{}", t.name);
            assert_eq!(p.get(t.name), Some(t.default));
            assert!(p.set(t.name, t.max));
            assert_eq!(p.get(t.name), Some(t.max));
        }
    }

    #[test]
    fn overrides_apply_and_reject() {
        let mut p = Params::default();
        p.apply("rfp_margin=90, se_depth=8").unwrap();
        assert_eq!((p.rfp_margin, p.se_depth), (90, 8));
        assert!(p.apply("nonsense=1").is_err());
        assert!(p.apply("rfp_margin=x").is_err());
        assert!(p.apply("rfp_margin").is_err());
    }
}
