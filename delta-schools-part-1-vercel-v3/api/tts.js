import crypto from 'node:crypto';

const TRUSTED_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_VER = '130.0.2849.68';
const SEC_MS_GEC_VER = `1-${CHROMIUM_VER}`;

const ALLOWED_VOICES = new Set([
  'ar-EG-ShakirNeural',
  'ar-SA-HamedNeural',
  'ar-YE-SalehNeural',
  'ar-SY-LaithNeural',
  'ar-AE-HamdanNeural',
  'ar-KW-FahedNeural',
  'ar-JO-TaimNeural',
  'ar-QA-MoazNeural',
  'en-GB-RyanNeural',
  'en-US-ChristopherNeural',
  'en-US-RogerNeural'
]);

function generateSecMsGec() {
  let ticks = Math.floor(Date.now() / 1000) + 11644473600;
  ticks -= ticks % 300;
  ticks *= 1e7;
  return crypto
    .createHash('sha256')
    .update(`${ticks}${TRUSTED_TOKEN}`, 'ascii')
    .digest('hex')
    .toUpperCase();
}

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampParam(val, defVal) {
  const s = String(val || '').trim();
  return /^[+-]?\d{1,2}(%|Hz)$/.test(s) ? s : defVal;
}

async function synthesizeEdgeTTS(text, voice, pitch, rate) {
  let WebSocketImpl = null;
  try {
    const mod = await import('ws');
    WebSocketImpl = mod.default || mod.WebSocket;
  } catch (e) {
    return null;
  }
  if (!WebSocketImpl) return null;

  return new Promise((resolve) => {
    const reqId = crypto.randomBytes(16).toString('hex');
    const secGec = generateSecMsGec();
    const url =
      `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1` +
      `?TrustedClientToken=${TRUSTED_TOKEN}&Sec-MS-GEC=${secGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VER}&ConnectionId=${reqId}`;

    let settled = false;
    const chunks = [];
    const finish = (buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch (e) {}
      resolve(buf);
    };

    const timer = setTimeout(() => finish(null), 6500);

    let ws;
    try {
      ws = new WebSocketImpl(url, {
        headers: {
          'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
          'Pragma': 'no-cache',
          'Cache-Control': 'no-cache',
          'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_VER} Safari/537.36 Edg/${CHROMIUM_VER}`
        }
      });
    } catch (e) {
      return finish(null);
    }

    ws.on('open', () => {
      const ts = new Date().toISOString();
      const cfg =
        `X-Timestamp:${ts}\r\n` +
        `Content-Type:application/json; charset=utf-8\r\n` +
        `Path:speech.config\r\n\r\n` +
        `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`;
      ws.send(cfg);

      const xmlLang = voice.slice(0, 5);
      const ssml =
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${xmlLang}'>` +
        `<voice name='${voice}'>` +
        `<prosody pitch='${pitch}' rate='${rate}' volume='+15%'>${escapeXml(text)}</prosody>` +
        `</voice></speak>`;

      const msg =
        `X-RequestId:${reqId}\r\n` +
        `Content-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${ts}Z\r\n` +
        `Path:ssml\r\n\r\n` +
        ssml;
      ws.send(msg);
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        if (buf.length < 2) return;
        const headerLen = buf.readUInt16BE(0);
        const start = headerLen + 2;
        if (start < buf.length) {
          chunks.push(buf.subarray(start));
        }
      } else {
        const str = data.toString('utf8');
        if (str.includes('Path:turn.end')) {
          const out = Buffer.concat(chunks);
          finish(out.length > 256 ? out : null);
        }
      }
    });

    ws.on('error', () => finish(null));
    ws.on('close', () => {
      if (!settled) {
        const out = Buffer.concat(chunks);
        finish(out.length > 256 ? out : null);
      }
    });
  });
}

async function fetchStreamElementsMaleEN(text) {
  try {
    const u = `https://api.streamelements.com/kappa/v2/speech?voice=Brian&text=${encodeURIComponent(text)}`;
    const r = await fetch(u, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (r.ok) {
      const ab = await r.arrayBuffer();
      if (ab.byteLength > 256) return Buffer.from(ab);
    }
  } catch (e) {}
  return null;
}

async function fetchGoogleTTS(text, lang) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'Referer': 'https://translate.google.com/'
  };
  const urls = [
    `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`,
    `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, { headers });
      if (r.ok) {
        const ab = await r.arrayBuffer();
        if (ab.byteLength > 256) return Buffer.from(ab);
      }
    } catch (e) {}
  }
  return null;
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const text = (searchParams.get('q') || '').trim().slice(0, 260);
    const langParam = (searchParams.get('lang') || 'ar').trim();
    const voiceParam = (searchParams.get('voice') || '').trim();
    const pitch = clampParam(searchParams.get('pitch'), '+0Hz');
    const rate = clampParam(searchParams.get('rate'), '+0%');

    if (!text) return new Response('Missing q', { status: 400 });

    const baseHeaders = {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'X-TTS-Gender'
    };

    // Keep Dabbous's exact original girly/bright Google voice if requested!
    if (voiceParam === 'dabbous') {
      const buf = await fetchGoogleTTS(text, 'en');
      if (buf) return new Response(buf, { status: 200, headers: { ...baseHeaders, 'X-TTS-Gender': 'dabbous' } });
    }

    // 1. Primary: Real Microsoft Edge Neural MALE voice!
    const voice = ALLOWED_VOICES.has(voiceParam)
      ? voiceParam
      : (langParam.startsWith('en') ? 'en-GB-RyanNeural' : 'ar-EG-ShakirNeural');

    const edgeBuf = await synthesizeEdgeTTS(text, voice, pitch, rate);
    if (edgeBuf) {
      return new Response(edgeBuf, { status: 200, headers: { ...baseHeaders, 'X-TTS-Gender': 'male' } });
    }

    // 2. Fallback for English old man: StreamElements Polly Brian (real British male voice)
    if (langParam.startsWith('en') || voice.startsWith('en-')) {
      const brianBuf = await fetchStreamElementsMaleEN(text);
      if (brianBuf) {
        return new Response(brianBuf, { status: 200, headers: { ...baseHeaders, 'X-TTS-Gender': 'male' } });
      }
    }

    // 3. Last-resort fallback: Google TTS flagged as female-fallback so client applies deep male formant shifter!
    const gLang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(langParam) ? langParam : 'ar';
    const gBuf = await fetchGoogleTTS(text, gLang);
    if (gBuf) {
      return new Response(gBuf, { status: 200, headers: { ...baseHeaders, 'X-TTS-Gender': 'female-fallback' } });
    }

    return new Response('TTS unavailable', { status: 502 });
  } catch (err) {
    return new Response('TTS error', { status: 500 });
  }
}
