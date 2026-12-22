//! Train the evaluation network on self-play records.
//!
//! Plain mini-batch Adam on the CPU. The input layer is sparse (at most sixteen
//! of 1008 inputs are set), so a batch costs little more than adding up a few
//! rows per position, and a full run takes minutes.

use std::time::Instant;

use jungle_core::types::{GONE, NSQ};
use jungle_engine::nnue::{
    bucket_of, feature, head_len, write_network, BUCKETS, EVAL_SCALE, FT_SCALE, INPUTS, L2, L3,
};

use crate::data::{load, Record};
use crate::rng::Rng;
use crate::{default_threads, Args};

/// Weights stay where the fixed-point accumulator can hold them.
const FT_LIMIT: f32 = 1.98;

struct Shape {
    l1: usize,
    /// Offsets into the flat parameter vector.
    bias: usize,
    heads: usize,
    total: usize,
}

impl Shape {
    fn new(l1: usize) -> Shape {
        let bias = INPUTS * l1;
        let heads = bias + l1;
        Shape {
            l1,
            bias,
            heads,
            total: heads + BUCKETS * head_len(l1),
        }
    }
    fn head(&self, bucket: usize) -> usize {
        self.heads + bucket * head_len(self.l1)
    }
}

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// Per-thread scratch space.
struct Work {
    grad: Vec<f32>,
    acc: [Vec<f32>; 2],
    back: Vec<f32>,
    x: Vec<f32>,
    dx: Vec<f32>,
    loss: f64,
    hits: Vec<usize>,
}

impl Work {
    fn new(s: &Shape) -> Work {
        Work {
            grad: vec![0.0; s.total],
            acc: [vec![0.0; s.l1], vec![0.0; s.l1]],
            back: vec![0.0; s.l1],
            x: vec![0.0; s.l1],
            dx: vec![0.0; s.l1],
            loss: 0.0,
            hits: Vec::with_capacity(32),
        }
    }
}

struct Target {
    /// Evaluation units per logit in the recorded scores.
    scale: f32,
    /// Weight of the search score against the game result.
    lambda: f32,
}

impl Target {
    fn of(&self, r: &Record) -> f32 {
        let score = sigmoid(r.score as f32 / self.scale);
        self.lambda * score + (1.0 - self.lambda) * r.result as f32 * 0.5
    }
}

/// Forward and, when `learn`, backward for one record.
fn step(
    s: &Shape,
    w: &[f32],
    work: &mut Work,
    r: &Record,
    mirror: bool,
    target: f32,
    learn: bool,
) -> f32 {
    let l1 = s.l1;
    let half = l1 / 2;
    work.hits.clear();
    let mut pieces = 0;
    for slot in 0..2 {
        let view = r.stm as usize ^ slot;
        let acc = &mut work.acc[slot];
        acc.copy_from_slice(&w[s.bias..s.bias + l1]);
        for (p, &sq) in r.squares.iter().enumerate() {
            if sq == GONE {
                continue;
            }
            pieces += 1;
            let sq = if mirror { sq - sq % 7 + 6 - sq % 7 } else { sq };
            let f = feature(view, p as u8, sq);
            work.hits.push(f);
            for (a, v) in acc.iter_mut().zip(&w[f * l1..(f + 1) * l1]) {
                *a += *v;
            }
        }
        let (a, b) = acc.split_at(half);
        for ((x, a), b) in work.x[slot * half..(slot + 1) * half]
            .iter_mut()
            .zip(a)
            .zip(b)
        {
            *x = a.clamp(0.0, 1.0) * b.clamp(0.0, 1.0);
        }
    }
    let bucket = bucket_of(pieces / 2);
    let base = s.head(bucket);
    let (o_b1, o_w2) = (base + l1 * L2, base + l1 * L2 + L2);
    let (o_b2, o_w3) = (o_w2 + L2 * L3, o_w2 + L2 * L3 + L3);
    let o_b3 = o_w3 + L3;

    let mut z1 = [0f32; L2];
    z1.copy_from_slice(&w[o_b1..o_b1 + L2]);
    for (x, row) in work.x.iter().zip(w[base..o_b1].chunks_exact(L2)) {
        if *x != 0.0 {
            for (z, v) in z1.iter_mut().zip(row) {
                *z += *x * *v;
            }
        }
    }
    let mut z2 = [0f32; L3];
    z2.copy_from_slice(&w[o_b2..o_b2 + L3]);
    for (z, row) in z1.iter().zip(w[o_w2..o_b2].chunks_exact(L3)) {
        let a = z.clamp(0.0, 1.0);
        for (o, v) in z2.iter_mut().zip(row) {
            *o += a * *v;
        }
    }
    let mut out = w[o_b3];
    for (z, v) in z2.iter().zip(&w[o_w3..o_b3]) {
        out += z.clamp(0.0, 1.0) * *v;
    }
    let p = sigmoid(out);
    let error = p - target;
    work.loss += (error * error) as f64;
    if !learn {
        return out;
    }

    // Squared error on the win probability, with a little cross-entropy so a
    // confidently wrong output still has a gradient.
    let d_out = error * (2.0 * p * (1.0 - p) + 0.1);
    let g = &mut work.grad;
    g[o_b3] += d_out;
    let mut d2 = [0f32; L3];
    for j in 0..L3 {
        let a = z2[j].clamp(0.0, 1.0);
        g[o_w3 + j] += d_out * a;
        if z2[j] > 0.0 && z2[j] < 1.0 {
            d2[j] = d_out * w[o_w3 + j];
        }
    }
    for (b, d) in g[o_b2..o_b2 + L3].iter_mut().zip(&d2) {
        *b += *d;
    }
    let mut d1 = [0f32; L2];
    for i in 0..L2 {
        let a = z1[i].clamp(0.0, 1.0);
        let row = &w[o_w2 + i * L3..o_w2 + (i + 1) * L3];
        if a != 0.0 {
            for (gw, d) in g[o_w2 + i * L3..o_w2 + (i + 1) * L3].iter_mut().zip(&d2) {
                *gw += a * *d;
            }
        }
        if z1[i] > 0.0 && z1[i] < 1.0 {
            d1[i] = row.iter().zip(&d2).map(|(v, d)| v * d).sum();
        }
    }
    for (b, d) in g[o_b1..o_b1 + L2].iter_mut().zip(&d1) {
        *b += *d;
    }
    for (((x, dx), row), grow) in work
        .x
        .iter()
        .zip(work.dx.iter_mut())
        .zip(w[base..o_b1].chunks_exact(L2))
        .zip(g[base..o_b1].chunks_exact_mut(L2))
    {
        let mut sum = 0.0;
        for i in 0..L2 {
            sum += row[i] * d1[i];
            grow[i] += *x * d1[i];
        }
        *dx = sum;
    }
    let per_side = work.hits.len() / 2;
    for slot in 0..2 {
        let (a, b) = work.acc[slot].split_at(half);
        let dx = &work.dx[slot * half..(slot + 1) * half];
        for i in 0..half {
            let open_a = a[i] > 0.0 && a[i] < 1.0;
            let open_b = b[i] > 0.0 && b[i] < 1.0;
            work.back[i] = if open_a {
                dx[i] * b[i].clamp(0.0, 1.0)
            } else {
                0.0
            };
            work.back[half + i] = if open_b {
                dx[i] * a[i].clamp(0.0, 1.0)
            } else {
                0.0
            };
        }
        for (b, d) in g[s.bias..s.bias + l1].iter_mut().zip(&work.back) {
            *b += *d;
        }
        for &f in &work.hits[slot * per_side..(slot + 1) * per_side] {
            for (gw, d) in g[f * l1..(f + 1) * l1].iter_mut().zip(&work.back) {
                *gw += *d;
            }
        }
    }
    out
}

fn serialize(s: &Shape, w: &[f32]) -> Vec<u8> {
    let fixed = |v: &f32| (v * FT_SCALE).round().clamp(-32_000.0, 32_000.0) as i16;
    let ft: Vec<i16> = w[..s.bias].iter().map(fixed).collect();
    let bias: Vec<i16> = w[s.bias..s.heads].iter().map(fixed).collect();
    let heads: Vec<Vec<f32>> = (0..BUCKETS)
        .map(|b| w[s.head(b)..s.head(b) + head_len(s.l1)].to_vec())
        .collect();
    write_network(s.l1, &ft, &bias, &heads)
}

fn deserialize(s: &Shape, data: &[u8]) -> Result<Vec<f32>, String> {
    let expected = 20 + (INPUTS + 1) * s.l1 * 2 + BUCKETS * head_len(s.l1) * 4;
    if data.len() != expected {
        return Err("the starting network has another shape".into());
    }
    let split = 20 + (INPUTS + 1) * s.l1 * 2;
    let mut w: Vec<f32> = data[20..split]
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / FT_SCALE)
        .collect();
    w.extend(
        data[split..]
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
    );
    Ok(w)
}

/// The scale at which recorded scores best predict recorded results.
fn best_scale(data: &[Record]) -> f32 {
    let sample: Vec<&Record> = data.iter().step_by((data.len() / 200_000).max(1)).collect();
    let loss = |k: f32| -> f64 {
        sample
            .iter()
            .map(|r| (sigmoid(r.score as f32 / k) - r.result as f32 * 0.5).powi(2) as f64)
            .sum()
    };
    let (mut lo, mut hi) = (50.0f32, 3000.0f32);
    for _ in 0..40 {
        let (a, b) = (lo + (hi - lo) / 3.0, hi - (hi - lo) / 3.0);
        if loss(a) < loss(b) {
            hi = b;
        } else {
            lo = a;
        }
    }
    (lo + hi) / 2.0
}

pub fn run(mut args: Args) -> Result<(), String> {
    let data_path = args.text("data").ok_or("--data is required")?;
    let out = args.text("out").ok_or("--out is required")?;
    let l1: usize = args.number("width", 256)?;
    let epochs: usize = args.number("epochs", 20)?;
    let batch: usize = args.number("batch", 16_384)?;
    let lr0: f32 = args.number("lr", 0.001)?;
    let lambda: f32 = args.number("lambda", 0.7)?;
    let scale_arg: f32 = args.number("scale", 0.0)?;
    let threads: usize = args.number("threads", default_threads())?;
    let seed: u64 = args.number("seed", 1)?;
    let init = args.text("init");
    args.finish()?;

    let mut data = load(&data_path)?;
    let fitted = best_scale(&data);
    let scale = if scale_arg > 0.0 { scale_arg } else { fitted };
    println!(
        "{} positions; results fit a score scale of {fitted:.0}, using {scale:.0}",
        data.len()
    );
    // Hold out whole stretches of games, not single positions.
    let held = (data.len() / 50).min(400_000);
    let valid = data.split_off(data.len() - held);
    let target = Target { scale, lambda };

    let s = Shape::new(l1);
    let mut rng = Rng::new(seed);
    let mut w = match init {
        Some(path) => deserialize(
            &s,
            &std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?,
        )?,
        None => {
            let mut w = vec![0f32; s.total];
            let mut fill = |part: &mut [f32], bound: f32| {
                for v in part {
                    *v = (rng.unit() as f32 * 2.0 - 1.0) * bound;
                }
            };
            fill(&mut w[0..s.bias], 0.12);
            for b in 0..BUCKETS {
                let h = s.head(b);
                fill(&mut w[h..h + l1 * L2], (1.0 / l1 as f32).sqrt());
                fill(
                    &mut w[h + l1 * L2 + L2..h + l1 * L2 + L2 + L2 * L3],
                    (1.0 / L2 as f32).sqrt(),
                );
                fill(
                    &mut w[h + l1 * L2 + L2 + L2 * L3 + L3..h + head_len(l1) - 1],
                    (1.0 / L3 as f32).sqrt(),
                );
                for v in &mut w[h + l1 * L2..h + l1 * L2 + L2] {
                    *v = 0.2;
                }
            }
            for v in &mut w[s.bias..s.heads] {
                *v = 0.3;
            }
            w
        }
    };
    let (mut m, mut v) = (vec![0f32; s.total], vec![0f32; s.total]);
    let mut works: Vec<Work> = (0..threads).map(|_| Work::new(&s)).collect();
    let batches = data.len() / batch;
    let total_steps = (epochs * batches) as f32;
    let mut t = 0i32;
    let started = Instant::now();

    for epoch in 1..=epochs {
        // A full shuffle each epoch.
        for i in (1..data.len()).rev() {
            data.swap(i, rng.below(i + 1));
        }
        let mut epoch_loss = 0.0;
        for b in 0..batches {
            t += 1;
            let progress = t as f32 / total_steps;
            let warm = (t as f32 / 200.0).min(1.0);
            let lr =
                warm * lr0 * (0.01 + 0.99 * 0.5 * (1.0 + (std::f32::consts::PI * progress).cos()));
            let chunk = &data[b * batch..(b + 1) * batch];
            let per = chunk.len().div_ceil(threads);
            let coin = rng.next();
            std::thread::scope(|scope| {
                for (i, (work, part)) in works.iter_mut().zip(chunk.chunks(per)).enumerate() {
                    let (w, s, target) = (&w, &s, &target);
                    scope.spawn(move || {
                        let mut coins = Rng::new(coin ^ i as u64);
                        work.grad.fill(0.0);
                        work.loss = 0.0;
                        for r in part {
                            let mirror = coins.next() >> 63 == 1;
                            step(s, w, work, r, mirror, target.of(r), true);
                        }
                    });
                }
            });
            epoch_loss += works.iter().map(|w| w.loss).sum::<f64>();

            // Adam, sliced across threads.
            let (c1, c2) = (1.0 - 0.9f32.powi(t), 1.0 - 0.999f32.powi(t));
            let n = 1.0 / chunk.len() as f32;
            let grads: Vec<&[f32]> = works.iter().map(|w| w.grad.as_slice()).collect();
            let slice = s.total.div_ceil(threads);
            std::thread::scope(|scope| {
                for (i, ((w, m), v)) in w
                    .chunks_mut(slice)
                    .zip(m.chunks_mut(slice))
                    .zip(v.chunks_mut(slice))
                    .enumerate()
                {
                    let (grads, s) = (&grads, &s);
                    scope.spawn(move || {
                        let base = i * slice;
                        let mut sum = vec![0f32; w.len()];
                        for g in grads.iter() {
                            for (a, b) in sum.iter_mut().zip(&g[base..base + w.len()]) {
                                *a += *b;
                            }
                        }
                        for (k, g) in sum.iter().enumerate() {
                            let g = g * n;
                            m[k] = 0.9 * m[k] + 0.1 * g;
                            v[k] = 0.999 * v[k] + 0.001 * g * g;
                            w[k] -= lr * (m[k] / c1) / ((v[k] / c2).sqrt() + 1e-8);
                            if base + k < s.heads {
                                w[k] = w[k].clamp(-FT_LIMIT, FT_LIMIT);
                            }
                        }
                    });
                }
            });
        }

        let per = valid.len().div_ceil(threads).max(1);
        std::thread::scope(|scope| {
            for (work, part) in works.iter_mut().zip(valid.chunks(per)) {
                let (w, s, target) = (&w, &s, &target);
                scope.spawn(move || {
                    work.loss = 0.0;
                    for r in part {
                        step(s, w, work, r, false, target.of(r), false);
                    }
                });
            }
        });
        let used = valid.chunks(per).count();
        let held_loss =
            works[..used].iter().map(|w| w.loss).sum::<f64>() / valid.len().max(1) as f64;
        println!(
            "epoch {epoch:>3}  train {:.6}  held-out {held_loss:.6}  {:.0} s",
            epoch_loss / (batches * batch) as f64,
            started.elapsed().as_secs_f64()
        );
        std::fs::write(&out, serialize(&s, &w)).map_err(|e| format!("{out}: {e}"))?;
    }

    // The file, read back by the engine, must agree with the trainer.
    let net = jungle_engine::Network::from_bytes(&std::fs::read(&out).map_err(|e| e.to_string())?)?;
    let mut worst = 0f32;
    let mut work = Work::new(&s);
    for r in valid.iter().step_by((valid.len() / 2000).max(1)) {
        let float = step(&s, &w, &mut work, r, false, 0.0, false) * EVAL_SCALE;
        worst = worst.max((float - net.evaluate(&r.position()) as f32).abs());
    }
    println!("largest difference between trainer and engine: {worst:.1} units");
    const { assert!(NSQ == 63) };
    Ok(())
}
