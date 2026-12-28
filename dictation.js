/**
 * VSTEP LISTENING - DICTATION STUDIO ENGINE v2 (dictation.js)
 * Features:
 * 1. Clean Fill-in-the-Blanks (no dot clutter, no per-blank '?' clutter, zero proper-noun blanking)
 * 2. True Sentence-by-Sentence Full Dictation powered by exact per-sentence Whisper audio timestamps
 *    (each sentence behaves as its own independent audio clip [start, end], with loop & auto-play)
 * 3. Proper-noun helper chips in Full Dictation so unfamiliar names never unfairly penalize students
 * 4. 100% synchronized with VstepApp class unlock rules (app.isItemUnlocked)
 */

class DictationManager {
    constructor(app) {
        this.app = app;
        this.catalog = [];
        this.filter = 'part1';
        this.searchQuery = '';
        this.progress = this.loadProgress();

        // Active Studio State
        this.currentLesson = null;
        this.currentSubIndex = 0; // For Part 1 Practice (0..7 or -1 for all)
        this.mode = 'blanks'; // 'blanks' | 'full'
        this.difficulty = 'easy'; // 'easy' | 'medium' | 'hard'
        this.blankSeed = 1;
        this.returnHash = 'dictation';

        // Blanks mode state
        this.blanksData = [];
        this.lastFocusedBlankId = null;

        // Sentence-by-sentence Full Dictation state
        this.activeSentences = []; // [{ subIdx, speaker, text, vi, start, end, properNouns }]
        this.currentSentenceIdx = 0;
        this.sentenceStates = {}; // idx -> { text, checked, correct, total, percent, revealed }
        this.fullLoopSentence = false;
        this.fullAutoPlayNext = true;
        this.clipActive = false; // true when playing a cut sentence clip [clipStart, clipEnd]
        this.clipStart = 0;
        this.clipEnd = 0;
        this.clipRafId = null;

        // In-browser PCM WAV slicer (eliminates VBR MP3 seek drift completely!)
        this.audioCtx = null;
        this.decodedAudioCache = new Map(); // audioUrl -> Promise<AudioBuffer | null>
        this.decodedBuffers = new Map();    // audioUrl -> resolved AudioBuffer (sync fast-path)
        this.clipAudio = null;
        this.currentClipKey = null;
        this.currentClipBlobUrl = null;
        this.usingSlicedWav = false;

        // Full-track Audio / A-B loop state (Blanks mode)
        this.audio = null;
        this.loopA = null;
        this.loopB = null;
        this.isDraggingSlider = false;
        this.currentSpeed = 1.0;

        // Common stopwords (lower priority for Easy mode blanking)
        this.stopWords = new Set([
            'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'by', 'as',
            'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that',
            'these', 'those', 'i', 'you', 'he', 'she', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
            'my', 'your', 'his', 'our', 'their', 'so', 'if', 'do', 'does', 'did', 'has', 'have', 'had',
            'not', 'no', 'yes', 'oh', 'uh', 'um', 'well', 'hi', 'hey', 'ok', 'okay', 'from', 'with'
        ]);

        // Capitalized calendar/common words that ARE valid listening blanks
        this.allowedCapitalizedBlanks = new Set([
            'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
            'mondays', 'tuesdays', 'wednesdays', 'thursdays', 'fridays', 'saturdays', 'sundays',
            'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
            'september', 'october', 'november', 'december',
            'north', 'south', 'east', 'west',
            'english', 'french', 'spanish', 'japanese', 'russian', 'british', 'american', 'australian', 'scottish',
            'internet', 'web'
        ]);

        // Known proper names / places / brands / titles from VSTEP corpus (NEVER blanked in Blanks mode)
        this.knownProperNouns = new Set([
            'mr', 'mrs', 'ms', 'dr', 'prof', 'professor',
            'conrad', 'kerry', 'yamada', 'callaghan', 'connor', 'ballyway', 'britta', 'angela', 'morgan',
            'carol', 'draper', 'henry', 'potter', 'david', 'green', 'julie', 'brooks', 'bonn', 'cambridge',
            'chanel', 'coco', 'chang', 'georgina', 'grimaldi', 'kim', 'larry', 'lin', 'sumner', 'troy',
            'antonia', 'baldridge', 'bautista', 'betty', 'charlie', 'chopin', 'christian', 'diaz', 'dior',
            'dougherty', 'doyle', 'hannan', 'hume', 'ibsen', 'ignacio', 'jackie', 'karl', 'laurier', 'mac',
            'madison', 'mary', 'michael', 'newton', 'nicolas', 'nicholas', 'ortega', 'philippe', 'quant', 'raul', 'rose',
            'santiago', 'schumann', 'shakespeare', 'su', 'turbeck', 'zonhop',
            'dublin', 'jakarta', 'berlin', 'morecambe', 'jubilee', 'waterside', 'brayville', 'northport',
            'springdale', 'westland', 'oxbridge', 'oxford', 'harvard', 'shanghai', 'singapore', 'thailand',
            'tokyo', 'paris', 'london', 'morocco', 'scotland', 'england', 'britain', 'spain', 'ireland', 'germany',
            'greece', 'america', 'europe', 'washington', 'glasgow', 'temasek', 'translingua', 'cape',
            'parker', 'flo-mart', 'vista-rail', 'glasgow-bound'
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
            licence: 'license', defence: 'defense',
            kilometre: 'kilometer', kilometres: 'kilometers',
            metre: 'meter', metres: 'meters',
            humour: 'humor', behaviour: 'behavior', honour: 'honor', labour: 'labor', flavour: 'flavor',
            recognise: 'recognize', recognised: 'recognized', recognises: 'recognizes',
            specialise: 'specialize', specialised: 'specialized', specialises: 'specializes',
            summarise: 'summarize', emphasise: 'emphasize', analyse: 'analyze',
            enrol: 'enroll', enrolled: 'enrolled', enroling: 'enrolling',
            fulfil: 'fulfill', fulfilled: 'fulfilled',
            skilful: 'skillful', marvellous: 'marvelous',
            modelling: 'modeling', counsellor: 'counselor', jewellery: 'jewelry',
            organises: 'organizes'
        };

        // Contractions for flexible Full Dictation matching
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
        if (!this.clipAudio && typeof Audio === 'function') {
            this.clipAudio = new Audio();
            this.clipAudio.preload = 'auto';
            this.clipAudio.addEventListener('play', () => {
                this.updateSentenceClipUI();
                this.startClipMonitor();
            });
            this.clipAudio.addEventListener('pause', () => {
                this.stopClipMonitor();
                this.updateSentenceClipUI();
            });
            this.clipAudio.addEventListener('ended', () => {
                this.stopClipMonitor();
                this.updateSentenceClipUI();
            });
            this.clipAudio.addEventListener('timeupdate', () => {
                this.updateSentenceClipUI();
            });
        }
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
                return { bestScores: parsed.bestScores || {} };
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
       TEXT CLEANING & PROPER-NOUN DETECTION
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
        text = text
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201C\u201D]/g, '"')
            .replace(/[\u2013\u2014]/g, '-')
            .replace(/\u2026/g, '...');

        let speaker = '';
        const speakerMatch = text.match(/^(M|W|Man|Woman|Nam|Nữ|Tutor|Julie Brooks|Speaker\s*\d*)\s*:\s*/i);
        if (speakerMatch) {
            speaker = speakerMatch[1].trim() + ':';
            text = text.slice(speakerMatch[0].length);
        }

        text = text.replace(/\(\s*\d+\s*\)\s*/g, '').replace(/\s+/g, ' ').trim();
        return { speaker, text };
    }

    // Detects if a token is spelled out letter-by-letter (e.g. "C-O-N-R-A-D")
    isSpelledOutWord(core) {
        return /^[A-Z](-[A-Z]){2,}$/.test(core);
    }

    // Determine whether a word token is a proper noun (person/place/brand/title)
    isProperNounToken(core, isSentenceStart, lessonProperSet = null, nextRawTok = '') {
        if (!core) return false;
        if (this.isSpelledOutWord(core)) return false; // Spelled-out names ARE fair to test

        const baseLower = core.toLowerCase().replace(/'s$/i, '');
        if (this.allowedCapitalizedBlanks.has(baseLower)) return false;

        // Title "Miss" followed by a capitalized name (e.g. "Miss Curry")
        if (core === 'Miss' && /^[A-Z]/.test(nextRawTok.replace(/^[^A-Za-z]+/, ''))) return true;

        // Explicit known proper names (works even at start of sentence)
        if (this.knownProperNouns.has(baseLower)) return true;

        // Detected as mid-sentence capitalized elsewhere in the same lesson
        if (lessonProperSet && lessonProperSet.has(baseLower)) return true;

        // Capitalized mid-sentence word (excluding pronoun I / I'm / I've / I'd / I'll)
        if (!isSentenceStart && /^[A-Z][a-z]/.test(core)) {
            if (/^I('[a-z]+)?$/.test(core)) return false;
            return true;
        }

        return false;
    }

    // Scan lines to find words that appear capitalized mid-sentence
    buildLessonProperNounSet(lines) {
        const set = new Set();
        (lines || []).forEach(raw => {
            if (!raw || raw.startsWith('__SECTION_HEADER__')) return;
            const { text } = this.cleanDictationLine(raw);
            const toks = text.split(/\s+/).filter(Boolean);
            toks.forEach((tok, i) => {
                const m = tok.match(/^([^A-Za-z0-9]*)([A-Za-z0-9][A-Za-z0-9'\-]*[A-Za-z0-9]|[A-Za-z0-9])([^A-Za-z0-9]*)$/);
                if (!m) return;
                const core = m[2];
                const prev = i > 0 ? toks[i - 1] : '';
                const isStart = i === 0 || /[.!?]["']?$/.test(prev);
                if (!isStart && /^[A-Z][a-z]/.test(core) && !/^I('[a-z]+)?$/.test(core)) {
                    const base = core.toLowerCase().replace(/'s$/i, '');
                    if (!this.allowedCapitalizedBlanks.has(base)) {
                        set.add(base);
                    }
                }
            });
        });
        return set;
    }

    // Extract displayable proper-noun phrases from a single sentence (for Full Dictation hint chip)
    extractProperNamesFromSentence(text, lessonProperSet) {
        const toks = String(text || '').split(/\s+/).filter(Boolean);
        const found = [];
        let buf = [];

        const flushBuf = () => {
            if (!buf.length) return;
            const phrase = buf.join(' ');
            // Skip standalone titles like "Mr" without name, or common words
            if (!/^(Mr|Mrs|Ms|Dr|Prof)\.?$/i.test(phrase) && !found.includes(phrase)) {
                found.push(phrase);
            }
            buf = [];
        };

        toks.forEach((tok, i) => {
            const m = tok.match(/^([^A-Za-z0-9]*)([A-Za-z0-9][A-Za-z0-9'\-]*[A-Za-z0-9]|[A-Za-z0-9])([^A-Za-z0-9]*)$/);
            if (!m) {
                flushBuf();
                return;
            }
            const core = m[2];
            const trailing = m[3] || '';
            const prev = i > 0 ? toks[i - 1] : '';
            const isStart = i === 0 || /[.!?]["']?$/.test(prev);
            const isProper = this.isProperNounToken(core, isStart, lessonProperSet);

            if (isProper && /^[A-Z]/.test(core)) {
                buf.push(core.replace(/'s$/i, ''));
                if (/[,.;:!?]/.test(trailing)) flushBuf();
            } else {
                flushBuf();
            }
        });
        flushBuf();
        return found;
    }

    /* ======================================================================
       CATALOG BUILDING
       ====================================================================== */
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
                        groupId: t.id,
                        groupTitle: t.title,
                        exampleLabel: `Example ${exNum}`,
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
                    subtitle: `Gồm ${subItems.length} đoạn nghe ngắn (chọn từng câu 1 → ${subItems.length} hoặc cả bài)`,
                    audio: p.audio,
                    wordCount: this.countWordsInSubItems(subItems),
                    subItems
                });
            });
        }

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
       CATALOG RENDERING (CLEANLY ORGANIZED BY PART 01 / PART 02 / PART 03)
       ====================================================================== */
    renderPracticeCardHtml(item, tsMap) {
        const unlocked = this.isLessonUnlocked(item);
        const best = this.progress.bestScores[item.id];
        const tsInfo = tsMap[item.id];
        const sentCount = tsInfo && Array.isArray(tsInfo.sentences) ? tsInfo.sentences.length : 0;

        const statusBadge = !unlocked
            ? `<span class="dt-lock-pill"><i class="fa-solid fa-lock"></i> Đang khóa</span>`
            : best
                ? `<span class="dt-score-pill"><i class="fa-solid fa-circle-check"></i> ${best.percent}%</span>`
                : '';

        const subMeta = sentCount > 0
            ? `${sentCount} câu cắt sẵn · ~${item.wordCount} từ`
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
                    <span><i class="fa-solid fa-scissors"></i> ${subMeta}</span>
                    <span class="dt-card-cta">
                        ${unlocked ? 'Luyện ngay <i class="fa-solid fa-arrow-right"></i>' : 'Mở khóa <i class="fa-solid fa-key"></i>'}
                    </span>
                </div>
            </div>
        `;
    }

    renderPart1TheoryGroupedHtml(theoryItems, tsMap) {
        // Group 24 examples neatly into 6 Dạng cards
        const groupMap = new Map();
        theoryItems.forEach(item => {
            const gId = item.groupId || item.unlockId;
            if (!groupMap.has(gId)) {
                groupMap.set(gId, {
                    groupId: gId,
                    groupTitle: item.groupTitle || item.title,
                    items: []
                });
            }
            groupMap.get(gId).items.push(item);
        });

        const cardsHtml = Array.from(groupMap.values()).map((grp, idx) => {
            const first = grp.items[0];
            const unlocked = this.isLessonUnlocked(first);
            const doneCount = grp.items.filter(it => this.progress.bestScores[it.id]).length;
            const statusBadge = !unlocked
                ? `<span class="dt-lock-pill"><i class="fa-solid fa-lock"></i> Đang khóa</span>`
                : doneCount > 0
                    ? `<span class="dt-score-pill"><i class="fa-solid fa-circle-check"></i> ${doneCount}/${grp.items.length}</span>`
                    : `<span class="dt-ex-chip-meta">${grp.items.length} bài ngắn</span>`;

            // Split "Dạng 01: CÂU HỎI..." cleanly into badge + title
            const titleParts = grp.groupTitle.split(':');
            const dangTag = titleParts.length > 1 ? titleParts[0].trim() : `Dạng 0${idx + 1}`;
            const dangName = titleParts.length > 1 ? titleParts.slice(1).join(':').trim() : grp.groupTitle;

            const chipsHtml = grp.items.map(it => {
                const best = this.progress.bestScores[it.id];
                const tsInfo = tsMap[it.id];
                const sCount = tsInfo && Array.isArray(tsInfo.sentences) ? tsInfo.sentences.length : 0;
                const rightMeta = !unlocked
                    ? `<i class="fa-solid fa-lock"></i>`
                    : best
                        ? `✓ ${best.percent}%`
                        : (sCount ? `${sCount} câu` : 'Luyện');

                return `
                    <button type="button" class="dt-example-chip ${best ? 'done' : ''} ${!unlocked ? 'locked' : ''}" data-lesson-id="${it.id}">
                        <span>${this.escapeHtml(it.exampleLabel || it.title)}</span>
                        <span class="dt-ex-chip-meta">${rightMeta}</span>
                    </button>
                `;
            }).join('');

            return `
                <div class="dt-theory-group-card ${!unlocked ? 'locked' : ''}">
                    <div class="dt-theory-group-head">
                        <div>
                            <span class="dt-part-tag p1-theory">${this.escapeHtml(dangTag)}</span>
                            <h4 class="dt-theory-group-title">${this.escapeHtml(dangName)}</h4>
                        </div>
                        ${statusBadge}
                    </div>
                    <div class="dt-example-chips-grid">
                        ${chipsHtml}
                    </div>
                </div>
            `;
        }).join('');

        return `<div class="dt-theory-group-grid">${cardsHtml}</div>`;
    }

    updatePartTabCounts() {
        [1, 2, 3].forEach(partNum => {
            const btn = document.getElementById(`dt-tab-part${partNum}`);
            if (!btn) return;
            const partItems = this.catalog.filter(it => it.part === partNum);
            const unlocked = partItems.filter(it => this.isLessonUnlocked(it)).length;
            const lockIcon = unlocked === 0 ? ' <i class="fa-solid fa-lock" style="font-size:0.72rem;opacity:0.75;"></i>' : '';
            btn.innerHTML = `<span class="dt-tab-badge">P${partNum}</span> PART 0${partNum} <span class="dt-tab-count">(${unlocked}/${partItems.length})</span>${lockIcon}`;
        });
    }

    renderCatalog() {
        const grid = document.getElementById('dictation-catalog-grid');
        if (!grid) return;

        if (!this.catalog.length) this.buildCatalog();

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

        this.updatePartTabCounts();

        const tsMap = window.VSTEP_DICTATION_TIMESTAMPS || {};
        const q = (this.searchQuery || '').toLowerCase().trim();

        // If user typed a search query, search across ALL parts cleanly
        if (q) {
            const matched = this.catalog.filter(item => {
                const haystack = `${item.title} ${item.subtitle} ${item.badge} ${item.groupTitle || ''}`.toLowerCase();
                return haystack.includes(q);
            });
            if (!matched.length) {
                grid.innerHTML = `
                    <div class="dt-empty-state">
                        <i class="fa-solid fa-magnifying-glass" style="font-size: 2rem; margin-bottom: 10px; opacity: 0.5;"></i>
                        <p>Không tìm thấy bài nghe chép chính tả phù hợp với từ khóa "${this.escapeHtml(q)}".</p>
                    </div>
                `;
                return;
            }
            grid.innerHTML = `
                <div class="dt-part-section">
                    <div class="dt-part-section-header">
                        <div class="dt-part-section-title">
                            <span>Kết quả tìm kiếm</span>
                            <span class="dt-part-section-pill">${matched.length} bài</span>
                        </div>
                    </div>
                    <div class="dictation-catalog-grid">
                        ${matched.map(it => this.renderPracticeCardHtml(it, tsMap)).join('')}
                    </div>
                </div>
            `;
        } else if (this.filter === 'part1') {
            const p1Theory = this.catalog.filter(it => it.category === 'p1-theory');
            const p1Practice = this.catalog.filter(it => it.category === 'p1-practice');
            grid.innerHTML = `
                <div class="dt-part-section">
                    <div class="dt-part-section-header">
                        <div class="dt-part-section-title">
                            <span>PART 01 · Luyện theo Dạng câu hỏi (Lý thuyết)</span>
                            <span class="dt-part-section-pill">6 Dạng · ${p1Theory.length} bài ngắn</span>
                        </div>
                        <span class="dt-part-section-sub">Mỗi đoạn ~80–100 từ, rất phù hợp để luyện nghe chép chính tả hàng ngày</span>
                    </div>
                    ${this.renderPart1TheoryGroupedHtml(p1Theory, tsMap)}
                </div>

                <div class="dt-part-section">
                    <div class="dt-part-section-header">
                        <div class="dt-part-section-title">
                            <span>PART 01 · Đề luyện tập tổng hợp</span>
                            <span class="dt-part-section-pill">${p1Practice.length} đề (32 đoạn ngắn)</span>
                        </div>
                        <span class="dt-part-section-sub">Mỗi đề gồm 8 câu, có thể chọn chép từng câu riêng biệt</span>
                    </div>
                    <div class="dictation-catalog-grid">
                        ${p1Practice.map(it => this.renderPracticeCardHtml(it, tsMap)).join('')}
                    </div>
                </div>
            `;
        } else if (this.filter === 'part2') {
            const p2Items = this.catalog.filter(it => it.part === 2);
            grid.innerHTML = `
                <div class="dt-part-section">
                    <div class="dt-part-section-header">
                        <div class="dt-part-section-title">
                            <span>PART 02 · Long Conversations (Hội thoại dài)</span>
                            <span class="dt-part-section-pill">${p2Items.length} bài hội thoại</span>
                        </div>
                        <span class="dt-part-section-sub">Tự tách lời thoại Nam/Nữ và cắt audio riêng từng câu</span>
                    </div>
                    <div class="dictation-catalog-grid">
                        ${p2Items.map(it => this.renderPracticeCardHtml(it, tsMap)).join('')}
                    </div>
                </div>
            `;
        } else {
            const p3Items = this.catalog.filter(it => it.part === 3);
            grid.innerHTML = `
                <div class="dt-part-section">
                    <div class="dt-part-section-header">
                        <div class="dt-part-section-title">
                            <span>PART 03 · Long Talks (Bài nói / Bài giảng dài)</span>
                            <span class="dt-part-section-pill">${p3Items.length} bài nói dài</span>
                        </div>
                        <span class="dt-part-section-sub">Luyện nghe sâu từ vựng học thuật, tự cắt nhỏ từng câu để chép không bị ngợp</span>
                    </div>
                    <div class="dictation-catalog-grid">
                        ${p3Items.map(it => this.renderPracticeCardHtml(it, tsMap)).join('')}
                    </div>
                </div>
            `;
        }

        grid.querySelectorAll('[data-lesson-id]').forEach(el => {
            el.addEventListener('click', () => {
                const id = el.getAttribute('data-lesson-id');
                this.openLessonById(id, 'dictation');
            });
        });
    }

    /* ======================================================================
       OPENING LESSONS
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

        if (this.app && typeof this.app.stopAudio === 'function') {
            this.app.stopAudio();
        }

        this.currentLesson = lesson;
        this.currentSubIndex = 0;
        this.currentSentenceIdx = 0;
        this.sentenceStates = {};
        this.clipActive = false;
        this.returnHash = returnHash || 'dictation';
        this.blankSeed = Math.floor(Math.random() * 10000) + 1;
        this.clearABLoop();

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

        if (this.audio) {
            this.audio.pause();
            this.audio.src = lesson.audio;
            this.audio.load();
            this.audio.playbackRate = this.currentSpeed;
            this.updatePlayPauseIcon(false);
            this.resetTimelineUI();
        }

        const resCard = document.getElementById('dt-result-card');
        if (resCard) resCard.classList.add('hidden');
        const refBody = document.getElementById('dt-reference-body');
        const refToggle = document.getElementById('dt-reference-toggle');
        if (refBody) refBody.classList.add('hidden');
        if (refToggle) refToggle.classList.remove('open');

        this.renderSubItemTabs();
        this.renderStage();
        this.renderReferencePanel();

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

    // Get [start, end] range of a Part 1 Practice subItem (e.g. Câu 3) from timestamps
    getSubItemAudioRange(subIdx) {
        if (!this.currentLesson) return null;
        const tsEntry = (window.VSTEP_DICTATION_TIMESTAMPS || {})[this.currentLesson.id];
        if (!tsEntry || !Array.isArray(tsEntry.sentences)) return null;
        const matching = tsEntry.sentences.filter(s => s.subIdx === subIdx);
        if (!matching.length) return null;
        return {
            start: matching[0].start,
            end: matching[matching.length - 1].end
        };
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
                this.stopAudio();
                this.currentSubIndex = parseInt(btn.getAttribute('data-sub-idx'), 10);
                this.currentSentenceIdx = 0;
                this.sentenceStates = {};
                container.querySelectorAll('.dt-subitem-tab').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const resCard = document.getElementById('dt-result-card');
                if (resCard) resCard.classList.add('hidden');

                // In blanks mode, automatically position audio at the chosen Question's start time!
                if (this.mode === 'blanks' && this.currentSubIndex >= 0 && this.audio) {
                    const rng = this.getSubItemAudioRange(this.currentSubIndex);
                    if (rng) {
                        this.audio.currentTime = rng.start;
                        this.updateTimelineUI();
                    }
                }

                this.renderStage();
                this.renderReferencePanel();
            });
        });
    }

    /* ======================================================================
       STAGE RENDERING (CLEAN BLANKS vs SENTENCE-BY-SENTENCE FULL DICTATION)
       ====================================================================== */
    renderStage() {
        const stage = document.getElementById('dt-stage');
        if (!stage || !this.currentLesson) return;

        const playerCard = document.getElementById('dt-player-card');
        const blanksCtrl = document.getElementById('dt-blanks-controls');
        const fullCtrl = document.getElementById('dt-full-controls');
        const bottomActions = document.getElementById('dt-workspace-actions');

        if (this.mode === 'blanks') {
            this.clipActive = false;
            if (playerCard) playerCard.classList.remove('hidden');
            if (blanksCtrl) blanksCtrl.classList.remove('hidden');
            if (fullCtrl) fullCtrl.classList.add('hidden');
            if (bottomActions) bottomActions.classList.remove('hidden');
            this.renderBlanksMode(stage);
        } else {
            this.stopAudio();
            this.clearABLoop();
            if (playerCard) playerCard.classList.add('hidden');
            if (blanksCtrl) blanksCtrl.classList.add('hidden');
            if (fullCtrl) fullCtrl.classList.remove('hidden');
            if (bottomActions) bottomActions.classList.add('hidden');
            this.prepareFullSentences();
            this.renderSentenceStudio(stage);
        }

        this.updateViHelperBox();
        this.updateProgressIndicator();
    }

    /* ======================================================================
       MODE 1: CLEAN FILL-IN-THE-BLANKS (NO DOTS, NO '?', NO PROPER NOUNS)
       ====================================================================== */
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
        const lessonProperSet = this.buildLessonProperNounSet(sub.en);
        const rng = this.createRng(this.blankSeed + (this.currentSubIndex + 2) * 97);

        const ratioMap = { easy: 0.25, medium: 0.45, hard: 0.70 };
        const targetRatio = ratioMap[this.difficulty] || 0.25;

        this.blanksData = [];
        this.lastFocusedBlankId = null;

        const expandedEnLines = [];
        (sub.en || []).forEach(rawLine => {
            if (rawLine.startsWith('__SECTION_HEADER__')) {
                expandedEnLines.push(rawLine);
                return;
            }
            // Split embedded mid-paragraph speaker changes like "...? M: Well..." cleanly onto separate lines
            const cleaned = this.stripHtml(rawLine);
            const parts = cleaned.split(/(?=\b(?:M|W|Man|Woman|Tutor|Julie Brooks)\s*:)/g).map(p => p.trim()).filter(Boolean);
            if (parts.length > 1) {
                parts.forEach(p => expandedEnLines.push(p));
            } else {
                expandedEnLines.push(rawLine);
            }
        });

        const parsedLines = expandedEnLines.map(rawLine => {
            if (rawLine.startsWith('__SECTION_HEADER__')) {
                return { isSectionHeader: true, title: rawLine.replace('__SECTION_HEADER__', '') };
            }
            const { speaker, text } = this.cleanDictationLine(rawLine);
            const rawTokens = text.split(/\s+/).filter(Boolean);
            const tokens = rawTokens.map((tok, i) => {
                const m = tok.match(/^([^A-Za-z0-9]*)([A-Za-z0-9][A-Za-z0-9'\-]*[A-Za-z0-9]|[A-Za-z0-9])([^A-Za-z0-9]*)$/);
                if (!m) {
                    return { isWord: false, raw: tok };
                }
                const leading = m[1] || '';
                const core = m[2];
                const trailing = m[3] || '';
                const prev = i > 0 ? rawTokens[i - 1] : '';
                const nextTok = i + 1 < rawTokens.length ? rawTokens[i + 1] : '';
                const isSentenceStart = i === 0 || /[.!?]["']?$/.test(prev);

                // NEVER blank proper nouns (names of people, places, hotels, brands, titles)
                const isProper = this.isProperNounToken(core, isSentenceStart, lessonProperSet, nextTok);

                const lower = core.toLowerCase();
                const isNumber = /\d/.test(core);
                const isVocab = vocabSet.has(lower);
                const isContent = core.length >= 4 && !this.stopWords.has(lower);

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
                    isProper,
                    score,
                    shouldBlank: false
                };
            });
            return { isSectionHeader: false, speaker, tokens };
        });

        const candidates = [];
        parsedLines.forEach((line, lIdx) => {
            if (line.isSectionHeader) return;
            line.tokens.forEach((tok, tIdx) => {
                if (tok.isWord && !tok.isProper && (tok.core.length >= 2 || /\d/.test(tok.core))) {
                    candidates.push({ lineIdx: lIdx, tokIdx: tIdx, tok });
                }
            });
        });

        const targetCount = Math.max(1, Math.round(candidates.length * targetRatio));
        candidates.sort((a, b) => b.tok.score - a.tok.score);

        let chosen = 0;
        const chosenSet = new Set();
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
        if (chosen < targetCount) {
            for (const c of candidates) {
                if (chosen >= targetCount) break;
                if (c.tok.shouldBlank) continue;
                c.tok.shouldBlank = true;
                chosen++;
            }
        }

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
                const widthCh = Math.min(Math.max(tok.core.length + 2, 6), 19);
                this.blanksData.push({
                    id,
                    index: blankIdx,
                    answer: tok.core,
                    hintLevel: 0
                });
                blankIdx++;

                // Ultra-clean blank input: NO dots placeholder, NO '?' clutter!
                return `${this.escapeHtml(tok.leading)}<span class="dt-blank-wrap" data-blank-wrap="${id}"><input type="text" class="dt-blank-input" id="${id}" data-blank-idx="${blankIdx - 1}" style="width: ${widthCh}ch;" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Ô điền từ số ${blankIdx}"><span class="dt-blank-correction hidden" id="${id}-corr"></span></span>${this.escapeHtml(tok.trailing)}`;
            }).join(' ');

            return `<div class="dt-line-block">${speakerHtml}${lineHtml}</div>`;
        }).join('');

        // If multi-question Part 1 Practice and a single question is selected, offer a crisp 1-click Play This Question button
        let subAudioHintHtml = '';
        if (this.currentLesson.subItems.length > 1 && this.currentSubIndex >= 0) {
            const rng = this.getSubItemAudioRange(this.currentSubIndex);
            if (rng) {
                subAudioHintHtml = `
                    <div style="margin-bottom: 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
                        <span style="font-size: 0.84rem; color: var(--text-secondary); font-weight: 600;">
                            🎧 Đoạn audio riêng của <strong>${this.escapeHtml(sub.label)}</strong> (${this.formatTime(rng.start)} – ${this.formatTime(rng.end)})
                        </span>
                        <button type="button" class="dt-tool-btn" id="dt-play-subitem-btn">
                            <i class="fa-solid fa-play"></i> Nghe riêng ${this.escapeHtml(sub.label)}
                        </button>
                    </div>
                `;
            }
        }

        stage.innerHTML = `${subAudioHintHtml}<div class="dt-blanks-passage">${html}</div>`;

        const playSubBtn = document.getElementById('dt-play-subitem-btn');
        if (playSubBtn) {
            playSubBtn.addEventListener('click', () => {
                const rng = this.getSubItemAudioRange(this.currentSubIndex);
                if (rng) this.playAudioSlice(rng.start, rng.end);
            });
        }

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
        for (const item of this.blanksData) {
            const inp = document.getElementById(item.id);
            if (inp && (!inp.value.trim() || inp.classList.contains('is-wrong'))) {
                this.giveBlankHint(item.id);
                return;
            }
        }
    }

    /* ======================================================================
       MODE 2: SENTENCE-BY-SENTENCE FULL DICTATION (CUT AUDIO PER SENTENCE)
       ====================================================================== */
    prepareFullSentences() {
        if (!this.currentLesson) {
            this.activeSentences = [];
            return;
        }

        const tsMap = window.VSTEP_DICTATION_TIMESTAMPS || {};
        const tsEntry = tsMap[this.currentLesson.id];
        const sub = this.getActiveSubContent();
        const lessonProperSet = this.buildLessonProperNounSet(sub.en);

        let list = [];
        if (tsEntry && Array.isArray(tsEntry.sentences) && tsEntry.sentences.length) {
            if (this.currentLesson.subItems.length > 1 && this.currentSubIndex >= 0) {
                list = tsEntry.sentences.filter(s => s.subIdx === this.currentSubIndex);
            } else {
                list = tsEntry.sentences.slice();
            }
        } else {
            // Graceful fallback if timestamp file wasn't loaded
            (sub.en || []).forEach((raw, idx) => {
                if (raw.startsWith('__SECTION_HEADER__')) return;
                const { speaker, text } = this.cleanDictationLine(raw);
                const viRaw = (sub.vi || [])[idx] || '';
                const { text: viText } = this.cleanDictationLine(viRaw);
                const sents = text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [text];
                sents.forEach(s => {
                    const trimmed = s.trim();
                    if (trimmed) {
                        list.push({ subIdx: 0, speaker, text: trimmed, vi: viText, start: 0, end: 0 });
                    }
                });
            });
        }

        this.activeSentences = list.map((s, idx) => ({
            index: idx,
            subIdx: s.subIdx || 0,
            speaker: s.speaker || '',
            text: s.text,
            vi: s.vi || '',
            start: typeof s.start === 'number' ? s.start : 0,
            end: typeof s.end === 'number' ? s.end : 0,
            wordCount: this.extractCompareWords(s.text).length,
            properNouns: this.extractProperNamesFromSentence(s.text, lessonProperSet)
        }));

        if (this.currentSentenceIdx >= this.activeSentences.length) {
            this.currentSentenceIdx = 0;
        }

        // Pre-decode current lesson's MP3 into linear PCM AudioBuffer for sample-exact sentence slicing
        if (this.currentLesson && this.currentLesson.audio) {
            this.getDecodedAudioBuffer(this.currentLesson.audio).then(() => {
                if (this.mode === 'full') {
                    this.ensureCurrentSentenceWavClip();
                }
            });
        }
    }

    renderSentenceStudio(stage) {
        if (!this.activeSentences.length) {
            stage.innerHTML = `<div class="dt-empty-state">Chưa có dữ liệu câu cho bài nghe này.</div>`;
            return;
        }

        const totalSents = this.activeSentences.length;
        const idx = this.currentSentenceIdx;
        const sent = this.activeSentences[idx];
        const state = this.sentenceStates[idx] || { text: '', checked: false, correct: 0, total: sent.wordCount, percent: 0, revealed: false };

        const passedCount = Object.values(this.sentenceStates).filter(st => st.checked && !st.revealed && st.percent >= 80).length;
        const checkedCount = Object.values(this.sentenceStates).filter(st => st.checked && !st.revealed).length;
        const progressPct = Math.round(((idx + 1) / totalSents) * 100);
        const clipDuration = Math.max(0.5, (sent.end || 0) - (sent.start || 0));

        // Build sentence navigation pills
        const pillsHtml = this.activeSentences.map((s, i) => {
            const st = this.sentenceStates[i];
            let cls = '';
            if (st && st.revealed) {
                cls = 'revealed';
            } else if (st && st.checked) {
                cls = st.percent >= 80 ? 'passed' : 'attempted';
            }
            return `<button type="button" class="dt-sent-pill ${i === idx ? 'active' : ''} ${cls}" data-jump-sent="${i}" title="Câu ${i + 1}">${i + 1}</button>`;
        }).join('');

        // Speaker badge
        const speakerClass = /^(W|Woman|Nữ):/i.test(sent.speaker) ? 'speaker-w' : '';
        const speakerHtml = sent.speaker
            ? `<span class="dt-speaker-badge ${speakerClass}">${this.escapeHtml(sent.speaker)}</span>`
            : '';

        // Proper noun helper chip (only when sentence has proper names)
        const properHintHtml = sent.properNouns.length ? `
            <div class="dt-sent-proper-hint">
                <span><i class="fa-solid fa-tag" style="color: var(--color-warning);"></i> <strong>Tên riêng trong câu</strong> (bấm để chèn nhanh):</span>
                ${sent.properNouns.map(name => `<button type="button" class="dt-sent-proper-chip" data-insert-name="${this.escapeHtml(name)}">${this.escapeHtml(name)}</button>`).join('')}
            </div>
        ` : '';

        // Feedback box: distinct styling for Revealed Answer vs User-Checked Diff
        let feedbackHtml = '';
        if (state.revealed) {
            const hadTyped = state.text && state.text.trim().length > 0;
            const userDiffHtml = hadTyped ? `<div style="margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--border-color);">${this.renderDiffHtml(this.computeWordDiff(sent.text, state.text))}</div>` : '';
            feedbackHtml = `
                <div class="dt-sent-feedback-box revealed-box" id="dt-sent-feedback">
                    <div class="dt-revealed-header">
                        <i class="fa-solid fa-eye"></i> Đáp án câu ${idx + 1} <span class="dt-revealed-tag">Đã xem đáp án · Không tính điểm</span>
                    </div>
                    <div class="dt-revealed-answer-text">${this.escapeHtml(sent.text)}</div>
                    ${sent.vi ? `<div class="dt-sent-vi-inline"><strong>Dịch nghĩa:</strong> ${this.escapeHtml(sent.vi)}</div>` : ''}
                    ${userDiffHtml}
                </div>
            `;
        } else if (state.checked) {
            const diff = this.computeWordDiff(sent.text, state.text);
            const isPerfect = diff.total > 0 && diff.correct === diff.total && diff.ops.every(o => o.type === 'ok');
            feedbackHtml = `
                <div class="dt-sent-feedback-box ${isPerfect ? 'perfect' : ''}" id="dt-sent-feedback">
                    ${isPerfect
                        ? `<div style="color: var(--color-success); font-weight: 800; margin-bottom: 6px;"><i class="fa-solid fa-circle-check"></i> Chính xác 100%! (${diff.correct}/${diff.total} từ)</div><div><span class="dt-word-ok">${this.escapeHtml(sent.text)}</span></div>`
                        : this.renderDiffHtml(diff)
                    }
                    ${sent.vi ? `<div class="dt-sent-vi-inline"><strong>Dịch nghĩa:</strong> ${this.escapeHtml(sent.vi)}</div>` : ''}
                </div>
            `;
        }

        const isLast = idx === totalSents - 1;

        stage.innerHTML = `
            <div class="dt-sent-studio">
                <!-- Progress Header -->
                <div class="dt-sent-progress-row">
                    <div class="dt-sent-counter-group">
                        <span class="dt-sent-counter-badge">
                            <i class="fa-solid fa-scissors"></i> Câu ${idx + 1} / ${totalSents}
                        </span>
                        ${speakerHtml}
                        <span class="dt-seg-word-count">${sent.wordCount} từ</span>
                    </div>
                    <span class="dt-sent-done-summary">
                        Đã hoàn thành: <strong>${passedCount}/${totalSents}</strong> câu đạt ≥80% (${checkedCount} đã chấm)
                    </span>
                </div>

                <div class="dt-sent-progress-track">
                    <div class="dt-sent-progress-fill" style="width: ${progressPct}%"></div>
                </div>

                <!-- Sentence Jump Pills -->
                <div class="dt-sent-pills-strip">${pillsHtml}</div>

                <!-- Cut-Sentence Audio Player -->
                <div class="dt-sent-player">
                    <button type="button" class="dt-sent-play-main" id="dt-sent-play-btn">
                        <i class="fa-solid fa-play" id="dt-sent-play-icon"></i>
                        <span id="dt-sent-play-label">Nghe câu ${idx + 1}</span>
                    </button>
                    <button type="button" class="dt-sent-replay-btn" id="dt-sent-replay-btn" title="Phát lại câu này từ đầu">
                        <i class="fa-solid fa-rotate-left"></i> Nghe lại
                    </button>
                    <div class="dt-sent-timeline">
                        <div class="dt-sent-clip-bar" id="dt-sent-clip-bar" title="Bấm để tua trong câu này">
                            <div class="dt-sent-clip-fill" id="dt-sent-clip-fill" style="width: 0%"></div>
                        </div>
                        <span class="dt-sent-time-label" id="dt-sent-time-label">0:00 / ${this.formatTime(clipDuration)}</span>
                    </div>
                </div>

                ${properHintHtml}

                <!-- Focused Typing Box -->
                <div class="dt-sent-typing-box">
                    <div class="dt-sent-typing-header">
                        <span><i class="fa-solid fa-keyboard"></i> Gõ lại chính xác những gì bạn nghe được ở câu ${idx + 1}:</span>
                        <span class="dt-sent-shortcut-note"><kbd>Alt</kbd> + <kbd>Space</kbd> Nghe lại · <kbd>Enter</kbd> Kiểm tra</span>
                    </div>
                    <textarea
                        class="dt-sent-textarea ${state.checked && !state.revealed && state.percent === 100 ? 'is-perfect' : ''}"
                        id="dt-sent-textarea"
                        placeholder="Nghe đoạn audio ở trên rồi gõ lại câu tiếng Anh tại đây..."
                        autocomplete="off"
                        autocorrect="off"
                        spellcheck="false"
                    >${this.escapeHtml(state.text)}</textarea>

                    <div class="dt-sent-actions-row">
                        <div class="dt-sent-actions-left">
                            <button type="button" class="btn btn-secondary" id="dt-sent-hint-word-btn">
                                <i class="fa-solid fa-wand-magic-sparkles"></i> Gợi ý 1 từ
                            </button>
                            <button type="button" class="btn btn-secondary" id="dt-sent-reveal-btn">
                                <i class="fa-solid fa-eye"></i> Xem đáp án câu này
                            </button>
                        </div>
                        <div class="dt-sent-actions-right">
                            <button type="button" class="btn btn-primary" id="dt-sent-check-btn">
                                <i class="fa-solid fa-check"></i> KIỂM TRA CÂU NÀY
                            </button>
                        </div>
                    </div>
                </div>

                ${feedbackHtml}

                <!-- Bottom Sentence Navigation -->
                <div class="dt-sent-nav-bar">
                    <button type="button" class="btn btn-secondary" id="dt-sent-prev-btn" ${idx === 0 ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}>
                        <i class="fa-solid fa-arrow-left"></i> Câu trước
                    </button>
                    <button type="button" class="btn btn-secondary" id="dt-sent-finish-all-btn" title="Xem điểm tổng kết toàn bài">
                        <i class="fa-solid fa-flag-checkered"></i> Tổng kết bài
                    </button>
                    <button type="button" class="btn ${isLast ? 'btn-dictation-accent' : 'btn-primary'}" id="dt-sent-next-btn">
                        ${isLast ? '<span>Hoàn thành bài</span> <i class="fa-solid fa-trophy"></i>' : '<span>Câu tiếp theo</span> <i class="fa-solid fa-arrow-right"></i>'}
                    </button>
                </div>
            </div>
        `;

        this.bindSentenceStudioEvents(stage);
    }

    bindSentenceStudioEvents(stage) {
        const idx = this.currentSentenceIdx;
        const sent = this.activeSentences[idx];
        const ta = document.getElementById('dt-sent-textarea');

        // Jump pills
        stage.querySelectorAll('[data-jump-sent]').forEach(btn => {
            btn.addEventListener('click', () => {
                this.saveCurrentSentenceDraft();
                const nextIdx = parseInt(btn.getAttribute('data-jump-sent'), 10);
                this.goToSentence(nextIdx, this.fullAutoPlayNext);
            });
        });

        // Play / Pause cut clip
        const playBtn = document.getElementById('dt-sent-play-btn');
        if (playBtn) {
            playBtn.addEventListener('click', () => this.toggleSentenceClipPlay());
        }

        // Replay from start of sentence
        const replayBtn = document.getElementById('dt-sent-replay-btn');
        if (replayBtn) {
            replayBtn.addEventListener('click', () => {
                this.playSentenceClip(sent.start, sent.end);
            });
        }

        // Click on mini clip bar to seek within the cut sentence clip
        const clipBar = document.getElementById('dt-sent-clip-bar');
        if (clipBar) {
            clipBar.addEventListener('click', (e) => {
                const rect = clipBar.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                if (this.usingSlicedWav && this.clipAudio && this.clipAudio.duration) {
                    this.clipAudio.currentTime = ratio * this.clipAudio.duration;
                    this.clipAudio.playbackRate = this.currentSpeed;
                    this.clipAudio.loop = this.fullLoopSentence;
                    this.clipAudio.play().catch(() => {});
                    this.updateSentenceClipUI();
                    return;
                }
                if (!this.audio) return;
                const dur = Math.max(0.5, sent.end - sent.start);
                this.clipStart = sent.start;
                this.clipEnd = sent.end;
                this.clipActive = true;
                this.audio.currentTime = sent.start + ratio * dur;
                this.audio.playbackRate = this.currentSpeed;
                this.audio.play().then(() => this.startClipMonitor()).catch(() => {});
                this.updateSentenceClipUI();
            });
        }

        // Clickable proper-noun chips insert directly into textarea
        stage.querySelectorAll('[data-insert-name]').forEach(chip => {
            chip.addEventListener('click', () => {
                if (!ta) return;
                const name = chip.getAttribute('data-insert-name');
                const cur = ta.value;
                const needsSpace = cur.length > 0 && !/\s$/.test(cur);
                ta.value = cur + (needsSpace ? ' ' : '') + name + ' ';
                this.saveCurrentSentenceDraft();
                ta.focus();
            });
        });

        // Textarea input & Enter shortcut
        if (ta) {
            ta.addEventListener('input', () => {
                this.saveCurrentSentenceDraft();
            });
            ta.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const st = this.sentenceStates[this.currentSentenceIdx];
                    if (st && st.checked && !st.revealed && st.percent === 100 && ta.value.trim() === st.text.trim()) {
                        // Already 100% checked -> Enter moves straight to next sentence!
                        if (this.currentSentenceIdx + 1 < this.activeSentences.length) {
                            this.goToSentence(this.currentSentenceIdx + 1, this.fullAutoPlayNext);
                        } else {
                            this.finishFullDictationSummary();
                        }
                    } else {
                        this.checkCurrentSentence();
                    }
                }
            });
        }

        // Hint 1 word
        const hintBtn = document.getElementById('dt-sent-hint-word-btn');
        if (hintBtn) {
            hintBtn.addEventListener('click', () => this.giveCurrentSentenceWordHint());
        }

        // Reveal sentence answer (shows answer WITHOUT filling textarea or awarding points)
        const revBtn = document.getElementById('dt-sent-reveal-btn');
        if (revBtn) {
            revBtn.addEventListener('click', () => {
                this.revealCurrentSentence();
            });
        }

        // Check sentence
        const checkBtn = document.getElementById('dt-sent-check-btn');
        if (checkBtn) {
            checkBtn.addEventListener('click', () => this.checkCurrentSentence());
        }

        // Prev / Next / Finish
        const prevBtn = document.getElementById('dt-sent-prev-btn');
        if (prevBtn && idx > 0) {
            prevBtn.addEventListener('click', () => {
                this.saveCurrentSentenceDraft();
                this.goToSentence(idx - 1, this.fullAutoPlayNext);
            });
        }

        const nextBtn = document.getElementById('dt-sent-next-btn');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                this.saveCurrentSentenceDraft();
                if (idx + 1 < this.activeSentences.length) {
                    this.goToSentence(idx + 1, this.fullAutoPlayNext);
                } else {
                    this.finishFullDictationSummary();
                }
            });
        }

        const finBtn = document.getElementById('dt-sent-finish-all-btn');
        if (finBtn) {
            finBtn.addEventListener('click', () => {
                this.saveCurrentSentenceDraft();
                this.finishFullDictationSummary();
            });
        }
    }

    saveCurrentSentenceDraft() {
        const ta = document.getElementById('dt-sent-textarea');
        if (!ta) return;
        const idx = this.currentSentenceIdx;
        const sent = this.activeSentences[idx];
        const prev = this.sentenceStates[idx] || { text: '', checked: false, correct: 0, total: sent ? sent.wordCount : 0, percent: 0, revealed: false };
        prev.text = ta.value;
        this.sentenceStates[idx] = prev;
    }

    goToSentence(newIdx, autoPlay = false) {
        if (newIdx < 0 || newIdx >= this.activeSentences.length) return;
        this.stopAudio();
        this.currentSentenceIdx = newIdx;
        const stage = document.getElementById('dt-stage');
        if (stage) this.renderSentenceStudio(stage);

        const ta = document.getElementById('dt-sent-textarea');
        if (ta) ta.focus();

        if (autoPlay) {
            const sent = this.activeSentences[newIdx];
            if (sent) this.playSentenceClip(sent.start, sent.end);
        } else {
            this.ensureCurrentSentenceWavClip();
        }
    }

    giveCurrentSentenceWordHint() {
        const sent = this.activeSentences[this.currentSentenceIdx];
        const ta = document.getElementById('dt-sent-textarea');
        if (!sent || !ta) return;

        const targetTokens = sent.text.split(/\s+/).filter(Boolean);
        const userWords = this.extractCompareWords(ta.value);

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
            this.saveCurrentSentenceDraft();
            ta.focus();
        }
    }

    revealCurrentSentence() {
        const idx = this.currentSentenceIdx;
        const sent = this.activeSentences[idx];
        const ta = document.getElementById('dt-sent-textarea');
        if (!sent) return;

        const userText = ta ? ta.value : '';
        const prev = this.sentenceStates[idx];
        // Keep whatever real score they earned BEFORE revealing, otherwise 0
        const keptCorrect = (prev && prev.checked && !prev.revealed) ? prev.correct : 0;
        const keptPercent = (prev && prev.checked && !prev.revealed) ? prev.percent : 0;

        this.sentenceStates[idx] = {
            text: userText,
            checked: false,
            correct: keptCorrect,
            total: sent.wordCount,
            percent: keptPercent,
            revealed: true
        };

        const stage = document.getElementById('dt-stage');
        if (stage) this.renderSentenceStudio(stage);
    }

    checkCurrentSentence() {
        const idx = this.currentSentenceIdx;
        const sent = this.activeSentences[idx];
        const ta = document.getElementById('dt-sent-textarea');
        if (!sent || !ta) return;

        const userText = ta.value;
        const prev = this.sentenceStates[idx];
        // If user already revealed the answer for this sentence, do not award cheating points
        if (prev && prev.revealed) {
            this.sentenceStates[idx] = {
                ...prev,
                text: userText,
                revealed: true
            };
            const stage = document.getElementById('dt-stage');
            if (stage) this.renderSentenceStudio(stage);
            return;
        }

        const diff = this.computeWordDiff(sent.text, userText);
        const pct = diff.total ? Math.round((diff.correct / diff.total) * 100) : 0;

        this.sentenceStates[idx] = {
            text: userText,
            checked: true,
            correct: diff.correct,
            total: diff.total,
            percent: pct,
            revealed: false
        };

        const stage = document.getElementById('dt-stage');
        if (stage) this.renderSentenceStudio(stage);
        const newTa = document.getElementById('dt-sent-textarea');
        if (newTa) {
            newTa.focus();
            newTa.setSelectionRange(newTa.value.length, newTa.value.length);
        }
    }

    finishFullDictationSummary() {
        if (!this.currentLesson || !this.activeSentences.length) return;
        this.stopAudio();

        let totalCorrect = 0;
        let totalWords = 0;
        this.activeSentences.forEach((sent, idx) => {
            const st = this.sentenceStates[idx];
            if (st && st.revealed) {
                // Revealed sentences do NOT count newly copied answers; only pre-reveal real score (0 if none)
                totalCorrect += st.correct || 0;
                totalWords += sent.wordCount;
            } else if (st && st.text && st.text.trim()) {
                const diff = this.computeWordDiff(sent.text, st.text);
                totalCorrect += diff.correct;
                totalWords += diff.total;
                this.sentenceStates[idx] = {
                    ...st,
                    checked: true,
                    correct: diff.correct,
                    total: diff.total,
                    percent: diff.total ? Math.round((diff.correct / diff.total) * 100) : 0,
                    revealed: false
                };
            } else {
                totalWords += sent.wordCount;
            }
        });

        const percent = totalWords ? Math.round((totalCorrect / totalWords) * 100) : 0;
        this.showResultCard(totalCorrect, totalWords, percent);
        this.recordResult(this.currentLesson.id, percent, 'full');

        if (percent >= 80 && typeof confetti === 'function') {
            confetti({ particleCount: 75, spread: 70, origin: { y: 0.7 } });
        }
    }

    /* ======================================================================
       IN-BROWSER PCM WAV AUDIO SLICER + CUT-SENTENCE CLIP PLAYBACK
       Decodes VBR MP3 once into linear PCM AudioBuffer and slices each sentence
       into a standalone sample-accurate WAV Blob (zero VBR seek drift!).
       ====================================================================== */
    getDecodedAudioBuffer(audioUrl) {
        if (!audioUrl || typeof fetch !== 'function') return Promise.resolve(null);
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return Promise.resolve(null);

        if (this.decodedAudioCache.has(audioUrl)) {
            return this.decodedAudioCache.get(audioUrl);
        }

        const promise = (async () => {
            try {
                const resp = await fetch(audioUrl);
                if (!resp.ok) return null;
                const arrBuf = await resp.arrayBuffer();
                if (!this.audioCtx) {
                    this.audioCtx = new AudioCtx();
                }
                // decodeAudioData works even if AudioContext is suspended
                const decoded = await this.audioCtx.decodeAudioData(arrBuf.slice(0));
                if (decoded) this.decodedBuffers.set(audioUrl, decoded);
                return decoded;
            } catch (err) {
                console.warn('WebAudio slice fallback to HTML5 audio:', err);
                return null;
            }
        })();

        this.decodedAudioCache.set(audioUrl, promise);
        return promise;
    }

    sliceAudioBufferToWavBlobUrl(audioBuffer, startSec, endSec) {
        const sr = audioBuffer.sampleRate;
        const startSample = Math.max(0, Math.floor(startSec * sr));
        const endSample = Math.min(audioBuffer.length, Math.ceil(endSec * sr));
        const numSamples = Math.max(1, endSample - startSample);
        const numChannels = audioBuffer.numberOfChannels;

        // 44-byte WAV header + 16-bit mono PCM samples
        const buffer = new ArrayBuffer(44 + numSamples * 2);
        const view = new DataView(buffer);

        const writeStr = (offset, str) => {
            for (let i = 0; i < str.length; i++) {
                view.setUint8(offset + i, str.charCodeAt(i));
            }
        };

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + numSamples * 2, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true); // PCM chunk size
        view.setUint16(20, 1, true);  // PCM format
        view.setUint16(22, 1, true);  // Mono
        view.setUint32(24, sr, true);
        view.setUint32(28, sr * 2, true); // Byte rate
        view.setUint16(32, 2, true);      // Block align
        view.setUint16(34, 16, true);     // Bits per sample
        writeStr(36, 'data');
        view.setUint32(40, numSamples * 2, true);

        const ch0 = audioBuffer.getChannelData(0);
        const ch1 = numChannels > 1 ? audioBuffer.getChannelData(1) : null;
        const fadeInSamples = Math.min(Math.floor(sr * 0.008), Math.floor(numSamples / 4));
        const fadeOutSamples = Math.min(Math.floor(sr * 0.012), Math.floor(numSamples / 4));

        let offset = 44;
        for (let i = 0; i < numSamples; i++) {
            const idx = startSample + i;
            let sample = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
            if (i < fadeInSamples) {
                sample *= i / fadeInSamples;
            } else if (i >= numSamples - fadeOutSamples) {
                sample *= (numSamples - 1 - i) / fadeOutSamples;
            }
            const clamped = Math.max(-1, Math.min(1, sample));
            view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7FFF, true);
            offset += 2;
        }

        const blob = new Blob([buffer], { type: 'audio/wav' });
        return URL.createObjectURL(blob);
    }

    async ensureCurrentSentenceWavClip() {
        if (!this.currentLesson || !this.clipAudio) return false;
        const sent = this.activeSentences[this.currentSentenceIdx];
        if (!sent || !(sent.end > sent.start)) return false;

        const key = `${this.currentLesson.id}:${this.currentSubIndex}:${this.currentSentenceIdx}:${sent.start}:${sent.end}`;
        if (this.usingSlicedWav && this.currentClipKey === key && this.clipAudio.src) {
            return true;
        }

        const audioBuf = await this.getDecodedAudioBuffer(this.currentLesson.audio);
        if (!audioBuf) {
            this.usingSlicedWav = false;
            return false;
        }

        // Verify user didn't navigate away while decoding
        const curSent = this.activeSentences[this.currentSentenceIdx];
        if (!curSent || curSent.start !== sent.start || curSent.end !== sent.end) {
            return false;
        }

        if (this.currentClipBlobUrl) {
            try { URL.revokeObjectURL(this.currentClipBlobUrl); } catch (e) {}
            this.currentClipBlobUrl = null;
        }

        const blobUrl = this.sliceAudioBufferToWavBlobUrl(audioBuf, sent.start, sent.end);
        this.currentClipBlobUrl = blobUrl;
        this.currentClipKey = key;
        this.usingSlicedWav = true;

        this.clipAudio.pause();
        this.clipAudio.src = blobUrl;
        this.clipAudio.playbackRate = this.currentSpeed;
        this.clipAudio.loop = this.fullLoopSentence;
        if ('preservesPitch' in this.clipAudio) this.clipAudio.preservesPitch = true;
        this.clipAudio.load();
        return true;
    }

    startClipMonitor() {
        this.stopClipMonitor();
        if (typeof requestAnimationFrame !== 'function') return;
        const tick = () => {
            if (this.mode === 'full' && this.usingSlicedWav && this.clipAudio) {
                if (this.clipAudio.paused) {
                    this.clipRafId = null;
                    return;
                }
                this.updateSentenceClipUI();
                this.clipRafId = requestAnimationFrame(tick);
                return;
            }
            if (!this.audio || this.audio.paused || !this.clipActive) {
                this.clipRafId = null;
                return;
            }
            if (this.clipEnd > this.clipStart && this.audio.currentTime >= this.clipEnd) {
                if (this.mode === 'full' && this.fullLoopSentence) {
                    this.audio.currentTime = this.clipStart;
                } else {
                    this.audio.pause();
                    this.audio.currentTime = this.clipStart;
                    this.clipActive = false;
                    this.updatePlayPauseIcon(false);
                    this.updateSentenceClipUI();
                    this.clipRafId = null;
                    return;
                }
            }
            if (this.mode === 'full') {
                this.updateSentenceClipUI();
            }
            this.clipRafId = requestAnimationFrame(tick);
        };
        this.clipRafId = requestAnimationFrame(tick);
    }

    stopClipMonitor() {
        if (this.clipRafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(this.clipRafId);
            this.clipRafId = null;
        }
    }

    playAudioSlice(startSec, endSec) {
        if (!this.audio || !this.audio.src) return;
        this.clipStart = Math.max(0, startSec || 0);
        this.clipEnd = Math.max(this.clipStart + 0.35, endSec || 0);
        this.clipActive = true;
        this.audio.playbackRate = this.currentSpeed;
        this.audio.currentTime = this.clipStart;
        this.audio.play().then(() => {
            this.startClipMonitor();
        }).catch(err => console.error('Clip play error:', err));
    }

    getCurrentClipKey() {
        const sent = this.activeSentences[this.currentSentenceIdx];
        if (!this.currentLesson || !sent) return '';
        return `${this.currentLesson.id}:${this.currentSubIndex}:${this.currentSentenceIdx}:${sent.start}:${sent.end}`;
    }

    playSentenceClip(startSec, endSec) {
        // Synchronous fast-path when current sentence WAV clip is already sliced (100% Safari/iOS safe!)
        if (this.usingSlicedWav && this.clipAudio && this.currentClipKey === this.getCurrentClipKey() && this.clipAudio.src) {
            if (this.audio && !this.audio.paused) this.audio.pause();
            this.clipActive = false;
            this.clipAudio.playbackRate = this.currentSpeed;
            this.clipAudio.loop = this.fullLoopSentence;
            this.clipAudio.currentTime = 0;
            this.clipAudio.play().catch(err => console.error('Sliced WAV play error:', err));
            this.updateSentenceClipUI();
            return;
        }
        // Async path (first click while decoding)
        this.ensureCurrentSentenceWavClip().then(ready => {
            if (ready && this.clipAudio) {
                if (this.audio && !this.audio.paused) this.audio.pause();
                this.clipActive = false;
                this.clipAudio.playbackRate = this.currentSpeed;
                this.clipAudio.loop = this.fullLoopSentence;
                this.clipAudio.currentTime = 0;
                this.clipAudio.play().catch(err => console.error('Sliced WAV play error:', err));
                this.updateSentenceClipUI();
            } else {
                this.playAudioSlice(startSec, endSec);
                this.updateSentenceClipUI();
            }
        });
    }

    toggleSentenceClipPlay() {
        const sent = this.activeSentences[this.currentSentenceIdx];
        if (!sent) return;

        // Synchronous fast-path if sliced WAV is already ready
        if (this.usingSlicedWav && this.clipAudio && this.currentClipKey === this.getCurrentClipKey() && this.clipAudio.src) {
            if (!this.clipAudio.paused) {
                this.clipAudio.pause();
                this.updateSentenceClipUI();
                return;
            }
            if (this.audio && !this.audio.paused) this.audio.pause();
            this.clipActive = false;
            this.clipAudio.playbackRate = this.currentSpeed;
            this.clipAudio.loop = this.fullLoopSentence;
            if (this.clipAudio.ended || (this.clipAudio.duration && this.clipAudio.currentTime >= this.clipAudio.duration - 0.05)) {
                this.clipAudio.currentTime = 0;
            }
            this.clipAudio.play().catch(err => console.error('Sliced WAV play error:', err));
            this.updateSentenceClipUI();
            return;
        }

        // Async path (first click while decoding)
        this.ensureCurrentSentenceWavClip().then(ready => {
            if (ready && this.clipAudio) {
                if (this.audio && !this.audio.paused) this.audio.pause();
                this.clipActive = false;
                this.clipAudio.playbackRate = this.currentSpeed;
                this.clipAudio.loop = this.fullLoopSentence;
                this.clipAudio.currentTime = 0;
                this.clipAudio.play().catch(err => console.error('Sliced WAV play error:', err));
                this.updateSentenceClipUI();
                return;
            }

            // Fallback to HTML5 audio seeking if WebAudio unavailable
            if (!this.audio) return;
            if (!this.audio.paused && this.clipActive) {
                this.audio.pause();
                this.stopClipMonitor();
                this.updateSentenceClipUI();
                return;
            }
            const inBounds = this.clipActive && this.audio.currentTime >= sent.start && this.audio.currentTime < sent.end - 0.12;
            this.clipStart = sent.start;
            this.clipEnd = sent.end;
            this.clipActive = true;
            this.audio.playbackRate = this.currentSpeed;
            if (!inBounds) {
                this.audio.currentTime = sent.start;
            }
            this.audio.play().then(() => {
                this.startClipMonitor();
            }).catch(() => {});
            this.updateSentenceClipUI();
        });
    }

    updateSentenceClipUI() {
        if (this.mode !== 'full') return;
        const sent = this.activeSentences[this.currentSentenceIdx];
        if (!sent) return;

        const playIcon = document.getElementById('dt-sent-play-icon');
        const playLabel = document.getElementById('dt-sent-play-label');
        const fill = document.getElementById('dt-sent-clip-fill');
        const timeLabel = document.getElementById('dt-sent-time-label');

        const expectedKey = this.currentLesson
            ? `${this.currentLesson.id}:${this.currentSubIndex}:${this.currentSentenceIdx}:${sent.start}:${sent.end}`
            : '';

        if (this.usingSlicedWav && this.clipAudio && this.currentClipKey === expectedKey) {
            const isPlaying = !this.clipAudio.paused;
            if (playIcon) playIcon.className = isPlaying ? 'fa-solid fa-pause' : 'fa-solid fa-play';
            if (playLabel) playLabel.textContent = isPlaying ? 'Tạm dừng' : `Nghe câu ${this.currentSentenceIdx + 1}`;
            const dur = (this.clipAudio.duration && isFinite(this.clipAudio.duration))
                ? this.clipAudio.duration
                : Math.max(0.5, sent.end - sent.start);
            const cur = Math.min(dur, Math.max(0, this.clipAudio.currentTime || 0));
            const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
            if (fill) fill.style.width = `${pct}%`;
            if (timeLabel) timeLabel.textContent = `${this.formatTime(cur)} / ${this.formatTime(dur)}`;
            return;
        }

        if (!this.audio) return;
        const isPlaying = !this.audio.paused && this.clipActive;
        if (playIcon) {
            playIcon.className = isPlaying ? 'fa-solid fa-pause' : 'fa-solid fa-play';
        }
        if (playLabel) {
            playLabel.textContent = isPlaying ? 'Tạm dừng' : `Nghe câu ${this.currentSentenceIdx + 1}`;
        }

        const dur = Math.max(0.5, sent.end - sent.start);
        const rel = Math.min(dur, Math.max(0, (this.audio.currentTime || sent.start) - sent.start));
        const pct = Math.min(100, (rel / dur) * 100);
        if (fill) fill.style.width = `${this.clipActive ? pct : 0}%`;
        if (timeLabel) timeLabel.textContent = `${this.formatTime(this.clipActive ? rel : 0)} / ${this.formatTime(dur)}`;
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
        if (na.replace(/'/g, '') === nb.replace(/'/g, '')) return true;
        return false;
    }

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

    computeWordDiff(refText, userText) {
        const refToks = this.expandAndTokenizeForCompare(refText);
        const usrToks = this.expandAndTokenizeForCompare(userText);

        const n = refToks.length;
        const m = usrToks.length;

        if (n === 0) return { correct: 0, total: 0, ops: [] };
        if (n * m > 250000) return this.computeGreedyDiff(refToks, usrToks);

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
        let i = 0, j = 0, correct = 0;

        while (i < n || j < m) {
            if (i < n && j < m && this.wordsEqual(refToks[i].norm, usrToks[j].norm)) {
                correct++;
                if (refToks[i].display) ops.push({ type: 'ok', text: refToks[i].display });
                i++;
                j++;
            } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
                if (refToks[i].display) ops.push({ type: 'missing', text: refToks[i].display });
                i++;
            } else {
                if (usrToks[j].display) ops.push({ type: 'wrong', text: usrToks[j].display });
                j++;
            }
        }

        return { correct, total: n, ops };
    }

    computeGreedyDiff(refToks, usrToks) {
        const ops = [];
        let j = 0, correct = 0;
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

    /* ======================================================================
       CHECK, REVEAL, RESET & RESULT BANNER (BLANKS MODE)
       ====================================================================== */
    checkAnswers() {
        if (!this.currentLesson) return;

        if (this.mode === 'full') {
            this.finishFullDictationSummary();
            return;
        }

        let correct = 0;
        const total = this.blanksData.length;
        this.blanksData.forEach(item => {
            const inp = document.getElementById(item.id);
            const corr = document.getElementById(`${item.id}-corr`);
            if (!inp) return;
            const userVal = inp.value.trim();
            const isOk = !item.revealed && userVal !== '' && this.wordsEqual(userVal, item.answer);
            inp.classList.remove('is-correct', 'is-wrong', 'is-revealed');
            if (isOk) {
                correct++;
                inp.classList.add('is-correct');
                if (corr) {
                    corr.classList.remove('is-revealed-chip');
                    corr.classList.add('hidden');
                }
            } else if (item.revealed) {
                inp.classList.add('is-revealed');
                if (corr) {
                    corr.textContent = item.answer;
                    corr.classList.add('is-revealed-chip');
                    corr.classList.remove('hidden');
                }
            } else {
                inp.classList.add('is-wrong');
                if (corr) {
                    corr.textContent = item.answer;
                    corr.classList.remove('is-revealed-chip');
                    corr.classList.remove('hidden');
                }
            }
        });

        const percent = total ? Math.round((correct / total) * 100) : 0;
        this.showResultCard(correct, total, percent);
        this.recordResult(this.currentLesson.id, percent, 'blanks');

        if (percent >= 80 && typeof confetti === 'function') {
            confetti({ particleCount: 70, spread: 65, origin: { y: 0.7 } });
        }
    }

    revealAnswers() {
        if (!this.currentLesson || this.mode !== 'blanks') return;
        this.blanksData.forEach(item => {
            const inp = document.getElementById(item.id);
            const corr = document.getElementById(`${item.id}-corr`);
            if (!inp) return;
            const userVal = inp.value.trim();
            if (userVal !== '' && this.wordsEqual(userVal, item.answer) && !item.revealed) {
                inp.classList.remove('is-wrong', 'is-revealed');
                inp.classList.add('is-correct');
                if (corr) corr.classList.add('hidden');
            } else {
                // Show answer as a revealed reference WITHOUT marking it green/correct
                item.revealed = true;
                inp.classList.remove('is-correct', 'is-wrong');
                inp.classList.add('is-revealed');
                if (corr) {
                    corr.textContent = item.answer;
                    corr.classList.add('is-revealed-chip');
                    corr.classList.remove('hidden');
                }
            }
        });
        this.updateProgressIndicator();
    }

    resetCurrentStage() {
        const resCard = document.getElementById('dt-result-card');
        if (resCard) resCard.classList.add('hidden');
        this.sentenceStates = {};
        this.currentSentenceIdx = 0;
        this.renderStage();
        if (this.audio) {
            this.audio.pause();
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
            : 'Chép từng câu (Full Dictation)';

        if (detailEl) {
            detailEl.textContent = `Chế độ: ${modeName} · Đúng ${correct} / ${total} ${this.mode === 'blanks' ? 'chỗ trống' : 'từ'}.`;
        }

        let fb = 'Tuyệt vời! Bạn nghe rất chắc từng từ và nối âm. Hãy chuyển sang mức khó hơn hoặc bài tiếp theo nhé!';
        if (percent < 50) {
            fb = 'Hãy hạ tốc độ xuống 0.75x và nghe lặp lại từng câu khó, sau đó làm lại nhé!';
        } else if (percent < 80) {
            fb = 'Khá tốt rồi! Xem lại các từ màu đỏ/vàng, mở Transcript gốc để kiểm tra nối âm và thử lại để đạt trên 90% nhé!';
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
        if (!el || this.mode !== 'blanks') return;

        const total = this.blanksData.length;
        let filled = 0;
        this.blanksData.forEach(item => {
            const inp = document.getElementById(item.id);
            if (inp && inp.value.trim()) filled++;
        });
        el.textContent = `Đã điền: ${filled} / ${total} chỗ trống`;
    }

    /* ======================================================================
       AUDIO PLAYER CONTROLS (BLANKS MODE + SHARED SPEED)
       ====================================================================== */
    setSpeed(spd) {
        this.currentSpeed = spd;
        if (this.audio) this.audio.playbackRate = spd;
        if (this.clipAudio) this.clipAudio.playbackRate = spd;
        // Sync both blanks & full speed pills
        document.querySelectorAll('#dt-speed-pills .dt-speed-pill, #dt-full-speed-pills .dt-diff-pill').forEach(btn => {
            const val = parseFloat(btn.getAttribute('data-speed'));
            btn.classList.toggle('active', Math.abs(val - spd) < 0.01);
        });
    }

    togglePlay() {
        if (this.mode === 'full') {
            this.toggleSentenceClipPlay();
            return;
        }
        if (!this.audio || !this.audio.src) return;
        this.clipActive = false;
        if (this.audio.paused) {
            this.audio.playbackRate = this.currentSpeed;
            this.audio.play().catch(err => console.error('Dictation audio play error:', err));
        } else {
            this.audio.pause();
        }
    }

    stopAudio() {
        this.clipActive = false;
        this.stopClipMonitor();
        if (this.audio) {
            this.audio.pause();
            this.updatePlayPauseIcon(false);
        }
        if (this.clipAudio) {
            this.clipAudio.pause();
        }
        this.updateSentenceClipUI();
    }

    seekRelative(deltaSeconds) {
        if (this.mode === 'full') {
            if (this.usingSlicedWav && this.clipAudio && this.clipAudio.duration) {
                this.clipAudio.currentTime = Math.min(this.clipAudio.duration, Math.max(0, this.clipAudio.currentTime + deltaSeconds));
                this.updateSentenceClipUI();
                return;
            }
            if (!this.audio || !this.audio.duration) return;
            const sent = this.activeSentences[this.currentSentenceIdx];
            if (!sent) return;
            const next = Math.min(sent.end, Math.max(sent.start, this.audio.currentTime + deltaSeconds));
            this.audio.currentTime = next;
            this.updateSentenceClipUI();
            return;
        }
        if (!this.audio || !this.audio.duration) return;
        const next = Math.min(Math.max(0, this.audio.currentTime + deltaSeconds), this.audio.duration);
        this.audio.currentTime = next;
        this.updateTimelineUI();
    }

    handleABButtonClick() {
        if (!this.audio || !this.audio.duration) return;
        const btn = document.getElementById('dt-ab-btn');
        const label = document.getElementById('dt-ab-label');
        const status = document.getElementById('dt-ab-status');

        if (this.loopA === null) {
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

        const searchInput = document.getElementById('dictation-search-input');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                this.searchQuery = e.target.value;
                this.renderCatalog();
            });
        }

        const backBtn = document.getElementById('dt-back-btn');
        if (backBtn) {
            backBtn.addEventListener('click', () => {
                this.stopAudio();
                window.location.hash = this.returnHash || 'dictation';
            });
        }

        // Mode switcher
        document.querySelectorAll('.dt-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const newMode = btn.getAttribute('data-mode');
                if (newMode === this.mode) return;
                this.stopAudio();
                this.mode = newMode;
                document.querySelectorAll('.dt-mode-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                const resCard = document.getElementById('dt-result-card');
                if (resCard) resCard.classList.add('hidden');
                this.renderStage();
            });
        });

        // Blanks difficulty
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

        const randBtn = document.getElementById('dt-randomize-btn');
        if (randBtn) {
            randBtn.addEventListener('click', () => {
                this.blankSeed += 137;
                const resCard = document.getElementById('dt-result-card');
                if (resCard) resCard.classList.add('hidden');
                this.renderStage();
            });
        }

        const hintBtn = document.getElementById('dt-hint-letter-btn');
        if (hintBtn) {
            hintBtn.addEventListener('click', () => this.giveGlobalBlankHint());
        }

        // Full Dictation speed pills & loop/autoplay toggles
        const fullSpeedPills = document.getElementById('dt-full-speed-pills');
        if (fullSpeedPills) {
            fullSpeedPills.querySelectorAll('.dt-diff-pill').forEach(pill => {
                pill.addEventListener('click', () => {
                    const spd = parseFloat(pill.getAttribute('data-speed')) || 1.0;
                    this.setSpeed(spd);
                });
            });
        }

        const loopToggle = document.getElementById('dt-full-loop-toggle');
        if (loopToggle) {
            loopToggle.addEventListener('change', () => {
                this.fullLoopSentence = loopToggle.checked;
                if (this.clipAudio) this.clipAudio.loop = this.fullLoopSentence;
            });
        }

        const autoPlayToggle = document.getElementById('dt-full-autoplay-toggle');
        if (autoPlayToggle) {
            autoPlayToggle.addEventListener('change', () => {
                this.fullAutoPlayNext = autoPlayToggle.checked;
            });
        }

        const toggleVi = document.getElementById('dt-toggle-vi');
        if (toggleVi) {
            toggleVi.addEventListener('change', () => this.updateViHelperBox());
        }

        const checkBtn = document.getElementById('dt-check-btn');
        if (checkBtn) checkBtn.addEventListener('click', () => this.checkAnswers());

        const revealBtn = document.getElementById('dt-reveal-btn');
        if (revealBtn) revealBtn.addEventListener('click', () => this.revealAnswers());

        const resetBtn = document.getElementById('dt-reset-btn');
        if (resetBtn) resetBtn.addEventListener('click', () => this.resetCurrentStage());

        const retryBtn = document.getElementById('dt-retry-btn');
        if (retryBtn) retryBtn.addEventListener('click', () => this.resetCurrentStage());

        const copyBtn = document.getElementById('dt-copy-report-btn');
        if (copyBtn) copyBtn.addEventListener('click', () => this.copyDictationReport());

        const nextBtn = document.getElementById('dt-next-lesson-btn');
        if (nextBtn) nextBtn.addEventListener('click', () => this.openNextLesson());

        const refToggle = document.getElementById('dt-reference-toggle');
        const refBody = document.getElementById('dt-reference-body');
        if (refToggle && refBody) {
            refToggle.addEventListener('click', () => {
                const isHidden = refBody.classList.contains('hidden');
                refBody.classList.toggle('hidden', !isHidden);
                refToggle.classList.toggle('open', isHidden);
            });
        }

        // Blanks-mode audio player controls
        const playBtn = document.getElementById('dt-play-btn');
        if (playBtn) playBtn.addEventListener('click', () => this.togglePlay());

        const rewindBtn = document.getElementById('dt-rewind-btn');
        if (rewindBtn) rewindBtn.addEventListener('click', () => this.seekRelative(-3));

        const forwardBtn = document.getElementById('dt-forward-btn');
        if (forwardBtn) forwardBtn.addEventListener('click', () => this.seekRelative(3));

        const abBtn = document.getElementById('dt-ab-btn');
        if (abBtn) abBtn.addEventListener('click', () => this.handleABButtonClick());

        const speedPills = document.getElementById('dt-speed-pills');
        if (speedPills) {
            speedPills.querySelectorAll('.dt-speed-pill').forEach(pill => {
                pill.addEventListener('click', () => {
                    const spd = parseFloat(pill.getAttribute('data-speed')) || 1.0;
                    this.setSpeed(spd);
                });
            });
        }

        // Core Audio Element Events (handles BOTH full-track and cut-sentence clips!)
        if (this.audio) {
            this.audio.addEventListener('play', () => {
                this.updatePlayPauseIcon(true);
                this.updateSentenceClipUI();
            });
            this.audio.addEventListener('pause', () => {
                this.updatePlayPauseIcon(false);
                this.updateSentenceClipUI();
            });
            this.audio.addEventListener('ended', () => {
                if (this.mode === 'full' && this.clipActive && this.fullLoopSentence) {
                    this.audio.currentTime = this.clipStart;
                    this.audio.play().catch(() => {});
                } else if (this.mode === 'blanks' && this.loopA !== null && this.loopB !== null) {
                    this.audio.currentTime = this.loopA;
                    this.audio.play().catch(() => {});
                } else {
                    this.clipActive = false;
                    this.updatePlayPauseIcon(false);
                    this.updateSentenceClipUI();
                }
            });
            this.audio.addEventListener('loadedmetadata', () => {
                this.updateTimelineUI();
                this.updateABRegionUI();
                this.updateSentenceClipUI();
            });
            this.audio.addEventListener('timeupdate', () => {
                // Cut-sentence / sub-item clip boundary enforcement
                if (this.clipActive && this.clipEnd > this.clipStart && this.audio.currentTime >= this.clipEnd) {
                    if (this.mode === 'full' && this.fullLoopSentence) {
                        this.audio.currentTime = this.clipStart;
                    } else {
                        this.audio.pause();
                        this.audio.currentTime = this.clipStart;
                        this.clipActive = false;
                        this.updatePlayPauseIcon(false);
                    }
                }
                // Blanks mode A-B loop
                if (this.mode === 'blanks' && this.loopA !== null && this.loopB !== null && this.audio.currentTime >= this.loopB) {
                    this.audio.currentTime = this.loopA;
                }
                if (!this.isDraggingSlider) {
                    this.updateTimelineUI();
                }
                if (this.mode === 'full') {
                    this.updateSentenceClipUI();
                }
            });
        }

        const slider = document.getElementById('dt-progress-slider');
        if (slider) {
            const seekFromEvent = (clientX) => {
                if (!this.audio || !this.audio.duration) return;
                const rect = slider.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
                this.clipActive = false;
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
