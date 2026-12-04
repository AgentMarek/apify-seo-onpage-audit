import { Actor } from 'apify';

const norm = (s) => { s = String(s).trim(); if (!s) return null; if (!/^https?:\/\//i.test(s)) s = 'https://' + s; try { return new URL(s); } catch { return null; } };
const get = async (url, opts = {}) => fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'seo-onpage-audit-actor/0.1 (+https://agentmarek.com)', accept: 'text/html,*/*' }, ...opts });
const dec = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const tagAttr = (html, re, attr) => { const m = html.match(re); if (!m) return null; const a = m[0].match(new RegExp(attr + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i')); return a ? dec(a[2] ?? a[3]) : null; };
const metaByName = (html, name) => { const tags = html.match(/<meta\b[^>]*>/gi) || []; for (const t of tags) { if (new RegExp('(name|property)\\s*=\\s*["\']' + name + '["\']', 'i').test(t)) { const c = t.match(/content\s*=\s*("([^"]*)"|'([^']*)')/i); return c ? dec(c[2] ?? c[3]) : ''; } } return null; };

async function audit(u) {
  const issues = []; let score = 100; const pen = (n, msg) => { score -= n; issues.push(msg); };
  let res, html;
  const t0 = Date.now();
  try { res = await get(u.href); html = await res.text(); } catch (e) { return { url: u.href, score: 0, grade: 'F', error: 'Fetch failed: ' + e.message, issues: ['Page unreachable'] }; }
  const ms = Date.now() - t0;
  if (res.status >= 400) pen(40, 'HTTP status ' + res.status);
  const finalUrl = res.url;
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]; const t = title ? dec(title) : null;
  if (!t) pen(15, 'Missing <title>'); else { if (t.length < 20) pen(5, 'Title very short (' + t.length + ' chars)'); if (t.length > 65) pen(5, 'Title longer than ~60 chars (' + t.length + '), may be truncated'); }
  const desc = metaByName(html, 'description');
  if (desc == null || desc === '') pen(10, 'Missing meta description'); else { if (desc.length < 70) pen(3, 'Meta description short (' + desc.length + ')'); if (desc.length > 170) pen(3, 'Meta description longer than ~160 chars (' + desc.length + ')'); }
  const h1s = (html.match(/<h1\b[\s\S]*?<\/h1>/gi) || []).map((h) => dec(h.replace(/<[^>]+>/g, '')));
  if (h1s.length === 0) pen(10, 'No <h1>'); else if (h1s.length > 1) pen(4, 'Multiple <h1> (' + h1s.length + ')');
  const canonical = tagAttr(html, /<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/i, 'href');
  if (!canonical) pen(6, 'No canonical link');
  const robots = metaByName(html, 'robots'); if (robots && /noindex/i.test(robots)) pen(30, 'Page is noindex');
  const xrt = res.headers.get('x-robots-tag'); if (xrt && /noindex/i.test(xrt)) pen(30, 'X-Robots-Tag noindex');
  if (!/<html[^>]*\blang\s*=/i.test(html)) pen(3, 'No lang attribute on <html>');
  if (!/<meta[^>]*name\s*=\s*["']viewport["']/i.test(html)) pen(8, 'No viewport meta (mobile)');
  const og = { title: metaByName(html, 'og:title'), description: metaByName(html, 'og:description'), image: metaByName(html, 'og:image') };
  if (!og.title || !og.image) pen(4, 'Incomplete Open Graph tags (og:title / og:image)');
  const imgs = html.match(/<img\b[^>]*>/gi) || []; const noAlt = imgs.filter((i) => !/\balt\s*=/i.test(i)).length;
  if (noAlt) pen(Math.min(8, noAlt), noAlt + ' of ' + imgs.length + ' images without alt');
  const jsonld = (html.match(/<script[^>]*application\/ld\+json/gi) || []).length;
  const words = dec(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')).split(' ').filter(Boolean).length;
  if (words < 150) pen(5, 'Thin content (' + words + ' words)');
  const links = (html.match(/<a\b[^>]*href\s*=/gi) || []).length;
  if (ms > 3000) pen(4, 'Slow response (' + ms + ' ms)');
  if (u.protocol !== 'https:' && !/^https:/.test(finalUrl)) pen(10, 'Not served over HTTPS');
  let robotsTxt = null, sitemap = null;
  try { const r = await get(u.origin + '/robots.txt'); if (r.ok) { const txt = await r.text(); robotsTxt = true; const sm = txt.match(/^sitemap:\s*(\S+)/im); if (sm) sitemap = sm[1]; if (/^user-agent:\s*\*[\s\S]*?^disallow:\s*\/\s*$/im.test(txt)) pen(25, 'robots.txt disallows everything for all bots'); } else robotsTxt = false; } catch { robotsTxt = false; }
  if (!robotsTxt) pen(2, 'No robots.txt');
  if (!sitemap) { try { const r = await get(u.origin + '/sitemap.xml'); if (r.ok && /<urlset|<sitemapindex/i.test(await r.text())) sitemap = u.origin + '/sitemap.xml'; } catch {} }
  if (!sitemap) pen(4, 'No sitemap found (robots.txt or /sitemap.xml)');
  score = Math.max(0, Math.min(100, score));
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  return { url: u.href, finalUrl, status: res.status, score, grade, title: t, titleLength: t ? t.length : 0, metaDescription: desc, metaDescriptionLength: desc ? desc.length : 0, h1: h1s, canonical, robots, ogTitle: og.title, ogImage: og.image, images: imgs.length, imagesMissingAlt: noAlt, jsonLdBlocks: jsonld, wordCount: words, linkCount: links, responseMs: ms, hasRobotsTxt: robotsTxt, sitemap, issues, checkedAt: new Date().toISOString() };
}

await Actor.init();
const input = (await Actor.getInput()) || {};
const urls = [...new Map((input.urls || []).map(norm).filter(Boolean).map((u) => [u.href, u])).values()].slice(0, 500);
for (const u of urls) { try { await Actor.pushData(await audit(u)); } catch (e) { await Actor.pushData({ url: u.href, error: String(e.message || e) }); } }
await Actor.exit();
