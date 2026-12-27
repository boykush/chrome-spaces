const ORIGIN = "https://github.com";
export const GITHUB = { origins: [`${ORIGIN}/*`] };
const QUERIES = { review: "review-requested:@me", mine: "author:@me" };
// 一覧の応答にはレビューの結果がないので、自分の PR だけ結果ごとに検索し直して見分ける。
const DECISIONS = { approved: "author:@me review:approved", changes: "author:@me review:changes_requested" };

function pull(url, title) {
  const { origin, pathname } = new URL(url, ORIGIN);
  const [, repo, number] = pathname.match(/^\/[^/]+\/([^/]+)\/pull\/(\d+)/) ?? [];
  if (origin !== ORIGIN || !repo) throw new Error(`Unexpected pull request URL: ${url}`);
  return { url: origin + pathname, title: title.trim(), ref: `${repo}#${number}` };
}

// 一覧に並べるのは1ページ分だけで、総数は別に読む。
const LIMIT = 25;

// 公開された API ではないので、知らない形なら空の一覧にせず失敗として扱う。
function parse(text) {
  if (text.trimStart().startsWith("{")) {
    const { results, pageInfo } = JSON.parse(text).payload.pullsDashboardSurfaceContentRoute;
    return page(results.map((pr) => pull(pr.permalink, pr.title)), pageInfo?.totalCount);
  }
  const doc = new DOMParser().parseFromString(text, "text/html");
  const links = [...doc.querySelectorAll('a[data-hovercard-type="pull_request"][id^="issue_"]')];
  if (!links.length && !doc.querySelector(".blankslate")) throw new Error("Unexpected pull request page");
  // 検索に is:open を付けているので、選ばれているのは「61 Open」のような見出し。
  const [, total] = doc.querySelector(".table-list-header-toggle .selected")?.textContent.match(/([\d,]+)\s+Open/) ?? [];
  return page(links.map((link) => pull(link.getAttribute("href"), link.textContent)), total && Number(total.replaceAll(",", "")));
}

// 総数を読めなくても一覧は出し、途中までの件数を総数のようには見せない。
function page(items, total) {
  const count = Number.isInteger(total) ? total : items.length < LIMIT ? items.length : `${LIMIT}+`;
  return { items: items.slice(0, LIMIT), count };
}

async function search(query) {
  const url = new URL("/pulls", ORIGIN);
  url.searchParams.set("q", `is:pr is:open archived:false sort:updated-desc ${query}`);
  const response = await fetch(url, { headers: { Accept: "application/json,text/html" }, credentials: "include", cache: "no-store" });
  // 未ログインだと、JSON では 404、HTML ではログイン画面への転送になる。
  if (response.status === 404 || new URL(response.url).pathname === "/login") return null;
  if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
  return parse(await response.text());
}

// トークンは持たず、ブラウザのログインで PR 一覧のページを読む。
export async function updatePulls() {
  const { pulls } = await chrome.storage.session.get({ pulls: {} });
  const at = Date.now();
  try {
    const [review, mine, ...decided] = await Promise.all([QUERIES.review, QUERIES.mine, ...Object.values(DECISIONS)].map(search));
    const status = review && mine ? "ok" : "login";
    const decisions = new Map(Object.keys(DECISIONS).flatMap((decision, i) => (decided[i]?.items ?? []).map(({ url }) => [url, decision])));
    const marked = (mine?.items ?? []).map((pr) => ({ ...pr, decision: decisions.get(pr.url) }));
    const counts = { review: review?.count, mine: mine?.count };
    await chrome.storage.session.set({ pulls: { at, status, review: review?.items ?? [], mine: marked, counts } });
  } catch (error) {
    console.error(error);
    await chrome.storage.session.set({ pulls: { review: [], mine: [], ...pulls, at, status: "error" } });
  }
}
