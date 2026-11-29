// The brief's naming rules, applied to an entrant's own info().
//
// The identity values themselves live in one place, the constants in
// rust/crates/jungle-game/src/metadata.rs, and reach JavaScript only through a
// built component's info() (or the manifest written from it). These functions
// derive the two names the brief builds from them:
//
//   title     `<model> · <code-agent>`, plus ` · <model-platform>` when the
//             platform is neither empty nor `official`; each part trimmed,
//             never slugified, no version. (metadata.rs composes info().title
//             by the same rule; the Arena tests check the two agree.)
//   filename  `<model>-<code-agent>[-<model-platform>]-<version>.wasm`: each
//             part lowercased, every run of characters outside a-z0-9 one
//             hyphen, hyphens trimmed at the edges; the version keeps its dots;
//             the platform segment follows the title's rule.

export const OFFICIAL_PLATFORM = 'official';
export const TITLE_SEPARATOR = ' · ';

/** The platform as the title and the filename show it, or null. */
export function titledPlatform(platform = '') {
  const p = String(platform ?? '').trim();
  return p && p !== OFFICIAL_PLATFORM ? p : null;
}

/** The brief's title for an identity ({ model, codeAgent, modelPlatform }). */
export function composeTitle({ model, codeAgent, modelPlatform = '' }) {
  const parts = [String(model).trim(), String(codeAgent).trim()];
  const platform = titledPlatform(modelPlatform);
  if (platform) parts.push(platform);
  return parts.join(TITLE_SEPARATOR);
}

/** One filename segment: lowercase, runs outside a-z0-9 to one hyphen, trimmed. */
export function slugSegment(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** The filename without its version: `<model>-<code-agent>[-<platform>]`. */
export function releaseStem({ model, codeAgent, modelPlatform = '' }) {
  const parts = [model, codeAgent];
  const platform = titledPlatform(modelPlatform);
  if (platform) parts.push(platform);
  const segments = parts.map(slugSegment);
  if (segments.some((s) => !s)) {
    throw new Error(`identity ${JSON.stringify(parts)} has a part with nothing to slug`);
  }
  return segments.join('-');
}

/** The Arena entrant's release filename for an info() record. */
export function releaseFileName(meta) {
  const version = String(meta.gameVersion ?? '').trim();
  if (!/^[0-9A-Za-z.+-]+$/.test(version)) throw new Error(`bad game-version ${JSON.stringify(version)}`);
  return `${releaseStem(meta)}-${version}.wasm`;
}
