/* OmarVoice — وحدة الصوت لوكيل عمر (Omar Agent)
 *
 * مصدران للنطق، بالترتيب:
 *  1) OmniVoice (k2-fsa/OmniVoice) عبر الـ Space العام المجاني — استنساخ صوتك
 *     أنت فقط من تسجيل 3–10 ثوانٍ، أو تصميم صوت من صفات — بلا حساب وبلا مفتاح.
 *     (اختياري) توكن Hugging Face مجاني من حسابك يمنحك حصة ZeroGPU خاصة بك،
 *     لأن الحصة المجهولة المشتركة قد تكون صفرًا — يُحفظ في متصفحك فقط
 *     (localStorage) ولا يُرسل إلا إلى Space عند طلب النطق. انظر setHfToken.
 *  2) نطق المتصفح speechSynthesis (ar-EG) — يعمل فورًا بلا إنترنت وبلا انتظار.
 *
 * لا تعدّل index.html: حمّل هذا الملف فقط بعد سكربت الوكيل، وهو يعلّق نفسه
 * بنفسه (زر 🔊 عائم + مراقبة ردود الوكيل للنطق التلقائي).
 *
 * أمان: الاستنساخ لصوتك أنت فقط، والتسجيل لا يبدأ إلا بضغطتك أنت، ولا يُرفع
 * أي تسجيل إلا عندما تطلب نطقًا مستنسخًا صراحةً. لا انتحال أصوات آخرين أبدًا.
 */
(function (global) {
  'use strict';

  var SPACE = 'k2-fsa/OmniVoice';
  var SPACE_ROOT = 'https://k2-fsa-omnivoice.hf.space';
  var GRADIO_CLIENT_URL = 'https://cdn.jsdelivr.net/npm/@gradio/client/+esm'; // v2.8.0 verified 2026-11-28
  var DEFAULT_LANG = 'Egyptian Arabic'; // arz — العربية المصرية، من قائمة اللغات الرسمية
  var DEFAULTS = { ns: 32, gs: 2.0, dn: true, sp: 1.0, du: null, pp: true, po: true };
  // du=null عمدًا: مدة ثابتة (مثل 3) كانت ستجبر كل رد على 3 ثوانٍ مهما طال
  // النص — اتركها فارغة ليحدد النموذج المدة من النص والسرعة.

  var state = {
    mode: 'auto',            // 'auto' | 'browser' | 'omnivoice'
    lang: DEFAULT_LANG,
    autoSpeak: false,        // نطق كل رد جديد من الوكيل تلقائيًا
    refAudio: null,          // Blob لتسجيلك (3–10 ثوانٍ) — في الذاكرة فقط
    refText: '',             // نص التسجيل المرجعي (اختياري؛ يُستنتج تلقائيًا)
    client: null,            // @gradio/client بعد تحميله
    clientLoading: null,
    lastAudioUrl: null,
    lastError: null
  };
  var HF_TOKEN_KEY = 'omarvoice.hf_token'; // توكن HF — في متصفحك فقط، لا يُعرض كاملًا أبدًا

  function getHfToken() {
    try { return (global.localStorage && global.localStorage.getItem(HF_TOKEN_KEY)) || ''; } catch (e) { return ''; }
  }
  function setHfToken(token) {
    token = String(token || '').trim();
    try {
      if (token) global.localStorage.setItem(HF_TOKEN_KEY, token);
      else global.localStorage.removeItem(HF_TOKEN_KEY);
    } catch (e) {}
    state.client = null; state.clientLoading = null; // أعد الاتصال بالتوكن الجديد
    log(token ? 'تم حفظ توكن Hugging Face (في متصفحك فقط)' : 'تم مسح توكن Hugging Face');
    return !!token;
  }
  function promptHfToken() {
    if (!global.prompt) return false;
    var t = global.prompt('الصق توكن Hugging Face (من huggingface.co/settings/tokens — دور Read يكفي):', '');
    if (t === null) return false;
    return setHfToken(t);
  }

  function log(msg) { try { console.log('[OmarVoice] ' + msg); } catch (e) {} }
  function setError(e) { state.lastError = String((e && e.message) || e); log('خطأ: ' + state.lastError); }

  /* ---------- تحميل عميل Gradio (مرة واحدة، عند أول استخدام فقط) ---------- */
  function getClient() {
    if (state.client) return Promise.resolve(state.client);
    if (state.clientLoading) return state.clientLoading;
    state.clientLoading = import(GRADIO_CLIENT_URL).then(function (m) {
      var Client = m.Client || (m.default && m.default.Client);
      if (!Client) throw new Error('تعذّر تحميل @gradio/client من CDN');
      var token = getHfToken();
      return Client.connect(SPACE, token ? { hf_token: token } : undefined);
    }).then(function (client) {
      state.client = client;
      log('اتصل بـ OmniVoice Space' + (getHfToken() ? ' (بتوكن HF — حصة خاصة)' : ' (مجهول — حصة مشتركة)'));
      return client;
    }).catch(function (e) { state.clientLoading = null; setError(e); throw e; });
    return state.clientLoading;
  }

  /* ---------- فحص حياة الـ Space (قراءة فقط، بلا رفع) ---------- */
  function checkSpace() {
    return fetch(SPACE_ROOT + '/config', { method: 'GET' })
      .then(function (r) { return { live: r.ok, status: r.status }; })
      .catch(function () { return { live: false, status: 0 }; });
  }

  /* ---------- نطق المتصفح (يعمل فورًا، بلا إنترنت) ---------- */
  function pickArabicVoice() {
    if (!('speechSynthesis' in global)) return null;
    var voices = global.speechSynthesis.getVoices() || [];
    var byLang = function (prefix) {
      for (var i = 0; i < voices.length; i++) {
        if ((voices[i].lang || '').toLowerCase().indexOf(prefix) === 0) return voices[i];
      }
      return null;
    };
    return byLang('ar-eg') || byLang('ar') || voices[0] || null;
  }

  function browserSpeak(text, opts) {
    return new Promise(function (resolve, reject) {
      if (!('speechSynthesis' in global)) return reject(new Error('المتصفح لا يدعم النطق'));
      try { global.speechSynthesis.cancel(); } catch (e) {}
      var u = new SpeechSynthesisUtterance(text);
      var voice = pickArabicVoice();
      if (voice) { u.voice = voice; u.lang = voice.lang || 'ar-EG'; }
      else { u.lang = 'ar-EG'; }
      u.rate = (opts && opts.rate) || 1;
      u.onend = function () { resolve({ engine: 'browser', voice: voice ? voice.name : null }); };
      u.onerror = function (ev) { reject(new Error('فشل نطق المتصفح: ' + (ev.error || 'unknown'))); };
      global.speechSynthesis.speak(u);
    });
  }

  /* ---------- OmniVoice عبر الـ Space ---------- */
  function audioUrlFromResult(result) {
    var first = result && result.data && result.data[0];
    if (!first) return null;
    if (typeof first === 'string') {
      return first.indexOf('http') === 0 ? first : SPACE_ROOT + '/file=' + first;
    }
    if (first.url) return first.url.indexOf('http') === 0 ? first.url : SPACE_ROOT + first.url;
    if (first.path) return SPACE_ROOT + '/file=' + first.path;
    if (first instanceof Blob) return URL.createObjectURL(first);
    return null;
  }

  function playUrl(url) {
    return new Promise(function (resolve, reject) {
      var audio = new Audio(url);
      state.lastAudioUrl = url;
      audio.onended = function () { resolve({ engine: 'omnivoice', url: url }); };
      audio.onerror = function () { reject(new Error('تعذّر تشغيل الصوت المولّد')); };
      audio.play().catch(reject);
    });
  }

  // استنساخ صوتك: يحتاج تسجيلك المرجعي (3–10 ثوانٍ) + نصه (اختياري)
  function cloneSpeak(text, opts) {
    opts = opts || {};
    if (!state.refAudio) return Promise.reject(new Error('لا يوجد تسجيل مرجعي — سجّل صوتك أولًا بزر 🎙️ (3–10 ثوانٍ)'));
    return getClient().then(function (client) {
      return client.predict('/_clone_fn', {
        text: text,
        lang: opts.lang || state.lang,
        ref_aud: state.refAudio,
        ref_text: opts.refText || state.refText || '',
        instruct: opts.instruct || '',
        ns: opts.ns || DEFAULTS.ns,
        gs: opts.gs || DEFAULTS.gs,
        dn: DEFAULTS.dn,
        sp: opts.sp || DEFAULTS.sp,
        du: opts.du || DEFAULTS.du,
        pp: DEFAULTS.pp,
        po: DEFAULTS.po
      });
    }).then(function (result) {
      var url = audioUrlFromResult(result);
      if (!url) throw new Error('الـ Space لم يرجع ملف صوت — جرّب ثانيةً (قد يكون في طابور)');
      return playUrl(url);
    }).catch(function (e) { setError(e); throw e; });
  }

  // تصميم صوت من صفات، بلا تسجيل. ترتيب الصفات حسب README (gender, age, pitch,
  // style, English accent, Chinese dialect) — تحقق من التسميات عند أول تجربة حية.
  function designSpeak(text, attrs) {
    attrs = attrs || {};
    var a = function (v) { return v || 'Auto'; };
    return getClient().then(function (client) {
      return client.predict('/_design_fn', {
        text: text,
        lang: attrs.lang || state.lang,
        ns: DEFAULTS.ns, gs: DEFAULTS.gs, dn: DEFAULTS.dn,
        sp: DEFAULTS.sp, du: DEFAULTS.du, pp: DEFAULTS.pp, po: DEFAULTS.po,
        param_9: a(attrs.gender),   // مثال: 'female'
        param_10: a(attrs.age),     // مثال: 'young adult'
        param_11: a(attrs.pitch),   // مثال: 'low pitch'
        param_12: a(attrs.style),   // مثال: 'whisper'
        param_13: a(attrs.accent),  // مثال: 'british accent'
        param_14: a(attrs.dialect)  // لهجة صينية — اتركها Auto للعربية
      });
    }).then(function (result) {
      var url = audioUrlFromResult(result);
      if (!url) throw new Error('الـ Space لم يرجع ملف صوت — جرّب ثانيةً');
      return playUrl(url);
    }).catch(function (e) { setError(e); throw e; });
  }

  /* ---------- تسجيل عيّنة صوتك (3–10 ثوانٍ، من تليفونك فقط) ---------- */
  function recordSample(seconds) {
    seconds = Math.max(3, Math.min(10, seconds || 5));
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error('المتصفح لا يسمح بالتسجيل هنا — افتح الوكيل من تليفونك'));
    }
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      return new Promise(function (resolve, reject) {
        var chunks = [];
        var rec;
        try { rec = new MediaRecorder(stream); } catch (e) { stream.getTracks().forEach(function (t) { t.stop(); }); return reject(e); }
        rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
        rec.onstop = function () {
          stream.getTracks().forEach(function (t) { t.stop(); });
          var blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          state.refAudio = blob;
          log('تم حفظ عيّنة صوتك (' + (blob.size / 1024).toFixed(0) + ' KB) — في الذاكرة فقط');
          resolve({ blob: blob, seconds: seconds, note: 'العيّنة تُرفع فقط عند طلب نطق مستنسخ، وتُمسح بإغلاق الصفحة' });
        };
        rec.onerror = function (ev) { stream.getTracks().forEach(function (t) { t.stop(); }); reject(new Error('فشل التسجيل: ' + ev.error)); };
        rec.start();
        setTimeout(function () { try { rec.stop(); } catch (e) {} }, seconds * 1000);
      });
    });
  }

  /* ---------- النطق العام: مستنسخ إن وُجدت عيّنة، وإلا نطق المتصفح ---------- */
  function speak(text, opts) {
    opts = opts || {};
    var clean = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return Promise.reject(new Error('لا يوجد نص للنطق'));
    if (clean.length > 2000) clean = clean.slice(0, 2000); // حدّ الـ Space لكل طلب
    var mode = opts.mode || state.mode;
    if (mode === 'browser') return browserSpeak(clean, opts);
    if (mode === 'omnivoice') return cloneSpeak(clean, opts);
    if (state.refAudio) return cloneSpeak(clean, opts).catch(function (e) { log('OmniVoice فشل، أعود لنطق المتصفح: ' + e.message); return browserSpeak(clean, opts); });
    return browserSpeak(clean, opts);
  }

  /* ---------- ربط تلقائي بواجهة الوكيل (بلا تعديل index.html) ---------- */
  function lastAgentText() {
    var chat = document.getElementById('chat');
    if (!chat) return '';
    var nodes = chat.querySelectorAll('.msg.agent, .agent-msg, .assistant, [data-role="assistant"]');
    var el = nodes.length ? nodes[nodes.length - 1] : chat.lastElementChild;
    return el ? el.textContent || '' : '';
  }

  function attach() {
    if (state.attached) return false;
    if (!document || !document.body || document.getElementById('omarVoiceBtn')) return false;
    state.attached = true;
    var btn = document.createElement('button');
    btn.id = 'omarVoiceBtn';
    btn.textContent = '🔊 اسمع الرد';
    btn.title = 'نطق آخر رد من الوكيل (OmniVoice بصوتك إن سجّلته، وإلا نطق المتصفح)';
    btn.style.cssText = 'position:fixed;bottom:86px;left:12px;z-index:9999;padding:8px 12px;border-radius:20px;border:1px solid #888;background:#111;color:#fff;cursor:pointer;font-size:14px;';
    btn.addEventListener('click', function () { speak(lastAgentText()).catch(function (e) { alert(e.message); }); });
    document.body.appendChild(btn);

    var chat = document.getElementById('chat');
    if (chat && 'MutationObserver' in global) {
      var seen = 0;
      new MutationObserver(function () {
        if (!state.autoSpeak) return;
        var nodes = chat.querySelectorAll('.msg.agent, .agent-msg, .assistant, [data-role="assistant"]');
        if (nodes.length > seen) {
          seen = nodes.length;
          speak(nodes[nodes.length - 1].textContent || '').catch(function () {});
        }
      }).observe(chat, { childList: true, subtree: true });
    }
    log('تم تثبيت زر الصوت 🔊');
    return true;
  }

  function status() {
    var token = getHfToken();
    return {
      space: SPACE, spaceRoot: SPACE_ROOT, lang: state.lang, mode: state.mode,
      autoSpeak: state.autoSpeak, cloneReady: !!state.refAudio,
      browserTTS: ('speechSynthesis' in global),
      hfTokenSet: !!token, hfTokenHint: token ? ('hf_...' + token.slice(-4)) : null,
      lastAudioUrl: state.lastAudioUrl, lastError: state.lastError
    };
  }

  var OmarVoice = {
    speak: speak, cloneSpeak: cloneSpeak, designSpeak: designSpeak,
    browserSpeak: browserSpeak, recordSample: recordSample,
    checkSpace: checkSpace, attach: attach, status: status,
    setHfToken: setHfToken, promptHfToken: promptHfToken,
    clearHfToken: function () { return setHfToken(''); },
    setMode: function (m) { state.mode = m; },
    setLang: function (l) { state.lang = l; },
    setAutoSpeak: function (v) { state.autoSpeak = !!v; },
    setRefText: function (t) { state.refText = t || ''; },
    clearSample: function () { state.refAudio = null; },
    SPACE: SPACE, DEFAULT_LANG: DEFAULT_LANG
  };

  global.OmarVoice = OmarVoice;
  if (document && document.readyState !== 'loading') { try { attach(); } catch (e) {} }
  else if (document) { document.addEventListener('DOMContentLoaded', function () { try { attach(); } catch (e) {} }); }
})(typeof window !== 'undefined' ? window : this);
