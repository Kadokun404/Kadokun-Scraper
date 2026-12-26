// Pure fetch() Deezer public metadata scraper (no import, no require, no external dependencies).
// Only fetches public webpage metadata and Deezer's official public catalog API (no audio/DRM downloads).
//
// Usage (Node 18+):
//   node scraper/music/deezer.js > scraper/music/deezer.json
//   node scraper/music/deezer.js charts 25 > scraper/music/charts.json
//   node scraper/music/deezer.js genres > scraper/music/genres.json
//   node scraper/music/deezer.js homepage > scraper/music/homepage.json
//   node scraper/music/deezer.js search track "bohemian rhapsody" 10
//   node scraper/music/deezer.js track 3135556
//   node scraper/music/deezer.js album 302127
//   node scraper/music/deezer.js artist 27
//   node scraper/music/deezer.js playlist 908622995

const DEEZER_HOME_URL = "https://www.deezer.com/us/";
const DEEZER_API_BASE = "https://api.deezer.com";
const REQUEST_HEADERS = {
  "User-Agent": "DeezerMetadataScraper/1.0",
  Accept: "application/json, text/html;q=0.9",
};

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function stripTags(html) {
  return decodeEntities(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttributes(tag) {
  const attrs = {};
  const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = attrRegex.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: REQUEST_HEADERS });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const data = await res.json();
  if (data && data.error) {
    throw new Error(`Deezer API error (${data.error.code}): ${data.error.message}`);
  }
  return data;
}

async function fetchText(url) {
  const res = await fetch(url, { headers: REQUEST_HEADERS });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return {
    finalUrl: res.url || url,
    status: res.status,
    contentType: res.headers.get("content-type") || "",
    text: await res.text(),
  };
}

function normalizeTrack(t) {
  return {
    id: t.id,
    title: t.title,
    title_short: t.title_short,
    link: t.link,
    duration_sec: t.duration,
    rank: t.rank,
    position: t.position ?? null,
    explicit_lyrics: Boolean(t.explicit_lyrics),
    artist: t.artist
      ? { id: t.artist.id, name: t.artist.name, link: t.artist.link }
      : null,
    album: t.album
      ? {
          id: t.album.id,
          title: t.album.title,
          cover_medium: t.album.cover_medium || null,
          cover_big: t.album.cover_big || null,
        }
      : null,
  };
}

function normalizeAlbum(a) {
  return {
    id: a.id,
    title: a.title,
    link: a.link,
    cover_medium: a.cover_medium || null,
    cover_big: a.cover_big || null,
    record_type: a.record_type || null,
    explicit_lyrics: Boolean(a.explicit_lyrics),
    position: a.position ?? null,
    artist: a.artist
      ? { id: a.artist.id, name: a.artist.name, link: a.artist.link }
      : null,
  };
}

function normalizeArtist(a) {
  return {
    id: a.id,
    name: a.name,
    link: a.link,
    picture_medium: a.picture_medium || null,
    picture_big: a.picture_big || null,
    position: a.position ?? null,
    nb_fan: a.nb_fan ?? null,
    nb_album: a.nb_album ?? null,
  };
}

function normalizePlaylist(p) {
  return {
    id: p.id,
    title: p.title,
    link: p.link,
    nb_tracks: p.nb_tracks ?? null,
    public: p.public ?? null,
    picture_medium: p.picture_medium || null,
    user: p.user ? { id: p.user.id, name: p.user.name } : null,
  };
}

function normalizePodcast(p) {
  return {
    id: p.id,
    title: p.title,
    description: p.description || "",
    link: p.link,
    fans: p.fans ?? null,
    picture_medium: p.picture_medium || null,
  };
}

async function scrapeHomepage(url = DEEZER_HOME_URL) {
  const { finalUrl, status, contentType, text: html } = await fetchText(url);

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : null;

  const meta = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = parseAttributes(tag);
    const key = attrs.property || attrs.name || attrs["http-equiv"];
    if (key && attrs.content !== undefined) {
      meta[key] = attrs.content;
    }
  }

  const jsonLd = [];
  const ldRegex = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch;
  while ((ldMatch = ldRegex.exec(html)) !== null) {
    try {
      jsonLd.push(JSON.parse(ldMatch[1].trim()));
    } catch (_) {
      // Ignore malformed JSON-LD blocks
    }
  }

  const headings = { h1: [], h2: [] };
  for (const level of ["h1", "h2"]) {
    const hRegex = new RegExp(`<${level}\\b[^>]*>([\\s\\S]*?)<\\/${level}>`, "gi");
    let hMatch;
    while ((hMatch = hRegex.exec(html)) !== null) {
      const cleaned = stripTags(hMatch[1]);
      if (cleaned) headings[level].push(cleaned);
    }
  }

  const linkMap = new Map();
  const aRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let aMatch;
  while ((aMatch = aRegex.exec(html)) !== null) {
    const attrs = parseAttributes(aMatch[1]);
    const href = (attrs.href || "").trim();
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) continue;
    let absolute;
    try {
      absolute = new URL(href, finalUrl).href;
    } catch (_) {
      continue;
    }
    if (!linkMap.has(absolute)) {
      linkMap.set(absolute, { text: stripTags(aMatch[2]), url: absolute });
    }
  }

  return {
    source_url: url,
    final_url: finalUrl,
    status,
    content_type: contentType,
    html_length: html.length,
    title,
    meta,
    headings,
    json_ld: jsonLd,
    links: Array.from(linkMap.values()),
  };
}

async function getCharts(limit = 25) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
  const data = await fetchJson(`${DEEZER_API_BASE}/chart?limit=${safeLimit}`);
  return {
    source: `${DEEZER_API_BASE}/chart?limit=${safeLimit}`,
    tracks: (data.tracks?.data || []).map(normalizeTrack),
    albums: (data.albums?.data || []).map(normalizeAlbum),
    artists: (data.artists?.data || []).map(normalizeArtist),
    playlists: (data.playlists?.data || []).map(normalizePlaylist),
    podcasts: (data.podcasts?.data || []).map(normalizePodcast),
  };
}

async function getGenres() {
  const data = await fetchJson(`${DEEZER_API_BASE}/genre`);
  return {
    source: `${DEEZER_API_BASE}/genre`,
    genres: (data.data || []).map((g) => ({
      id: g.id,
      name: g.name,
      picture_medium: g.picture_medium || null,
    })),
  };
}

async function searchCatalog(type = "track", query = "", limit = 15) {
  const allowed = ["track", "album", "artist", "playlist", "podcast"];
  if (!allowed.includes(type)) {
    throw new Error(`Invalid search type "${type}". Use one of: ${allowed.join(", ")}`);
  }
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 15));
  const url = `${DEEZER_API_BASE}/search/${type}?q=${encodeURIComponent(query)}&limit=${safeLimit}`;
  const data = await fetchJson(url);
  const normalizers = {
    track: normalizeTrack,
    album: normalizeAlbum,
    artist: normalizeArtist,
    playlist: normalizePlaylist,
    podcast: normalizePodcast,
  };
  return {
    source: url,
    query,
    type,
    total: data.total ?? null,
    results: (data.data || []).map(normalizers[type]),
  };
}

async function getTrack(id) {
  const data = await fetchJson(`${DEEZER_API_BASE}/track/${encodeURIComponent(id)}`);
  return {
    source: `${DEEZER_API_BASE}/track/${encodeURIComponent(id)}`,
    ...normalizeTrack(data),
    release_date: data.release_date || null,
    bpm: data.bpm ?? null,
    isrc: data.isrc || null,
  };
}

async function getAlbum(id) {
  const data = await fetchJson(`${DEEZER_API_BASE}/album/${encodeURIComponent(id)}`);
  return {
    source: `${DEEZER_API_BASE}/album/${encodeURIComponent(id)}`,
    ...normalizeAlbum(data),
    release_date: data.release_date || null,
    nb_tracks: data.nb_tracks ?? null,
    duration_sec: data.duration ?? null,
    label: data.label || null,
    genres: (data.genres?.data || []).map((g) => ({ id: g.id, name: g.name })),
    tracks: (data.tracks?.data || []).map(normalizeTrack),
  };
}

async function getArtist(id) {
  const data = await fetchJson(`${DEEZER_API_BASE}/artist/${encodeURIComponent(id)}`);
  return {
    source: `${DEEZER_API_BASE}/artist/${encodeURIComponent(id)}`,
    ...normalizeArtist(data),
  };
}

async function getPlaylist(id) {
  const data = await fetchJson(`${DEEZER_API_BASE}/playlist/${encodeURIComponent(id)}`);
  return {
    source: `${DEEZER_API_BASE}/playlist/${encodeURIComponent(id)}`,
    ...normalizePlaylist(data),
    description: data.description || "",
    fans: data.fans ?? null,
    tracks: (data.tracks?.data || []).map(normalizeTrack),
  };
}

async function scrapeDeezer(chartLimit = 25) {
  const [homepage, charts, genres] = await Promise.all([
    scrapeHomepage(),
    getCharts(chartLimit),
    getGenres(),
  ]);
  return {
    scraped_at: new Date().toISOString(),
    homepage,
    charts,
    genres,
  };
}

const api = {
  scrapeDeezer,
  scrapeHomepage,
  getCharts,
  getGenres,
  searchCatalog,
  getTrack,
  getAlbum,
  getArtist,
  getPlaylist,
};

if (typeof globalThis !== "undefined") {
  globalThis.deezerScraper = api;
}

if (typeof process !== "undefined" && Array.isArray(process.argv)) {
  const [cmd = "all", arg1, arg2, arg3] = process.argv.slice(2);
  (async () => {
    let result;
    switch (cmd) {
      case "all":
        result = await scrapeDeezer(arg1 ? Number(arg1) : 25);
        break;
      case "homepage":
        result = await scrapeHomepage(arg1 || DEEZER_HOME_URL);
        break;
      case "charts":
        result = await getCharts(arg1 ? Number(arg1) : 25);
        break;
      case "genres":
        result = await getGenres();
        break;
      case "search":
        if (!arg2) {
          throw new Error("Usage: node scraper/music/deezer.js search <type> <query> [limit]");
        }
        result = await searchCatalog(arg1, arg2, arg3 ? Number(arg3) : 15);
        break;
      case "track":
        if (!arg1) throw new Error("Usage: node scraper/music/deezer.js track <id>");
        result = await getTrack(arg1);
        break;
      case "album":
        if (!arg1) throw new Error("Usage: node scraper/music/deezer.js album <id>");
        result = await getAlbum(arg1);
        break;
      case "artist":
        if (!arg1) throw new Error("Usage: node scraper/music/deezer.js artist <id>");
        result = await getArtist(arg1);
        break;
      case "playlist":
        if (!arg1) throw new Error("Usage: node scraper/music/deezer.js playlist <id>");
        result = await getPlaylist(arg1);
        break;
      default:
        throw new Error(`Unknown command "${cmd}".`);
    }
    console.log(JSON.stringify(result, null, 2));
  })().catch((err) => {
    console.error(JSON.stringify({ error: err.message }));
    process.exitCode = 1;
  });
}
