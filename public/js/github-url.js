// The one metadata field with a required shape: `github-url`, the game's
// public source repository.
//
// The same pattern the Jungle Arena's admission applies
// (arena/src/loader/metadata.ts in jungle-leaderboard), and the same rule as
// `jungle_game::metadata::is_github_repo_url` in Rust: https://github.com/,
// an owner, a repository, and at most one trailing slash. Used by the
// conformance host's admission check #6, and by the site before it puts the
// URL into an `href`.

export const GITHUB_REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+\/?$/;

/** The URL if it is a GitHub repository URL, otherwise `null`. */
export function safeGithubUrl(value) {
  return typeof value === 'string' && GITHUB_REPO_URL.test(value) ? value : null;
}

/**
 * Point `anchor` at the repository, or show a dash and no link when the URL is
 * not one. The URL comes from the engine's own metadata, but it still never
 * reaches an href unchecked.
 */
export function setGithubLink(anchor, value) {
  const url = safeGithubUrl(value);
  anchor.textContent = url ?? '—';
  if (url) anchor.href = url;
  else anchor.removeAttribute('href');
}
