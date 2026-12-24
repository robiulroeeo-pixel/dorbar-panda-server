// POST /api/image {prompt} -> {image: base64, mime, reply, provider, model}
// Tries Cloudflare Workers AI FLUX.1 schnell first (free tier). On any failure
// returns 502 so the frontend's Pollinations fallback takes over.
const MODEL = '@cf/black-forest-labs/flux-1-schnell';

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const prompt = String(body.prompt || body.message || (req.query && req.query.prompt) || '').trim();
    if (!prompt) return res.status(400).json({ error: 'prompt required' });
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!accountId || !token) throw new Error('Cloudflare env not configured');
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/run/' + MODEL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 4 })
    });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) throw new Error('Cloudflare ' + r.status + ': ' + (await r.text()).slice(0, 300));
    let image, mime = 'image/jpeg';
    if (ct.includes('application/json')) {
      const data = await r.json();
      image = data && data.result && data.result.image;
      if (!image) throw new Error('Cloudflare returned no image');
    } else {
      mime = ct.split(';')[0] || mime;
      image = Buffer.from(await r.arrayBuffer()).toString('base64');
    }
    return res.status(200).json({ image, mime, reply: 'Here is your image!', provider: 'cloudflare', model: MODEL });
  } catch (e) {
    return res.status(502).json({ error: String((e && e.message) || e) });
  }
};
