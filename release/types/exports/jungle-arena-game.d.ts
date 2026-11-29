/** @module Interface jungle:arena/game@1.0.0 **/
export function info(): Metadata;
export function init(config: Settings): void;
export function chooseMove(state: Snapshot, legal: Array<PlyMove>, nodeBudget: number): number;
export function render(state: Snapshot, flipped: boolean, progress: number): void;
/**
 * # Variants
 * 
 * ## `"red"`
 * 
 * ## `"blue"`
 */
export type Side = "red" | "blue";
/**
 * # Variants
 * 
 * ## `"rat"`
 * 
 * ## `"cat"`
 * 
 * ## `"dog"`
 * 
 * ## `"wolf"`
 * 
 * ## `"leopard"`
 * 
 * ## `"tiger"`
 * 
 * ## `"lion"`
 * 
 * ## `"elephant"`
 */
export type Animal = "rat" | "cat" | "dog" | "wolf" | "leopard" | "tiger" | "lion" | "elephant";
/**
 * # Variants
 * 
 * ## `"easy"`
 * 
 * ## `"medium"`
 * 
 * ## `"hard"`
 */
export type Level = "easy" | "medium" | "hard";
/**
 * # Variants
 * 
 * ## `"playing"`
 * 
 * ## `"won"`
 * 
 * ## `"drawn"`
 * 
 * ## `"forfeited"`
 */
export type Phase = "playing" | "won" | "drawn" | "forfeited";
export interface Metadata {
  title: string,
  gameVersion: string,
  model: string,
  codeAgent: string,
  modelPlatform: string,
  githubUrl: string,
  engineVersion: string,
  runtime: string,
  rulesId: string,
  rulesDigest: string,
}
export interface Settings {
  seat: Side,
  difficulty: Level,
  seed: number,
}
export interface Piece {
  owner: Side,
  kind: Animal,
}
export interface PlyMove {
  src: number,
  dst: number,
}
export interface Snapshot {
  rev: number,
  board: Array<Piece | undefined>,
  firstSide: Side,
  toPlay: Side,
  history: Array<PlyMove>,
  noCapturePlies: number,
  status: Phase,
  winner?: Side,
  reason: string,
}
