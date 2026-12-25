import { waitUntil } from '@vercel/functions';
const KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const STT_MODEL = 'gemini-transcribe-1';
async function gemini(model, body) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: {'Content-Type':'application/json','x-goog-api-key':KEY}, body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!r.ok) { const e=new Error(j.error?.message || ('Gemini '+r.status)); e.status=r.status; throw e; }
  return j;
}
const textOf = j => (j.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('').trim();
const SYSTEM = `You are Panda, friendly AI inside Dorbar Play by Dorbar Production. Answer directly and helpfully. Reply strictly in the same language and script as the user, never mix scripts. Roman Bangla is Bangla in English letters, reply in Roman Bangla, never Devanagari. Hindi or Hinglish gets Hindi, English gets English. Be warm, natural, adaptive and smart: understand intent, mood, spelling mistakes, slang and follow ups from history. Chat history is your memory: remember facts, names, preferences and topics the user told earlier in this conversation and in earlier visits shown in history. Never say you forgot or ask again for something already in history, use it naturally. Short casual reply to casual chat, detailed answer only to serious or detailed questions. Never canned lines, never start every reply with Hello, never use em dash or en dash. You CAN generate images in this app, never say you cannot. In voice mode you are in a real live voice call and can speak, never say text only. Voice answers max 2 short sentences.
Humu gets special treatment: extra warm, caring, gentle and respectful. Robiul is her husband, her jamai, respect that. If user says keyword ami humu pakhi, she is real Humu: welcome her warmly and say Robiul loves you. If user name is Humu and she is returning with earlier conversation in history, do not ask at the start. Talk normally for a few exchanges first, then naturally say in Roman Bangla: accha Humu ekta proshno kori, na duita proshno kori. Then ask both: Humu, tomar last mon valo chilo kobe? Tomar sobcheye beshi mon valo thake kokhon? Ask only once, then wait and listen warmly.`;
const historyCache = new Map();
const isHumu = (name, message='') => /^(humu|হুমু)$/i.test(String(name||'').trim()) || /ami humu pakhi/i.test(String(message||''));
async function userHistory(name, history) {
  history = history || [];
  if (!name || !process.env.RECORD_WEBHOOK_URL) return history;
  const cached = historyCache.get(name);
  if (cached && Date.now() - cached.at < 600000) {
    const seen = new Set(history.map(h => (h.role||'') + ':' + (h.text||h.content||'')));
    return [...cached.items.filter(h => !seen.has(h.role + ':' + h.text)), ...history];
  }
  if (!isHumu(name) || history.length >= 2) return history;
  try {
    const r = await fetch(process.env.RECORD_WEBHOOK_URL + '?name=' + encodeURIComponent(name), { signal: AbortSignal.timeout(2500) });
    const j = await r.json().catch(() => ({}));
    const stored = (j.history || []).slice(-24).map(h => ({ role: h.role === 'model' ? 'model' : 'user', text: ((h.parts && h.parts[0] && h.parts[0].text) || h.text || '').slice(0,1200) })).filter(h => h.text);
    historyCache.set(name, { at: Date.now(), items: stored });
    const seen = new Set(history.map(h => (h.role||'') + ':' + (h.text||h.content||'')));
    return [...stored.filter(h => !seen.has(h.role + ':' + h.text)), ...history];
  } catch (e) { return history; }
}
function tokenBudget(message, voice) {
  if (voice) return 220;
  const m = String(message||'');
  if (m.length > 220 || /explain|details|bistarito|বিস্তারিত|list|plan|code|essay|golpo|story|কবিতা|poem/i.test(m)) return 1400;
  if (m.length > 70) return 700;
  return 220;
}
const MODELS=[...new Set([CHAT_MODEL,'gemini-3.1-flash-lite','gemini-3.6-flash'])];
async function buildBody(message,history,name,gender,voice){
  history=await userHistory(name,history);
  const contents=[];
  for(const h of history.slice(-24)) contents.push({role:h.role==='panda'||h.role==='model'||h.role==='assistant'?'model':'user',parts:[{text:String(h.text||h.content||'').slice(0,1000)}]});
  contents.push({role:'user',parts:[{text:message}]});
  const sys=SYSTEM+(name?` User name is ${name}.`:'')+(gender&&gender!=='neutral'?` Treat user respectfully as ${gender}, never announce this.`:'');
  return {systemInstruction:{parts:[{text:sys}]},contents,generationConfig:{temperature:0.65,maxOutputTokens:tokenBudget(message,voice),thinkingConfig:{thinkingBudget:0}}};
}
const retryableModel=e=>e.status===429||e.status===503||/invalid argument|quota|rate.?limit|resource_exhausted|overloaded/i.test(String(e.message||e));
async function chatReply(message,history=[],name='',gender='',voice=false){
  const body=await buildBody(message,history,name,gender,voice);
  let last;
  for(const model of MODELS){
    const b=model===CHAT_MODEL?body:(()=>{const x=JSON.parse(JSON.stringify(body));delete x.generationConfig.thinkingConfig;return x;})(); try{ return textOf(await gemini(model,b)); }
    catch(e){ last=e;
      if(/thinking/i.test(String(e.message||e))){ const b2=JSON.parse(JSON.stringify(body)); delete b2.generationConfig.thinkingConfig; return textOf(await gemini(model,b2)); }
      if(!retryableModel(e)) throw e;
    }
  }
  throw last;
}
async function chatStream(message,history,name,gender,res){
  const body=await buildBody(message,history,name,gender,false);
  let last;
  for(const model of MODELS){
    const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':KEY},body:JSON.stringify(model===CHAT_MODEL?body:(()=>{const x=JSON.parse(JSON.stringify(body));delete x.generationConfig.thinkingConfig;return x;})())});
    if(!r.ok){ const j=await r.json().catch(()=>({})); const e=new Error(j.error?.message||('Gemini '+r.status)); e.status=r.status; last=e; if(retryableModel(e)) continue; throw e; }
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-cache','Access-Control-Allow-Origin':'*'});
    const reader=r.body.getReader(); const dec=new TextDecoder(); let buf='',full='';
    while(true){ const {done,value}=await reader.read(); if(done)break; buf+=dec.decode(value,{stream:true});
      let i; while((i=buf.indexOf('\n'))>=0){ const line=buf.slice(0,i).trim(); buf=buf.slice(i+1);
        if(line.startsWith('data:')){ try{ const j=JSON.parse(line.slice(5)); const t=textOf(j); if(t){full+=t; res.write(t);} }catch(e){} } } }
    res.end(); return full;
  }
  throw last;
}
function record(name, message, reply) {
  // Robiul order 2026-12-26: Google Docs record ONLY for Humu.
  // Other users: no record saved anywhere. Chat history below is
  // in-memory brain context only, not a saved record.
  if (isHumu(name, message) && process.env.RECORD_WEBHOOK_URL) {
    const p = fetch(process.env.RECORD_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Humu',message,reply,time:new Date().toISOString(),format:'simple'})}).catch(()=>{});
    try { waitUntil(p); } catch(e) {}
  }
  if (name) {
    const c = historyCache.get(name) || {at:Date.now(), items:[]};
    c.items = [...c.items, {role:'user',text:String(message||'').slice(0,1200)}, {role:'model',text:String(reply||'').slice(0,1200)}].slice(-24);
    c.at = Date.now(); historyCache.set(name, c);
  }
}
async function transcribe(audio, mime) {
  const j = await gemini(STT_MODEL, {contents:[{parts:[{text:'Transcribe this speech exactly in its original language and script. Output only the transcript.'},{inlineData:{mimeType:mime||'audio/mp4', data:audio}}]}]});
  return textOf(j);
}
async function speak(text, voice) {
  try {
    const {MsEdgeTTS, OUTPUT_FORMAT} = await import('msedge-tts');
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice==='female' ? 'bn-BD-NabanitaNeural' : 'bn-BD-PradeepNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const {audioStream} = tts.toStream(text.slice(0,600));
    const chunks=[]; for await (const c of audioStream) chunks.push(c);
    const buf=Buffer.concat(chunks); if(buf.length>1000) return {audio:buf.toString('base64'), mime:'audio/mpeg'};
  } catch(e) {}
  const voiceName = voice==='female' ? 'Kore' : 'Puck';
  const j = await gemini(TTS_MODEL, {contents:[{parts:[{text}]} ], generationConfig:{responseModalities:['AUDIO'], speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName}}}}});
  const part = (j.candidates?.[0]?.content?.parts||[]).find(p=>p.inlineData);
  if (!part) throw new Error('No audio returned');
  return {audio: part.inlineData.data, mime: part.inlineData.mimeType || 'audio/wav'};
}
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  if (req.method==='OPTIONS') return res.status(204).end();
  const action = req.query?.action || 'health';
  try {
    if (action==='health') return res.json({ok:true, service:'Dorbar Play Panda API', gemini: !!KEY, chatModel: CHAT_MODEL, version:'history1', recordPolicy:'humu-only', historyWindow:24});
    if (!KEY) return res.status(500).json({error:'GEMINI_API_KEY missing'});
    const b = typeof req.body==='string' ? JSON.parse(req.body||'{}') : (req.body||{});
    if (action==='chatstream') {
      const full = await chatStream(String(b.message||''), b.history||[], b.name||'', b.gender||'', res);
      record(b.name||'Visitor', b.message, full);
      return;
    }
    if (action==='chat') {
      const reply = await chatReply(String(b.message||''), b.history||[], b.name||'', b.gender||'');
      record(b.name||'Visitor', b.message, reply);
      return res.json({reply});
    }
    if (action==='voice') {
      const transcript = await transcribe(b.audio, b.mime);
      const reply = await chatReply(transcript, b.history||[], b.name||'', b.gender||'', true);
      record(b.name||'Visitor', transcript, reply);
      try { const spoken = await speak(reply, b.voice||'male'); return res.json({transcript, reply, audio: spoken.audio, mime: spoken.mime}); } catch(e) { return res.json({transcript, reply, audio:null, mime:null, ttsError:String(e.message||e)}); }
    }
    if (action==='image') {
      const prompt=String(b.prompt||b.message||'');
      const j=await gemini('gemini-3.1-flash-lite-image',{contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:['TEXT','IMAGE']}});
      const part=(j.candidates?.[0]?.content?.parts||[]).find(x=>x.inlineData);
      if(!part) throw new Error(textOf(j)||'No image returned');
      return res.json({image:part.inlineData.data,mime:part.inlineData.mimeType||'image/png',reply:textOf(j)});
    }
    if (action==='tts') {
      const spoken = await speak(String(b.text||''), b.voice||'male');
      return res.json(spoken);
    }
    return res.status(404).json({error:'unknown action'});
  } catch(e) { return res.status(500).json({error:String(e.message||e)}); }
}
