// Lê e grava as marcações no Redis (Upstash) ligado ao projeto na Vercel.
// Variáveis: KV_REST_API_URL e KV_REST_API_TOKEN (criadas pela integração) e SENHA (criada à mão).
const { createHash, timingSafeEqual } = require('crypto');

const HASH = 'meta50mil2027:marks';
const MAX_ERROS = 20, JANELA = 900; // tentativas de senha por IP a cada 15 minutos

// A integração pode criar as variáveis com um prefixo, por isso a busca pelo final do nome
const env = (...fins) => {
  for (const fim of fins) {
    const k = Object.keys(process.env).find(n => n.endsWith(fim) && process.env[n]);
    if (k) return process.env[k];
  }
};
const sha = s => createHash('sha256').update(s).digest();

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const url = env('KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL');
  const token = env('KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN');
  const senha = process.env.SENHA;
  if (!url || !token || !senha) return res.status(501).json({ error: 'nao configurado' });
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'metodo' });

  const redis = async cmds => {
    const r = await fetch(url.replace(/\/$/, '') + '/multi-exec', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(cmds),
    });
    const out = await r.json();
    if (!r.ok || !Array.isArray(out) || out.some(x => x.error)) throw new Error('redis ' + r.status);
    return out.map(x => x.result);
  };

  try {
    const erros = 'meta50mil2027:erros:' + (req.headers['x-real-ip'] || 'local');
    const [n] = await redis([['GET', erros]]);
    if (Number(n) >= MAX_ERROS) return res.status(429).json({ error: 'muitas tentativas' });

    let enviada = '';
    try { enviada = decodeURIComponent(req.headers['x-senha'] || ''); } catch (e) {}
    if (!timingSafeEqual(sha(enviada), sha(senha))) {
      if (enviada) await redis([['INCR', erros], ['EXPIRE', erros, JANELA]]);
      return res.status(401).json({ error: 'senha' });
    }

    const cmds = [];
    if (req.method === 'POST') {
      const changes = req.body && req.body.changes;
      if (!changes || typeof changes !== 'object') return res.status(400).json({ error: 'dados' });
      for (const [k, v] of Object.entries(changes)) {
        const q = /^q(\d{1,3})$/.exec(k);
        if (!q || Number(q[1]) > 131 || !(v === null || /^\d{4}-\d{2}$/.test(v)))
          return res.status(400).json({ error: 'dados' });
        cmds.push(v === null ? ['HDEL', HASH, k] : ['HSET', HASH, k, v]);
      }
    }
    cmds.push(['HGETALL', HASH]);
    const flat = (await redis(cmds)).pop() || [];
    const marks = {};
    for (let i = 0; i < flat.length; i += 2) marks[flat[i]] = flat[i + 1];
    return res.status(200).json({ marks });
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'banco' });
  }
};
