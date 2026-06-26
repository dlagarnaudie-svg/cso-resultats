const express = require('express');
const fetch   = require('node-fetch');
const cheerio = require('cheerio');
const cors    = require('cors');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,*/*',
  'Accept-Language': 'fr-FR,fr;q=0.9',
  'Referer': 'https://ffecompet.ffe.com/',
};

async function ffeFetch(url) {
  const r = await fetch(url, { headers: HEADERS, redirect: 'follow' });
  return { status: r.status, text: await r.text() };
}

// ── Recherche cheval par nom ───────────────────────────────────
app.get('/api/ffe/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.status(400).json({ error: 'Paramètre q requis' });

  try {
    const url = `https://ffecompet.ffe.com/SifWeb/cheval/recherche?nom=${encodeURIComponent(q)}`;
    const { status, text } = await ffeFetch(url);

    if (status !== 200) {
      return res.status(502).json({ error: `FFEcompet a répondu ${status}`, debug: { url, html: text.substring(0, 2000) } });
    }

    const $      = cheerio.load(text);
    const horses = [];

    $('table tbody tr').each((_, el) => {
      const cols  = $(el).find('td');
      if (cols.length < 2) return;
      const cells = cols.map((_, td) => $(td).text().trim()).get();
      const link  = $(el).find('a').attr('href') || '';
      const name  = cells[0];
      if (!name || name.length < 2) return;

      const yearMatch = cells.join(' ').match(/\b(19|20)\d{2}\b/);
      const birthYear = yearMatch ? parseInt(yearMatch[0]) : null;
      const sireMatch = cells.join(' ').match(/\b\d{15}\b/);

      horses.push({
        name:       name.toUpperCase(),
        birth_year: birthYear,
        age:        birthYear ? new Date().getFullYear() - birthYear : null,
        sire:       sireMatch ? sireMatch[0] : null,
        url:        link ? (link.startsWith('http') ? link : 'https://ffecompet.ffe.com' + link) : null,
      });
    });

    const unique = horses.filter((h, i, a) => a.findIndex(x => x.name === h.name) === i);
    res.json({ query: q, count: unique.length, horses: unique, debug: { url, status, html: text.substring(0, 3000) } });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Résultats CSO d'un cheval ─────────────────────────────────
app.get('/api/ffe/results', async (req, res) => {
  const { sire, name, url: horseUrl } = req.query;
  if (!sire && !name && !horseUrl) return res.status(400).json({ error: 'sire, name ou url requis' });

  try {
    const url = horseUrl
      ? decodeURIComponent(horseUrl)
      : sire
        ? `https://ffecompet.ffe.com/SifWeb/cheval/fiche?numSire=${sire}`
        : `https://ffecompet.ffe.com/SifWeb/cheval/recherche?nom=${encodeURIComponent(name)}`;

    const { status, text } = await ffeFetch(url);
    if (status !== 200) return res.status(502).json({ error: `FFEcompet a répondu ${status}`, debug: { url, html: text.substring(0, 2000) } });

    const $       = cheerio.load(text);
    const results = [];

    $('table tbody tr').each((_, el) => {
      const cols  = $(el).find('td');
      if (cols.length < 3) return;
      const cells = cols.map((_, td) => $(td).text().trim()).get();
      const link  = $(el).find('a').attr('href') || '';

      const dateMatch = cells.join('|').match(/(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
      if (!dateMatch) return;
      const date = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;

      results.push({
        date,
        event:    cells[1] || cells[2] || '—',
        location: cells[2] || cells[3] || '',
        height:   cells.find(c => c.match(/\d+\s*cm|\d+[,\.]\d+\s*m/i)) || '',
        result:   cells[cells.length - 1] || '',
        source:   'ffecompet',
        url:      link ? (link.startsWith('http') ? link : 'https://ffecompet.ffe.com' + link) : '',
      });
    });

    results.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    res.json({ horse: name || sire, count: results.length, results, debug: { url, status, html: text.substring(0, 3000) } });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/status', (_, res) => res.json({ ok: true, sources: ['ffecompet'] }));

app.listen(PORT, () => console.log(`🐴 CSO Résultats → http://localhost:${PORT}`));
