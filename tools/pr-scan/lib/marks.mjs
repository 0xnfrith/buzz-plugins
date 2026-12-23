// The reviewers' marks. Each reported line has a reader: the pull request's reviewer writes "Scan right: <rule> <where>" or "Scan wrong: <rule> <where>" in the review. Counted over the last 100 merged pull requests,
// they say which rule may start to block (right every time) and which is dropped (wrong more than once).
const QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:MERGED,last:100,orderBy:{field:CREATED_AT,direction:ASC}){nodes{mergedAt reviews(last:20){nodes{body}}}}}}';

// The last 100 merged pull requests, each with its time and the texts of its reviews, in one request; null when GitHub does not give them.
export async function reviewsOf(env, ask = fetch) {
  const [owner, name] = env.GITHUB_REPOSITORY.split('/');
  try {
    const r = await ask(`${env.GITHUB_API_URL ?? 'https://api.github.com'}/graphql`, { method: 'POST', signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables: { owner, name } }) });
    const nodes = r.ok ? (await r.json()).data?.repository?.pullRequests?.nodes : null;
    return Array.isArray(nodes) ? nodes.map((p) => ({ merged: Date.parse(p.mergedAt), texts: p.reviews.nodes.map((x) => x.body) })) : null;
  } catch {
    return null;
  }
}

export function countMarks(pulls) {
  const marks = new Map();
  for (const { texts } of pulls) {
    // a line that is said again, in the same review or in a later one of the same pull request, is one mark
    for (const l of new Set([...texts.join('\n').matchAll(/^[\s>*-]*`?Scan (right|wrong): ([a-z]+\/[a-z0-9-]+) ([^\s`]+)/gm)].map((m) => `${m[1]} ${m[2]} ${m[3]}`))) {
      const [mark, rule] = l.split(' ');
      if (!marks.has(rule)) marks.set(rule, { right: 0, wrong: 0 });
      marks.get(rule)[mark]++;
    }
  }
  return new Map([...marks].sort(([a], [b]) => (a < b ? -1 : 1)));
}

// What the marks say must change. `whole`: all 100 pull requests were scanned, so "right every time" is said of 100 merges and not of the first few.
export function dueOf(marks, settings, whole) {
  const due = [];
  for (const [id, { right, wrong }] of marks) {
    const [check, rule] = id.split('/');
    if (settings.dropped(check, rule)) continue;
    if (wrong > 1) due.push(`${id} was wrong ${wrong} times in the last 100 merges: it is to be dropped`);
    else if (wrong > 0 && settings.blocks(check, rule)) due.push(`${id} was wrong once and blocks: it is to report only`);
    else if (whole && wrong === 0 && right > 0 && check !== 'keys-in-tests' && !settings.blocks(check, rule) && !settings.never(check, rule)) due.push(`${id} was right each of ${right} times in the last 100 merges: it may block`);
  }
  return due;
}
