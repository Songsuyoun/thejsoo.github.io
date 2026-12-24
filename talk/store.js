/* 더제이수 톡 — 데이터 저장소 (Firebase Firestore 실시간)
 * 화면 코드는 TalkStore의 함수만 씁니다. 읽기는 메모리에 받아둔 값을 바로 돌려주고,
 * 쓰기는 Firebase로 보내면 모든 직원·고객 화면에 실시간으로 반영돼요.
 * 고객: 익명 로그인 (자기 상담만 볼 수 있음) / 직원: 회사 구글 계정 로그인 (등록된 직원만)
 */
(function () {
  'use strict';
  var CFG = window.JSOO_TALK_CONFIG;
  // 고객 화면은 별도 이름으로 로그인 정보를 보관 → 같은 PC에서 고객 화면을 열어도 직원 로그인이 풀리지 않아요
  var isCustomerPage = /customer\.html$/.test(location.pathname);
  var app = isCustomerPage ? firebase.initializeApp(window.JSOO_FIREBASE_CONFIG, 'jsoo-customer') : firebase.initializeApp(window.JSOO_FIREBASE_CONFIG);
  var auth = app.auth();
  var db = app.firestore();
  try { db.settings({ ignoreUndefinedProperties: true, merge: true }); } catch (e) {}   // 빈 값(undefined)이 섞여도 저장이 막히지 않게
  var FV = firebase.firestore.FieldValue;

  var listeners = [];
  var savedConv = {};
  var cache = { convs: {}, found: {}, msgs: {}, macros: {}, staff: {}, settings: { testAutoClose: false } };
  var unsubs = [];
  var msgUnsubs = {};
  var role = null;
  var me = null; // 직원: {email, name, nick, role}
  var emitTimer = null;
  var lastAt = 0;
  // 시계 보정: PC 시계가 틀려도 서버(깃허브 페이지) 시간 기준으로 계산해요
  var skew = 0;
  function clockNow() { return Date.now() + skew; }
  (function syncClock() {
    try {
      var base = (document.currentScript && document.currentScript.src) || location.href;
      var t0 = Date.now();
      fetch(new URL('config.js?clock=' + t0, base).href, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
        var d = Date.parse(r.headers.get('Date') || ''), t1 = Date.now();
        if (!isNaN(d) && t1 - t0 < 3000) { var s = d + 500 - (t0 + t1) / 2; skew = Math.abs(s) > 1500 ? Math.round(s) : 0; }
      }).catch(function () {});
    } catch (e) {}
    setTimeout(syncClock, 30 * 60 * 1000);
  })();
  function stamp() { lastAt = Math.max(clockNow(), lastAt + 1); return lastAt; }

  function emit() {
    if (emitTimer) return;
    emitTimer = setTimeout(function () {
      emitTimer = null;
      listeners.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
    }, 0);
  }
  function fail(e) { console.error('[jsoo-talk]', e); if (window.TalkStore && TalkStore.onError) TalkStore.onError(e); }
  function convRef(id) { return db.collection('conversations').doc(id); }
  function shrinkImage(file, max, q) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h));
        var cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
        var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
        var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cw, ch); cx.drawImage(img, 0, 0, cw, ch);
        URL.revokeObjectURL(url);
        cv.toBlob(function (b) { b ? resolve({ blob: b, w: cw, h: ch }) : reject(new Error('사진을 줄이지 못했어요')); }, 'image/jpeg', q);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('이 사진 형식은 열 수 없어요. 다른 사진으로 보내 주세요')); };
      img.src = url;
    });
  }
  var WF_DEFAULT = null;
  function applyWorkflow(d) {
    if (!WF_DEFAULT) WF_DEFAULT = { greeting: CFG.greeting, homeWelcome: CFG.homeWelcome, receivedMessage: CFG.receivedMessage, offHoursMessage: CFG.offHoursMessage, lunchMessage: CFG.lunchMessage, autoClose: Object.assign({}, CFG.autoClose), holidays: (CFG.holidays || []).slice() };
    var b = WF_DEFAULT; d = d || {};
    function str(v, def) { return typeof v === 'string' && v.trim() ? v : def; }
    CFG.greeting = str(d.greeting, b.greeting);
    CFG.homeWelcome = str(d.homeWelcome, b.homeWelcome);
    // 예전 기본 문구가 저장돼 있으면 새 기본 문구(친절한 버전)를 써요 (12/22 변경)
    var OLD = { r: '문의가 접수됐어요. 담당자가 확인 후 답변드릴게요.', o: '지금은 상담 시간이 아니에요. {다음운영} 답변드릴게요. 답변이 오면 카톡으로 알려드려요.' };
    CFG.receivedMessage = d.receivedMessage === OLD.r ? b.receivedMessage : str(d.receivedMessage, b.receivedMessage);
    CFG.offHoursMessage = d.offHoursMessage === OLD.o ? b.offHoursMessage : str(d.offHoursMessage, b.offHoursMessage);
    CFG.lunchMessage = str(d.lunchMessage, b.lunchMessage);
    CFG.autoClose = {
      on: typeof d.autoCloseOn === 'boolean' ? d.autoCloseOn : b.autoClose.on !== false,
      hours: +d.autoCloseHours > 0 ? +d.autoCloseHours : b.autoClose.hours,
      countOnlyBusinessHours: typeof d.autoCloseBusinessOnly === 'boolean' ? d.autoCloseBusinessOnly : b.autoClose.countOnlyBusinessHours,
      message: str(d.autoCloseMessage, b.autoClose.message)
    };
    CFG.holidays = Array.isArray(d.holidays) ? d.holidays.filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); }) : b.holidays.slice();
    CFG.delay = { on: d.delayOn !== false, minutes: +d.delayMinutes > 0 ? +d.delayMinutes : 30 };
    CFG.remind = { on: d.remindOn !== false, minutes: +d.remindMinutes > 0 ? +d.remindMinutes : 60,
      message: str(d.remindMessage, '고객님, 추가로 궁금하신 점은 없으실까요? 😊\n답변이 없으시면 잠시 후 상담이 자동으로 종료돼요. 종료 후에도 언제든 다시 문의하실 수 있어요.') };
    CFG.ship = { on: d.shipOn !== false };
  }
  applyWorkflow(null);

  // 예전 상담 찾기용 열쇠: 이름, 전화번호(숫자만·뒷4자리), 주문번호
  function searchKeys(name, phone, orderNo) {
    var k = [], n = String(name || '').trim(), p = String(phone || '').replace(/\D/g, ''), o = String(orderNo || '').trim();
    if (n) k.push(n.slice(0, 30));
    if (p.length >= 9) { k.push(p); k.push(p.slice(-4)); }
    if (o) { k.push(o); k.push(o.replace(/\D/g, '')); }
    return k.filter(function (x, i) { return x && k.indexOf(x) === i; });
  }
  function clean(o) { var r = {}; Object.keys(o).forEach(function (k) { if (o[k] !== undefined) r[k] = o[k]; }); return r; }

  function listenConvsStaff() {
    unsubs.push(db.collection('conversations').orderBy('updatedAt', 'desc').limit(300).onSnapshot(function (snap) {
      cache.convs = {};
      snap.forEach(function (d) { cache.convs[d.id] = Object.assign({ id: d.id }, d.data()); });
      emit();
    }, fail));
  }
  function listenConvsCustomer(uid) {
    unsubs.push(db.collection('conversations').where('customerUid', '==', uid).onSnapshot(function (snap) {
      cache.convs = {};
      snap.forEach(function (d) { cache.convs[d.id] = Object.assign({ id: d.id }, d.data()); });
      emit();
    }, fail));
  }
  function listenStaffData() {
    unsubs.push(db.collection('macros').onSnapshot(function (snap) {
      cache.macros = {};
      snap.forEach(function (d) { cache.macros[d.id] = Object.assign({ id: d.id }, d.data()); });
      emit();
    }, fail));
    unsubs.push(db.collection('staff').onSnapshot(function (snap) {
      cache.staff = {};
      snap.forEach(function (d) { cache.staff[d.id] = Object.assign({ email: d.id }, d.data()); });
      if (me && cache.staff[me.email]) Object.assign(me, cache.staff[me.email]);
      emit();
    }, fail));
    unsubs.push(db.collection('settings').doc('main').onSnapshot(function (d) {
      cache.settings = Object.assign({ testAutoClose: false }, d.exists ? d.data() : {});
      emit();
    }, fail));
  }
  function stopAll() {
    unsubs.forEach(function (u) { u(); }); unsubs = [];
    Object.keys(msgUnsubs).forEach(function (k) { msgUnsubs[k](); }); msgUnsubs = {};
    cache.convs = {}; cache.msgs = {};
  }

  // 자동 종료 잠금: 서버에서 다시 확인해 아직 열려 있고, 그사이 고객·직원 새 메시지가 없을 때만 한 번 종료
  var closingNow = {};
  function autoCloseOnce(id, staffAt) {
    if (closingNow[id]) return;
    closingNow[id] = true;
    var ref = convRef(id);
    db.runTransaction(function (tx) {
      return tx.get(ref).then(function (d) {
        var x = d.data() || {};
        if (x.status !== 'open' || x.lastStaffAt !== staffAt || (x.lastCustomerAt || 0) > staffAt) return false;
        var now = stamp();
        tx.set(ref.collection('messages').doc(), { from: 'bot', text: CFG.autoClose.message, by: '', at: now });
        tx.set(ref.collection('messages').doc(), { from: 'system', text: '상담이 종료됐어요', by: '', at: now + 1 });
        tx.update(ref, { status: 'closed', closedAt: now, closedBy: 'auto', updatedAt: now, lastText: CFG.autoClose.message, typing: FV.delete() });
        return true;
      });
    }).catch(function () {}).then(function () { setTimeout(function () { delete closingNow[id]; }, 30000); });
  }

  var Store = {
    now: clockNow,
    onError: null,
    onStaffReply: null,
    subscribe: function (fn) { listeners.push(fn); },

    /* ── 시작 ── */
    // 고객: 익명 로그인 후 자기 상담 받기
    startCustomer: function () {
      role = 'customer';
      return new Promise(function (resolve, reject) {
        var off = auth.onAuthStateChanged(function (u) {
          if (u) { off(); listenConvsCustomer(u.uid); resolve(u); }
        });
        if (!auth.currentUser) auth.signInAnonymously().catch(function (e) { fail(e); reject(e); });
      });
    },
    // 직원: 로그인 상태 감시. cb(state) state = {status:'out'|'unregistered'|'setup'|'in', email}
    startStaff: function (cb) {
      role = 'staff';
      auth.onAuthStateChanged(function (u) {
        stopAll();
        me = null;
        if (!u || u.isAnonymous) { cb({ status: 'out' }); return; }
        var email = u.email;
        db.collection('staff').doc(email).get().then(function (d) {
          if (d.exists) {
            me = Object.assign({ email: email }, d.data());
            listenConvsStaff(); listenStaffData(); unsubs.push(Store.watchWorkflow());
            cb({ status: 'in', email: email });
          } else if (email === window.JSOO_OWNER_EMAIL) {
            cb({ status: 'setup', email: email });
          } else {
            cb({ status: 'unregistered', email: email });
          }
        }).catch(function (e) {
          // 규칙상 직원이 아니면 읽기가 막혀요
          cb({ status: 'unregistered', email: email, error: e });
        });
      });
    },
    signInGoogle: function () {
      var p = new firebase.auth.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      return auth.signInWithPopup(p);
    },
    signOut: function () { return auth.signOut(); },
    uid: function () { return auth.currentUser ? auth.currentUser.uid : null; },
    me: function () { return me; },

    /* ── 직원 명단 ── */
    staffList: function () { return Object.keys(cache.staff).map(function (k) { return cache.staff[k]; }).sort(function (a, b) { return (a.nick || '').localeCompare(b.nick || ''); }); },
    staffByNick: function (nick) { var s = Store.staffList().filter(function (x) { return x.nick === nick; })[0]; return s || null; },
    saveStaff: function (s) {
      var email = String(s.email || '').trim().toLowerCase();
      if (!email) return Promise.reject(new Error('email'));
      return db.collection('staff').doc(email).set({ name: s.name || '', nick: s.nick || '', role: s.role || 'staff', updatedAt: clockNow() }, { merge: true });
    },
    deleteStaff: function (email) { return db.collection('staff').doc(email).delete(); },
    // 대표 첫 로그인: 본인 정보 등록 + 기본 매크로 넣기
    setupOwner: function (name, nick) {
      var email = auth.currentUser.email;
      return db.collection('staff').doc(email).set({ name: name, nick: nick, role: 'admin', updatedAt: clockNow() }).then(function () {
        return db.collection('macros').limit(1).get();
      }).then(function (snap) {
        if (!snap.empty) return;
        var batch = db.batch();
        CFG.defaultMacros.forEach(function (m) {
          batch.set(db.collection('macros').doc(), clean(Object.assign({ uses: 0, by: '기본', fav: false, tag: '', closeAfter: false }, m)));
        });
        return batch.commit();
      });
    },

    /* ── 상담 목록·대화 ── */
    conversations: function () {
      var ids = Object.keys(cache.convs).concat(Object.keys(cache.found).filter(function (k) { return !cache.convs[k]; }));
      return ids.map(function (k) { return Store.conversation(k); })
        .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    },
    conversation: function (id) {
      var c = cache.convs[id] || cache.found[id];
      if (!c) return null;
      var out = Object.assign({}, c);
      out.tags = c.tags || [];
      out.messages = cache.msgs[id] || [];
      return out;
    },
    // 대화 내용(메시지) 실시간 받기 — 열어 둔 상담만 받아서 비용을 아껴요
    watch: function (id) {
      if (!id || msgUnsubs[id]) return;
      Object.keys(msgUnsubs).forEach(function (k) { if (k !== id) { msgUnsubs[k](); delete msgUnsubs[k]; delete cache.msgs[k]; } });
      msgUnsubs[id] = convRef(id).collection('messages').orderBy('at').onSnapshot(function (snap) {
        cache.msgs[id] = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
        emit();
      }, function (e) {
        // 방금 만든 상담은 서버 저장 전이라 잠깐 거절될 수 있어요 → 잠시 후 다시 연결
        delete msgUnsubs[id];
        if (e && e.code === 'permission-denied') setTimeout(function () { if (cache.convs[id]) Store.watch(id); }, 1500);
        else fail(e);
      });
    },
    findOpenByCustomer: function () {
      var uid = Store.uid();
      var mine = Store.conversations().filter(function (c) { return c.customerUid === uid; });
      mine.sort(function (a, b) { return ((a.status === 'closed') - (b.status === 'closed')) || ((b.updatedAt || 0) - (a.updatedAt || 0)); });
      return mine[0] || null;
    },

    // 최근 300개 밖의 예전 상담 찾기 (이름 · 전화번호 · 뒷4자리 · 주문번호, 정확히 일치)
    searchOld: function (q) {
      q = String(q || '').trim();
      if (q.length < 2) return Promise.resolve(0);
      var d = q.replace(/\D/g, ''), vals = [q];
      if (d.length >= 4 && vals.indexOf(d) < 0) vals.push(d);
      var col = db.collection('conversations'), jobs = [col.where('keys', 'array-contains-any', vals).limit(100).get()];
      jobs.push(col.where('customer.name', '==', q).limit(100).get());               // 열쇠 없는 예전 기록
      if (d.length >= 10) {
        var ph = [d, d.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3')];
        jobs.push(col.where('customer.phone', 'in', ph).limit(100).get());
      }
      if (/^\d{8}-\d{7}$/.test(q)) jobs.push(col.where('order.no', '==', q).limit(100).get());
      return Promise.all(jobs.map(function (j) { return j.catch(function () { return null; }); })).then(function (snaps) {
        var n = 0;
        snaps.forEach(function (snap) { if (snap) snap.forEach(function (doc) { if (!cache.found[doc.id]) n++; cache.found[doc.id] = Object.assign({ id: doc.id }, doc.data()); }); });
        emit();
        return Object.keys(cache.found).length;
      });
    },
    createConversation: function (customer, meta) {
      var ref = db.collection('conversations').doc();
      var now = clockNow();
      var c = {
        customerUid: Store.uid(),
        customer: clean({ name: customer.name, phone: customer.phone || '', member: !!customer.member, grade: customer.grade || '', memberId: customer.member && customer.id && !/^g-/.test(customer.id) ? String(customer.id) : undefined }),
        category: meta.category || 'etc', categoryLabel: meta.categoryLabel || '기타',
        order: meta.order || null, page: meta.page || null, detail: meta.detail || '', tags: [], status: 'waiting',
        createdAt: now, updatedAt: now, lastCustomerAt: now, lastStaffAt: 0, unread: 0, lastText: '',
        keys: searchKeys(customer.name, customer.phone, meta.order && meta.order.no)
      };
      cache.convs[ref.id] = Object.assign({ id: ref.id }, c);
      savedConv[ref.id] = ref.set(c).catch(function (e) { fail(e); throw e; });
      return Object.assign({ id: ref.id, messages: [] }, c);
    },
    // 새 상담방이 서버에 저장된 뒤에 사진을 올려야 사진 보관함 규칙을 통과해요
    whenSaved: function (convId) { return savedConv[convId] || Promise.resolve(); },

    // 상담창 공개 설정(상단 이미지 등) — 고객도 읽을 수 있는 public/home 문서
    // 워크플로우(자동 멘트·자동 종료) — public/workflow 문서, 없으면 config.js 기본값
    loadWorkflow: function () {
      return db.collection('public').doc('workflow').get().then(function (d) { applyWorkflow(d.exists ? d.data() : null); return Store.workflow(); }, function () { return Store.workflow(); });
    },
    watchWorkflow: function (cb) {
      return db.collection('public').doc('workflow').onSnapshot(function (d) { applyWorkflow(d.exists ? d.data() : null); if (cb) cb(Store.workflow()); }, function () {});
    },
    workflow: function () {
      return { greeting: CFG.greeting, homeWelcome: CFG.homeWelcome, receivedMessage: CFG.receivedMessage, offHoursMessage: CFG.offHoursMessage, lunchMessage: CFG.lunchMessage,
        autoCloseOn: CFG.autoClose.on !== false, autoCloseHours: CFG.autoClose.hours, autoCloseBusinessOnly: !!CFG.autoClose.countOnlyBusinessHours, autoCloseMessage: CFG.autoClose.message,
        holidays: (CFG.holidays || []).slice().sort(), delayOn: CFG.delay.on, delayMinutes: CFG.delay.minutes,
        remindOn: CFG.remind.on, remindMinutes: CFG.remind.minutes, remindMessage: CFG.remind.message, shipOn: CFG.ship.on };
    },
    saveWorkflow: function (w) {
      var data = clean({ greeting: w.greeting, homeWelcome: w.homeWelcome, receivedMessage: w.receivedMessage, offHoursMessage: w.offHoursMessage, lunchMessage: w.lunchMessage,
        autoCloseOn: !!w.autoCloseOn, autoCloseHours: Math.max(0.5, Math.min(72, +w.autoCloseHours || 4)), autoCloseBusinessOnly: !!w.autoCloseBusinessOnly, autoCloseMessage: w.autoCloseMessage,
        holidays: Array.isArray(w.holidays) ? w.holidays : undefined, delayOn: !!w.delayOn, delayMinutes: Math.max(5, Math.min(480, +w.delayMinutes || 30)),
        remindOn: !!w.remindOn, remindMinutes: Math.max(10, Math.min(600, +w.remindMinutes || 60)), remindMessage: w.remindMessage, shipOn: !!w.shipOn,
        updatedAt: clockNow(), by: (me && me.nick) || '' });
      return db.collection('public').doc('workflow').set(data, { merge: true });
    },
    resetWorkflow: function () { return db.collection('public').doc('workflow').delete().then(function () { applyWorkflow(null); }); },

    publicHome: function () {
      return db.collection('public').doc('home').get().then(function (d) { return d.exists ? d.data() : {}; });
    },
    setHeroImage: function (file) {
      if (!file || !/^image\//.test(file.type || 'image/')) return Promise.reject(new Error('사진 파일만 올릴 수 있어요'));
      return shrinkImage(file, 1560, 0.86).then(function (r) {
        var ref = app.storage().ref('public/hero-' + clockNow() + '.jpg');
        return ref.put(r.blob, { contentType: 'image/jpeg' }).then(function () { return ref.getDownloadURL(); }).then(function (url) {
          return db.collection('public').doc('home').set({ heroUrl: url, updatedAt: clockNow(), by: (me && me.nick) || '' }, { merge: true }).then(function () { return url; });
        });
      });
    },
    resetHeroImage: function () { return db.collection('public').doc('home').set({ heroUrl: '', updatedAt: clockNow() }, { merge: true }); },

    // 사진 보내기: 휴대폰에서 먼저 가로·세로 최대 1280px JPG로 줄여서 올려요 (보통 3~5MB → 0.2~0.4MB)
    sendImage: function (convId, file, msg) {
      if (!file || !/^image\//.test(file.type || 'image/')) return Promise.reject(new Error('사진 파일만 보낼 수 있어요'));
      return shrinkImage(file, 1280, 0.82).then(function (r) {
        var path = 'chat/' + convId + '/' + clockNow() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg';
        var ref = app.storage().ref(path);
        return ref.put(r.blob, { contentType: 'image/jpeg' }).then(function () { return ref.getDownloadURL(); }).then(function (url) {
          return Store.addMessage(convId, Object.assign({}, msg, { text: msg.text || '(사진)', image: { url: url, path: path, w: r.w, h: r.h, kb: Math.round(r.blob.size / 1024) } }));
        });
      });
    },

    addMessage: function (convId, msg) {
      var now = stamp();
      var c = cache.convs[convId] || {};
      var text = String(msg.text || '').slice(0, 2000);
      var m = clean({ from: msg.from, text: text, by: msg.by || '', at: now, card: msg.card || null, page: msg.page || undefined, image: msg.image || undefined, ship: typeof msg.ship === 'string' ? msg.ship.slice(0, 20000) : undefined, flow: Array.isArray(msg.flow) && msg.flow.length ? msg.flow.slice(0, 10) : undefined });
      var batch = db.batch();
      batch.set(convRef(convId).collection('messages').doc(), m);
      var patch = { updatedAt: now, lastText: text };
      if (msg.from === 'customer') {
        patch.lastCustomerAt = now;
        patch.unread = FV.increment(1);
        if (c.status === 'closed') patch.status = 'waiting';
      } else if (msg.from === 'staff') {
        patch.lastStaffAt = now;
        patch.unread = 0;
        if (c.status === 'waiting' || !c.status) patch.status = 'open';
        if (msg.by) patch.assignee = msg.by;
        patch.typing = FV.delete();
      }
      batch.update(convRef(convId), patch);
      // 메시지를 먼저 만들어야 고객 규칙(자기 상담) 확인이 돼요 — 새 상담은 생성 직후라 순서를 지켜 보냅니다
      return batch.commit().then(function () {
        if (msg.from === 'staff' && Store.onStaffReply) { try { Store.onStaffReply(convId); } catch (e) {} }
      }).catch(fail);
    },

    // 고객이 상담창을 보고 있다는 표시 (보고 있으면 알림톡을 안 보내요)
    touchSeen: function (convId) {
      return convRef(convId).update({ seenAt: clockNow() }).catch(function () {});
    },
    // 알림톡 링크(상담번호.열쇠)로 다른 기기에서 열 때 이 기기로 상담을 옮겨요
    claim: function (convId, key) {
      return convRef(convId).update({ customerUid: Store.uid(), claimKey: key });
    },

    update: function (convId, patch) { return convRef(convId).update(patch).catch(fail); },
    markRead: function (convId) {
      var c = cache.convs[convId];
      if (c && c.unread) convRef(convId).update({ unread: 0 }).catch(fail);
    },
    close: function (convId, byText) {
      var c = cache.convs[convId];
      if (!c || c.status === 'closed') return;
      var now = stamp();
      var batch = db.batch();
      if (byText) batch.set(convRef(convId).collection('messages').doc(), { from: 'bot', text: byText, by: '', at: now });
      batch.set(convRef(convId).collection('messages').doc(), { from: 'system', text: '상담이 종료됐어요', by: '', at: now + 1 });
      batch.update(convRef(convId), { status: 'closed', closedAt: now, updatedAt: now, lastText: byText || '상담이 종료됐어요', typing: FV.delete() });
      return batch.commit().catch(fail);
    },
    reopen: function (convId) { return convRef(convId).update({ status: 'open', updatedAt: clockNow() }).catch(fail); },
    setTyping: function (convId, who) { return convRef(convId).update({ typing: { who: who, at: clockNow() } }).catch(function () {}); },

    // 자동 종료: 직원이 마지막으로 답했고, 고객 답이 없이 기준 시간이 지나면 종료
    autoCloseDueAt: function (c) {
      if (CFG.autoClose.on === false) return null;
      if (c.status !== 'open' || !c.lastStaffAt || c.lastCustomerAt > c.lastStaffAt) return null;
      if (cache.settings.testAutoClose) return c.lastStaffAt + 60 * 1000;
      var need = CFG.autoClose.hours * 3600 * 1000;
      if (!CFG.autoClose.countOnlyBusinessHours) return c.lastStaffAt + need;
      return Hours.addBusinessMs(c.lastStaffAt, need);
    },
    // (자동 종료는 아래 autoCloseOnce로 — 직원 화면이 여러 개 열려 있어도 딱 한 번만 종료돼요)
    sweepAutoClose: function () {
      if (role !== 'staff' || !me) return;
      var now = clockNow();
      Object.keys(cache.convs).forEach(function (id) {
        var c = cache.convs[id], due = Store.autoCloseDueAt(c);
        if (!due) return;
        if (now >= due) { autoCloseOnce(id, c.lastStaffAt); return; }
        // 종료 전 확인 메시지 (한 번만 — 여러 직원 화면이 열려 있어도 중복 안 되게 잠금)
        var lead = CFG.remind.minutes * 60000;
        if (CFG.remind.on && !cache.settings.testAutoClose && lead < CFG.autoClose.hours * 3600000 && now >= due - lead && c.remindedFor !== c.lastStaffAt) {
          var ref = convRef(id), stamp0 = c.lastStaffAt;
          db.runTransaction(function (tx) {
            return tx.get(ref).then(function (d) {
              var x = d.data() || {};
              if (x.remindedFor === stamp0 || x.status !== 'open' || x.lastStaffAt !== stamp0) return false;
              tx.update(ref, { remindedFor: stamp0 }); return true;
            });
          }).then(function (ok) { if (ok) Store.addMessage(id, { from: 'bot', text: CFG.remind.message }); }, function () {});
        }
      });
    },
    // 답변 지연: 고객 메시지 후 운영시간 기준 N분 넘게 직원 답이 없으면
    delayDueAt: function (c) {
      if (!CFG.delay || !CFG.delay.on || c.status === 'closed' || !c.lastCustomerAt || (c.lastStaffAt || 0) >= c.lastCustomerAt) return null;
      return Hours.addBusinessMs(c.lastCustomerAt, CFG.delay.minutes * 60000);
    },
    // 배송 자동 답변 잠금 (한 상담에 한 번)
    claimAutoShip: function (id) {
      var ref = convRef(id);
      return db.runTransaction(function (tx) {
        return tx.get(ref).then(function (d) { var x = d.data() || {}; if (x.autoShip) return false; tx.update(ref, { autoShip: clockNow() }); return true; });
      }).catch(function () { return false; });
    },

    /* ── 매크로 ── */
    macros: function () { return Object.keys(cache.macros).map(function (k) { return cache.macros[k]; }).sort(function (a, b) { return (b.uses || 0) - (a.uses || 0); }); },
    saveMacro: function (m) {
      var data = clean({ key: m.key, cat: m.cat || '', text: m.text, tag: m.tag || '', closeAfter: !!m.closeAfter, fav: !!m.fav, by: m.by, updatedAt: clockNow() });
      if (m.id) { db.collection('macros').doc(m.id).set(data, { merge: true }).catch(fail); return Object.assign({}, m); }
      var ref = db.collection('macros').doc();
      data.uses = 0;
      cache.macros[ref.id] = Object.assign({ id: ref.id }, data);
      ref.set(data).catch(fail);
      return Object.assign({ id: ref.id }, data);
    },
    deleteMacro: function (id) { delete cache.macros[id]; return db.collection('macros').doc(id).delete().catch(fail); },
    countMacroUse: function (id) { return db.collection('macros').doc(id).update({ uses: FV.increment(1) }).catch(fail); },

    /* ── 설정 ── */
    settings: function () { return cache.settings; },
    setSetting: function (k, v) { var p = {}; p[k] = v; return db.collection('settings').doc('main').set(p, { merge: true }).catch(fail); },

    // 테스트 대화 모두 지우기 (관리자만)
    resetConversations: function () {
      return db.collection('conversations').get().then(function (snap) {
        return Promise.all(snap.docs.map(function (d) {
          return d.ref.collection('messages').get().then(function (ms) {
            var b = db.batch();
            ms.forEach(function (m) { b.delete(m.ref); });
            b.delete(d.ref);
            return b.commit();
          });
        }));
      });
    }
  };

  /* ── 운영시간 계산 ── */
  function hm(s) { var p = s.split(':'); return (+p[0]) * 60 + (+p[1]); }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function isWorkday(d) { return CFG.hours.days.indexOf(d.getDay()) >= 0 && CFG.holidays.indexOf(ymd(d)) < 0; }
  // 하루의 운영 구간 [시작분, 끝분] 목록 (점심 제외)
  // 자동 종료·지연 경고 시간 세기: 점심시간도 포함해서 셉니다 (대표 결정 12/18). 고객 안내의 '점심시간' 표시는 그대로.
  function windows() {
    return [[hm(CFG.hours.open), hm(CFG.hours.close)]];
  }
  // 고객 안내용(지금 상담 가능?): 점심시간은 쉬는 시간으로 보여줘요
  function openWindows() {
    var o = hm(CFG.hours.open), c = hm(CFG.hours.close);
    if (!CFG.hours.lunch) return [[o, c]];
    return [[o, hm(CFG.hours.lunch[0])], [hm(CFG.hours.lunch[1]), c]];
  }
  var Hours = {
    state: function (now) {
      now = now || new Date(clockNow());
      var min = now.getHours() * 60 + now.getMinutes();
      if (isWorkday(now)) {
        var w = openWindows();
        for (var i = 0; i < w.length; i++) if (min >= w[i][0] && min < w[i][1]) return { open: true, label: '지금 상담 가능해요' };
        if (CFG.hours.lunch && min >= hm(CFG.hours.lunch[0]) && min < hm(CFG.hours.lunch[1])) {
          return { open: false, lunch: true, label: '점심시간이에요 · ' + CFG.hours.lunch[1] + '부터 답변', next: '오늘 ' + CFG.hours.lunch[1] + '부터' };
        }
      }
      return { open: false, label: '지금은 운영시간이 아니에요 · ' + Hours.nextOpenText(now) + ' 답변', next: Hours.nextOpenText(now) };
    },
    nextOpenText: function (now) {
      var d = new Date(now);
      var min = d.getHours() * 60 + d.getMinutes();
      if (isWorkday(d) && min < hm(CFG.hours.open)) return '오늘 오전 ' + CFG.hours.open + '부터';
      for (var i = 1; i <= 14; i++) {
        var n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
        if (isWorkday(n)) {
          var day = i === 1 ? '내일' : (n.getMonth() + 1) + '월 ' + n.getDate() + '일(' + '일월화수목금토'[n.getDay()] + ')';
          return day + ' 오전 ' + CFG.hours.open + '부터';
        }
      }
      return '다음 운영일에';
    },
    // from 시점부터 운영시간만 needMs 만큼 지난 시각
    addBusinessMs: function (from, needMs) {
      var left = needMs;
      var d = new Date(from);
      for (var day = 0; day < 60 && left > 0; day++) {
        var base = new Date(d.getFullYear(), d.getMonth(), d.getDate() + day);
        if (!isWorkday(base)) continue;
        var w = windows();
        for (var i = 0; i < w.length; i++) {
          var s = base.getTime() + w[i][0] * 60000, e = base.getTime() + w[i][1] * 60000;
          if (e <= from) continue;
          var st = Math.max(s, from);
          if (e - st >= left) return st + left;
          left -= (e - st);
        }
      }
      return from + needMs;
    },
    hoursText: function () {
      var map = '일월화수목금토';
      var ds = CFG.hours.days;
      var dayTxt = ds.length === 5 && ds[0] === 1 && ds[4] === 5 ? '월–금' : ds.map(function (x) { return map[x]; }).join('·');
      return { days: dayTxt, time: CFG.hours.open + '–' + CFG.hours.close, lunch: CFG.hours.lunch ? CFG.hours.lunch.join('–') : '' };
    }
  };

  /* ── 공용 도구 ── */
  var Util = {
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    },
    time: function (t) {
      var d = new Date(t), h = d.getHours(), m = String(d.getMinutes()).padStart(2, '0');
      return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + m;
    },
    ago: function (t) {
      var s = Math.floor((clockNow() - t) / 1000);
      if (s < 60) return '방금';
      if (s < 3600) return Math.floor(s / 60) + '분';
      if (s < 86400) return Math.floor(s / 3600) + '시간';
      var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate();
    },
    // 종료 예정 시각: 1시간 안이면 'n분 뒤', 오늘이면 '오늘 14:22', 아니면 '12/21(월) 14:22' (short면 '월 14:22')
    dueText: function (t, short) {
      var now = clockNow(), ms = t - now;
      if (ms <= 0) return '곧';
      if (ms < 3600000) return Math.ceil(ms / 60000) + '분 뒤';
      var d = new Date(t), n = new Date(now), hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      var day = new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate());
      var wd = '일월화수목금토'[d.getDay()];
      if (day === 0) return (short ? '' : '오늘 ') + hm;
      if (day === 86400000 && !short) return '내일 ' + hm;
      return (short ? wd : (d.getMonth() + 1) + '/' + d.getDate() + '(' + wd + ')') + ' ' + hm;
    },
    left: function (ms) {
      if (ms <= 0) return '곧';
      var m = Math.ceil(ms / 60000);
      if (m < 60) return m + '분';
      return Math.floor(m / 60) + '시간 ' + (m % 60) + '분';
    },
    /* 교환·반품 범위: 주문 안 상품 중 몇 개를 골랐는지 → '부분 반품 · 2개 중 1개' / '전체 반품' */
    orderScope: function (o) {
      var its = (o && o.items) || [];
      if (!its.length || !its.some(function (it) { return typeof it.picked === 'boolean'; })) return null;
      var n = its.filter(function (it) { return it.picked; }).length, all = n === its.length;
      var k = String((o && o.kind) || '');
      var word = (k === '교환' || k === '반품') ? (all ? '전체 ' : '부분 ') + k : (all ? '주문 전체' : '일부 상품');
      return { part: !all, text: word + (all ? (its.length > 1 ? ' · ' + its.length + '개 모두' : '') : ' · ' + its.length + '개 중 ' + n + '개') };
    },
    scopeHtml: function (o) {
      var sc = Util.orderScope(o);
      return sc ? '<span class="oscope' + (sc.part ? ' part' : '') + '">' + Util.esc(sc.text) + '</span>' : '';
    },
    /* 배송 조회 카드 — 주문(카페24)과 우체국 위치로 '오늘의집' 같은 단계 카드를 그려요 */
    shipData: function (o) {
      var groups = [], byInv = {};
      (o.items || []).forEach(function (it) {
        var key = it.invoice || '_none';
        if (!byInv[key]) { byInv[key] = { courier: it.courier || '', invoice: it.invoice || '', shipped: it.shipped || '', delivered: it.delivered || '', status: it.statusText || it.status || '', trace: it.trace || null, items: [] }; groups.push(byInv[key]); }
        byInv[key].items.push({ name: it.name, option: it.option || '', qty: it.qty || 1 });
      });
      return { no: o.no, groups: groups.slice(0, 4) };
    },
    shipStage: function (g) {
      var last = g.trace && g.trace.steps && g.trace.steps[g.trace.steps.length - 1];
      var s = String((last && last.s) || (g.trace && g.trace.state) || '');
      if (g.delivered || /배달완료|배송완료/.test(s) || /배송완료/.test(g.status)) return 3;
      if (/배달준비|배달중|배달 중/.test(s)) return 2;
      if (last && !/운송장출력/.test(s)) return 1;
      if (g.invoice && (g.shipped || /배송중/.test(g.status)) && !last) return 1;
      return 0;
    },
    shipCard: function (ship) {
      var esc = Util.esc;
      try { if (typeof ship === 'string') ship = JSON.parse(ship); } catch (e) { return ''; }
      if (!ship || !ship.groups) return '';
      var wd = function (d, t) { var m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(d || ''); if (!m) return ''; var x = new Date(+m[1], +m[2] - 1, +m[3]); return (+m[2]) + '/' + (+m[3]) + '(' + '일월화수목금토'[x.getDay()] + ')' + (t ? ' ' + t : ''); };
      var nice = function (s) { return s === '운송장출력' ? '송장 발행' : s; };
      var LABEL = ['출고 준비', '배송 중', '배달 출발', '배송 완료'];
      return ship.groups.map(function (g) {
        var st = Util.shipStage(g), steps = (g.trace && g.trace.steps) || [], last = steps[steps.length - 1];
        var head = st === 3 ? '배송이 완료됐어요' : st === 2 ? '<em>오늘</em> 도착 예정이에요' : st === 1 ? '배송 중이에요' : g.invoice ? '곧 출고돼요' : '출고 준비 중이에요';
        var h = '<div class="shipc"><div class="shipc-h">' + head + '</div>';
        if (g.invoice) h += '<div class="shipc-inv"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.6"/><circle cx="17" cy="17.5" r="1.6"/></svg><span><em>' + esc(g.courier || '택배') + '</em>' + esc(g.invoice) + '</span><button type="button" class="shipc-copy" data-copy="' + esc(g.invoice) + '">복사</button></div>';
        h += '<ol class="shipc-steps">' + LABEL.map(function (lb, i) {
          var cls = i < st ? 'done' : i === st ? 'now' : '';
          var sub = '';
          if (i === st) {
            if (last && st < 3) sub = esc((last.at || '') + (last.at ? ' · ' : '') + nice(last.s || '')) + '<br>' + esc(wd(last.d, last.t));
            else if (st === 3 && (g.delivered || last)) sub = esc(g.delivered ? wd(g.delivered) : wd(last.d, last.t));
            else if (st === 0 && !g.invoice) sub = '상품을 준비하고 있어요';
            else if (st === 0 && last) sub = esc(nice(last.s) + ' · ' + wd(last.d, last.t));
          }
          return '<li class="' + cls + '"><b>' + lb + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</li>';
        }).join('') + '</ol>';
        h += '<div class="shipc-items">' + g.items.map(function (it) { return '<div>' + esc(it.name) + (it.option ? '<small>' + esc(it.option) + (it.qty > 1 ? ' · ' + it.qty + '개' : '') + '</small>' : '') + '</div>'; }).join('') + '</div>';
        if (steps.length > 1) h += '<details class="shipc-log"><summary>이동 기록 보기</summary>' + steps.slice().reverse().map(function (x) { return '<div><span>' + esc(wd(x.d, x.t)) + '</span>' + esc(nice(x.s)) + (x.at ? ' · ' + esc(x.at) : '') + '</div>'; }).join('') + '</details>';
        return h + '</div>';
      }).join('');
    },
    fill: function (text, c) {
      var o = (c && c.order) || {};
      return String(text)
        .replace(/\{고객명\}/g, (c && c.customer && c.customer.name) || '고객')
        .replace(/\{주문번호\}/g, o.no || '')
        .replace(/\{상품명\}/g, o.name || '')
        .replace(/\{옵션\}/g, o.option || '');
    }
  };


  Store.idToken = function () { return auth.currentUser ? auth.currentUser.getIdToken() : Promise.reject(new Error('no user')); };
  window.TalkStore = Store;
  window.TalkHours = Hours;
  window.TalkUtil = Util;
})();
