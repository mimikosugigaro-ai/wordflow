"use client";

import { useEffect, useMemo, useState } from "react";

type WordItem = {
  id: number;
  folderId: string;
  word: string;
  phonetic: string;
  translation: string;
  definition: string;
  example: string;
  learned: boolean;
  mistakes: number;
};

type FolderItem = {
  id: string;
  name: string;
};

type Stage =
  | "review"
  | "choice"
  | "definition"
  | "typing"
  | "sentence"
  | "done";

type DictionaryApiDefinition = {
  definition?: string;
  example?: string;
};

type DictionaryApiMeaning = {
  definitions?: DictionaryApiDefinition[];
};

type DictionaryApiPhonetic = {
  text?: string;
};

type DictionaryApiEntry = {
  phonetic?: string;
  phonetics?: DictionaryApiPhonetic[];
  meanings?: DictionaryApiMeaning[];
};

type BulkDraftItem = {
  id: string;
  word: string;
  phonetic: string;
  translation: string;
  definition: string;
  example: string;
};

const STORAGE_KEY = "wordflow_local_state_v2";
const CHUNK_SIZE = 5;

const STAGES: { key: Stage; label: string }[] = [
  { key: "review", label: "1. Обзор" },
  { key: "choice", label: "2. Выбор перевода" },
  { key: "definition", label: "3. По определению" },
  { key: "typing", label: "4. Написание" },
  { key: "sentence", label: "5. В предложение" },
];

const INITIAL_FOLDERS: FolderItem[] = [
  { id: "folder-1", name: "Набор 1" },
  { id: "folder-2", name: "Набор 2" },
];

const INITIAL_WORDS: WordItem[] = [
  {
    id: 1,
    folderId: "folder-1",
    word: "Explore",
    phonetic: "/ɪkˈsplɔːr/",
    translation: "исследовать, изучать",
    definition: "To travel through or learn about something new in detail.",
    example: "We love to explore new cities during the summer holidays.",
    learned: false,
    mistakes: 0,
  },
  {
    id: 2,
    folderId: "folder-1",
    word: "Resilient",
    phonetic: "/rɪˈzɪl.i.ənt/",
    translation: "устойчивый, выносливый",
    definition: "Able to recover quickly from difficult conditions.",
    example: "She stayed resilient even after several failed attempts.",
    learned: false,
    mistakes: 0,
  },
  {
    id: 3,
    folderId: "folder-1",
    word: "Ambiguous",
    phonetic: "/æmˈbɪɡ.ju.əs/",
    translation: "двусмысленный, неясный",
    definition:
      "Open to more than one interpretation; not having one obvious meaning.",
    example: "His answer was so ambiguous that nobody knew what he meant.",
    learned: false,
    mistakes: 0,
  },
  {
    id: 4,
    folderId: "folder-1",
    word: "Concise",
    phonetic: "/kənˈsaɪs/",
    translation: "краткий, ёмкий",
    definition: "Giving a lot of information clearly in a few words.",
    example: "Please write a concise summary of the chapter.",
    learned: false,
    mistakes: 0,
  },
  {
    id: 5,
    folderId: "folder-2",
    word: "Crucial",
    phonetic: "/ˈkruː.ʃəl/",
    translation: "решающий, критически важный",
    definition: "Extremely important for the success of something.",
    example: "Good preparation is crucial before the final exam.",
    learned: false,
    mistakes: 0,
  },
];

function speakWord(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  utterance.rate = 0.95;
  window.speechSynthesis.speak(utterance);
}

function makeBlankExample(example: string, word: string) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escaped}\\b`, "i");
  if (regex.test(example)) {
    return example.replace(regex, "_____");
  }
  return `${example} (word: _____)`;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

async function fetchRussianTranslation(rawWord: string): Promise<string> {
  const clean = rawWord.trim();
  if (!clean) return "";

  // 1. Пробуем открытый переводчик gtx
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&q=${encodeURIComponent(
        clean
      )}`
    );
    if (res.ok) {
      const data = (await res.json()) as unknown;
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const translated = (data[0] as unknown[])
          .map((seg) => (Array.isArray(seg) ? String(seg[0] || "") : ""))
          .join("")
          .trim()
          .toLowerCase();
        if (translated && translated !== clean.toLowerCase()) {
          return translated;
        }
      }
    }
  } catch {
    // Переходим к запасному сервису
  }

  // 2. Запасной вариант — MyMemory
  try {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
        clean
      )}&langpair=en|ru`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        responseData?: { translatedText?: string };
      };
      const translated = data?.responseData?.translatedText?.trim().toLowerCase() || "";
      if (
        translated &&
        translated !== clean.toLowerCase() &&
        !translated.includes("mymemory warning")
      ) {
        return translated;
      }
    }
  } catch {
    // Игнорируем сетевую ошибку
  }

  return "";
}

async function fetchWordDetails(rawWord: string) {
  const clean = rawWord.trim();
  const lower = clean.toLowerCase();

  let phonetic = "";
  let definition = "";
  let example = "";

  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(
        lower
      )}`
    );
    if (res.ok) {
      const data: DictionaryApiEntry[] = await res.json();
      const firstEntry = data[0];
      if (firstEntry) {
        phonetic =
          firstEntry.phonetic ||
          firstEntry.phonetics?.find((p) => p.text)?.text ||
          "";

        for (const meaning of firstEntry.meanings ?? []) {
          for (const def of meaning.definitions ?? []) {
            if (!definition && def.definition) definition = def.definition;
            if (!example && def.example) example = def.example;
            if (definition && example) break;
          }
          if (definition && example) break;
        }
      }
    }
  } catch {
    // Игнорируем ошибку словаря
  }

  const translation = await fetchRussianTranslation(clean);

  return {
    word: clean,
    phonetic: phonetic || "/wɜːrd/",
    translation,
    definition: definition || `English word: ${clean}.`,
    example: example || `People often use "${clean}" in everyday English.`,
  };
}

export default function Home() {
  const [active, setActive] = useState("Dashboard");
  const [showModal, setShowModal] = useState(false);
  const [modalTab, setModalTab] = useState<"single" | "bulk">("single");
  const [hydrated, setHydrated] = useState(false);

  const [folders, setFolders] = useState<FolderItem[]>(INITIAL_FOLDERS);
  const [selectedFolderId, setSelectedFolderId] = useState<string>("all");
  const [newFolderName, setNewFolderName] = useState("");
  const [mergeFolderIds, setMergeFolderIds] = useState<string[]>([]);
  const [mergedFolderTitle, setMergedFolderTitle] = useState("");

  const [words, setWords] = useState<WordItem[]>(INITIAL_WORDS);

  // Поля формы добавления одного слова
  const [targetFolderId, setTargetFolderId] = useState<string>("folder-1");
  const [word, setWord] = useState("");
  const [phonetic, setPhonetic] = useState("");
  const [translation, setTranslation] = useState("");
  const [definition, setDefinition] = useState("");
  const [example, setExample] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupNotice, setLookupNotice] = useState<string | null>(null);

  // Поля массового добавления
  const [bulkWordsText, setBulkWordsText] = useState("");
  const [bulkDrafts, setBulkDrafts] = useState<BulkDraftItem[]>([]);
  const [bulkGenerating, setBulkGenerating] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  // Сессия обучения: порции по 5 слов из выбранной папки
  const [practiceFolderId, setPracticeFolderId] = useState<string>("all");
  const [chunkIndex, setChunkIndex] = useState(0);
  const [stage, setStage] = useState<Stage>("review");
  const [reviewIndex, setReviewIndex] = useState(0);
  const [queueIds, setQueueIds] = useState<number[]>([]);
  const [typedAnswer, setTypedAnswer] = useState("");
  const [feedback, setFeedback] = useState<{
    correct: boolean;
    message: string;
  } | null>(null);
  const [sessionStats, setSessionStats] = useState({
    correct: 0,
    wrong: 0,
  });

  const menu = [
    { name: "Dashboard", icon: "⌂" },
    { name: "My vocabulary", icon: "▤" },
    { name: "Practice", icon: "✎" },
    { name: "Statistics", icon: "▥" },
  ];

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          folders?: FolderItem[];
          words?: WordItem[];
        };
        if (Array.isArray(parsed.folders) && parsed.folders.length > 0) {
          setFolders(parsed.folders);
          setTargetFolderId(parsed.folders[0].id);
        }
        if (Array.isArray(parsed.words)) {
          setWords(parsed.words);
        }
      }
    } catch {
      // Игнорируем ошибки чтения
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ folders, words })
      );
    } catch {
      // Игнорируем ошибки записи
    }
  }, [folders, words, hydrated]);

  const folderMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const f of folders) map[f.id] = f.name;
    return map;
  }, [folders]);

  const visibleWords = useMemo(() => {
    if (selectedFolderId === "all") return words;
    return words.filter((w) => w.folderId === selectedFolderId);
  }, [words, selectedFolderId]);

  const learnedWordsList = useMemo(
    () => visibleWords.filter((w) => w.learned),
    [visibleWords]
  );

  const activeLearningWordsList = useMemo(
    () => visibleWords.filter((w) => !w.learned),
    [visibleWords]
  );

  // Для практики берём невыученные слова выбранной папки и делим по 5
  const practiceSourceWords = useMemo(() => {
    const base =
      practiceFolderId === "all"
        ? words
        : words.filter((w) => w.folderId === practiceFolderId);
    return base.filter((w) => !w.learned);
  }, [words, practiceFolderId]);

  const chunks = useMemo(
    () => chunkArray(practiceSourceWords, CHUNK_SIZE),
    [practiceSourceWords]
  );

  const currentChunk = useMemo(() => {
    if (chunks.length === 0) return [];
    return chunks[Math.min(chunkIndex, chunks.length - 1)] ?? [];
  }, [chunks, chunkIndex]);

  const reviewWord =
    currentChunk[reviewIndex % Math.max(currentChunk.length, 1)] ?? null;

  const activeQueueWord = useMemo(() => {
    if (queueIds.length === 0) return null;
    const id = queueIds[0];
    const found = words.find((w) => w.id === id) ?? null;
    // Если слово уже отмечено выученным — не крутим его повторно
    if (!found || found.learned) return null;
    return found;
  }, [queueIds, words]);

  const learnedCount = words.filter((w) => w.learned).length;
  const totalMistakes = words.reduce((acc, w) => acc + w.mistakes, 0);
  const progressPercent =
    words.length === 0 ? 0 : Math.round((learnedCount / words.length) * 100);

  const options = useMemo(() => {
    if (!activeQueueWord) return [];
    const pool = words.length >= 4 ? words : currentChunk;
    const others = pool.filter((w) => w.id !== activeQueueWord.id);
    const picked = [...others].sort(() => Math.random() - 0.5).slice(0, 3);
    return [...picked, activeQueueWord].sort(() => Math.random() - 0.5);
  }, [activeQueueWord, words, currentChunk]);

  // Автоозвучка слова при появлении карточки в обзоре
  useEffect(() => {
    if (active === "Practice" && stage === "review" && reviewWord) {
      speakWord(reviewWord.word);
    }
  }, [active, stage, reviewWord]);

  // Если текущее слово в очереди уже стало выученным — убираем его из очереди
  useEffect(() => {
    if (queueIds.length === 0 || feedback) return;
    const first = words.find((w) => w.id === queueIds[0]);
    if (!first || first.learned) {
      const filtered = queueIds.slice(1).filter((id) => {
        const item = words.find((w) => w.id === id);
        return item && !item.learned;
      });
      if (filtered.length > 0) {
        setQueueIds(filtered);
      } else if (stage !== "review" && stage !== "done") {
        goToNextStageOrChunk();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words, queueIds, feedback, stage]);

  function startChunk(nextChunkIdx = 0, folderId = practiceFolderId) {
    const base =
      folderId === "all"
        ? words
        : words.filter((w) => w.folderId === folderId);
    const unlearned = base.filter((w) => !w.learned);
    const allChunks = chunkArray(unlearned, CHUNK_SIZE);

    setPracticeFolderId(folderId);
    setChunkIndex(nextChunkIdx);
    setReviewIndex(0);
    setStage("review");
    setQueueIds((allChunks[nextChunkIdx] ?? []).map((w) => w.id));
    setTypedAnswer("");
    setFeedback(null);
  }

  function startStageQueue(nextStage: Stage, chunk = currentChunk) {
    const unlearnedInChunk = chunk.filter((w) => !w.learned);
    setStage(nextStage);
    setQueueIds(unlearnedInChunk.map((w) => w.id));
    setTypedAnswer("");
    setFeedback(null);
  }

  function goToNextStageOrChunk() {
    setFeedback(null);
    setTypedAnswer("");

    if (stage === "choice") {
      startStageQueue("definition", currentChunk);
      return;
    }
    if (stage === "definition") {
      startStageQueue("typing", currentChunk);
      return;
    }
    if (stage === "typing") {
      startStageQueue("sentence", currentChunk);
      return;
    }
    if (stage === "sentence") {
      // Переходим к следующей пятёрке (или остатку, например 1 слово из 21)
      const nextIdx = chunkIndex + 1;
      if (nextIdx < chunks.length) {
        setChunkIndex(nextIdx);
        setReviewIndex(0);
        setStage("review");
        setQueueIds((chunks[nextIdx] ?? []).map((w) => w.id));
      } else {
        setStage("done");
        setQueueIds([]);
      }
    }
  }

  async function handleSingleLookup() {
    const clean = word.trim();
    if (!clean) {
      setLookupNotice("Сначала введи слово на английском.");
      return;
    }

    setLookupLoading(true);
    setLookupNotice(null);

    const details = await fetchWordDetails(clean);
    setPhonetic(details.phonetic);
    if (details.translation) {
      setTranslation(details.translation);
    }
    setDefinition(details.definition);
    setExample(details.example);

    setLookupLoading(false);
    setLookupNotice(
      details.translation
        ? "Подтянуты перевод, транскрипция, определение и пример."
        : "Сервис перевода не вернул перевод — впиши его вручную."
    );
  }

  async function handleGenerateBulkDrafts() {
    const rawLines = bulkWordsText
      .split(/\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (rawLines.length === 0) {
      setBulkNotice(
        "Впиши хотя бы одно английское слово (каждое с новой строки)."
      );
      return;
    }

    setBulkGenerating(true);
    setBulkNotice(null);
    setBulkDrafts([]);

    const results: BulkDraftItem[] = [];
    for (let i = 0; i < rawLines.length; i++) {
      const details = await fetchWordDetails(rawLines[i]);
      results.push({
        id: `${Date.now()}-${i}`,
        word: details.word,
        phonetic: details.phonetic,
        translation: details.translation || "",
        definition: details.definition,
        example: details.example,
      });
    }

    setBulkDrafts(results);
    setBulkGenerating(false);
  }

  function updateDraftField(
    id: string,
    field: "translation" | "example",
    value: string
  ) {
    setBulkDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, [field]: value } : d))
    );
  }

  function saveBulkDrafts() {
    if (bulkDrafts.length === 0) return;
    const chosenFolder = targetFolderId || folders[0]?.id || "folder-1";
    const baseTime = Date.now();

    const newItems: WordItem[] = bulkDrafts.map((d, idx) => ({
      id: baseTime + idx,
      folderId: chosenFolder,
      word: d.word,
      phonetic: d.phonetic || "/wɜːrd/",
      translation: d.translation.trim() || "перевод не указан",
      definition:
        d.definition.trim() ||
        `A word that means "${d.translation.trim() || d.word}".`,
      example:
        d.example.trim() || `People often use "${d.word}" in everyday English.`,
      learned: false,
      mistakes: 0,
    }));

    setWords((prev) => [...newItems, ...prev]);
    setBulkWordsText("");
    setBulkDrafts([]);
    setBulkNotice(null);
    setShowModal(false);
  }

  function createFolder() {
    const clean = newFolderName.trim();
    if (!clean) return;
    const id = `folder-${Date.now()}`;
    setFolders((prev) => [...prev, { id, name: clean }]);
    setTargetFolderId(id);
    setSelectedFolderId(id);
    setNewFolderName("");
  }

  function toggleMergeFolder(id: string) {
    setMergeFolderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function mergeSelectedFolders() {
    if (mergeFolderIds.length < 2) return;
    const sourceNames = folders
      .filter((f) => mergeFolderIds.includes(f.id))
      .map((f) => f.name);

    const newId = `folder-${Date.now()}`;
    const title =
      mergedFolderTitle.trim() || `Объединённая (${sourceNames.join(" + ")})`;

    setFolders((prev) => [...prev, { id: newId, name: title }]);
    setWords((prev) =>
      prev.map((w) =>
        mergeFolderIds.includes(w.folderId) ? { ...w, folderId: newId } : w
      )
    );
    setSelectedFolderId(newId);
    setTargetFolderId(newId);
    setMergeFolderIds([]);
    setMergedFolderTitle("");
  }

  function addSingleWord() {
    if (!word.trim()) return;

    const cleanWord = word.trim();
    const chosenFolder = targetFolderId || folders[0]?.id || "folder-1";

    const newItem: WordItem = {
      id: Date.now(),
      folderId: chosenFolder,
      word: cleanWord,
      phonetic: phonetic.trim() || "/wɜːrd/",
      translation: translation.trim() || "перевод не указан",
      definition:
        definition.trim() ||
        `A word that means "${translation.trim() || cleanWord}".`,
      example:
        example.trim() || `People often use "${cleanWord}" in everyday English.`,
      learned: false,
      mistakes: 0,
    };

    setWords((prev) => [newItem, ...prev]);
    setWord("");
    setPhonetic("");
    setTranslation("");
    setDefinition("");
    setExample("");
    setLookupNotice(null);
    setShowModal(false);
  }

  function deleteWord(id: number) {
    setWords((prev) => prev.filter((w) => w.id !== id));
    setQueueIds((prev) => prev.filter((qId) => qId !== id));
    setFeedback(null);
  }

  function handleAnswer(isCorrect: boolean) {
    if (!activeQueueWord || feedback) return;

    if (isCorrect && stage === "choice") {
      speakWord(activeQueueWord.word);
    }

    setWords((prev) =>
      prev.map((w) =>
        w.id === activeQueueWord.id
          ? {
              ...w,
              learned: isCorrect ? true : w.learned,
              mistakes: isCorrect ? w.mistakes : w.mistakes + 1,
            }
          : w
      )
    );

    setSessionStats((prev) => ({
      correct: prev.correct + (isCorrect ? 1 : 0),
      wrong: prev.wrong + (isCorrect ? 0 : 1),
    }));

    if (isCorrect) {
      setFeedback({
        correct: true,
        message: `Верно! Слово "${activeQueueWord.word}" переходит в выученные и больше не будет повторяться в очереди.`,
      });
    } else {
      setFeedback({
        correct: false,
        message: `Неверно — слово "${activeQueueWord.word}" уйдёт в конец текущей очереди, пока не ответишь правильно.`,
      });
    }
  }

  function handleTypingSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeQueueWord || !typedAnswer.trim() || feedback) return;
    const isCorrect =
      typedAnswer.trim().toLowerCase() === activeQueueWord.word.toLowerCase();
    handleAnswer(isCorrect);
  }

  function proceedAfterFeedback() {
    if (!activeQueueWord || !feedback) return;

    const wasCorrect = feedback.correct;
    const currentId = activeQueueWord.id;
    const rest = queueIds.slice(1).filter((id) => {
      const item = words.find((w) => w.id === id);
      return item && !item.learned;
    });

    // Если ответили верно — слово выучено и уходит из очереди навсегда для этой сессии.
    // Если ошиблись — возвращаем в конец текущей очереди.
    const nextQueue = wasCorrect ? rest : [...rest, currentId];

    setFeedback(null);
    setTypedAnswer("");

    if (nextQueue.length > 0) {
      setQueueIds(nextQueue);
      return;
    }

    goToNextStageOrChunk();
  }

  return (
    <main className="min-h-screen bg-[#f7f7fb] text-gray-800 md:flex">
      <aside className="w-full border-b border-gray-200 bg-white p-5 md:min-h-screen md:w-64 md:border-b-0 md:border-r">
        <h1 className="mb-7 text-2xl font-bold text-violet-700">WordFlow.</h1>

        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-gray-400">
          Menu
        </p>

        <nav className="flex gap-2 overflow-x-auto md:flex-col">
          {menu.map((item) => (
            <button
              key={item.name}
              onClick={() => {
                setActive(item.name);
                setFeedback(null);
              }}
              className={`whitespace-nowrap rounded-xl px-4 py-3 text-left text-sm font-medium transition ${
                active === item.name
                  ? "bg-violet-100 text-violet-700"
                  : "text-gray-500 hover:bg-gray-100"
              }`}
            >
              <span className="mr-3">{item.icon}</span>
              {item.name}
            </button>
          ))}
        </nav>

        <div className="mt-10 hidden rounded-2xl bg-violet-50 p-4 md:block">
          <p className="font-semibold text-violet-800">Keep learning!</p>
          <p className="mt-2 text-sm text-gray-500">
            Практика порциями по 5 слов, выученные слова не повторяются.
          </p>
        </div>
      </aside>

      <section className="w-full p-5 md:p-10">
        <header className="mb-9 flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-400">Your learning space</p>
            <h2 className="text-2xl font-bold md:text-3xl">
              {active === "Dashboard" ? "Welcome back!" : active}
            </h2>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-violet-100 font-bold text-violet-700">
            W
          </div>
        </header>

        {/* DASHBOARD */}
        {active === "Dashboard" && (
          <>
            <div className="mb-7 rounded-3xl bg-gradient-to-r from-violet-600 to-indigo-500 p-7 text-white shadow-lg">
              <p className="mb-2 text-sm text-violet-100">WORD OF THE DAY</p>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-3xl font-bold">
                  {words[0]?.word || "Explore"}.
                </h3>
                {words[0] && (
                  <>
                    <span className="text-sm text-violet-100">
                      {words[0].phonetic}
                    </span>
                    <button
                      onClick={() => speakWord(words[0].word)}
                      className="rounded-xl bg-white/20 px-3 py-1 text-xs font-semibold text-white hover:bg-white/30"
                    >
                      🔊 Произнести
                    </button>
                  </>
                )}
              </div>
              <p className="mt-2 text-sm text-violet-100">
                {words[0]?.translation ||
                  "Discover new words. Expand your vocabulary."}
              </p>
              {words[0]?.example && (
                <p className="mt-2 text-xs italic text-violet-100/90">
                  “{words[0].example}”
                </p>
              )}
            </div>

            <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Stat
                title="My words"
                value={String(words.length)}
                description={`In ${folders.length} folders`}
              />
              <Stat
                title="Learned"
                value={String(learnedCount)}
                description="Words remembered"
              />
              <Stat
                title="Progress"
                value={`${progressPercent}%`}
                description="Learning progress"
              />
            </div>

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold">My vocabulary</h3>
                <p className="mt-1 text-sm text-gray-400">
                  Your personal word collection
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => {
                    startChunk(0, "all");
                    setActive("Practice");
                  }}
                  className="rounded-xl bg-violet-100 px-4 py-3 text-sm font-semibold text-violet-700 hover:bg-violet-200"
                >
                  Start practice
                </button>
                <button
                  onClick={() => {
                    setLookupNotice(null);
                    setBulkNotice(null);
                    setShowModal(true);
                  }}
                  className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white hover:bg-violet-700"
                >
                  + Add words
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              {words.length === 0 ? (
                <div className="py-10 text-center">
                  <div className="mb-3 text-4xl">📚</div>
                  <h4 className="font-semibold">Your vocabulary is empty</h4>
                  <p className="mt-2 text-sm text-gray-400">
                    Add your first English word to get started.
                  </p>
                  <button
                    onClick={() => {
                      setLookupNotice(null);
                      setBulkNotice(null);
                      setShowModal(true);
                    }}
                    className="mt-5 font-semibold text-violet-600"
                  >
                    Add your first word →
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {words.slice(0, 5).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-4"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-gray-900">
                            {item.word}
                          </p>
                          <span className="text-xs text-gray-400">
                            {item.phonetic}
                          </span>
                          <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">
                            {folderMap[item.folderId] || "Папка"}
                          </span>
                        </div>
                        <p className="text-xs text-gray-500">
                          {item.translation}
                        </p>
                        <p className="mt-0.5 text-xs italic text-gray-400">
                          “{item.example}”
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-medium ${
                          item.learned
                            ? "bg-green-50 text-green-700"
                            : "bg-violet-50 text-violet-700"
                        }`}
                      >
                        {item.learned ? "Learned" : "Learning"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* MY VOCABULARY + ПАПКИ + УДАЛЕНИЕ + ВЫУЧЕННЫЕ */}
        {active === "My vocabulary" && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-gray-900">
                    Папки со словами
                  </h3>
                  <p className="text-xs text-gray-400">
                    Создавай папки под любое количество слов и объединяй их
                  </p>
                </div>
                <button
                  onClick={() => {
                    setLookupNotice(null);
                    setBulkNotice(null);
                    setShowModal(true);
                  }}
                  className="rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700"
                >
                  + Add words
                </button>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  onClick={() => setSelectedFolderId("all")}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                    selectedFolderId === "all"
                      ? "bg-violet-600 text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  }`}
                >
                  Все слова ({words.length})
                </button>
                {folders.map((f) => {
                  const count = words.filter((w) => w.folderId === f.id).length;
                  return (
                    <button
                      key={f.id}
                      onClick={() => setSelectedFolderId(f.id)}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                        selectedFolderId === f.id
                          ? "bg-violet-600 text-white"
                          : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                      }`}
                    >
                      {f.name} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-4">
                <input
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Название новой папки (например, Набор 20 слов)"
                  className="min-w-[220px] flex-1 rounded-xl border border-gray-200 px-3.5 py-2 text-sm outline-none focus:border-violet-500"
                />
                <button
                  onClick={createFolder}
                  className="rounded-xl bg-violet-100 px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-200"
                >
                  + Создать папку
                </button>
              </div>

              {folders.length >= 2 && (
                <div className="mt-4 border-t border-gray-100 pt-4">
                  <p className="text-xs font-semibold text-gray-600">
                    Объединить несколько папок в одну:
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {folders.map((f) => {
                      const checked = mergeFolderIds.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => toggleMergeFolder(f.id)}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                            checked
                              ? "border-violet-600 bg-violet-50 text-violet-700"
                              : "border-gray-200 bg-white text-gray-600"
                          }`}
                        >
                          {checked ? "✓ " : ""}
                          {f.name}
                        </button>
                      );
                    })}
                  </div>

                  {mergeFolderIds.length >= 2 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <input
                        value={mergedFolderTitle}
                        onChange={(e) => setMergedFolderTitle(e.target.value)}
                        placeholder="Название объединённой папки (необязательно)"
                        className="min-w-[220px] flex-1 rounded-xl border border-gray-200 px-3.5 py-2 text-sm outline-none focus:border-violet-500"
                      />
                      <button
                        type="button"
                        onClick={mergeSelectedFolders}
                        className="rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700"
                      >
                        Объединить ({mergeFolderIds.length})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Слова в изучении */}
            <div>
              <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-gray-500">
                В изучении ({activeLearningWordsList.length})
              </h3>
              <div className="grid gap-4">
                {activeLearningWordsList.length === 0 ? (
                  <div className="rounded-2xl border border-gray-100 bg-white p-6 text-center text-sm text-gray-400 shadow-sm">
                    В этом разделе нет слов в изучении.
                  </div>
                ) : (
                  activeLearningWordsList.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h4 className="text-lg font-bold text-gray-900">
                              {item.word}
                            </h4>
                            <span className="text-xs text-gray-400">
                              {item.phonetic}
                            </span>
                            <span className="rounded-md bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-700">
                              {folderMap[item.folderId] || "Папка"}
                            </span>
                            <button
                              onClick={() => speakWord(item.word)}
                              className="rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200"
                            >
                              🔊 Озвучить
                            </button>
                          </div>
                          <p className="mt-1 text-sm font-medium text-violet-700">
                            {item.translation}
                          </p>
                        </div>
                        <button
                          onClick={() => deleteWord(item.id)}
                          className="rounded-lg border border-red-100 bg-red-50/70 px-3 py-1 text-xs font-semibold text-red-600 hover:bg-red-100"
                        >
                          Удалить
                        </button>
                      </div>

                      <p className="mt-3 text-sm text-gray-600">
                        <b>Definition:</b> {item.definition}
                      </p>
                      <p className="mt-1.5 text-sm italic text-gray-600">
                        <b>Example:</b> “{item.example}”
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Уже выученные слова */}
            <div>
              <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-green-700">
                Уже выученные ({learnedWordsList.length})
              </h3>
              <div className="grid gap-3">
                {learnedWordsList.length === 0 ? (
                  <div className="rounded-2xl border border-gray-100 bg-white p-6 text-center text-sm text-gray-400 shadow-sm">
                    Пока нет выученных слов — пройди практику, чтобы слова
                    переходили сюда.
                  </div>
                ) : (
                  learnedWordsList.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-green-100 bg-white p-4 shadow-sm"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-gray-900">
                            {item.word}
                          </span>
                          <span className="text-xs text-gray-400">
                            {item.phonetic}
                          </span>
                          <span className="rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-700">
                            Выучено
                          </span>
                        </div>
                        <p className="text-xs text-gray-600">
                          {item.translation} — <i>“{item.example}”</i>
                        </p>
                      </div>
                      <button
                        onClick={() => deleteWord(item.id)}
                        className="rounded-lg border border-red-100 bg-red-50/70 px-3 py-1 text-xs font-semibold text-red-600 hover:bg-red-100"
                      >
                        Удалить
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* PRACTICE ПО ПЯТЬ СЛОВ ИЗ ПАПКИ */}
        {active === "Practice" && (
          <div className="max-w-2xl">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-gray-500">
                Папка:
              </span>
              <button
                onClick={() => startChunk(0, "all")}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                  practiceFolderId === "all"
                    ? "bg-violet-100 text-violet-700"
                    : "bg-white text-gray-500 border border-gray-100"
                }`}
              >
                Все ({words.filter((w) => !w.learned).length} к изучению)
              </button>
              {folders.map((f) => {
                const unlearnedCnt = words.filter(
                  (w) => w.folderId === f.id && !w.learned
                ).length;
                return (
                  <button
                    key={f.id}
                    onClick={() => startChunk(0, f.id)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                      practiceFolderId === f.id
                        ? "bg-violet-100 text-violet-700"
                        : "bg-white text-gray-500 border border-gray-100"
                    }`}
                  >
                    {f.name} ({unlearnedCnt})
                  </button>
                );
              })}
            </div>

            {practiceSourceWords.length === 0 ? (
              <div className="rounded-2xl border border-gray-100 bg-white p-8 text-center shadow-sm">
                <div className="mb-2 text-3xl">✅</div>
                <p className="font-semibold text-gray-800">
                  В этой папке нет невыученных слов!
                </p>
                <p className="mt-1 text-xs text-gray-400">
                  Добавь новые слова или выбери другую папку.
                </p>
                <button
                  onClick={() => {
                    setLookupNotice(null);
                    setBulkNotice(null);
                    setShowModal(true);
                  }}
                  className="mt-4 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white"
                >
                  + Add words
                </button>
              </div>
            ) : (
              <>
                {/* Выбор порции по 5 слов */}
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-gray-500">
                    Порция по 5:
                  </span>
                  {chunks.map((ch, idx) => (
                    <button
                      key={idx}
                      onClick={() => startChunk(idx, practiceFolderId)}
                      className={`rounded-xl px-3 py-1 text-xs font-semibold ${
                        chunkIndex === idx
                          ? "bg-violet-600 text-white"
                          : "bg-white text-gray-600 border border-gray-100"
                      }`}
                    >
                      Группа {idx + 1} ({ch.length} сл.)
                    </button>
                  ))}
                </div>

                {/* Индикатор этапов */}
                <div className="mb-5 flex flex-wrap items-center gap-2">
                  {STAGES.map((st) => (
                    <span
                      key={st.key}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                        stage === st.key
                          ? "bg-violet-600 text-white"
                          : "bg-white text-gray-400 border border-gray-100"
                      }`}
                    >
                      {st.label}
                    </span>
                  ))}
                  <button
                    onClick={() => startChunk(chunkIndex, practiceFolderId)}
                    className="ml-auto text-xs font-medium text-violet-600 hover:underline"
                  >
                    Начать группу заново
                  </button>
                </div>

                {/* ЭТАП 1: ОБЗОР ПЯТЁРКИ */}
                {stage === "review" && reviewWord && (
                  <div className="rounded-3xl border border-gray-100 bg-white p-7 shadow-sm">
                    <div className="mb-4 flex items-center justify-between text-xs font-medium text-gray-400">
                      <span>
                        Группа {chunkIndex + 1} из {chunks.length} · Слово{" "}
                        {reviewIndex + 1} из {currentChunk.length}
                      </span>
                      <span className="uppercase tracking-wider text-violet-600">
                        Автоозвучка активна
                      </span>
                    </div>

                    <div className="rounded-2xl bg-violet-50/70 p-6 text-center">
                      <h3 className="text-3xl font-bold text-gray-900">
                        {reviewWord.word}
                      </h3>
                      <p className="mt-1 text-sm text-gray-500">
                        {reviewWord.phonetic}
                      </p>
                      <button
                        onClick={() => speakWord(reviewWord.word)}
                        className="mt-3 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-violet-700 shadow-xs hover:bg-violet-100"
                      >
                        🔊 Повторить произношение
                      </button>

                      <p className="mt-5 text-lg font-semibold text-violet-800">
                        {reviewWord.translation}
                      </p>
                      <p className="mt-2 text-sm text-gray-600">
                        {reviewWord.definition}
                      </p>
                      <div className="mt-4 rounded-xl bg-white p-3.5 text-sm italic text-gray-700">
                        “{reviewWord.example}”
                      </div>
                    </div>

                    <div className="mt-6 flex items-center justify-between gap-3">
                      <button
                        disabled={reviewIndex === 0}
                        onClick={() => setReviewIndex((i) => Math.max(0, i - 1))}
                        className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-600 disabled:opacity-40"
                      >
                        ← Назад
                      </button>

                      {reviewIndex + 1 < currentChunk.length ? (
                        <button
                          onClick={() => setReviewIndex((i) => i + 1)}
                          className="rounded-xl bg-violet-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-violet-700"
                        >
                          Следующее слово →
                        </button>
                      ) : (
                        <button
                          onClick={() => startStageQueue("choice", currentChunk)}
                          className="rounded-xl bg-violet-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-violet-700"
                        >
                          Перейти к выбору перевода →
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* ЭТАПЫ 2–5 */}
                {stage !== "review" && stage !== "done" && activeQueueWord && (
                  <div className="rounded-3xl border border-gray-100 bg-white p-7 shadow-sm">
                    <div className="mb-4 flex items-center justify-between text-xs font-medium text-gray-400">
                      <span>
                        Группа {chunkIndex + 1} из {chunks.length} · В очереди:{" "}
                        {queueIds.length}
                      </span>
                      <span className="uppercase tracking-wider text-violet-600">
                        {stage === "choice" && "Выбор перевода"}
                        {stage === "definition" && "По определению"}
                        {stage === "typing" && "Написание слова"}
                        {stage === "sentence" && "Вставка в предложение"}
                      </span>
                    </div>

                    {stage === "choice" && (
                      <div>
                        <div className="mb-6 text-center">
                          <h3 className="text-3xl font-bold text-gray-900">
                            {activeQueueWord.word}
                          </h3>
                          <p className="mt-1 text-xs text-gray-400">
                            {activeQueueWord.phonetic}
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {options.map((opt) => (
                            <button
                              key={opt.id}
                              disabled={!!feedback}
                              onClick={() =>
                                handleAnswer(opt.id === activeQueueWord.id)
                              }
                              className="rounded-xl border border-gray-200 px-4 py-3 text-left text-sm font-medium text-gray-700 transition hover:border-violet-400 hover:bg-violet-50 disabled:opacity-60"
                            >
                              {opt.translation}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {stage === "definition" && (
                      <div>
                        <p className="mb-6 rounded-2xl bg-violet-50 p-5 text-center text-base text-gray-800">
                          {activeQueueWord.definition}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {options.map((opt) => (
                            <button
                              key={opt.id}
                              disabled={!!feedback}
                              onClick={() =>
                                handleAnswer(opt.id === activeQueueWord.id)
                              }
                              className="rounded-xl border border-gray-200 px-4 py-3 text-center text-sm font-semibold text-gray-800 transition hover:border-violet-400 hover:bg-violet-50 disabled:opacity-60"
                            >
                              {opt.word}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {stage === "typing" && (
                      <form onSubmit={handleTypingSubmit}>
                        <div className="mb-5 rounded-2xl bg-violet-50 p-5 text-center">
                          <p className="text-sm text-gray-500">
                            Перевод:{" "}
                            <b className="text-gray-800">
                              {activeQueueWord.translation}
                            </b>
                          </p>
                          <p className="mt-1 text-xs text-gray-400">
                            Подсказка: {activeQueueWord.phonetic}
                          </p>
                        </div>
                        <input
                          value={typedAnswer}
                          onChange={(e) => setTypedAnswer(e.target.value)}
                          disabled={!!feedback}
                          placeholder="Введите английское слово..."
                          className="w-full rounded-xl border border-gray-200 px-4 py-3 outline-none focus:border-violet-500"
                        />
                        {!feedback && (
                          <button
                            type="submit"
                            className="mt-4 w-full rounded-xl bg-violet-600 py-3 text-sm font-semibold text-white hover:bg-violet-700"
                          >
                            Проверить
                          </button>
                        )}
                      </form>
                    )}

                    {stage === "sentence" && (
                      <form onSubmit={handleTypingSubmit}>
                        <div className="mb-5 rounded-2xl bg-violet-50 p-5 text-center">
                          <p className="text-xs font-medium uppercase tracking-wider text-violet-600">
                            Перевод: {activeQueueWord.translation}
                          </p>
                          <p className="mt-3 text-base font-medium text-gray-800">
                            “
                            {makeBlankExample(
                              activeQueueWord.example,
                              activeQueueWord.word
                            )}
                            ”
                          </p>
                        </div>
                        <input
                          value={typedAnswer}
                          onChange={(e) => setTypedAnswer(e.target.value)}
                          disabled={!!feedback}
                          placeholder="Впишите пропущенное слово..."
                          className="w-full rounded-xl border border-gray-200 px-4 py-3 outline-none focus:border-violet-500"
                        />
                        {!feedback && (
                          <button
                            type="submit"
                            className="mt-4 w-full rounded-xl bg-violet-600 py-3 text-sm font-semibold text-white hover:bg-violet-700"
                          >
                            Проверить предложение
                          </button>
                        )}
                      </form>
                    )}

                    {feedback && (
                      <div
                        className={`mt-6 rounded-2xl p-4 text-sm font-medium ${
                          feedback.correct
                            ? "bg-green-50 text-green-800"
                            : "bg-red-50 text-red-700"
                        }`}
                      >
                        <p>{feedback.message}</p>
                        <button
                          onClick={proceedAfterFeedback}
                          className="mt-3 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700"
                        >
                          {feedback.correct
                            ? "Далее →"
                            : "Отправить в конец очереди →"}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {stage === "done" && (
                  <div className="rounded-3xl border border-gray-100 bg-white p-7 text-center shadow-sm">
                    <div className="mb-3 text-4xl">🎉</div>
                    <h3 className="text-2xl font-bold text-gray-900">
                      Все группы по 5 слов пройдены!
                    </h3>
                    <p className="mt-2 text-sm text-gray-500">
                      Верных ответов: <b>{sessionStats.correct}</b> · Ошибок:{" "}
                      <b>{sessionStats.wrong}</b>
                    </p>
                    <button
                      onClick={() => startChunk(0, practiceFolderId)}
                      className="mt-6 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700"
                    >
                      Начать с первой группы
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* STATISTICS */}
        {active === "Statistics" && (
          <div>
            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Stat
                title="Total words"
                value={String(words.length)}
                description="In your vocabulary"
              />
              <Stat
                title="Learned"
                value={String(learnedCount)}
                description={`${progressPercent}% completed`}
              />
              <Stat
                title="Mistakes"
                value={String(totalMistakes)}
                description="Total wrong answers"
              />
            </div>

            <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm">
              <h3 className="mb-4 text-base font-bold text-gray-900">
                Слова, в которых были ошибки
              </h3>
              {words.filter((w) => w.mistakes > 0).length === 0 ? (
                <p className="text-sm text-gray-400">
                  Пока нет ни одной ошибки — отлично идёшь!
                </p>
              ) : (
                <div className="divide-y divide-gray-100">
                  {words
                    .filter((w) => w.mistakes > 0)
                    .map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between py-3 text-sm"
                      >
                        <span className="font-semibold text-gray-800">
                          {w.word}{" "}
                          <span className="font-normal text-gray-400">
                            — {w.translation}
                          </span>
                        </span>
                        <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-600">
                          Ошибок: {w.mistakes}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* МОДАЛКА ДОБАВЛЕНИЯ ОДНОГО ИЛИ СПИСКА АНГЛИЙСКИХ СЛОВ */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-5">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-7 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xl font-bold">Add words</h3>
              <button
                onClick={() => setShowModal(false)}
                className="text-xl text-gray-400"
              >
                ×
              </button>
            </div>

            <div className="mb-4 flex gap-2 rounded-2xl bg-gray-100 p-1">
              <button
                type="button"
                onClick={() => setModalTab("single")}
                className={`flex-1 rounded-xl py-2 text-xs font-semibold transition ${
                  modalTab === "single"
                    ? "bg-white text-violet-700 shadow-xs"
                    : "text-gray-500"
                }`}
              >
                Одно слово
              </button>
              <button
                type="button"
                onClick={() => setModalTab("bulk")}
                className={`flex-1 rounded-xl py-2 text-xs font-semibold transition ${
                  modalTab === "bulk"
                    ? "bg-white text-violet-700 shadow-xs"
                    : "text-gray-500"
                }`}
              >
                Список английских слов
              </button>
            </div>

            <div className="mb-3">
              <label className="mb-1 block text-xs font-medium text-gray-600">
                Folder (папка)
              </label>
              <select
                value={targetFolderId}
                onChange={(e) => setTargetFolderId(e.target.value)}
                className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-violet-500"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            {modalTab === "single" ? (
              <>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">
                      English word *
                    </label>
                    <div className="flex gap-2">
                      <input
                        value={word}
                        onChange={(e) => setWord(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSingleLookup();
                          }
                        }}
                        placeholder="Например: cat, hot, persevere"
                        className="min-w-0 flex-1 rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-violet-500"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={handleSingleLookup}
                        disabled={lookupLoading}
                        className="shrink-0 rounded-xl bg-violet-100 px-3.5 py-2.5 text-xs font-semibold text-violet-700 hover:bg-violet-200 disabled:opacity-50"
                      >
                        {lookupLoading ? "Поиск..." : "✨ Подтянуть"}
                      </button>
                    </div>
                    {lookupNotice && (
                      <p className="mt-1.5 text-xs text-violet-700">
                        {lookupNotice}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">
                      Перевод на русский
                    </label>
                    <input
                      value={translation}
                      onChange={(e) => setTranslation(e.target.value)}
                      placeholder="Подтянется автоматически или впиши сам"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">
                      Транскрипция
                    </label>
                    <input
                      value={phonetic}
                      onChange={(e) => setPhonetic(e.target.value)}
                      placeholder="/kæt/"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">
                      Пример использования (Example)
                    </label>
                    <input
                      value={example}
                      onChange={(e) => setExample(e.target.value)}
                      placeholder="Пример предложения на английском"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-600">
                      Определение (Definition)
                    </label>
                    <input
                      value={definition}
                      onChange={(e) => setDefinition(e.target.value)}
                      placeholder="Определение на английском"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm outline-none focus:border-violet-500"
                    />
                  </div>
                </div>

                <button
                  onClick={addSingleWord}
                  className="mt-5 w-full rounded-xl bg-violet-600 py-3 font-semibold text-white hover:bg-violet-700"
                >
                  Add word
                </button>
              </>
            ) : (
              <>
                <p className="mb-2 text-xs text-gray-500">
                  Впиши только слова на английском — <b>каждое с новой строки</b>
                  . В практике они автоматически разобьются на порции по 5
                  слов.
                </p>

                <textarea
                  rows={6}
                  value={bulkWordsText}
                  onChange={(e) => setBulkWordsText(e.target.value)}
                  placeholder={"cat\nhot\npersevere\nreluctant"}
                  className="w-full rounded-xl border border-gray-200 p-3.5 text-sm outline-none focus:border-violet-500"
                  autoFocus
                />

                {bulkNotice && (
                  <p className="mt-1.5 text-xs text-red-600">{bulkNotice}</p>
                )}

                <button
                  type="button"
                  disabled={bulkGenerating}
                  onClick={handleGenerateBulkDrafts}
                  className="mt-3 w-full rounded-xl bg-violet-100 py-2.5 text-xs font-semibold text-violet-700 hover:bg-violet-200 disabled:opacity-50"
                >
                  {bulkGenerating
                    ? "Подтягиваю переводы и примеры..."
                    : "✨ Сформировать карточки (перевод + пример)"}
                </button>

                {bulkDrafts.length > 0 && (
                  <div className="mt-4 space-y-3 border-t border-gray-100 pt-4">
                    <p className="text-xs font-semibold text-gray-700">
                      Сформировано карточек ({bulkDrafts.length}):
                    </p>

                    <div className="max-h-60 space-y-2.5 overflow-y-auto pr-1">
                      {bulkDrafts.map((d, idx) => (
                        <div
                          key={d.id}
                          className="rounded-2xl border border-gray-100 bg-violet-50/40 p-3.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-gray-900">
                              {idx + 1}. {d.word}
                            </span>
                            <span className="text-gray-400">{d.phonetic}</span>
                          </div>

                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <div>
                              <label className="mb-0.5 block text-[11px] text-gray-500">
                                Перевод
                              </label>
                              <input
                                value={d.translation}
                                onChange={(e) =>
                                  updateDraftField(
                                    d.id,
                                    "translation",
                                    e.target.value
                                  )
                                }
                                placeholder="Впиши перевод"
                                className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-violet-500"
                              />
                            </div>
                            <div>
                              <label className="mb-0.5 block text-[11px] text-gray-500">
                                Пример
                              </label>
                              <input
                                value={d.example}
                                onChange={(e) =>
                                  updateDraftField(
                                    d.id,
                                    "example",
                                    e.target.value
                                  )
                                }
                                className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-violet-500"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={saveBulkDrafts}
                      className="w-full rounded-xl bg-violet-600 py-3 text-sm font-semibold text-white hover:bg-violet-700"
                    >
                      Добавить все в папку ({bulkDrafts.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

function Stat({
  title,
  value,
  description,
}: {
  title: string;
  value: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <p className="text-sm text-gray-400">{title}</p>
      <p className="my-2 text-3xl font-bold text-violet-700">{value}</p>
      <p className="text-xs text-gray-400">{description}</p>
    </div>
  );
}