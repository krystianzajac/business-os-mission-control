// Is demo mode there? A production deployment leaves the fixtures out, and a static server may answer a missing file with a page.
const FILES = [['fixtures/demo.js', /^(text|application)\/javascript$/], ['fixtures/directory.json', /^application\/json$/]];

/** True only when both files are answered, not redirected, and are what they should be. */
export async function demoPresent(get) {
  try {
    const all = await Promise.all(FILES.map(([u]) => get(u, { method: 'HEAD' })));
    return all.every((r, i) => r.status === 200 && !r.redirected && FILES[i][1].test((r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()));
  } catch { return false; }
}
