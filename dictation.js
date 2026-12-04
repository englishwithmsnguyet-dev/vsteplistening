/**
 * VSTEP LISTENING - DICTATION STUDIO ENGINE (dictation.js)
 * Supports:
 * 1. Fill in the Blanks (Easy ~25%, Medium ~45%, Hard ~70%) with smart vocab/content word selection
 * 2. Full Dictation (Segmented & Whole Passage) with LCS word-level diff & next-word hint
 * 3. Dictation Audio Player (Play/Pause, ±3s, Speed 0.6x-1.25x, A-B Loop, Alt+Space/Arrow shortcuts)
 * 4. Full sync with VstepApp class lock rules (app.isItemUnlocked)
 */

class DictationManager {
    constructor(app) {
        this.app = app;
        this.catalog = [];
        this.filter = 'all';
        this.searchQuery = '';
        this.progress = this.loadProgress();

        // Active Studio State
        this.currentLesson = null;
        this.currentSubIndex = 0; // For multi-question lessons (Part 1 Practice) or -1 for all
        this.mode = 'blanks'; // 'blanks' | 'full'
        this.difficulty = 'easy'; // 'easy' | 'medium' | 'hard'
        this.fullLayout = 'segmented'; // 'segmented' | 'whole'
        this.blankSeed = 1;
        this.returnHash = 'dictation';

        // Generated items for current stage
        this.blanksData = []; // { id, answer, displayAnswer, hintLevel }
        this.fullSegments = []; // { index, speaker, plainText, words }
        this.lastFocusedBlankId = null;
        this.lastFocusedSegmentIdx = 0;

        // Audio / A-B loop state
        this.audio = null;
        this.loopA = null;
        this.loopB = null;
        this.isDraggingSlider = false;

        // Common stopwords (lower priority for blanking in Easy mode)
        this.stopWords = new Set([
            'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'by', 'as',
            'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that',
            'these', 'those', 'i', 'you', 'he', 'she', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
            'my', 'your', 'his', 'our', 'their', 'so', 'if', 'do', 'does', 'did', 'has', 'have', 'had',
            'not', 'no', 'yes', 'oh', 'uh', 'um', 'well', 'hi', 'hey', 'ok', 'okay', 'from', 'with'
        ]);

        // UK <-> US spelling equivalents for fair grading
        this.spellingMap = {
            centre: 'center', centres: 'centers',
            programme: 'program', programmes: 'programs',
            colour: 'color', colours: 'colors', coloured: 'colored', colourful: 'colorful',
            favourite: 'favorite', favourites: 'favorites',
            organise: 'organize', organised: 'organized', organising: 'organizing', organisation: 'organization',
            travelling: 'traveling', travelled: 'traveled', traveller: 'traveler', travellers: 'travelers',
            cancelled: 'canceled', cancelling: 'canceling',
            catalogue: 'catalog', catalogues: 'catalogs',
            theatre: 'theater', theatres: 'theaters',
            realise: 'realize', realised: 'realized', realising: 'realizing',
            apologise: 'apologize', apologised: 'apologized',
            grey: 'gray',
            neighbour: 'neighbor', neighbours: 'neighbors', neighbourhood: 'neighborhood',
            cheque: 'check', cheques: 'checks',
            practise: 'practice', practised: 'practiced',
            licence: 'license',
            defence: 'defense',
            kilometre: 'kilometer', kilometres: 'kilometers',
            metre: 'meter', metres: 'meters',
            humour: 'humor', behaviour: 'behavior', honour: 'honor', labour: 'labor', flavour: 'flavor',
            recognise: 'recognize', recognised: 'recognized',
            specialise: 'specialize', specialised: 'specialized',
            summarise: 'summarize', emphasise: 'emphasize', analyse: 'analyze',
            enrol: 'enroll', enrolled: 'enrolled', enroling: 'enrolling',
            fulfil: 'fulfill', fulfilled: 'fulfilled',
            skilful: 'skillful', marvellous: 'marvelous',
            modelling: 'modeling', counsellor: 'counselor', jewellery: 'jewelry',
            recognises: 'recognizes', specialises: 'specializes', organises: 'organizes'
        };

        // Common English contraction expansions for flexible Full Dictation matching
        this.contractionMap = {
            "i'm": "i am", "you're": "you are", "we're": "we are", "they're": "they are",
            "he's": "he is", "she's": "she is", "it's": "it is", "that's": "that is",
            "there's": "there is", "here's": "here is", "what's": "what is", "who's": "who is",
            "where's": "where is", "let's": "let us", "name's": "name is",
            "i've": "i have", "you've": "you have", "we've": "we have", "they've": "they have",
            "i'll": "i will", "you'll": "you will", "he'll": "he will", "she'll": "she will",
            "we'll": "we will", "they'll": "they will", "it'll": "it will", "there'll": "there will",
            "i'd": "i would", "you'd": "you would", "he'd": "he would", "she'd": "she would",
            "we'd": "we would", "they'd": "they would",
            "don't": "do not", "doesn't": "does not", "didn't": "did not",
            "isn't": "is not", "aren't": "are not", "wasn't": "was not", "weren't": "were not",
            "haven't": "have not", "hasn't": "has not", "hadn't": "had not",
            "won't": "will not", "wouldn't": "would not", "can't": "cannot", "couldn't": "could not",
            "shouldn't": "should not", "mustn't": "must not"
        };

        this.boundEvents = false;
    }

    init() {
        this.audio = document.getElementById('dt-native-audio');
        this.buildCatalog();
        if (!this.boundEvents) {
            this.bindUIEvents();
            this.boundEvents = true;
        }
        this.renderCatalog();
    }

    /* ======================================================================
       PROGRESS STORAGE
       ====================================================================== */
    loadProgress() {
        try {
            const raw = localStorage.getItem('vstep-dictation-progress');
            if (raw) {
                const parsed = JSON.parse(raw);
                return {
                    bestScores: parsed.bestScores || {}
                };
            }
        } catch (e) {
            console.error('Dictation progress load error:', e);
        }
        return { bestScores: {} };
    }

    saveProgress() {
        try {
            localStorage.setItem('vstep-dictation-progress', JSON.stringify(this.progress));
        } catch (e) {
            console.error('Dictation progress save error:', e);
        }
    }

    recordResult(lessonId, percent, mode) {
        const prev = this.progress.bestScores[lessonId];
        if (!prev || percent >= prev.percent) {
            this.progress.bestScores[lessonId] = {
                percent,
                mode,
                updatedAt: new Date().toISOString()
            };
            this.saveProgress();
        }
        this.renderCatalog();
    }

    /* ======================================================================
       CATALOG BUILDING FROM VSTEP_DATA
       ====================================================================== */
    stripHtml(html) {
        if (!html) return '';
        return String(html)
            .replace(/<br\s*\/?>/gi, ' ')
            .replace(/<[^>]+>/g, '')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/\s+/g, ' ')
            .trim();
    }

    cleanDictationLine(rawLine) {
        let text = this.stripHtml(rawLine);
        // Normalize curly quotes/dashes
        text = text
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201C\u201D]/g, '"')
            .replace(/[\u2013\u2014]/g, '-')
            .replace(/\u2026/g, '...');

        // Extract speaker label if present at start
        let speaker = '';
        const speakerMatch = text.match(/^(M|W|Man|Woman|Nam|Nữ|Tutor|Julie Brooks|Speaker\s*\d*)\s*:\s*/i);
        if (speakerMatch) {
            speaker = speakerMatch[1].trim() + ':';
            text = text.slice(speakerMatch[0].length);
        }

        // Strip embedded question answer markers like (1), (2), (10)
        text = text.replace(/\(\s*\d+\s*\)\s*/g, '').replace(/\s+/g, ' ').trim();

        return { speaker, text };
    }

    countWordsInSubItems(subItems) {
        let total = 0;
        subItems.forEach(si => {
            (si.en || []).forEach(line => {
                const { text } = this.cleanDictationLine(line);
                if (text) total += text.split(/\s+/).filter(Boolean).length;
            });
        });
        return total;
    }

    collectVocabFromPractice(p) {
        const list = [];
        if (Array.isArray(p.vocabulary)) list.push(...p.vocabulary);
        if (Array.isArray(p.questions)) {
            p.questions.forEach(q => {
                if (Array.isArray(q.vocabulary)) list.push(...q.vocabulary);
            });
        }
        return list;
    }

    buildCatalog() {
        const d = (this.app && this.app.data) || window.VSTEP_DATA;
        if (!d) return;

        const items = [];

        // 1. Part 1 Theory Examples (24 short clips)
        if (d.part1 && Array.isArray(d.part1.theory)) {
            d.part1.theory.forEach(t => {
                (t.examples || []).forEach((ex, idx) => {
                    if (!ex.audio || !ex.en_transcript || !ex.en_transcript.length) return;
                    const exNum = String(ex.number || idx + 1).padStart(2, '0');
                    const subItems = [{
                        label: `Example ${exNum}`,
                        en: ex.en_transcript,
                        vi: ex.vi_transcript || [],
                        vocab: ex.vocabulary || []
                    }];
                    items.push({
                        id: `dt_${ex.id}`,
                        sourceKey: `theory:${t.id}:${ex.number || idx + 1}`,
                        category: 'p1-theory',
                        part: 1,
                        unlockId: t.id,
                        isTheory: true,
                        badge: 'Part 1 · Lý thuyết',
                        title: `${t.title} — Example ${exNum}`,
                        subtitle: this.stripHtml(ex.question) || 'Đoạn hội thoại / thông báo ngắn',
                        audio: ex.audio,
                        wordCount: this.countWordsInSubItems(subItems),
                        subItems
                    });
                });
            });
        }

        // 2. Part 1 Practice Tests (4 combined audio tests, each 8 questions)
        if (d.part1 && Array.isArray(d.part1.practice)) {
            d.part1.practice.forEach(p => {
                if (!p.audio || !Array.isArray(p.questions) || !p.questions.length) return;
                const subItems = p.questions.map((q, idx) => ({
                    label: `Câu ${q.number || idx + 1}`,
                    questionHint: this.stripHtml(q.question),
                    en: q.en_transcript || [],
                    vi: q.vi_transcript || [],
                    vocab: q.vocabulary || []
                }));
                items.push({
                    id: `dt_${p.id}`,
                    sourceKey: `practice:1:${p.id}`,
                    category: 'p1-practice',
                    part: 1,
                    unlockId: p.id,
                    isTheory: false,
                    badge: 'Part 1 · Đề tổng hợp',
                    title: `PART 01 — ${p.title}`,
                    subtitle: `Gồm ${subItems.length} đoạn nghe ngắn (có thể chọn chép từng câu 1 → ${subItems.length} hoặc cả bài)`,
                    audio: p.audio,
                    wordCount: this.countWordsInSubItems(subItems),
                    subItems
                });
            });
        }

        // 3. Part 2 Practice Tests (8 long conversations)
        if (d.part2 && Array.isArray(d.part2.practice)) {
            d.part2.practice.forEach(p => {
                if (!p.audio || !p.en_transcript || !p.en_transcript.length) return;
                const subItems = [{
                    label: 'Hội thoại đầy đủ',
                    en: p.en_transcript,
                    vi: p.vi_transcript || [],
                    vocab: this.collectVocabFromPractice(p)
                }];
                const firstQ = p.questions && p.questions[0] ? this.stripHtml(p.questions[0].question) : 'Hội thoại dài giữa 2 người nói';
                items.push({
                    id: `dt_${p.id}`,
                    sourceKey: `practice:2:${p.id}`,
                    category: 'p2',
                    part: 2,
                    unlockId: p.id,
                    isTheory: false,
                    badge: 'PART 02',
                    title: `PART 02 — ${p.title}`,
                    subtitle: firstQ,
                    audio: p.audio,
                    wordCount: this.countWordsInSubItems(subItems),
                    subItems
                });
            });
        }

        // 4. Part 3 Practice Tests (5 long talks)
        if (d.part3 && Array.isArray(d.part3.practice)) {
            d.part3.practice.forEach(p => {
                if (!p.audio || !p.en_transcript || !p.en_transcript.length) return;
                const subItems = [{
                    label: 'Bài nói đầy đủ',
                    en: p.en_transcript,
                    vi: p.vi_transcript || [],
                    vocab: this.collectVocabFromPractice(p)
                }];
                const firstQ = p.questions && p.questions[0] ? this.stripHtml(p.questions[0].question) : 'Bài nói / bài giảng học thuật dài';
                items.push({
                    id: `dt_${p.id}`,
                    sourceKey: `practice:3:${p.id}`,
                    category: 'p3',
                    part: 3,
                    unlockId: p.id,
                    isTheory: false,
                    badge: 'PART 03',
                    title: `PART 03 — ${p.title}`,
                    subtitle: firstQ,
                    audio: p.audio,
                    wordCount: this.countWordsInSubItems(subItems),
                    subItems
                });
            });
        }

        this.catalog = items;
    }

    isLessonUnlocked(lesson) {
        if (!lesson) return false;
        if (this.app && typeof this.app.isItemUnlocked === 'function') {
            return this.app.isItemUnlocked(lesson.part, lesson.unlockId, lesson.isTheory);
        }
        return true;
    }

    /* ======================================================================
       CATALOG RENDERING
       ====================================================================== */
    renderCatalog() {
        const grid = document.getElementById('dictation-catalog-grid');
        if (!grid) return;

        if (!this.catalog.length) {
            this.buildCatalog();
        }

        // Update hero stats
        const unlockedCount = this.catalog.filter(item => this.isLessonUnlocked(item)).length;
        const completedEntries = this.catalog
            .map(item => this.progress.bestScores[item.id])
            .filter(Boolean);
        const completedCount = completedEntries.length;
        const avgPercent = completedCount
            ? Math.round(completedEntries.reduce((s, r) => s + r.percent, 0) / completedCount)
            : 0;

        const elComp = document.getElementById('dt-stat-completed');
        const elUnl = document.getElementById('dt-stat-unlocked');
        const elAvg = document.getElementById('dt-stat-avg');
        if (elComp) elComp.textContent = `${completedCount}/${this.catalog.length}`;
        if (elUnl) elUnl.textContent = `${unlockedCount}/${this.catalog.length}`;
        if (elAvg) elAvg.textContent = `${avgPercent}%`;

        // Filter & search
        const q = (this.searchQuery || '').toLowerCase().trim();
        const filtered = this.catalog.filter(item => {
            if (this.filter !== 'all' && item.category !== this.filter) return false;
            if (q) {
                const haystack = `${item.title} ${item.subtitle} ${item.badge}`.toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });

        if (!filtered.length) {
            grid.innerHTML = `
                <div class="dt-empty-state">
                    <i class="fa-solid fa-magnifying-glass" style="font-size: 2rem; margin-bottom: 10px; opacity: 0.5;"></i>
                    <p>Không tìm thấy bài nghe chép chính tả phù hợp với từ khóa của bạn.</p>
                </div>
            `;
            return;
        }

        grid.innerHTML = filtered.map(item => {
            const unlocked = this.isLessonUnlocked(item);
            const best = this.progress.bestScores[item.id];
            const statusBadge = !unlocked
                ? `<span class="dt-lock-pill"><i class="fa-solid fa-lock"></i> Đang khóa</span>`
                : best
                    ? `<span class="dt-score-pill"><i class="fa-solid fa-circle-check"></i> ${best.percent}%</span>`
                    : '';

            const subMeta = item.subItems.length > 1
                ? `${item.subItems.length} câu · ~${item.wordCount} từ`
                : `~${item.wordCount} từ`;

            return `
                <div class="dt-catalog-card ${!unlocked ? 'locked' : ''} ${best ? 'completed' : ''}" data-lesson-id="${item.id}">
                    <div class="dt-card-top">
                        <span class="dt-part-tag ${item.category}">${item.badge}</span>
                        ${statusBadge}
                    </div>
                    <h4 class="dt-card-title">${this.escapeHtml(item.title)}</h4>
                    <p class="dt-card-sub">${this.escapeHtml(item.subtitle)}</p>
                    <div class="dt-card-footer">
                        <span><i class="fa-regular fa-file-lines"></i> ${subMeta}</span>
                        <span class="dt-card-cta">
                            ${unlocked ? 'Luyện ngay <i class="fa-solid fa-arrow-right"></i>' : 'Mở khóa <i class="fa-solid fa-key"></i>'}
                        </span>
                    </div>
                </div>
            `;
        }).join('');

        grid.querySelectorAll('.dt-catalog-card').forEach(card => {
            card.addEventListener('click', () => {
                const id = card.getAttribute('data-lesson-id');
                this.openLessonById(id, 'dictation');
            });
        });
    }

    /* ======================================================================
       OPENING LESSONS (FROM CATALOG OR DIRECTLY FROM PRACTICE / THEORY)
       ====================================================================== */
    openLessonById(lessonId, returnHash = 'dictation') {
        if (!this.catalog.length) this.buildCatalog();
        const lesson = this.catalog.find(item => item.id === lessonId);
        if (!lesson) {
            alert('Không tìm thấy bài nghe chép chính tả này!');
            return;
        }
        this.openLesson(lesson, returnHash);
    }

    openFromPractice(partNum, id, isTheory = false, exampleNum = null) {
        if (!this.catalog.length) this.buildCatalog();
        let target = null;
        if (isTheory && exampleNum !== null) {
            target = this.catalog.find(item => item.sourceKey === `theory:${id}:${exampleNum}`);
        } else if (isTheory) {
            target = this.catalog.find(item => item.isTheory && item.unlockId === id);
        } else {
            target = this.catalog.find(item => item.sourceKey === `practice:${partNum}:${id}`);
        }
        if (!target) {
            alert('Bài học này chưa có dữ liệu chép chính tả.');
            return;
        }
        this.openLesson(target, 'practice-run');
    }

    openLesson(lesson, returnHash = 'dictation') {
        if (!this.isLessonUnlocked(lesson)) {
            if (this.app && typeof this.app.promptUnlock === 'function') {
                this.app.promptUnlock(lesson.part, lesson.unlockId, lesson.isTheory, () => {
                    this.renderCatalog();
                    this.openLesson(lesson, returnHash);
                });
            }
            return;
        }

        // Stop any other active practice audio
        if (this.app && typeof this.app.stopAudio === 'function') {
            this.app.stopAudio();
        }

        this.currentLesson = lesson;
        this.currentSubIndex = 0;
        this.returnHash = returnHash || 'dictation';
        this.blankSeed = Math.floor(Math.random() * 10000) + 1;
        this.clearABLoop();

        // Update Topbar
        const backLabel = document.getElementById('dt-back-btn-label');
        if (backLabel) {
            backLabel.textContent = this.returnHash === 'practice-run'
                ? 'Quay lại bài luyện nghe'
                : 'Thư viện Chép chính tả';
        }

        const badge = document.getElementById('dt-part-badge');
        if (badge) {
            badge.textContent = lesson.badge;
            badge.className = `audio-badge bg-${lesson.part === 1 ? 'purple' : lesson.part === 2 ? 'blue' : 'green'}`;
        }
        const titleEl = document.getElementById('dt-lesson-title');
        if (titleEl) titleEl.textContent = lesson.title;
        const subEl = document.getElementById('dt-lesson-subtitle');
        if (subEl) subEl.textContent = `(~${lesson.wordCount} từ)`;

        // Setup Audio
        if (this.audio) {
            this.audio.pause();
            this.audio.src = lesson.audio;
            this.audio.load();
            this.audio.playbackRate = this.getSelectedSpeed();
            this.updatePlayPauseIcon(false);
            this.resetTimelineUI();
        }

        // Hide previous result & collapse reference panel
        const resCard = document.getElementById('dt-result-card');
        if (resCard) resCard.classList.add('hidden');
        const refBody = document.getElementById('dt-reference-body');
        const refToggle = document.getElementById('dt-reference-toggle');
        if (refBody) refBody.classList.add('hidden');
        if (refToggle) refToggle.classList.remove('open');

        // Render sub-item tabs if multiple (e.g., Part 1 Practice with 8 questions)
        this.renderSubItemTabs();

        // Render main dictation workspace & reference panel
        this.renderStage();
        this.renderReferencePanel();

        // Navigate to dictation-run view
        if (window.location.hash !== '#dictation-run') {
            window.location.hash = 'dictation-run';
        } else if (this.app) {
            this.app.switchView('dictation-run');
        }
    }

    getActiveSubContent() {
        if (!this.currentLesson) return { en: [], vi: [], vocab: [] };
        const subs = this.currentLesson.subItems;
        if (subs.length === 1 || this.currentSubIndex >= 0) {
            const idx = Math.min(Math.max(0, this.currentSubIndex), subs.length - 1);
            return subs[idx];
        }
        // Combined all subItems (for Part 1 Practice "Tất cả 8 câu")
        const en = [];
        const vi = [];
        const vocab = [];
        subs.forEach((s, i) => {
            en.push(`__SECTION_HEADER__Câu ${i + 1}`);
            (s.en || []).forEach(l => en.push(l));
            vi.push(`<strong>Câu ${i + 1}:</strong>`);
            (s.vi || []).forEach(l => vi.push(l));
            (s.vocab || []).forEach(v => vocab.push(v));
        });
        return { label: 'Tất cả 8 câu', en, vi, vocab };
    }

    renderSubItemTabs() {
        const container = document.getElementById('dt-subitem-tabs');
        if (!container || !this.currentLesson) return;

        const subs = this.currentLesson.subItems;
        if (subs.length <= 1) {
            container.classList.add('hidden');
            container.innerHTML = '';
            return;
        }

        container.classList.remove('hidden');
        const buttons = subs.map((s, idx) => `
            <button type="button" class="dt-subitem-tab ${this.currentSubIndex === idx ? 'active' : ''}" data-sub-idx="${idx}">
                ${this.escapeHtml(s.label)}
            </button>
        `).join('');

        container.innerHTML = `
            <span class="dt-subitem-label"><i class="fa-solid fa-list-ol"></i> Chọn đoạn chép:</span>
            ${buttons}
            <button type="button" class="dt-subitem-tab ${this.currentSubIndex === -1 ? 'active' : ''}" data-sub-idx="-1">
                Tất cả (${subs.length} câu)
            </button>
        `;

        container.querySelectorAll('.dt-subitem-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                this.currentSubIndex = parseInt(btn.getAttribute('data-sub-idx'), 10);
                container.querySelectorAll('.dt-subitem-tab').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const resCard = document.getElementById('dt-result-card');
                if (resCard) resCard.classList.add('hidden');
                this.renderStage();
                this.renderReferencePanel();
            });
        });
    }

    /* ======================================================================
       STAGE RENDERING (BLANKS MODE vs FULL DICTATION MODE)
       ====================================================================== */
    renderStage() {
        const stage = document.getElementById('dt-stage');
        if (!stage || !this.currentLesson) return;

        // Toggle mode toolbars
        const blanksCtrl = document.getElementById('dt-blanks-controls');
        const fullCtrl = document.getElementById('dt-full-controls');
        if (this.mode === 'blanks') {
            if (blanksCtrl) blanksCtrl.classList.remove('hidden');
            if (fullCtrl) fullCtrl.classList.add('hidden');
            this.renderBlanksMode(stage);
        } else {
            if (blanksCtrl) blanksCtrl.classList.add('hidden');
            if (fullCtrl) fullCtrl.classList.remove('hidden');
            this.renderFullMode(stage);
        }

        this.updateViHelperBox();
        this.updateProgressIndicator();
    }

    // Extract vocab words from lesson to prioritize in blanking
    getVocabWordSet(vocabList) {
        const set = new Set();
        (vocabList || []).forEach(entry => {
            const head = String(entry).split(/[\/:(]/)[0] || '';
            head.toLowerCase().split(/[\s-]+/).forEach(w => {
                const clean = w.replace(/[^a-z0-9']/g, '');
                if (clean.length >= 3) set.add(clean);
            });
        });
        return set;
    }

    // Seeded pseudo-random generator (mulberry32)
    createRng(seed) {
        let a = seed >>> 0;
        return () => {
            a |= 0;
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    renderBlanksMode(stage) {
        const sub = this.getActiveSubContent();
        const vocabSet = this.getVocabWordSet(sub.vocab);
        const rng = this.createRng(this.blankSeed + (this.currentSubIndex + 2) * 97);

        const ratioMap = { easy: 0.25, medium: 0.45, hard: 0.70 };
        const targetRatio = ratioMap[this.difficulty] || 0.25;

        this.blanksData = [];
        this.lastFocusedBlankId = null;

        // Parse lines into token arrays first
        const parsedLines = (sub.en || []).map(rawLine => {
            if (rawLine.startsWith('__SECTION_HEADER__')) {
                return { isSectionHeader: true, title: rawLine.replace('__SECTION_HEADER__', '') };
            }
            const { speaker, text } = this.cleanDictationLine(rawLine);
            const rawTokens = text.split(/\s+/).filter(Boolean);
            const tokens = rawTokens.map(tok => {
                // Separate leading and trailing punctuation
                const m = tok.match(/^([^A-Za-z0-9]*)([A-Za-z0-9][A-Za-z0-9'\-]*[A-Za-z0-9]|[A-Za-z0-9])([^A-Za-z0-9]*)$/);
                if (!m) {
                    return { isWord: false, raw: tok };
                }
                const leading = m[1] || '';
                const core = m[2];
                const trailing = m[3] || '';
                const lower = core.toLowerCase();
                const isNumber = /\d/.test(core);
                const isVocab = vocabSet.has(lower);
                const isContent = core.length >= 4 && !this.stopWords.has(lower);

                // Priority score for blanking
                let score = rng() * 0.45;
                if (isVocab) score += 0.55;
                if (isNumber) score += 0.50;
                if (isContent) score += 0.35;
                if (this.stopWords.has(lower)) score -= 0.35;
                if (core.length <= 2 && !isNumber) score -= 0.40;

                return {
                    isWord: true,
                    raw: tok,
                    leading,
                    core,
                    trailing,
                    score,
                    shouldBlank: false
                };
            });
            return { isSectionHeader: false, speaker, tokens };
        });

        // Collect all eligible word tokens and pick top targetRatio
        const candidates = [];
        parsedLines.forEach((line, lIdx) => {
            if (line.isSectionHeader) return;
            line.tokens.forEach((tok, tIdx) => {
                if (tok.isWord && (tok.core.length >= 2 || /\d/.test(tok.core))) {
                    candidates.push({ lineIdx: lIdx, tokIdx: tIdx, tok });
                }
            });
        });

        const targetCount = Math.max(1, Math.round(candidates.length * targetRatio));
        candidates.sort((a, b) => b.tok.score - a.tok.score);

        let chosen = 0;
        const chosenSet = new Set();
        // First pass: prefer spacing out blanks in easy mode
        for (const c of candidates) {
            if (chosen >= targetCount) break;
            if (this.difficulty === 'easy') {
                const prevKey = `${c.lineIdx}:${c.tokIdx - 1}`;
                const nextKey = `${c.lineIdx}:${c.tokIdx + 1}`;
                if (chosenSet.has(prevKey) || chosenSet.has(nextKey)) continue;
            }
            c.tok.shouldBlank = true;
            chosenSet.add(`${c.lineIdx}:${c.tokIdx}`);
            chosen++;
        }
        // Second pass if spacing skipped too many
        if (chosen < targetCount) {
            for (const c of candidates) {
                if (chosen >= targetCount) break;
                if (c.tok.shouldBlank) continue;
                c.tok.shouldBlank = true;
                chosen++;
            }
        }

        // Build HTML
        let blankIdx = 0;
        const html = parsedLines.map(line => {
            if (line.isSectionHeader) {
                return `<div style="font-weight: 800; color: var(--color-primary); margin-top: 8px; font-size: 0.92rem; text-transform: uppercase;">📌 ${this.escapeHtml(line.title)}</div>`;
            }

            const speakerClass = /^(W|Woman|Nữ):/i.test(line.speaker) ? 'speaker-w' : '';
            const speakerHtml = line.speaker
                ? `<span class="dt-speaker-badge ${speakerClass}">${this.escapeHtml(line.speaker)}</span>`
                : '';

            const lineHtml = line.tokens.map(tok => {
                if (!tok.isWord || !tok.shouldBlank) {
                    return this.escapeHtml(tok.raw);
                }
                const id = `dt-blank-${blankIdx}`;
                const widthCh = Math.min(Math.max(tok.core.length + 2, 6), 22);
                this.blanksData.push({
                    id,
                    index: blankIdx,
                    answer: tok.core,
                    hintLevel: 0
                });
                blankIdx++;

                return `${this.escapeHtml(tok.leading)}<span class="dt-blank-wrap" data-blank-wrap="${id}"><input type="text" class="dt-blank-input" id="${id}" data-blank-idx="${blankIdx - 1}" style="width: ${widthCh}ch;" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="${'·'.repeat(Math.min(tok.core.length, 6))}" aria-label="Ô điền từ số ${blankIdx}"><button type="button" class="dt-blank-hint-btn" data-hint-id="${id}" title="Gợi ý chữ cái">?</button><span class="dt-blank-correction hidden" id="${id}-corr"></span></span>${this.escapeHtml(tok.trailing)}`;
            }).join(' ');

            return `<div class="dt-line-block">${speakerHtml}${lineHtml}</div>`;
        }).join('');

        stage.innerHTML = `<div class="dt-blanks-passage">${html}</div>`;

        // Attach input & hint listeners
        const inputs = Array.from(stage.querySelectorAll('.dt-blank-input'));
        inputs.forEach((inp, idx) => {
            inp.addEventListener('focus', () => {
                this.lastFocusedBlankId = inp.id;
            });
            inp.addEventListener('input', () => {
                inp.classList.remove('is-correct', 'is-wrong');
                const corr = document.getElementById(`${inp.id}-corr`);
                if (corr) corr.classList.add('hidden');
                this.updateProgressIndicator();
            });
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    if (idx + 1 < inputs.length) {
                        inputs[idx + 1].focus();
                    } else {
                        this.checkAnswers();
                    }
                }
            });
        });

        stage.querySelectorAll('.dt-blank-hint-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const blankId = btn.getAttribute('data-hint-id');
                this.giveBlankHint(blankId);
            });
        });
    }

    giveBlankHint(blankId) {
        const item = this.blanksData.find(b => b.id === blankId);
        const inp = document.getElementById(blankId);
        if (!item || !inp) return;

        item.hintLevel = Math.min(item.hintLevel + 1, item.answer.length);
        const revealLen = item.hintLevel === 1
            ? Math.min(1, item.answer.length)
            : Math.min(item.hintLevel + 1, item.answer.length);
        inp.value = item.answer.slice(0, revealLen);
        inp.classList.remove('is-wrong');
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
        this.updateProgressIndicator();
    }

    giveGlobalBlankHint() {
        if (this.lastFocusedBlankId) {
            const focusedInp = document.getElementById(this.lastFocusedBlankId);
            if (focusedInp && !focusedInp.classList.contains('is-correct')) {
                this.giveBlankHint(this.lastFocusedBlankId);
                return;
            }
        }
        // Otherwise give first-letter hint to first empty/wrong blank
        for (const item of this.blanksData) {
            const inp = document.getElementById(item.id);
            if (inp && (!inp.value.trim() || inp.classList.contains('is-wrong'))) {
                this.giveBlankHint(item.id);
                return;
            }
        }
    }

    /* ======================================================================
       FULL DICTATION MODE
       ====================================================================== */
    buildFullSegments() {
        const sub = this.getActiveSubContent();
        const segments = [];

        if (this.fullLayout === 'whole') {
            const lines = (sub.en || [])
                .filter(l => !l.startsWith('__SECTION_HEADER__'))
                .map(l => this.cleanDictationLine(l).text)
                .filter(Boolean);
            const joined = lines.join(' ');
            segments.push({
                index: 0,
                label: 'Toàn bộ bài nghe',
                speaker: '',
                plainText: joined,
                wordCount: this.extractCompareWords(joined).length
            });
            return segments;
        }

        // Segmented layout: break long monologues into ~1-2 sentence chunks, keep conversation turns clean
        let segCounter = 0;
        (sub.en || []).forEach(rawLine => {
            if (rawLine.startsWith('__SECTION_HEADER__')) {
                segments.push({
                    isSectionHeader: true,
                    title: rawLine.replace('__SECTION_HEADER__', '')
                });
                return;
            }
            const { speaker, text } = this.cleanDictationLine(rawLine);
            if (!text) return;

            const wordCount = this.extractCompareWords(text).length;
            if (wordCount <= 32) {
                segments.push({
                    index: segCounter++,
                    label: `Đoạn ${String(segCounter).padStart(2, '0')}`,
                    speaker,
                    plainText: text,
                    wordCount
                });
            } else {
                // Split by sentence boundaries into chunks of ~22-35 words
                const sentences = text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [text];
                let buffer = '';
                let firstOfLine = true;
                sentences.forEach((sent, sIdx) => {
                    const candidate = (buffer ? buffer + ' ' : '') + sent.trim();
                    const cWords = this.extractCompareWords(candidate).length;
                    if (buffer && cWords > 30) {
                        segments.push({
                            index: segCounter++,
                            label: `Đoạn ${String(segCounter).padStart(2, '0')}`,
                            speaker: firstOfLine ? speaker : '',
                            plainText: buffer.trim(),
                            wordCount: this.extractCompareWords(buffer).length
                        });
                        firstOfLine = false;
                        buffer = sent.trim();
                    } else {
                        buffer = candidate;
                    }
                    if (sIdx === sentences.length - 1 && buffer.trim()) {
                        segments.push({
                            index: segCounter++,
                            label: `Đoạn ${String(segCounter).padStart(2, '0')}`,
                            speaker: firstOfLine ? speaker : '',
                            plainText: buffer.trim(),
                            wordCount: this.extractCompareWords(buffer).length
                        });
                        buffer = '';
                    }
                });
            }
        });

        return segments;
    }

    renderFullMode(stage) {
        this.fullSegments = this.buildFullSegments();
        this.lastFocusedSegmentIdx = 0;

        const html = this.fullSegments.map(seg => {
            if (seg.isSectionHeader) {
                return `<div style="font-weight: 800; color: var(--color-primary); margin-top: 8px; font-size: 0.92rem; text-transform: uppercase;">📌 ${this.escapeHtml(seg.title)}</div>`;
            }

            const speakerClass = /^(W|Woman|Nữ):/i.test(seg.speaker) ? 'speaker-w' : '';
            const speakerHtml = seg.speaker
                ? `<span class="dt-speaker-badge ${speakerClass}">${this.escapeHtml(seg.speaker)}</span>`
                : '';

            return `
                <div class="dt-segment-card" id="dt-seg-card-${seg.index}">
                    <div class="dt-segment-header">
                        <div class="dt-segment-meta">
                            ${speakerHtml}
                            <span>${this.escapeHtml(seg.label)}</span>
                            <span class="dt-seg-word-count">${seg.wordCount} từ</span>
                        </div>
                        <div class="dt-seg-actions">
                            <button type="button" class="dt-seg-mini-btn" data-seg-hint="${seg.index}" title="Gợi ý từ tiếp theo">
                                <i class="fa-solid fa-lightbulb"></i> Gợi ý 1 từ
                            </button>
                            <button type="button" class="dt-seg-mini-btn" data-seg-check="${seg.index}" title="Kiểm tra riêng đoạn này">
                                <i class="fa-solid fa-check"></i> Chấm đoạn này
                            </button>
                        </div>
                    </div>
                    <textarea
                        class="dt-full-textarea ${this.fullLayout === 'whole' ? 'whole-mode' : ''}"
                        id="dt-seg-input-${seg.index}"
                        data-seg-idx="${seg.index}"
                        placeholder="Nghe audio và gõ lại câu/đoạn bằng tiếng Anh (không phân biệt hoa thường hay dấu câu)..."
                        autocomplete="off"
                        autocorrect="off"
                        spellcheck="false"
                    ></textarea>
                    <div class="dt-diff-output hidden" id="dt-seg-diff-${seg.index}"></div>
                </div>
            `;
        }).join('');

        stage.innerHTML = `<div class="dt-full-segments">${html}</div>`;

        stage.querySelectorAll('.dt-full-textarea').forEach(ta => {
            const idx = parseInt(ta.getAttribute('data-seg-idx'), 10);
            ta.addEventListener('focus', () => {
                this.lastFocusedSegmentIdx = idx;
                stage.querySelectorAll('.dt-segment-card').forEach(c => c.classList.remove('focused-seg'));
                const card = document.getElementById(`dt-seg-card-${idx}`);
                if (card) card.classList.add('focused-seg');
            });
            ta.addEventListener('input', () => {
                this.updateProgressIndicator();
            });
        });

        stage.querySelectorAll('[data-seg-hint]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.getAttribute('data-seg-hint'), 10);
                this.giveFullSegmentHint(idx);
            });
        });

        stage.querySelectorAll('[data-seg-check]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.getAttribute('data-seg-check'), 10);
                this.checkSingleFullSegment(idx);
            });
        });
    }

    giveFullSegmentHint(segIdx) {
        const seg = this.fullSegments.find(s => !s.isSectionHeader && s.index === segIdx);
        const ta = document.getElementById(`dt-seg-input-${segIdx}`);
        if (!seg || !ta) return;

        const targetTokens = seg.plainText.split(/\s+/).filter(Boolean);
        const userWords = this.extractCompareWords(ta.value);

        // Find first position where user hasn't matched the target word yet
        let nextTargetIdx = 0;
        let uIdx = 0;
        for (let i = 0; i < targetTokens.length; i++) {
            const normT = this.normalizeWord(targetTokens[i]);
            if (!normT) continue;
            if (uIdx < userWords.length && this.wordsEqual(userWords[uIdx], normT)) {
                uIdx++;
                nextTargetIdx = i + 1;
            } else {
                nextTargetIdx = i;
                break;
            }
        }

        if (nextTargetIdx < targetTokens.length) {
            const nextWord = targetTokens[nextTargetIdx];
            const currentVal = ta.value.trimEnd();
            ta.value = currentVal ? `${currentVal} ${nextWord} ` : `${nextWord} `;
            ta.focus();
            this.updateProgressIndicator();
        }
    }

    /* ======================================================================
       NORMALIZATION & LCS WORD DIFF GRADING
       ====================================================================== */
    normalizeWord(word) {
        if (!word) return '';
        let w = String(word)
            .toLowerCase()
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')
            .replace(/-/g, '');
        if (this.spellingMap[w]) w = this.spellingMap[w];
        return w;
    }

    wordsEqual(a, b) {
        const na = this.normalizeWord(a);
        const nb = this.normalizeWord(b);
        if (!na && !nb) return true;
        if (na === nb) return true;
        // Strip apostrophe fallback (e.g., dont vs don't)
        if (na.replace(/'/g, '') === nb.replace(/'/g, '')) return true;
        return false;
    }

    // Expand contractions into normalized word tokens for fair Full Dictation grading
    expandAndTokenizeForCompare(text) {
        const rawTokens = String(text || '')
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u2013\u2014]/g, ' ')
            .split(/\s+/)
            .filter(Boolean);

        const result = [];
        rawTokens.forEach(tok => {
            const stripped = tok.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '');
            if (!stripped) return;
            if (this.contractionMap[stripped]) {
                const parts = this.contractionMap[stripped].split(' ');
                parts.forEach((p, idx) => {
                    result.push({
                        norm: this.normalizeWord(p),
                        display: idx === 0 ? tok : ''
                    });
                });
            } else {
                // Split hyphenated compounds if needed or normalize directly
                result.push({
                    norm: this.normalizeWord(stripped),
                    display: tok
                });
            }
        });
        return result.filter(t => t.norm);
    }

    extractCompareWords(text) {
        return this.expandAndTokenizeForCompare(text).map(t => t.norm);
    }

    // Standard LCS alignment between reference tokens and user tokens
    computeWordDiff(refText, userText) {
        const refToks = this.expandAndTokenizeForCompare(refText);
        const usrToks = this.expandAndTokenizeForCompare(userText);

        const n = refToks.length;
        const m = usrToks.length;

        if (n === 0) {
            return { correct: 0, total: 0, ops: [] };
        }

        // Guard against huge DP tables (> 500x500) by chunking if ever needed
        if (n * m > 250000) {
            return this.computeGreedyDiff(refToks, usrToks);
        }

        // Build LCS DP table
        const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                if (this.wordsEqual(refToks[i].norm, usrToks[j].norm)) {
                    dp[i][j] = dp[i + 1][j + 1] + 1;
                } else {
                    dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
                }
            }
        }

        const ops = [];
        let i = 0;
        let j = 0;
        let correct = 0;

        while (i < n || j < m) {
            if (i < n && j < m && this.wordsEqual(refToks[i].norm, usrToks[j].norm)) {
                correct++;
                if (refToks[i].display) {
                    ops.push({ type: 'ok', text: refToks[i].display });
                }
                i++;
                j++;
            } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
                if (refToks[i].display) {
                    ops.push({ type: 'missing', text: refToks[i].display });
                }
                i++;
            } else {
                if (usrToks[j].display) {
                    ops.push({ type: 'wrong', text: usrToks[j].display });
                }
                j++;
            }
        }

        return { correct, total: n, ops };
    }

    computeGreedyDiff(refToks, usrToks) {
        const ops = [];
        let j = 0;
        let correct = 0;
        for (let i = 0; i < refToks.length; i++) {
            let found = -1;
            const lookahead = Math.min(usrToks.length, j + 12);
            for (let k = j; k < lookahead; k++) {
                if (this.wordsEqual(refToks[i].norm, usrToks[k].norm)) {
                    found = k;
                    break;
                }
            }
            if (found !== -1) {
                while (j < found) {
                    if (usrToks[j].display) ops.push({ type: 'wrong', text: usrToks[j].display });
                    j++;
                }
                correct++;
                if (refToks[i].display) ops.push({ type: 'ok', text: refToks[i].display });
                j++;
            } else {
                if (refToks[i].display) ops.push({ type: 'missing', text: refToks[i].display });
            }
        }
        while (j < usrToks.length) {
            if (usrToks[j].display) ops.push({ type: 'wrong', text: usrToks[j].display });
            j++;
        }
        return { correct, total: refToks.length, ops };
    }

    renderDiffHtml(diffResult) {
        const pct = diffResult.total ? Math.round((diffResult.correct / diffResult.total) * 100) : 0;
        const body = diffResult.ops.map(op => {
            const safe = this.escapeHtml(op.text);
            if (op.type === 'ok') return `<span class="dt-word-ok">${safe}</span>`;
            if (op.type === 'wrong') return `<span class="dt-word-wrong" title="Từ gõ sai / thừa">${safe}</span>`;
            return `<span class="dt-word-missing" title="Từ bị thiếu / đáp án đúng">${safe}</span>`;
        }).join(' ');

        return `
            <div class="dt-diff-legend">
                <span><strong>Chính xác: ${pct}%</strong> (${diffResult.correct}/${diffResult.total} từ)</span>
                <span><span class="dt-word-ok">Xanh</span> = Đúng</span>
                <span><span class="dt-word-wrong">Đỏ gạch</span> = Sai/Thừa</span>
                <span><span class="dt-word-missing">Vàng</span> = Thiếu/Đáp án</span>
            </div>
            <div>${body}</div>
        `;
    }

    checkSingleFullSegment(segIdx) {
        const seg = this.fullSegments.find(s => !s.isSectionHeader && s.index === segIdx);
        const ta = document.getElementById(`dt-seg-input-${segIdx}`);
        const diffEl = document.getElementById(`dt-seg-diff-${segIdx}`);
        if (!seg || !ta || !diffEl) return { correct: 0, total: 0 };

        const diff = this.computeWordDiff(seg.plainText, ta.value);
        diffEl.innerHTML = this.renderDiffHtml(diff);
        diffEl.classList.remove('hidden');
        return diff;
    }

    /* ======================================================================
       CHECK, REVEAL, RESET & RESULT BANNER
       ====================================================================== */
    checkAnswers() {
        if (!this.currentLesson) return;

        let correct = 0;
        let total = 0;

        if (this.mode === 'blanks') {
            total = this.blanksData.length;
            this.blanksData.forEach(item => {
                const inp = document.getElementById(item.id);
                const corr = document.getElementById(`${item.id}-corr`);
                if (!inp) return;
                const userVal = inp.value.trim();
                const isOk = userVal !== '' && this.wordsEqual(userVal, item.answer);
                inp.classList.remove('is-correct', 'is-wrong');
                if (isOk) {
                    correct++;
                    inp.classList.add('is-correct');
                    if (corr) corr.classList.add('hidden');
                } else {
                    inp.classList.add('is-wrong');
                    if (corr) {
                        corr.textContent = item.answer;
                        corr.classList.remove('hidden');
                    }
                }
            });
        } else {
            this.fullSegments.forEach(seg => {
                if (seg.isSectionHeader) return;
                const diff = this.checkSingleFullSegment(seg.index);
                correct += diff.correct;
                total += diff.total;
            });
        }

        const percent = total ? Math.round((correct / total) * 100) : 0;
        this.showResultCard(correct, total, percent);
        this.recordResult(this.currentLesson.id, percent, this.mode);

        // Celebrate high accuracy
        if (percent >= 80 && typeof confetti === 'function') {
            confetti({ particleCount: 70, spread: 65, origin: { y: 0.7 } });
        }
    }

    revealAnswers() {
        if (!this.currentLesson) return;
        if (this.mode === 'blanks') {
            this.blanksData.forEach(item => {
                const inp = document.getElementById(item.id);
                const corr = document.getElementById(`${item.id}-corr`);
                if (!inp) return;
                if (!this.wordsEqual(inp.value.trim(), item.answer)) {
                    inp.value = item.answer;
                    inp.classList.remove('is-wrong');
                    inp.classList.add('is-correct');
                    if (corr) corr.classList.add('hidden');
                }
            });
        } else {
            this.fullSegments.forEach(seg => {
                if (seg.isSectionHeader) return;
                const ta = document.getElementById(`dt-seg-input-${seg.index}`);
                if (ta) ta.value = seg.plainText;
                this.checkSingleFullSegment(seg.index);
            });
        }
        this.updateProgressIndicator();
    }

    resetCurrentStage() {
        const resCard = document.getElementById('dt-result-card');
        if (resCard) resCard.classList.add('hidden');
        this.renderStage();
        if (this.audio) {
            this.audio.currentTime = 0;
            this.updateTimelineUI();
        }
    }

    showResultCard(correct, total, percent) {
        const card = document.getElementById('dt-result-card');
        const ring = document.getElementById('dt-score-ring');
        const pctEl = document.getElementById('dt-result-percent');
        const detailEl = document.getElementById('dt-result-detail');
        const feedbackEl = document.getElementById('dt-result-feedback');
        if (!card) return;

        card.classList.remove('hidden');
        if (pctEl) pctEl.textContent = `${percent}%`;

        if (ring) {
            ring.classList.remove('score-mid', 'score-low');
            if (percent < 50) ring.classList.add('score-low');
            else if (percent < 80) ring.classList.add('score-mid');
        }

        const modeName = this.mode === 'blanks'
            ? `Điền chỗ trống (${this.difficulty === 'easy' ? 'Dễ' : this.difficulty === 'medium' ? 'Trung bình' : 'Khó'})`
            : 'Chép toàn bộ (Full Dictation)';

        if (detailEl) {
            detailEl.textContent = `Chế độ: ${modeName} · Đúng ${correct} / ${total} ${this.mode === 'blanks' ? 'chỗ trống' : 'từ'}.`;
        }

        let fb = 'Tuyệt vời! Bạn nghe rất chắc từng từ và nối âm. Hãy chuyển sang mức khó hơn hoặc bài tiếp theo nhé!';
        if (percent < 50) {
            fb = 'Hãy hạ tốc độ xuống 0.75x và dùng nút Lặp A-B để nghe kỹ những chỗ còn thiếu, sau đó làm lại nhé!';
        } else if (percent < 80) {
            fb = 'Khá tốt rồi! Xem lại các từ màu đỏ/vàng, mở Transcript gốc để kiểm tra nối âm và thử lại một lần nữa để đạt trên 90% nhé!';
        }
        if (feedbackEl) feedbackEl.textContent = fb;

        this.lastResult = { correct, total, percent, modeName };
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    copyDictationReport() {
        if (!this.currentLesson || !this.lastResult) return;
        const studentName = sessionStorage.getItem('vstep_student_name') || localStorage.getItem('vstep_student_name') || 'Học viên VSTEP';
        const classCode = sessionStorage.getItem('vstep_access_code') || localStorage.getItem('vstep_access_code') || '';
        const displayUser = classCode && !studentName.includes(classCode) ? `${studentName} - ${classCode}` : studentName;
        const { correct, total, percent, modeName } = this.lastResult;

        const report = [
            `📝 BÁO CÁO NGHE CHÉP CHÍNH TẢ - VSTEP LISTENING`,
            `👤 Học viên: ${displayUser}`,
            `🎧 Bài học: ${this.currentLesson.title}`,
            `⚙️ Chế độ: ${modeName}`,
            `✅ Kết quả: ${correct}/${total} (${percent}%)`
        ].join('\n');

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(report).then(() => {
                alert('Đã sao chép báo cáo kết quả! Bạn hãy dán (Ctrl+V / Cmd+V) gửi cho Miss Nguyệt nhé.');
                window.open('https://www.facebook.com/nguyetpham28', '_blank');
            }).catch(() => {
                prompt('Sao chép báo cáo bên dưới gửi cho Miss Nguyệt:', report);
            });
        } else {
            prompt('Sao chép báo cáo bên dưới gửi cho Miss Nguyệt:', report);
        }
    }

    openNextLesson() {
        if (!this.currentLesson || !this.catalog.length) return;
        const curIdx = this.catalog.findIndex(item => item.id === this.currentLesson.id);
        for (let i = curIdx + 1; i < this.catalog.length; i++) {
            if (this.isLessonUnlocked(this.catalog[i])) {
                this.openLesson(this.catalog[i], this.returnHash);
                return;
            }
        }
        alert('Bạn đã hoàn thành đến bài mở khóa cuối cùng trong danh sách!');
    }

    /* ======================================================================
       HELPER BOXES & REFERENCE TRANSCRIPT
       ====================================================================== */
    updateViHelperBox() {
        const toggle = document.getElementById('dt-toggle-vi');
        const box = document.getElementById('dt-vi-box');
        const content = document.getElementById('dt-vi-content');
        if (!toggle || !box || !content || !this.currentLesson) return;

        if (!toggle.checked) {
            box.classList.add('hidden');
            return;
        }
        const sub = this.getActiveSubContent();
        const viLines = sub.vi || [];
        content.innerHTML = viLines.length
            ? viLines.map(l => `<p>${l}</p>`).join('')
            : '<p style="color: var(--text-muted);">Chưa có bản dịch tiếng Việt cho đoạn này.</p>';
        box.classList.remove('hidden');
    }

    renderReferencePanel() {
        const enEl = document.getElementById('dt-ref-en');
        const viEl = document.getElementById('dt-ref-vi');
        const vocabWrap = document.getElementById('dt-ref-vocab-wrap');
        const vocabEl = document.getElementById('dt-ref-vocab');
        if (!enEl || !viEl || !this.currentLesson) return;

        const sub = this.getActiveSubContent();
        enEl.innerHTML = (sub.en || []).map(l => {
            if (l.startsWith('__SECTION_HEADER__')) {
                return `<p style="font-weight:800;color:var(--color-primary);margin-top:10px;">${this.escapeHtml(l.replace('__SECTION_HEADER__', ''))}</p>`;
            }
            return `<p style="margin-bottom:8px;">${l}</p>`;
        }).join('');

        viEl.innerHTML = (sub.vi || []).map(l => `<p style="margin-bottom:8px;">${l}</p>`).join('');

        const vocabList = sub.vocab || [];
        if (vocabWrap && vocabEl) {
            if (vocabList.length > 0 && this.app && typeof this.app.parseVocabItem === 'function') {
                vocabWrap.classList.remove('hidden');
                vocabEl.innerHTML = vocabList.map(v => this.app.parseVocabItem(v)).join('');
            } else {
                vocabWrap.classList.add('hidden');
                vocabEl.innerHTML = '';
            }
        }
    }

    updateProgressIndicator() {
        const el = document.getElementById('dt-progress-indicator');
        if (!el) return;

        if (this.mode === 'blanks') {
            const total = this.blanksData.length;
            let filled = 0;
            this.blanksData.forEach(item => {
                const inp = document.getElementById(item.id);
                if (inp && inp.value.trim()) filled++;
            });
            el.textContent = `Đã điền: ${filled} / ${total} chỗ trống`;
        } else {
            const segs = this.fullSegments.filter(s => !s.isSectionHeader);
            let typedWords = 0;
            let totalWords = 0;
            segs.forEach(seg => {
                totalWords += seg.wordCount;
                const ta = document.getElementById(`dt-seg-input-${seg.index}`);
                if (ta && ta.value.trim()) {
                    typedWords += this.extractCompareWords(ta.value).length;
                }
            });
            el.textContent = `Đã gõ: ${typedWords} / ~${totalWords} từ`;
        }
    }

    /* ======================================================================
       AUDIO PLAYER CONTROLS (PLAY/PAUSE, ±3s, SPEED, A-B LOOP, SHORTCUTS)
       ====================================================================== */
    togglePlay() {
        if (!this.audio || !this.audio.src) return;
        if (this.audio.paused) {
            this.audio.play().catch(err => console.error('Dictation audio play error:', err));
        } else {
            this.audio.pause();
        }
    }

    stopAudio() {
        if (this.audio) {
            this.audio.pause();
            this.updatePlayPauseIcon(false);
        }
    }

    seekRelative(deltaSeconds) {
        if (!this.audio || !this.audio.duration) return;
        const next = Math.min(Math.max(0, this.audio.currentTime + deltaSeconds), this.audio.duration);
        this.audio.currentTime = next;
        this.updateTimelineUI();
    }

    getSelectedSpeed() {
        const active = document.querySelector('#dt-speed-pills .dt-speed-pill.active');
        return active ? parseFloat(active.getAttribute('data-speed')) || 1.0 : 1.0;
    }

    handleABButtonClick() {
        if (!this.audio || !this.audio.duration) return;
        const btn = document.getElementById('dt-ab-btn');
        const label = document.getElementById('dt-ab-label');
        const status = document.getElementById('dt-ab-status');

        if (this.loopA === null) {
            // Set A
            this.loopA = this.audio.currentTime;
            this.loopB = null;
            if (btn) {
                btn.classList.add('setting-b');
                btn.classList.remove('active-loop');
            }
            if (label) label.textContent = `Đặt điểm B (A: ${this.formatTime(this.loopA)})`;
            if (status) {
                status.textContent = `Điểm A: ${this.formatTime(this.loopA)} — bấm lại nút Lặp A-B để chọn điểm B`;
                status.classList.remove('hidden');
            }
        } else if (this.loopB === null) {
            // Set B
            let b = this.audio.currentTime;
            if (Math.abs(b - this.loopA) < 0.4) {
                b = Math.min(this.audio.duration, this.loopA + 3);
            }
            if (b < this.loopA) {
                this.loopB = this.loopA;
                this.loopA = b;
            } else {
                this.loopB = b;
            }
            if (btn) {
                btn.classList.remove('setting-b');
                btn.classList.add('active-loop');
            }
            if (label) label.textContent = `Tắt lặp (${this.formatTime(this.loopA)}-${this.formatTime(this.loopB)})`;
            if (status) {
                status.textContent = `🔁 Đang lặp đoạn ${this.formatTime(this.loopA)} → ${this.formatTime(this.loopB)}`;
                status.classList.remove('hidden');
            }
            this.updateABRegionUI();
            this.audio.currentTime = this.loopA;
            if (this.audio.paused) this.audio.play().catch(() => {});
        } else {
            this.clearABLoop();
        }
    }

    clearABLoop() {
        this.loopA = null;
        this.loopB = null;
        const btn = document.getElementById('dt-ab-btn');
        const label = document.getElementById('dt-ab-label');
        const status = document.getElementById('dt-ab-status');
        const region = document.getElementById('dt-ab-region');
        if (btn) btn.classList.remove('setting-b', 'active-loop');
        if (label) label.textContent = 'Lặp A-B';
        if (status) status.classList.add('hidden');
        if (region) region.classList.add('hidden');
    }

    updateABRegionUI() {
        const region = document.getElementById('dt-ab-region');
        if (!region || !this.audio || !this.audio.duration || this.loopA === null || this.loopB === null) return;
        const leftPct = (this.loopA / this.audio.duration) * 100;
        const widthPct = ((this.loopB - this.loopA) / this.audio.duration) * 100;
        region.style.left = `${leftPct}%`;
        region.style.width = `${Math.max(1, widthPct)}%`;
        region.classList.remove('hidden');
    }

    updatePlayPauseIcon(isPlaying) {
        const playBtn = document.getElementById('dt-play-btn');
        if (!playBtn) return;
        const iconPlay = playBtn.querySelector('.icon-play');
        const iconPause = playBtn.querySelector('.icon-pause');
        if (iconPlay) iconPlay.classList.toggle('hidden', isPlaying);
        if (iconPause) iconPause.classList.toggle('hidden', !isPlaying);
    }

    resetTimelineUI() {
        const curEl = document.getElementById('dt-current-time');
        const totEl = document.getElementById('dt-total-time');
        const fill = document.getElementById('dt-progress-fill');
        const handle = document.getElementById('dt-progress-handle');
        if (curEl) curEl.textContent = '0:00';
        if (totEl) totEl.textContent = '0:00';
        if (fill) fill.style.width = '0%';
        if (handle) handle.style.left = '0%';
    }

    updateTimelineUI() {
        if (!this.audio) return;
        const cur = this.audio.currentTime || 0;
        const dur = this.audio.duration || 0;
        const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;

        const curEl = document.getElementById('dt-current-time');
        const totEl = document.getElementById('dt-total-time');
        const fill = document.getElementById('dt-progress-fill');
        const handle = document.getElementById('dt-progress-handle');
        if (curEl) curEl.textContent = this.formatTime(cur);
        if (totEl && dur) totEl.textContent = this.formatTime(dur);
        if (fill) fill.style.width = `${pct}%`;
        if (handle) handle.style.left = `${pct}%`;
    }

    formatTime(sec) {
        if (!isFinite(sec) || sec < 0) return '0:00';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m}:${String(s).padStart(2, '0')}`;
    }

    escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /* ======================================================================
       EVENT BINDING
       ====================================================================== */
    bindUIEvents() {
        // Catalog filter tabs
        const filterTabs = document.getElementById('dictation-filter-tabs');
        if (filterTabs) {
            filterTabs.querySelectorAll('.dt-filter-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.filter = btn.getAttribute('data-filter');
                    filterTabs.querySelectorAll('.dt-filter-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    this.renderCatalog();
                });
            });
        }

        // Catalog search
        const searchInput = document.getElementById('dictation-search-input');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                this.searchQuery = e.target.value;
                this.renderCatalog();
            });
        }

        // Studio Back Button
        const backBtn = document.getElementById('dt-back-btn');
        if (backBtn) {
            backBtn.addEventListener('click', () => {
                this.stopAudio();
                window.location.hash = this.returnHash || 'dictation';
            });
        }

        // Mode Switcher
        document.querySelectorAll('.dt-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const newMode = btn.getAttribute('data-mode');
                if (newMode === this.mode) return;
                this.mode = newMode;
                document.querySelectorAll('.dt-mode-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const resCard = document.getElementById('dt-result-card');
                if (resCard) resCard.classList.add('hidden');
                this.renderStage();
            });
        });

        // Blanks difficulty pills
        const diffPills = document.getElementById('dt-diff-pills');
        if (diffPills) {
            diffPills.querySelectorAll('.dt-diff-pill').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.difficulty = btn.getAttribute('data-diff');
                    diffPills.querySelectorAll('.dt-diff-pill').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    const resCard = document.getElementById('dt-result-card');
                    if (resCard) resCard.classList.add('hidden');
                    this.renderStage();
                });
            });
        }

        // Randomize blanks
        const randBtn = document.getElementById('dt-randomize-btn');
        if (randBtn) {
            randBtn.addEventListener('click', () => {
                this.blankSeed += 137;
                const resCard = document.getElementById('dt-result-card');
                if (resCard) resCard.classList.add('hidden');
                this.renderStage();
            });
        }

        // Global blank letter hint
        const hintBtn = document.getElementById('dt-hint-letter-btn');
        if (hintBtn) {
            hintBtn.addEventListener('click', () => this.giveGlobalBlankHint());
        }

        // Full layout switcher (segmented / whole)
        const layoutPills = document.getElementById('dt-full-layout-pills');
        if (layoutPills) {
            layoutPills.querySelectorAll('.dt-diff-pill').forEach(btn => {
                btn.addEventListener('click', () => {
                    this.fullLayout = btn.getAttribute('data-layout');
                    layoutPills.querySelectorAll('.dt-diff-pill').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    const resCard = document.getElementById('dt-result-card');
                    if (resCard) resCard.classList.add('hidden');
                    this.renderStage();
                });
            });
        }

        // Full dictation global hint (targets focused segment)
        const fullHintBtn = document.getElementById('dt-full-hint-btn');
        if (fullHintBtn) {
            fullHintBtn.addEventListener('click', () => {
                this.giveFullSegmentHint(this.lastFocusedSegmentIdx || 0);
            });
        }

        // Toggle Vietnamese translation helper
        const toggleVi = document.getElementById('dt-toggle-vi');
        if (toggleVi) {
            toggleVi.addEventListener('change', () => this.updateViHelperBox());
        }

        // Workspace Action Buttons
        const checkBtn = document.getElementById('dt-check-btn');
        if (checkBtn) checkBtn.addEventListener('click', () => this.checkAnswers());

        const revealBtn = document.getElementById('dt-reveal-btn');
        if (revealBtn) revealBtn.addEventListener('click', () => this.revealAnswers());

        const resetBtn = document.getElementById('dt-reset-btn');
        if (resetBtn) resetBtn.addEventListener('click', () => this.resetCurrentStage());

        // Result Card Buttons
        const retryBtn = document.getElementById('dt-retry-btn');
        if (retryBtn) retryBtn.addEventListener('click', () => this.resetCurrentStage());

        const copyBtn = document.getElementById('dt-copy-report-btn');
        if (copyBtn) copyBtn.addEventListener('click', () => this.copyDictationReport());

        const nextBtn = document.getElementById('dt-next-lesson-btn');
        if (nextBtn) nextBtn.addEventListener('click', () => this.openNextLesson());

        // Reference Collapsible Panel
        const refToggle = document.getElementById('dt-reference-toggle');
        const refBody = document.getElementById('dt-reference-body');
        if (refToggle && refBody) {
            refToggle.addEventListener('click', () => {
                const isHidden = refBody.classList.contains('hidden');
                refBody.classList.toggle('hidden', !isHidden);
                refToggle.classList.toggle('open', isHidden);
            });
        }

        // Audio Controls
        const playBtn = document.getElementById('dt-play-btn');
        if (playBtn) playBtn.addEventListener('click', () => this.togglePlay());

        const rewindBtn = document.getElementById('dt-rewind-btn');
        if (rewindBtn) rewindBtn.addEventListener('click', () => this.seekRelative(-3));

        const forwardBtn = document.getElementById('dt-forward-btn');
        if (forwardBtn) forwardBtn.addEventListener('click', () => this.seekRelative(3));

        const abBtn = document.getElementById('dt-ab-btn');
        if (abBtn) abBtn.addEventListener('click', () => this.handleABButtonClick());

        // Speed Pills
        const speedPills = document.getElementById('dt-speed-pills');
        if (speedPills) {
            speedPills.querySelectorAll('.dt-speed-pill').forEach(pill => {
                pill.addEventListener('click', () => {
                    const spd = parseFloat(pill.getAttribute('data-speed')) || 1.0;
                    speedPills.querySelectorAll('.dt-speed-pill').forEach(p => p.classList.remove('active'));
                    pill.classList.add('active');
                    if (this.audio) this.audio.playbackRate = spd;
                });
            });
        }

        // Audio Element Events
        if (this.audio) {
            this.audio.addEventListener('play', () => this.updatePlayPauseIcon(true));
            this.audio.addEventListener('pause', () => this.updatePlayPauseIcon(false));
            this.audio.addEventListener('ended', () => {
                if (this.loopA !== null && this.loopB !== null) {
                    this.audio.currentTime = this.loopA;
                    this.audio.play().catch(() => {});
                } else {
                    this.updatePlayPauseIcon(false);
                }
            });
            this.audio.addEventListener('loadedmetadata', () => {
                this.updateTimelineUI();
                this.updateABRegionUI();
            });
            this.audio.addEventListener('timeupdate', () => {
                if (this.loopA !== null && this.loopB !== null && this.audio.currentTime >= this.loopB) {
                    this.audio.currentTime = this.loopA;
                }
                if (!this.isDraggingSlider) {
                    this.updateTimelineUI();
                }
            });
        }

        // Progress Slider Seek
        const slider = document.getElementById('dt-progress-slider');
        if (slider) {
            const seekFromEvent = (clientX) => {
                if (!this.audio || !this.audio.duration) return;
                const rect = slider.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
                this.audio.currentTime = ratio * this.audio.duration;
                this.updateTimelineUI();
            };

            slider.addEventListener('mousedown', (e) => {
                this.isDraggingSlider = true;
                seekFromEvent(e.clientX);
            });
            window.addEventListener('mousemove', (e) => {
                if (this.isDraggingSlider) seekFromEvent(e.clientX);
            });
            window.addEventListener('mouseup', () => {
                this.isDraggingSlider = false;
            });
            slider.addEventListener('touchstart', (e) => {
                if (e.touches && e.touches[0]) {
                    this.isDraggingSlider = true;
                    seekFromEvent(e.touches[0].clientX);
                }
            }, { passive: true });
            slider.addEventListener('touchmove', (e) => {
                if (this.isDraggingSlider && e.touches && e.touches[0]) {
                    seekFromEvent(e.touches[0].clientX);
                }
            }, { passive: true });
            slider.addEventListener('touchend', () => {
                this.isDraggingSlider = false;
            });
        }

        // Keyboard shortcuts when Dictation Studio is active
        window.addEventListener('keydown', (e) => {
            const studio = document.getElementById('view-dictation-run');
            if (!studio || !studio.classList.contains('active')) return;
            if (!e.altKey) return;

            if (e.code === 'Space') {
                e.preventDefault();
                this.togglePlay();
            } else if (e.code === 'ArrowLeft') {
                e.preventDefault();
                this.seekRelative(-3);
            } else if (e.code === 'ArrowRight') {
                e.preventDefault();
                this.seekRelative(3);
            }
        });
    }
}

window.DictationManager = DictationManager;
