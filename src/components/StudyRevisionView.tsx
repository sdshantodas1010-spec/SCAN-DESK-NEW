import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Flag,
  Flame,
  GraduationCap,
  HelpCircle,
  Layers,
  Lightbulb,
  ListChecks,
  Loader2,
  MessageSquare,
  Mic,
  PenTool,
  Plus,
  Quote,
  RefreshCw,
  RotateCcw,
  Send,
  Shuffle,
  Sparkles,
  Square,
  StopCircle,
  Table2,
  Target,
  Upload,
  Volume2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  ChapterMentorMessage,
  ScanDocument,
  StudyCheatSheet,
  StudyDifficulty,
  StudyExamProfile,
  StudyFlashcard,
  StudyMcqQuestion,
  StudyPack,
  StudyQuestionStyle,
  TutorMessage,
} from '../types/scanner';
import {
  FIRST_YEAR_SECOND_SEM_COURSES,
  type CourseTopic,
  type SemesterCourse,
} from '../data/semesterCourses';
import { ApiRequestError, postApiJson } from '../utils/apiClient';
import {
  buildLocalStudyPack,
  hasEnoughTextForLocalStudy,
} from '../utils/localStudyGenerator';
import { runOfflineWasmOcr } from '../utils/offlineOcr';
import {
  downloadWordDocument,
  extractPdfTextOffline,
  renderPdfToImages,
} from '../utils/pdfEngine';
import { ScholarExamHall } from './ScholarExamHall';

export type PreloadedStudySource =
  | { kind: 'doc'; docId: string; key: number }
  | { kind: 'pdfBytes'; name: string; bytes: ArrayBuffer; sizeBytes: number; key: number }
  | { kind: 'images'; name: string; files: File[]; key: number };

interface StudyRevisionViewProps {
  documents: ScanDocument[];
  preloadedSource?: PreloadedStudySource | null;
  onUpdateDocument: (doc: ScanDocument) => void;
  onSaveNotesAsDocument?: (title: string, markdown: string) => void;
}

type StudyTab = 'overview' | 'notes' | 'cheatsheet' | 'quiz' | 'exam';
type QuizSubMode = 'mcq' | 'flashcards';
type QuizCheckingMode = 'instant' | 'exam';
type QuizLayoutMode = 'focus' | 'paper';
type QuestionFilter = 'all' | 'easy' | 'medium' | 'hard' | 'flagged';
type FlashcardRating = 'again' | 'good' | 'mastered';

const MCQ_COUNT_PRESETS = [5, 10, 15, 25, 40, 50, 75, 100];
const PAGE_SIZE = 20;
const BATCH_CHUNK_SIZE = 18;

const EXAM_PROFILE_META: Record<
  StudyExamProfile,
  { label: string; shortLabel: string; desc: string }
> = {
  lecture: {
    label: 'Course & Lecture Mastery',
    shortLabel: 'Course & Lecture',
    desc: 'Balanced textbook concepts, core theorems & university intuition',
  },
  midterm: {
    label: 'Midterm / Class Quiz',
    shortLabel: 'Midterm / Quiz',
    desc: 'Applied mechanisms, numericals & timed concept distinctions',
  },
  final: {
    label: 'Semester Final Exam',
    shortLabel: 'Semester Final',
    desc: 'Comprehensive synthesis, formal proofs & deep edge-case logic',
  },
  lab_viva: {
    label: 'Lab & Viva Defense',
    shortLabel: 'Lab & Viva',
    desc: 'Why/How oral defense questions, assumptions & trade-offs',
  },
};

function normalizeExamProfile(raw?: string): StudyExamProfile {
  if (raw === 'lecture' || raw === 'midterm' || raw === 'final' || raw === 'lab_viva') {
    return raw;
  }
  if (raw === 'admission') return 'midterm';
  if (raw === 'board') return 'final';
  return 'lecture';
}

const DIFFICULTY_META: Record<
  StudyDifficulty,
  {
    label: string;
    shortLabel: string;
    subtitle: string;
    activeBorder: string;
  }
> = {
  easy: {
    label: 'Fundamental (Basic) Set',
    shortLabel: 'Fundamental (Basic)',
    subtitle: 'Core university definitions, laws, and primary terminology',
    activeBorder: 'border-emerald-600 dark:border-emerald-500',
  },
  medium: {
    label: 'Intermediate Set',
    shortLabel: 'Intermediate',
    subtitle: 'Applied mechanisms, compare-and-contrast & standard coursework',
    activeBorder: 'border-sky-600 dark:border-sky-500',
  },
  hard: {
    label: 'Hard (Honors) Set',
    shortLabel: 'Hard (Honors)',
    subtitle: 'Assertion-Reason, Exceptions ("NOT true"), synthesis & edge cases',
    activeBorder: 'border-rose-600 dark:border-rose-500',
  },
  mixed: {
    label: 'Balanced University Mix',
    shortLabel: 'Balanced Mix',
    subtitle: '30% Fundamental · 40% Intermediate · 30% Hard (Honors)',
    activeBorder: 'border-teal-600 dark:border-teal-500',
  },
};

const QUESTION_STYLE_LABELS: Record<StudyQuestionStyle, string> = {
  recall: 'Recall',
  concept: 'Concept',
  assertion: 'Assertion-Reason',
  exception: 'Exception',
  scenario: 'Scenario',
};

function clampMcqCount(n: number): number {
  if (!Number.isFinite(n)) return 15;
  return Math.max(5, Math.min(100, Math.round(n)));
}

function stemKeyOf(questionText: string): string {
  return questionText
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09FF]/g, '')
    .slice(0, 90);
}

function getNormalizedDifficultySets(
  pack: StudyPack
): Partial<Record<StudyDifficulty, StudyMcqQuestion[]>> {
  const baseSets: Partial<Record<StudyDifficulty, StudyMcqQuestion[]>> = pack.difficultySets
    ? { ...pack.difficultySets }
    : {};
  const fallbackTier: StudyDifficulty = pack.activeDifficulty || 'mixed';
  if ((!baseSets[fallbackTier] || baseSets[fallbackTier]!.length === 0) && pack.mcqs.length > 0) {
    baseSets[fallbackTier] = pack.mcqs;
  }
  return baseSets;
}

function synthesizeContextFromPack(pack: StudyPack): string {
  const parts: string[] = [
    `Title: ${pack.title}`,
    `Subject: ${pack.subject}`,
    `Overview: ${pack.overview}`,
  ];
  if (pack.feynmanAnalogy) {
    parts.push(`Analogy: ${pack.feynmanAnalogy}`);
  }
  if (pack.keyTakeaways.length > 0) {
    parts.push('Key Takeaways:\n' + pack.keyTakeaways.map((t) => `- ${t}`).join('\n'));
  }
  if (pack.organizedNotes.length > 0) {
    parts.push(
      'Study Notes:\n' +
        pack.organizedNotes
          .map(
            (s) =>
              `## ${s.heading}\n${s.bullets.map((b) => `- ${b}`).join('\n')}${
                s.highlight ? `\nNote: ${s.highlight}` : ''
              }`
          )
          .join('\n\n')
    );
  }
  if (pack.keyTerms.length > 0) {
    parts.push(
      'Key Terms:\n' +
        pack.keyTerms.map((k) => `- ${k.term}: ${k.definition}`).join('\n')
    );
  }
  return parts.join('\n\n');
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeEliminatedOptions(q: StudyMcqQuestion): number[] {
  const wrongIndices = q.options
    .map((_, idx) => idx)
    .filter((idx) => idx !== q.correctIndex);
  if (wrongIndices.length <= 1) return [];
  const seed = q.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const first = wrongIndices[seed % wrongIndices.length];
  const rest = wrongIndices.filter((i) => i !== first);
  const second = rest[(seed + 1) % rest.length];
  return [first, second].filter((v) => v !== undefined);
}

async function toCompactJpegDataUrl(src: string, maxDim = 1200): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || 800;
        const h = img.naturalHeight || 1000;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const outW = Math.max(64, Math.round(w * scale));
        const outH = Math.max(64, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Failed to load page image'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

function studyPackToMarkdown(pack: StudyPack, activeMcqs?: StudyMcqQuestion[]): string {
  const mcqsToInclude = activeMcqs || pack.mcqs;
  const parts: string[] = [
    `# ${pack.title}`,
    `Subject: ${pack.subject}${pack.language ? ` · Language: ${pack.language}` : ''}`,
    '',
    '## Overview',
    pack.overview,
    '',
  ];

  if (pack.feynmanAnalogy) {
    parts.push('## Intuitive Analogy', pack.feynmanAnalogy, '');
  }

  if (pack.masteryRoadmap && pack.masteryRoadmap.length > 0) {
    parts.push('## Mastery Roadmap', ...pack.masteryRoadmap.map((s) => `- ${s}`), '');
  }

  parts.push(
    '## Key Takeaways',
    ...pack.keyTakeaways.map((t, i) => `${i + 1}. ${t}`),
    '',
    '## Organized Study Notes'
  );

  for (const sec of pack.organizedNotes) {
    parts.push(`### ${sec.heading}`);
    for (const b of sec.bullets) {
      parts.push(`- ${b}`);
    }
    if (sec.highlight) {
      parts.push(`> Tip: ${sec.highlight}`);
    }
    parts.push('');
  }

  if (pack.keyTerms.length > 0) {
    parts.push('## Key Terms & Definitions');
    for (const kt of pack.keyTerms) {
      parts.push(`- **${kt.term}**: ${kt.definition}`);
    }
    parts.push('');
  }

  if (pack.cheatSheet) {
    parts.push('## Exam Cheat Sheet & Mnemonics');
    for (const m of pack.cheatSheet.mnemonics) {
      parts.push(`- **${m.title}**: ${m.trick} — ${m.meaning}`);
    }
    if (pack.cheatSheet.commonTraps.length > 0) {
      parts.push('### Common Exam Traps');
      pack.cheatSheet.commonTraps.forEach((trap, i) => parts.push(`${i + 1}. ${trap}`));
    }
    parts.push('');
  }

  if (mcqsToInclude.length > 0) {
    parts.push(`## Revision MCQ Practice (${mcqsToInclude.length} Questions)`);
    mcqsToInclude.forEach((q, idx) => {
      parts.push(`${idx + 1}. [${q.difficulty.toUpperCase()} · ${q.topic}] ${q.question}`);
      q.options.forEach((opt, oi) => {
        const letter = String.fromCharCode(65 + oi);
        parts.push(`   ${letter}. ${opt}`);
      });
      const ansLetter = String.fromCharCode(65 + q.correctIndex);
      parts.push(`   Answer: ${ansLetter} — ${q.explanation}`);
      parts.push('');
    });
  }

  return parts.join('\n');
}

function examPaperToMarkdown(
  pack: StudyPack,
  mcqs: StudyMcqQuestion[],
  tier: StudyDifficulty
): string {
  const tierInfo = DIFFICULTY_META[tier];
  const parts: string[] = [
    `# ${pack.title} — Practice Exam Paper`,
    `Subject: ${pack.subject} · Set: ${tierInfo.label} · Total Questions: ${mcqs.length}`,
    '',
    '## Section A: Multiple Choice Questions',
    '',
  ];

  mcqs.forEach((q, idx) => {
    const styleLabel = q.questionType ? QUESTION_STYLE_LABELS[q.questionType] : q.difficulty;
    parts.push(`${idx + 1}. (${styleLabel} · ${q.topic}) ${q.question}`);
    q.options.forEach((opt, oi) => {
      const letter = String.fromCharCode(65 + oi);
      parts.push(`   ${letter}. ${opt}`);
    });
    parts.push('');
  });

  parts.push('---');
  parts.push('## Section B: Answer Key & Explanations');
  parts.push('');

  mcqs.forEach((q, idx) => {
    const ansLetter = String.fromCharCode(65 + q.correctIndex);
    parts.push(
      `${idx + 1}. **${ansLetter}** (${q.difficulty.toUpperCase()}) — ${q.explanation}`
    );
  });

  return parts.join('\n');
}

function cheatSheetToMarkdown(pack: StudyPack, sheet: StudyCheatSheet): string {
  const parts: string[] = [
    `# ${pack.title} — Exam Cheat Sheet & Mnemonics`,
    `Subject: ${pack.subject}`,
    '',
    '## Memory Mnemonics & Tricks',
    ...sheet.mnemonics.map((m, i) => `${i + 1}. **${m.title}**: \`${m.trick}\` — ${m.meaning}`),
    '',
  ];
  if (sheet.comparisonTable) {
    parts.push(`## ${sheet.comparisonTable.title}`);
    parts.push(`| ${sheet.comparisonTable.columns.join(' | ')} |`);
    parts.push(`| ${sheet.comparisonTable.columns.map(() => '---').join(' | ')} |`);
    for (const row of sheet.comparisonTable.rows) {
      parts.push(`| ${row.join(' | ')} |`);
    }
    parts.push('');
  }
  if (sheet.commonTraps.length > 0) {
    parts.push('## Common Exam Traps to Avoid');
    sheet.commonTraps.forEach((trap, i) => parts.push(`${i + 1}. ${trap}`));
  }
  return parts.join('\n');
}

function isOfflineFallbackCandidate(err: unknown): boolean {
  if (err instanceof ApiRequestError) {
    return (
      err.code === 'MISSING_API_KEY' ||
      err.status === 501 ||
      err.code === 'NON_JSON_GATEWAY'
    );
  }
  return err instanceof Error && err.message.toLowerCase().includes('failed to fetch');
}

export const StudyRevisionView: React.FC<StudyRevisionViewProps> = ({
  documents,
  preloadedSource,
  onUpdateDocument,
  onSaveNotesAsDocument,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const generationRunRef = useRef<number>(0);

  const defaultCourse = FIRST_YEAR_SECOND_SEM_COURSES[0];
  const defaultTopic = defaultCourse?.topics[0];

  const [sourcePickerTab, setSourcePickerTab] = useState<'semester' | 'vault' | 'upload'>(
    preloadedSource ? (preloadedSource.kind === 'doc' ? 'vault' : 'upload') : 'semester'
  );
  const [selectedCourseId, setSelectedCourseId] = useState<string>(defaultCourse?.id || 'cse-1201');
  const [selectedTopicId, setSelectedTopicId] = useState<string>(defaultTopic?.id || 'cse1201-classes');
  const [showTopicContentPreview, setShowTopicContentPreview] = useState<boolean>(true);
  const [customCoursePrompt, setCustomCoursePrompt] = useState<string>('');

  const [selectedDocId, setSelectedDocId] = useState<string | null>(
    preloadedSource?.kind === 'doc' ? preloadedSource.docId : null
  );
  const [sourceTitle, setSourceTitle] = useState<string>(() => {
    if (preloadedSource?.kind === 'doc') {
      return documents.find((d) => d.id === preloadedSource.docId)?.title || 'Study Material';
    }
    if (defaultCourse && defaultTopic) {
      return `${defaultCourse.code}: ${defaultTopic.title}`;
    }
    return documents[0]?.title || 'Study Material';
  });
  const [sourceKindLabel, setSourceKindLabel] = useState<string>(() => {
    if (preloadedSource?.kind === 'doc') {
      const m = documents.find((d) => d.id === preloadedSource.docId);
      return m ? `${m.pages.length} scanned page(s)` : 'Vault Doc';
    }
    if (defaultCourse && defaultTopic) {
      return `1st Year 2nd Semester · ${defaultCourse.code}`;
    }
    return documents[0] ? `${documents[0].pages.length} scanned page(s)` : 'Ready';
  });
  const [sourceText, setSourceText] = useState<string>(() => {
    if (preloadedSource?.kind === 'doc') {
      const m = documents.find((d) => d.id === preloadedSource.docId);
      if (m) {
        return m.pages.map((p) => p.ocrText || '').filter(Boolean).join('\n\n');
      }
    }
    if (defaultTopic) return defaultTopic.content;
    return documents[0]
      ? documents[0].pages.map((p) => p.ocrText || '').filter(Boolean).join('\n\n')
      : '';
  });
  const [sourceThumbs, setSourceThumbs] = useState<string[]>(() => {
    if (preloadedSource?.kind === 'doc') {
      const m = documents.find((d) => d.id === preloadedSource.docId);
      return m ? m.pages.slice(0, 5).map((p) => p.processedUrl) : [];
    }
    return [];
  });
  const [showTextEditor, setShowTextEditor] = useState(false);

  // Generation controls
  const [outputLanguage, setOutputLanguage] = useState<
    'auto' | 'English' | 'Bengali' | 'Bilingual'
  >('auto');
  const [examProfile, setExamProfile] = useState<StudyExamProfile>('lecture');
  const [focusInstructions, setFocusInstructions] = useState<string>('');
  const [questionCount, setQuestionCount] = useState<number>(15);
  const [countInputText, setCountInputText] = useState<string>('15');
  const [difficulty, setDifficulty] = useState<StudyDifficulty>('easy');
  const [preparingSource, setPreparingSource] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [cheatSheetLoading, setCheatSheetLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    label: string;
    currentBatch: number;
    totalBatches: number;
    loaded: number;
    target: number;
    difficulty: StudyDifficulty;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localFallbackNotice, setLocalFallbackNotice] = useState<string | null>(null);

  // Study Pack & Navigation
  const [studyPack, setStudyPack] = useState<StudyPack | null>(
    preloadedSource?.kind === 'doc'
      ? documents.find((d) => d.id === preloadedSource.docId)?.studyPack || null
      : null
  );
  const [viewedDifficulty, setViewedDifficulty] = useState<StudyDifficulty>(
    preloadedSource?.kind === 'doc'
      ? documents.find((d) => d.id === preloadedSource.docId)?.studyPack?.activeDifficulty || 'easy'
      : 'easy'
  );
  const [activeTab, setActiveTab] = useState<StudyTab>('overview');
  const [showStandaloneExamHall, setShowStandaloneExamHall] = useState(false);
  const [examHallInitialMode, setExamHallInitialMode] = useState<'mcq' | 'written' | 'viva'>('mcq');
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [savedToVaultToast, setSavedToVaultToast] = useState(false);
  const [missedAddedToast, setMissedAddedToast] = useState<string | null>(null);

  // Active-Recall Cloze / Blur Mode, Mastery Checklists & Voice Read-Aloud
  const [recallHideTerms, setRecallHideTerms] = useState(false);
  const [revealedTermIndices, setRevealedTermIndices] = useState<Record<number, boolean>>({});
  const [masteredTerms, setMasteredTerms] = useState<Record<number, boolean>>({});
  const [recallHideNotesTips, setRecallHideNotesTips] = useState(false);
  const [revealedNoteTips, setRevealedNoteTips] = useState<Record<number, boolean>>({});
  const [revisedSections, setRevisedSections] = useState<Record<number, boolean>>({});
  const [recallHideMnemonics, setRecallHideMnemonics] = useState(false);
  const [revealedMnemonicIndices, setRevealedMnemonicIndices] = useState<Record<number, boolean>>({});
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingTag, setSpeakingTag] = useState<string | null>(null);
  const [speechRate, setSpeechRate] = useState<0.9 | 1.0 | 1.25>(1.0);

  // Multi-turn Professor AI Mentor Q&A (Overview tab)
  const [chapterMentorOpen, setChapterMentorOpen] = useState(false);
  const [chapterMentorInput, setChapterMentorInput] = useState('');
  const [chapterMentorLoading, setChapterMentorLoading] = useState(false);
  const [chapterMentorHistory, setChapterMentorHistory] = useState<ChapterMentorMessage[]>([]);

  // Interactive Quiz & CBT Exam Arena State (scoped per difficulty set)
  const [quizSubMode, setQuizSubMode] = useState<QuizSubMode>('mcq');
  const [checkingMode, setCheckingMode] = useState<QuizCheckingMode>('instant');
  const [quizLayoutMode, setQuizLayoutMode] = useState<QuizLayoutMode>('focus');
  const [questionFilter, setQuestionFilter] = useState<QuestionFilter>('all');
  const [topicFilter, setTopicFilter] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [focusIndex, setFocusIndex] = useState<number>(0);
  const [showPaperNavigator, setShowPaperNavigator] = useState<boolean>(false);

  // CBT Exam Timer, Per-Question Pace & Negative Marking
  const [negativeMarking, setNegativeMarking] = useState<0 | 0.25 | 0.33 | 0.5>(0);
  const [useCountdown, setUseCountdown] = useState<boolean>(false);
  const [countdownTotalSec, setCountdownTotalSec] = useState<number>(900);
  const [examElapsedSec, setExamElapsedSec] = useState<number>(0);
  const [questionSeconds, setQuestionSeconds] = useState<Record<string, number>>({});

  const [answersBySet, setAnswersBySet] = useState<
    Partial<Record<StudyDifficulty, Record<string, number>>>
  >({});
  const [answerOrderBySet, setAnswerOrderBySet] = useState<
    Partial<Record<StudyDifficulty, string[]>>
  >({});
  const [flaggedBySet, setFlaggedBySet] = useState<
    Partial<Record<StudyDifficulty, Record<string, boolean>>>
  >({});
  const [submittedBySet, setSubmittedBySet] = useState<
    Partial<Record<StudyDifficulty, boolean>>
  >({});
  const [missedIdsBySet, setMissedIdsBySet] = useState<
    Partial<Record<StudyDifficulty, string[] | null>>
  >({});

  // Per-question Hints, 50/50 + Manual Elimination, & Multi-Turn AI Tutor
  const [shownHints, setShownHints] = useState<Record<string, boolean>>({});
  const [eliminatedMap, setEliminatedMap] = useState<Record<string, number[]>>({});
  const [tutorOpenMap, setTutorOpenMap] = useState<Record<string, boolean>>({});
  const [tutorLoadingMap, setTutorLoadingMap] = useState<Record<string, boolean>>({});
  const [tutorInputs, setTutorInputs] = useState<Record<string, string>>({});

  // Flashcard Spaced Repetition Deck (with live re-queue on "Again")
  const [flashIdx, setFlashIdx] = useState(0);
  const [flashFlipped, setFlashFlipped] = useState(false);
  const [cardRatings, setCardRatings] = useState<Record<number, FlashcardRating>>({});
  const [deckOrder, setDeckOrder] = useState<number[] | null>(null);

  const difficultySets = useMemo(
    () => (studyPack ? getNormalizedDifficultySets(studyPack) : {}),
    [studyPack]
  );

  const activeSetMcqs = useMemo(() => {
    if (!studyPack) return [];
    return difficultySets[viewedDifficulty] || [];
  }, [studyPack, difficultySets, viewedDifficulty]);

  const totalUniqueMcqCount = useMemo(() => {
    const counts = Object.values(difficultySets).map((arr) => arr?.length || 0);
    return counts.reduce((sum, n) => sum + n, 0);
  }, [difficultySets]);

  const selectedAnswers = answersBySet[viewedDifficulty] || {};
  const flaggedQuestions = flaggedBySet[viewedDifficulty] || {};
  const missedOnlyIds = missedIdsBySet[viewedDifficulty] || null;
  const isCurrentSubmitted = !!submittedBySet[viewedDifficulty];

  // Stop speech synthesis cleanly on unmount
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Live exam timer (Stopwatch or Countdown with auto-submit)
  useEffect(() => {
    if (
      activeTab !== 'quiz' ||
      quizSubMode !== 'mcq' ||
      checkingMode !== 'exam' ||
      isCurrentSubmitted ||
      !studyPack ||
      activeSetMcqs.length === 0
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setExamElapsedSec((prev) => {
        const next = prev + 1;
        if (useCountdown && next >= countdownTotalSec) {
          setSubmittedBySet((s) => ({ ...s, [viewedDifficulty]: true }));
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    activeTab,
    quizSubMode,
    checkingMode,
    isCurrentSubmitted,
    studyPack,
    activeSetMcqs.length,
    useCountdown,
    countdownTotalSec,
    viewedDifficulty,
  ]);

  const flaggedCount = useMemo(
    () => activeSetMcqs.filter((q) => flaggedQuestions[q.id]).length,
    [activeSetMcqs, flaggedQuestions]
  );

  const displayedMcqs = useMemo(() => {
    let list = activeSetMcqs;
    if (missedOnlyIds) {
      const missedSet = new Set(missedOnlyIds);
      list = list.filter((q) => missedSet.has(q.id));
    }
    if (topicFilter) {
      list = list.filter((q) => q.topic === topicFilter);
    }
    if (questionFilter === 'easy' || questionFilter === 'medium' || questionFilter === 'hard') {
      list = list.filter((q) => q.difficulty === questionFilter);
    } else if (questionFilter === 'flagged') {
      list = list.filter((q) => flaggedQuestions[q.id]);
    }
    return list;
  }, [activeSetMcqs, missedOnlyIds, topicFilter, questionFilter, flaggedQuestions]);

  const totalPages = Math.max(1, Math.ceil(displayedMcqs.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const safeFocusIdx = Math.min(focusIndex, Math.max(0, displayedMcqs.length - 1));

  // Track time spent on the active focus question while unanswered
  useEffect(() => {
    if (
      activeTab !== 'quiz' ||
      quizSubMode !== 'mcq' ||
      quizLayoutMode !== 'focus' ||
      isCurrentSubmitted ||
      displayedMcqs.length === 0
    ) {
      return;
    }
    const currentQ = displayedMcqs[safeFocusIdx];
    if (!currentQ || selectedAnswers[currentQ.id] !== undefined) return;
    const timer = window.setInterval(() => {
      setQuestionSeconds((prev) => ({
        ...prev,
        [currentQ.id]: (prev[currentQ.id] || 0) + 1,
      }));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    activeTab,
    quizSubMode,
    quizLayoutMode,
    isCurrentSubmitted,
    displayedMcqs,
    safeFocusIdx,
    selectedAnswers,
  ]);

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setSpeakingTag(null);
  };

  const speakText = (raw: string, tag = 'full') => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setErrorMsg('Voice read-aloud is not supported in this browser.');
      return;
    }
    if (isSpeaking && speakingTag === tag) {
      stopSpeech();
      return;
    }
    const cleaned = raw.replace(/[#>*_`]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned.slice(0, 4500));
    const hasBengali = /[\u0980-\u09FF]/.test(cleaned);
    utterance.lang = hasBengali ? 'bn-BD' : 'en-US';
    utterance.rate = speechRate;
    utterance.onend = () => {
      setIsSpeaking(false);
      setSpeakingTag(null);
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
      setSpeakingTag(null);
    };
    setIsSpeaking(true);
    setSpeakingTag(tag);
    window.speechSynthesis.speak(utterance);
  };

  const resetAllQuizProgress = () => {
    setAnswersBySet({});
    setAnswerOrderBySet({});
    setFlaggedBySet({});
    setSubmittedBySet({});
    setMissedIdsBySet({});
    setShownHints({});
    setEliminatedMap({});
    setTutorOpenMap({});
    setQuestionSeconds({});
    setQuestionFilter('all');
    setTopicFilter(null);
    setCurrentPage(1);
    setFocusIndex(0);
    setExamElapsedSec(0);
    setFlashIdx(0);
    setFlashFlipped(false);
    setCardRatings({});
    setDeckOrder(null);
    setMasteredTerms({});
    setRevisedSections({});
    setChapterMentorHistory([]);
  };

  const resetActiveSetProgress = (tier: StudyDifficulty = viewedDifficulty) => {
    setAnswersBySet((prev) => ({ ...prev, [tier]: {} }));
    setAnswerOrderBySet((prev) => ({ ...prev, [tier]: [] }));
    setSubmittedBySet((prev) => ({ ...prev, [tier]: false }));
    setMissedIdsBySet((prev) => ({ ...prev, [tier]: null }));
    setQuestionFilter('all');
    setTopicFilter(null);
    setCurrentPage(1);
    setFocusIndex(0);
    setExamElapsedSec(0);
  };

  const updateQuestionCount = (raw: number) => {
    const clamped = clampMcqCount(raw);
    setQuestionCount(clamped);
    setCountInputText(String(clamped));
  };

  const savePackToDocIfLinked = (pack: StudyPack) => {
    if (!selectedDocId) return;
    const targetDoc = documents.find((d) => d.id === selectedDocId);
    if (targetDoc) {
      onUpdateDocument({
        ...targetDoc,
        updatedAt: Date.now(),
        studyPack: pack,
      });
    }
  };

  const prepareCompactImages = async (): Promise<
    Array<{ base64: string; mimeType: string }>
  > => {
    const shouldAttachImages =
      sourceThumbs.length > 0 && (sourceText.trim().length < 2500 || selectedDocId !== null);
    if (!shouldAttachImages) return [];
    return Promise.all(
      sourceThumbs.slice(0, 5).map(async (src) => ({
        base64: await toCompactJpegDataUrl(src, 1200),
        mimeType: 'image/jpeg',
      }))
    );
  };

  const activeSemesterCourse: SemesterCourse = useMemo(
    () =>
      FIRST_YEAR_SECOND_SEM_COURSES.find((c) => c.id === selectedCourseId) ||
      FIRST_YEAR_SECOND_SEM_COURSES[0],
    [selectedCourseId]
  );

  const activeSemesterTopic: CourseTopic | null = useMemo(
    () =>
      activeSemesterCourse.topics.find((t) => t.id === selectedTopicId) || null,
    [activeSemesterCourse, selectedTopicId]
  );

  const selectSemesterCourseAndTopic = (
    course: SemesterCourse,
    topic: CourseTopic | 'ALL'
  ) => {
    stopSpeech();
    generationRunRef.current += 1;
    setGenerating(false);
    setBatchProgress(null);
    setSelectedCourseId(course.id);
    setSelectedDocId(null);
    setSourceThumbs([]);
    setErrorMsg(null);
    setLocalFallbackNotice(null);
    resetAllQuizProgress();
    setStudyPack(null);

    if (topic === 'ALL') {
      setSelectedTopicId('ALL');
      setSourceTitle(`${course.code}: ${course.title} (Complete Course)`);
      setSourceKindLabel(`1st Year 2nd Semester · All ${course.topics.length} Topics`);
      setSourceText(course.topics.map((t) => t.content).join('\n\n---\n\n'));
    } else {
      setSelectedTopicId(topic.id);
      setSourceTitle(`${course.code}: ${topic.title}`);
      setSourceKindLabel(`1st Year 2nd Semester · ${course.code}`);
      setSourceText(topic.content);
    }
  };

  const applyCustomQuickTopic = (rawTitle: string) => {
    const clean = rawTitle.trim();
    if (!clean) return;
    stopSpeech();
    generationRunRef.current += 1;
    setGenerating(false);
    setBatchProgress(null);
    setSelectedDocId(null);
    setSelectedTopicId('CUSTOM');
    setSourceThumbs([]);
    setSourceTitle(clean);
    setSourceKindLabel('Custom University Topic');
    setSourceText(
      `Course / Topic: ${clean}\nGenerate comprehensive 1st Year 2nd Semester university-level study notes, conceptual breakdowns, MCQ questions, written exam questions, and viva defense questions on "${clean}".`
    );
    setStudyPack(null);
    setErrorMsg(null);
  };

  const handleJumpToExamMode = (mode: 'mcq' | 'written' | 'viva') => {
    setExamHallInitialMode(mode);
    if (studyPack) {
      setActiveTab('exam');
    } else {
      setShowStandaloneExamHall(true);
    }
  };

  const handleSelectTopicFromExamHall = (
    courseTitle: string,
    topicTitle: string,
    content: string
  ) => {
    setSelectedDocId(null);
    setSourceThumbs([]);
    setSourceTitle(`${courseTitle} — ${topicTitle}`);
    setSourceKindLabel('1st Year 2nd Semester Topic');
    setSourceText(content);
    setStudyPack(null);
  };

  const selectDocumentSource = (doc: ScanDocument) => {
    stopSpeech();
    generationRunRef.current += 1;
    setGenerating(false);
    setBatchProgress(null);
    setSourcePickerTab('vault');
    setSelectedDocId(doc.id);
    setSourceTitle(doc.title);
    setSourceKindLabel(
      `${doc.pages.length} page${doc.pages.length > 1 ? 's' : ''} · ${doc.category}`
    );
    const combinedOcr = doc.pages
      .map((p, idx) =>
        p.ocrText?.trim() ? `--- Page ${idx + 1} ---\n${p.ocrText.trim()}` : ''
      )
      .filter(Boolean)
      .join('\n\n');
    setSourceText(combinedOcr);
    setSourceThumbs(doc.pages.slice(0, 6).map((p) => p.processedUrl));
    setErrorMsg(null);
    setLocalFallbackNotice(null);
    resetAllQuizProgress();
    if (doc.studyPack) {
      setStudyPack(doc.studyPack);
      setViewedDifficulty(doc.studyPack.activeDifficulty || 'easy');
      if (doc.studyPack.examProfile) setExamProfile(normalizeExamProfile(doc.studyPack.examProfile));
    } else {
      setStudyPack(null);
      setViewedDifficulty(difficulty);
    }
  };

  const loadPdfBytesSource = async (name: string, bytes: ArrayBuffer) => {
    stopSpeech();
    generationRunRef.current += 1;
    setGenerating(false);
    setBatchProgress(null);
    setPreparingSource(true);
    setErrorMsg(null);
    setLocalFallbackNotice(null);
    setSelectedDocId(null);
    setSourceTitle(name.replace(/\.pdf$/i, ''));
    resetAllQuizProgress();
    setStudyPack(null);
    try {
      const extracted = await extractPdfTextOffline(bytes, 40);
      const cleanLen = extracted.text.replace(/--- Page \d+ ---/g, '').trim().length;
      if (cleanLen >= 140) {
        setSourceText(extracted.text);
        try {
          const preview = await renderPdfToImages(bytes, 1.0, 3);
          setSourceThumbs(preview.map((p) => p.dataUrl));
        } catch {
          setSourceThumbs([]);
        }
        setSourceKindLabel(
          `PDF · ${extracted.pageCount} page${extracted.pageCount > 1 ? 's' : ''} (Digital Text)`
        );
      } else {
        const rendered = await renderPdfToImages(bytes, 1.5, 6);
        setSourceText(extracted.text);
        setSourceThumbs(rendered.map((p) => p.dataUrl));
        setSourceKindLabel(
          `Scanned PDF · ${rendered.length} page${rendered.length > 1 ? 's' : ''} rendered for AI Vision`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to read PDF for study generation.'
      );
    } finally {
      setPreparingSource(false);
    }
  };

  const loadImageFilesSource = async (files: File[], labelOverride?: string) => {
    const imgs = files.filter((f) => f.type.startsWith('image/')).slice(0, 6);
    if (imgs.length === 0) return;
    stopSpeech();
    generationRunRef.current += 1;
    setGenerating(false);
    setBatchProgress(null);
    setPreparingSource(true);
    setErrorMsg(null);
    setLocalFallbackNotice(null);
    setSelectedDocId(null);
    setSourceTitle(
      labelOverride ||
        (imgs.length === 1
          ? imgs[0].name.replace(/\.[^.]+$/, '')
          : `${imgs.length} Study Note Photos`)
    );
    setSourceText('');
    resetAllQuizProgress();
    setStudyPack(null);
    try {
      const urls = await Promise.all(imgs.map((f) => readFileAsDataUrl(f)));
      setSourceThumbs(urls);
      setSourceKindLabel(`${imgs.length} image page${imgs.length > 1 ? 's' : ''}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load image files.');
    } finally {
      setPreparingSource(false);
    }
  };

  const handleIncomingFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const arr = Array.from(files);
    const pdf = arr.find(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (pdf) {
      const bytes = await pdf.arrayBuffer();
      await loadPdfBytesSource(pdf.name, bytes);
      return;
    }
    const imgs = arr.filter((f) => f.type.startsWith('image/'));
    if (imgs.length > 0) {
      await loadImageFilesSource(imgs);
    }
  };

  useEffect(() => {
    if (!preloadedSource) return;
    if (preloadedSource.kind === 'doc') {
      setSourcePickerTab('vault');
      const match = documents.find((d) => d.id === preloadedSource.docId);
      if (match) selectDocumentSource(match);
    } else if (preloadedSource.kind === 'pdfBytes') {
      setSourcePickerTab('upload');
      void loadPdfBytesSource(preloadedSource.name, preloadedSource.bytes);
    } else if (preloadedSource.kind === 'images') {
      setSourcePickerTab('upload');
      void loadImageFilesSource(preloadedSource.files, preloadedSource.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preloadedSource?.key]);

  const stopGeneration = () => {
    generationRunRef.current += 1;
    setGenerating(false);
    setBatchProgress(null);
  };

  const fetchRemainingMcqBatches = async (params: {
    runId: number;
    basePack: StudyPack;
    targetDifficulty: StudyDifficulty;
    targetTotal: number;
    initialMcqs: StudyMcqQuestion[];
    compactImages: Array<{ base64: string; mimeType: string }>;
    effectiveText: string;
    totalBatchesPlanned: number;
    startingBatchIndex: number;
  }) => {
    const {
      runId,
      targetDifficulty,
      targetTotal,
      compactImages,
      effectiveText,
      totalBatchesPlanned,
    } = params;

    let currentPack = params.basePack;
    let collected = [...params.initialMcqs];
    const seenStems = new Set(collected.map((q) => stemKeyOf(q.question)));
    let batchIdx = params.startingBatchIndex;
    let consecutiveEmpty = 0;

    while (collected.length < targetTotal && consecutiveEmpty < 2) {
      if (generationRunRef.current !== runId) return;

      const remaining = targetTotal - collected.length;
      const batchSize = Math.min(BATCH_CHUNK_SIZE, Math.max(4, remaining));

      setBatchProgress({
        label: `Building ${DIFFICULTY_META[targetDifficulty].shortLabel} (Batch ${batchIdx} of ${totalBatchesPlanned})`,
        currentBatch: batchIdx,
        totalBatches: totalBatchesPlanned,
        loaded: collected.length,
        target: targetTotal,
        difficulty: targetDifficulty,
      });

      // Prevent duplicate questions both within this set and across the other difficulty sets
      const otherTierStems = Object.entries(getNormalizedDifficultySets(currentPack))
        .filter(([tier]) => tier !== targetDifficulty)
        .flatMap(([, list]) => (list || []).map((q) => q.question));

      const batchRes = await postApiJson<{ mcqs?: StudyMcqQuestion[] }>(
        '/api/study-pack/more-mcqs',
        {
          text: effectiveText,
          images: compactImages,
          title: currentPack.title || sourceTitle,
          subject: currentPack.subject,
          language: outputLanguage,
          batchSize,
          difficulty: targetDifficulty,
          examProfile,
          focusInstructions,
          existingQuestions: [...collected.map((q) => q.question), ...otherTierStems].slice(-55),
        }
      );

      if (generationRunRef.current !== runId) return;

      const incoming = Array.isArray(batchRes.mcqs) ? batchRes.mcqs : [];
      const fresh: StudyMcqQuestion[] = [];
      for (const item of incoming) {
        if (collected.length + fresh.length >= targetTotal) break;
        const key = stemKeyOf(item.question);
        if (!key || seenStems.has(key)) continue;
        seenStems.add(key);
        fresh.push(item);
      }

      if (fresh.length === 0) {
        consecutiveEmpty += 1;
      } else {
        consecutiveEmpty = 0;
        collected = [...collected, ...fresh];
        const prevSets = getNormalizedDifficultySets(currentPack);
        currentPack = {
          ...currentPack,
          mcqs: collected,
          activeDifficulty: targetDifficulty,
          difficultySets: {
            ...prevSets,
            [targetDifficulty]: collected,
          },
          generatedAt: Date.now(),
        };
        setStudyPack(currentPack);
        savePackToDocIfLinked(currentPack);
      }

      batchIdx += 1;
    }
  };

  const tryOfflineStudyFallback = async (
    targetDifficulty: StudyDifficulty,
    targetCount: number,
    mergeWithExisting = false
  ): Promise<boolean> => {
    let effectiveText = sourceText.trim();
    let lowOcrConfidence = false;

    if (!hasEnoughTextForLocalStudy(effectiveText) && sourceThumbs.length > 0) {
      try {
        const ocrRes = await runOfflineWasmOcr(sourceThumbs[0], 'ben+eng');
        effectiveText = ocrRes.text;
        lowOcrConfidence = ocrRes.isLowConfidence;
      } catch {
        // keep empty if offline WASM fails
      }
    }

    if (hasEnoughTextForLocalStudy(effectiveText) && !lowOcrConfidence) {
      const localPack = buildLocalStudyPack(
        sourceTitle,
        effectiveText,
        targetCount,
        targetDifficulty,
        examProfile
      );
      const existingSets = studyPack ? getNormalizedDifficultySets(studyPack) : {};
      const nextPack: StudyPack =
        mergeWithExisting && studyPack
          ? {
              ...studyPack,
              mcqs: localPack.mcqs,
              activeDifficulty: targetDifficulty,
              difficultySets: {
                ...existingSets,
                [targetDifficulty]: localPack.mcqs,
              },
              generatedAt: Date.now(),
            }
          : {
              ...localPack,
              difficultySets: {
                ...existingSets,
                ...(localPack.difficultySets || {}),
              },
            };
      setStudyPack(nextPack);
      setViewedDifficulty(targetDifficulty);
      resetActiveSetProgress(targetDifficulty);
      setActiveTab('quiz');
      savePackToDocIfLinked(nextPack);
      setLocalFallbackNotice(
        'Generated using Offline Study Mode (text-based) because AI Vision is temporarily unavailable.'
      );
      return true;
    }

    return false;
  };

  const handleGenerateStudyPack = async () => {
    if (!sourceText.trim() && sourceThumbs.length === 0) {
      setErrorMsg('Please select a document, paste study notes, or upload a PDF/photo first.');
      return;
    }

    const safeCount = clampMcqCount(Number(countInputText) || questionCount);
    updateQuestionCount(safeCount);

    const runId = ++generationRunRef.current;
    setGenerating(true);
    setErrorMsg(null);
    setLocalFallbackNotice(null);

    const totalBatches = Math.max(1, Math.ceil(safeCount / BATCH_CHUNK_SIZE));
    setBatchProgress({
      label: `Creating Notes + ${DIFFICULTY_META[difficulty].shortLabel} (Batch 1 of ${totalBatches})`,
      currentBatch: 1,
      totalBatches,
      loaded: 0,
      target: safeCount,
      difficulty,
    });

    try {
      const compactImages = await prepareCompactImages();
      if (generationRunRef.current !== runId) return;

      const data = await postApiJson<{
        title?: string;
        subject?: string;
        language?: string;
        examProfile?: StudyExamProfile;
        overview?: string;
        feynmanAnalogy?: string;
        masteryRoadmap?: string[];
        keyTakeaways?: string[];
        organizedNotes?: StudyPack['organizedNotes'];
        keyTerms?: StudyPack['keyTerms'];
        flashcards?: StudyPack['flashcards'];
        mcqs?: StudyMcqQuestion[];
        activeDifficulty?: StudyDifficulty;
        generatedAt?: number;
      }>('/api/study-pack', {
        text: sourceText,
        images: compactImages,
        title: sourceTitle,
        language: outputLanguage,
        questionCount: safeCount,
        difficulty,
        examProfile,
        focusInstructions,
      });

      if (generationRunRef.current !== runId) return;

      const batch1Mcqs = Array.isArray(data.mcqs) ? data.mcqs.slice(0, safeCount) : [];
      const existingSets = studyPack ? getNormalizedDifficultySets(studyPack) : {};

      const nextPack: StudyPack = {
        title: data.title || sourceTitle,
        subject: data.subject || 'Study Notes',
        language: data.language || outputLanguage,
        examProfile: data.examProfile || examProfile,
        overview: data.overview || '',
        feynmanAnalogy: data.feynmanAnalogy || '',
        masteryRoadmap: Array.isArray(data.masteryRoadmap) ? data.masteryRoadmap : [],
        keyTakeaways: Array.isArray(data.keyTakeaways) ? data.keyTakeaways : [],
        organizedNotes: Array.isArray(data.organizedNotes) ? data.organizedNotes : [],
        keyTerms: Array.isArray(data.keyTerms) ? data.keyTerms : [],
        flashcards: Array.isArray(data.flashcards) ? data.flashcards : [],
        mcqs: batch1Mcqs,
        activeDifficulty: difficulty,
        difficultySets: {
          ...existingSets,
          [difficulty]: batch1Mcqs,
        },
        cheatSheet: studyPack?.cheatSheet,
        generatedAt: data.generatedAt || Date.now(),
      };

      setStudyPack(nextPack);
      setViewedDifficulty(difficulty);
      setCountdownTotalSec(Math.max(300, safeCount * 60));
      resetActiveSetProgress(difficulty);
      setRevisedSections({});
      setMasteredTerms({});
      setChapterMentorHistory([]);
      setActiveTab('overview');
      setQuizSubMode('mcq');
      savePackToDocIfLinked(nextPack);

      if (batch1Mcqs.length < safeCount) {
        const effectiveText =
          sourceText.trim() || synthesizeContextFromPack(nextPack);
        await fetchRemainingMcqBatches({
          runId,
          basePack: nextPack,
          targetDifficulty: difficulty,
          targetTotal: safeCount,
          initialMcqs: batch1Mcqs,
          compactImages,
          effectiveText,
          totalBatchesPlanned: totalBatches,
          startingBatchIndex: 2,
        });
      }
    } catch (err) {
      if (generationRunRef.current !== runId) return;

      if (isOfflineFallbackCandidate(err)) {
        const worked = await tryOfflineStudyFallback(difficulty, safeCount, false);
        if (worked) return;

        setErrorMsg(
          'AI Vision requires GEMINI_API_KEY in AI Studio Settings > Secrets, and this handwritten/scanned image could not be reliably converted offline.'
        );
        return;
      }

      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to generate study notes and MCQs.'
      );
    } finally {
      if (generationRunRef.current === runId) {
        setGenerating(false);
        setBatchProgress(null);
      }
    }
  };

  const handleGenerateDifficultySet = async (
    targetDifficulty: StudyDifficulty,
    targetCountRaw: number,
    appendToExisting = false
  ) => {
    if (!studyPack) {
      setDifficulty(targetDifficulty);
      updateQuestionCount(targetCountRaw);
      await handleGenerateStudyPack();
      return;
    }

    const existingSets = getNormalizedDifficultySets(studyPack);
    const baseMcqs = appendToExisting ? existingSets[targetDifficulty] || [] : [];
    const targetTotal = appendToExisting
      ? Math.min(100, baseMcqs.length + Math.max(5, targetCountRaw))
      : clampMcqCount(targetCountRaw);

    if (appendToExisting && baseMcqs.length >= 100) {
      setErrorMsg('Maximum 100 MCQs per difficulty set reached.');
      return;
    }

    const runId = ++generationRunRef.current;
    setGenerating(true);
    setErrorMsg(null);
    setLocalFallbackNotice(null);

    const needed = Math.max(1, targetTotal - baseMcqs.length);
    const totalBatches = Math.max(1, Math.ceil(needed / BATCH_CHUNK_SIZE));

    setBatchProgress({
      label: `${appendToExisting ? 'Expanding' : 'Generating'} ${DIFFICULTY_META[targetDifficulty].shortLabel}`,
      currentBatch: 1,
      totalBatches,
      loaded: baseMcqs.length,
      target: targetTotal,
      difficulty: targetDifficulty,
    });

    try {
      const compactImages = await prepareCompactImages();
      if (generationRunRef.current !== runId) return;

      const effectiveText =
        sourceText.trim() || synthesizeContextFromPack(studyPack);

      if (!appendToExisting) {
        resetActiveSetProgress(targetDifficulty);
      }
      setViewedDifficulty(targetDifficulty);
      setCountdownTotalSec(Math.max(300, targetTotal * 60));
      setActiveTab('quiz');
      setQuizSubMode('mcq');

      await fetchRemainingMcqBatches({
        runId,
        basePack: studyPack,
        targetDifficulty,
        targetTotal,
        initialMcqs: baseMcqs,
        compactImages,
        effectiveText,
        totalBatchesPlanned: totalBatches,
        startingBatchIndex: 1,
      });
    } catch (err) {
      if (generationRunRef.current !== runId) return;
      if (isOfflineFallbackCandidate(err) && !appendToExisting) {
        const worked = await tryOfflineStudyFallback(targetDifficulty, targetTotal, true);
        if (worked) return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to generate MCQ difficulty set.'
      );
    } finally {
      if (generationRunRef.current === runId) {
        setGenerating(false);
        setBatchProgress(null);
      }
    }
  };

  const handleGenerateCheatSheet = async () => {
    if (!studyPack) return;
    setCheatSheetLoading(true);
    setErrorMsg(null);
    try {
      const compactImages = await prepareCompactImages();
      const effectiveText =
        sourceText.trim() || synthesizeContextFromPack(studyPack);
      const sheet = await postApiJson<StudyCheatSheet>('/api/study-pack/cheat-sheet', {
        text: effectiveText,
        images: compactImages,
        title: studyPack.title,
        subject: studyPack.subject,
        language: outputLanguage,
      });
      const updatedPack: StudyPack = {
        ...studyPack,
        cheatSheet: sheet,
      };
      setStudyPack(updatedPack);
      savePackToDocIfLinked(updatedPack);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to build Exam Cheat Sheet.'
      );
    } finally {
      setCheatSheetLoading(false);
    }
  };

  const handleAskChapterMentor = async (customPrompt?: string) => {
    const questionText = (customPrompt ?? chapterMentorInput).trim();
    if (!questionText) return;
    setChapterMentorOpen(true);
    setChapterMentorLoading(true);
    setErrorMsg(null);

    const userMsg: ChapterMentorMessage = {
      id: `cm-s-${Date.now()}`,
      role: 'student',
      text: questionText,
      timestamp: Date.now(),
    };
    const prevHistory = chapterMentorHistory;
    setChapterMentorHistory((prev) => [...prev, userMsg]);
    if (!customPrompt) setChapterMentorInput('');

    try {
      const studyContext = studyPack
        ? sourceText.trim().slice(0, 12000) || synthesizeContextFromPack(studyPack)
        : sourceText.trim().slice(0, 12000);
      const res = await postApiJson<{
        answer: string;
        followUpSuggestions?: string[];
      }>('/api/study-pack/ask-chapter', {
        question: questionText,
        title: studyPack?.title || sourceTitle,
        subject: studyPack?.subject || 'University Course',
        studyContext,
        conversationHistory: prevHistory.slice(-8).map((m) => ({
          role: m.role === 'student' ? 'student' : 'mentor',
          text: m.text,
        })),
        examProfile,
        language: outputLanguage,
      });

      const mentorMsg: ChapterMentorMessage = {
        id: `cm-m-${Date.now() + 1}`,
        role: 'mentor',
        text: res.answer,
        followUpSuggestions: Array.isArray(res.followUpSuggestions)
          ? res.followUpSuggestions.slice(0, 3)
          : [],
        timestamp: Date.now(),
      };
      setChapterMentorHistory((prev) => [...prev, mentorMsg]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Professor Mentor could not respond.'
      );
    } finally {
      setChapterMentorLoading(false);
    }
  };

  const handleAskMentorFromExam = (prompt: string) => {
    if (studyPack) {
      setActiveTab('overview');
    } else {
      setShowStandaloneExamHall(false);
    }
    void handleAskChapterMentor(prompt);
  };

  const handleAskAiTutor = async (
    q: StudyMcqQuestion,
    followUpPrompt?: string
  ) => {
    if (!studyPack) return;
    setTutorOpenMap((prev) => ({ ...prev, [q.id]: true }));
    setTutorLoadingMap((prev) => ({ ...prev, [q.id]: true }));

    const existingThread: TutorMessage[] =
      q.tutorThread && q.tutorThread.length > 0
        ? q.tutorThread
        : q.aiDeepDive
        ? [
            {
              id: `legacy-${q.id}`,
              role: 'tutor',
              text: q.aiDeepDive,
              timestamp: Date.now(),
            },
          ]
        : [];

    try {
      const chosenIdx = selectedAnswers[q.id];
      const studyContext =
        sourceText.trim().slice(0, 4500) || synthesizeContextFromPack(studyPack);
      const res = await postApiJson<{ tutorReply: string }>(
        '/api/study-pack/explain-mcq',
        {
          question: q.question,
          options: q.options,
          correctIndex: q.correctIndex,
          chosenIndex: chosenIdx,
          explanation: q.explanation,
          followUpPrompt: followUpPrompt || '',
          conversationHistory: existingThread.map((m) => ({
            role: m.role,
            text: m.text,
          })),
          studyContext,
          language: outputLanguage,
        }
      );

      const nextMessages: TutorMessage[] = [...existingThread];
      if (followUpPrompt?.trim()) {
        nextMessages.push({
          id: `st-${Date.now()}`,
          role: 'student',
          text: followUpPrompt.trim(),
          timestamp: Date.now(),
        });
      }
      nextMessages.push({
        id: `tu-${Date.now() + 1}`,
        role: 'tutor',
        text: res.tutorReply,
        timestamp: Date.now(),
      });

      const updatedSet = activeSetMcqs.map((item) =>
        item.id === q.id
          ? {
              ...item,
              aiDeepDive: res.tutorReply,
              tutorThread: nextMessages,
            }
          : item
      );
      const updatedPack: StudyPack = {
        ...studyPack,
        mcqs: updatedSet,
        difficultySets: {
          ...difficultySets,
          [viewedDifficulty]: updatedSet,
        },
      };
      setStudyPack(updatedPack);
      savePackToDocIfLinked(updatedPack);
      if (followUpPrompt) {
        setTutorInputs((prev) => ({ ...prev, [q.id]: '' }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI Tutor could not respond.');
    } finally {
      setTutorLoadingMap((prev) => ({ ...prev, [q.id]: false }));
    }
  };

  const handleSelectDifficultyTab = (tier: StudyDifficulty) => {
    setViewedDifficulty(tier);
    setQuestionFilter('all');
    setTopicFilter(null);
    setCurrentPage(1);
    setFocusIndex(0);
    setExamElapsedSec(0);
    if (studyPack && difficultySets[tier] && difficultySets[tier]!.length > 0) {
      const updatedPack: StudyPack = {
        ...studyPack,
        activeDifficulty: tier,
        mcqs: difficultySets[tier]!,
      };
      setCountdownTotalSec(Math.max(300, difficultySets[tier]!.length * 60));
      setStudyPack(updatedPack);
      savePackToDocIfLinked(updatedPack);
    }
  };

  const handleShuffleActiveSet = () => {
    if (!studyPack || activeSetMcqs.length < 2) return;
    const shuffled = [...activeSetMcqs];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const updatedPack: StudyPack = {
      ...studyPack,
      mcqs: shuffled,
      activeDifficulty: viewedDifficulty,
      difficultySets: {
        ...difficultySets,
        [viewedDifficulty]: shuffled,
      },
    };
    setStudyPack(updatedPack);
    setCurrentPage(1);
    setFocusIndex(0);
    savePackToDocIfLinked(updatedPack);
  };

  const recordAnswer = (qId: string, optIdx: number) => {
    setAnswersBySet((prev) => ({
      ...prev,
      [viewedDifficulty]: {
        ...(prev[viewedDifficulty] || {}),
        [qId]: optIdx,
      },
    }));
    setAnswerOrderBySet((prev) => {
      const existing = prev[viewedDifficulty] || [];
      if (existing.includes(qId)) return prev;
      return {
        ...prev,
        [viewedDifficulty]: [...existing, qId],
      };
    });
  };

  const toggleManualEliminateOption = (qId: string, optIdx: number) => {
    setEliminatedMap((prev) => {
      const curr = prev[qId] || [];
      const next = curr.includes(optIdx)
        ? curr.filter((i) => i !== optIdx)
        : [...curr, optIdx];
      return { ...prev, [qId]: next };
    });
  };

  const paginatedMcqs = useMemo(() => {
    if (displayedMcqs.length <= PAGE_SIZE) return displayedMcqs;
    const start = (safePage - 1) * PAGE_SIZE;
    return displayedMcqs.slice(start, start + PAGE_SIZE);
  }, [displayedMcqs, safePage]);

  const quizStats = useMemo(() => {
    if (activeSetMcqs.length === 0) {
      return {
        answered: 0,
        correct: 0,
        wrong: 0,
        total: 0,
        pct: 0,
        netScore: 0,
        streak: 0,
        avgPaceSec: 0,
      };
    }
    let answered = 0;
    let correct = 0;
    let wrong = 0;
    let totalTrackedSec = 0;
    let trackedCount = 0;

    for (const q of activeSetMcqs) {
      if (selectedAnswers[q.id] !== undefined) {
        answered += 1;
        if (selectedAnswers[q.id] === q.correctIndex) {
          correct += 1;
        } else {
          wrong += 1;
        }
        if (questionSeconds[q.id]) {
          totalTrackedSec += questionSeconds[q.id];
          trackedCount += 1;
        }
      }
    }

    // Compute current active streak in answer order
    let streak = 0;
    const order = answerOrderBySet[viewedDifficulty] || [];
    const byId = new Map(activeSetMcqs.map((q) => [q.id, q]));
    if (checkingMode === 'instant' || isCurrentSubmitted) {
      for (let i = order.length - 1; i >= 0; i--) {
        const q = byId.get(order[i]);
        if (!q) continue;
        if (selectedAnswers[q.id] === q.correctIndex) {
          streak += 1;
        } else {
          break;
        }
      }
    }

    const total = activeSetMcqs.length;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const netScore = Number((correct - wrong * negativeMarking).toFixed(2));
    const avgPaceSec = trackedCount > 0 ? Math.round(totalTrackedSec / trackedCount) : 0;
    return { answered, correct, wrong, total, pct, netScore, streak, avgPaceSec };
  }, [
    activeSetMcqs,
    selectedAnswers,
    negativeMarking,
    questionSeconds,
    answerOrderBySet,
    viewedDifficulty,
    checkingMode,
    isCurrentSubmitted,
  ]);

  const performanceBreakdown = useMemo(() => {
    const byDifficulty: Record<'easy' | 'medium' | 'hard', { total: number; answered: number; correct: number }> = {
      easy: { total: 0, answered: 0, correct: 0 },
      medium: { total: 0, answered: 0, correct: 0 },
      hard: { total: 0, answered: 0, correct: 0 },
    };
    const byTopic = new Map<string, { total: number; answered: number; correct: number }>();

    for (const q of activeSetMcqs) {
      byDifficulty[q.difficulty].total += 1;
      const topicEntry = byTopic.get(q.topic) || { total: 0, answered: 0, correct: 0 };
      topicEntry.total += 1;

      const ans = selectedAnswers[q.id];
      if (ans !== undefined) {
        byDifficulty[q.difficulty].answered += 1;
        topicEntry.answered += 1;
        if (ans === q.correctIndex) {
          byDifficulty[q.difficulty].correct += 1;
          topicEntry.correct += 1;
        }
      }
      byTopic.set(q.topic, topicEntry);
    }

    const topTopics = Array.from(byTopic.entries())
      .map(([topic, stats]) => ({ topic, ...stats }))
      .slice(0, 6);

    const weakestTopic = topTopics
      .filter((t) => t.answered > 0 && t.correct < t.answered)
      .sort((a, b) => a.correct / a.answered - b.correct / b.answered)[0];

    return { byDifficulty, topTopics, weakestTopic };
  }, [activeSetMcqs, selectedAnswers]);

  const missedQuestionIds = useMemo(() => {
    return activeSetMcqs
      .filter(
        (q) =>
          selectedAnswers[q.id] !== undefined &&
          selectedAnswers[q.id] !== q.correctIndex
      )
      .map((q) => q.id);
  }, [activeSetMcqs, selectedAnswers]);

  const handleConvertMissedToFlashcards = () => {
    if (!studyPack || missedQuestionIds.length === 0) return;
    const existingFronts = new Set(
      studyPack.flashcards.map((f) => f.front.trim().toLowerCase())
    );
    const missedCards: StudyFlashcard[] = [];
    for (const q of activeSetMcqs) {
      if (!missedQuestionIds.includes(q.id)) continue;
      if (existingFronts.has(q.question.trim().toLowerCase())) continue;
      const ans = q.options[q.correctIndex] || '';
      missedCards.push({
        front: q.question,
        back: `${ans}${q.explanation ? ` — ${q.explanation}` : ''}`,
      });
    }
    if (missedCards.length === 0) {
      setMissedAddedToast('All missed questions are already in your flashcard deck.');
      setTimeout(() => setMissedAddedToast(null), 2600);
      return;
    }
    const updatedPack: StudyPack = {
      ...studyPack,
      flashcards: [...missedCards, ...studyPack.flashcards],
    };
    setStudyPack(updatedPack);
    setDeckOrder(null);
    setFlashIdx(0);
    setFlashFlipped(false);
    savePackToDocIfLinked(updatedPack);
    setMissedAddedToast(`Added ${missedCards.length} missed question(s) to Flashcards.`);
    setTimeout(() => setMissedAddedToast(null), 2600);
  };

  // Ordered flashcard indices (supports Shuffle + "Again" spaced re-queue)
  const effectiveCardOrder = useMemo(() => {
    const len = studyPack?.flashcards.length || 0;
    if (len === 0) return [];
    if (deckOrder && deckOrder.length >= len) return deckOrder;
    return Array.from({ length: len }, (_, i) => i);
  }, [studyPack?.flashcards.length, deckOrder]);

  const masteredCount = useMemo(
    () => Object.values(cardRatings).filter((r) => r === 'mastered').length,
    [cardRatings]
  );

  const handleRateFlashcard = (
    rating: FlashcardRating,
    safeSlot: number,
    realIdx: number
  ) => {
    setCardRatings((prev) => ({
      ...prev,
      [realIdx]: rating,
    }));

    if (rating === 'again' && effectiveCardOrder.length > 1) {
      // Re-insert the forgotten card 3 positions ahead (true active-recall spacing)
      const nextQueue = [...effectiveCardOrder];
      const insertAt = Math.min(nextQueue.length, safeSlot + 4);
      if (nextQueue[insertAt] !== realIdx && nextQueue.length < 60) {
        nextQueue.splice(insertAt, 0, realIdx);
        setDeckOrder(nextQueue);
      }
      if (safeSlot < nextQueue.length - 1) {
        setFlashIdx(safeSlot + 1);
        setFlashFlipped(false);
      }
      return;
    }

    if (safeSlot < effectiveCardOrder.length - 1) {
      setFlashIdx(safeSlot + 1);
      setFlashFlipped(false);
    }
  };

  // Keyboard shortcuts for Focus Exam Mode & Flashcards
  useEffect(() => {
    if (activeTab !== 'quiz' || !studyPack) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (quizSubMode === 'flashcards' && effectiveCardOrder.length > 0) {
        const safeSlot = Math.min(flashIdx, effectiveCardOrder.length - 1);
        const realIdx = effectiveCardOrder[safeSlot] ?? 0;
        if (e.code === 'Space') {
          e.preventDefault();
          setFlashFlipped((f) => !f);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setFlashIdx((i) => Math.min(effectiveCardOrder.length - 1, i + 1));
          setFlashFlipped(false);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setFlashIdx((i) => Math.max(0, i - 1));
          setFlashFlipped(false);
        } else if (e.key === '1') {
          e.preventDefault();
          handleRateFlashcard('again', safeSlot, realIdx);
        } else if (e.key === '2') {
          e.preventDefault();
          handleRateFlashcard('good', safeSlot, realIdx);
        } else if (e.key === '3') {
          e.preventDefault();
          handleRateFlashcard('mastered', safeSlot, realIdx);
        }
        return;
      }

      if (quizSubMode === 'mcq' && quizLayoutMode === 'focus' && displayedMcqs.length > 0) {
        const q = displayedMcqs[safeFocusIdx];
        if (!q) return;
        const chosenIdx = selectedAnswers[q.id];
        const locked =
          checkingMode === 'instant' ? chosenIdx !== undefined : isCurrentSubmitted;

        if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'n') {
          e.preventDefault();
          setFocusIndex((i) => Math.min(displayedMcqs.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'p') {
          e.preventDefault();
          setFocusIndex((i) => Math.max(0, i - 1));
        } else if (e.key.toLowerCase() === 'h') {
          e.preventDefault();
          setShownHints((prev) => ({ ...prev, [q.id]: !prev[q.id] }));
        } else if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setFlaggedBySet((prev) => ({
            ...prev,
            [viewedDifficulty]: {
              ...(prev[viewedDifficulty] || {}),
              [q.id]: !flaggedQuestions[q.id],
            },
          }));
        } else if (!locked) {
          const keyMap: Record<string, number> = {
            '1': 0,
            '2': 1,
            '3': 2,
            '4': 3,
            a: 0,
            b: 1,
            c: 2,
            d: 3,
          };
          const optIdx = keyMap[e.key.toLowerCase()];
          if (optIdx !== undefined && optIdx < q.options.length) {
            const elim = eliminatedMap[q.id] || [];
            if (!elim.includes(optIdx)) {
              e.preventDefault();
              recordAnswer(q.id, optIdx);
            }
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const jumpToQuestionIndex = (globalIdx: number) => {
    if (quizLayoutMode === 'focus') {
      setFocusIndex(globalIdx);
      return;
    }
    const targetPage = Math.floor(globalIdx / PAGE_SIZE) + 1;
    setCurrentPage(targetPage);
    window.setTimeout(() => {
      const el = document.getElementById(`mcq-card-${globalIdx}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const renderMcqCard = (q: StudyMcqQuestion, globalIdx: number, totalCount: number) => {
    const chosenIdx = selectedAnswers[q.id];
    const hasAnswered = chosenIdx !== undefined;
    const showFeedback = checkingMode === 'instant' ? hasAnswered : isCurrentSubmitted;
    const isRight = hasAnswered && chosenIdx === q.correctIndex;
    const isFlagged = !!flaggedQuestions[q.id];
    const hintVisible = !!shownHints[q.id];
    const eliminated = eliminatedMap[q.id] || [];
    const tutorOpen = !!tutorOpenMap[q.id];
    const tutorLoading = !!tutorLoadingMap[q.id];
    const styleLabel = q.questionType ? QUESTION_STYLE_LABELS[q.questionType] : null;
    const timeSpent = questionSeconds[q.id] || 0;

    const thread: TutorMessage[] =
      q.tutorThread && q.tutorThread.length > 0
        ? q.tutorThread
        : q.aiDeepDive
        ? [
            {
              id: `legacy-${q.id}`,
              role: 'tutor',
              text: q.aiDeepDive,
              timestamp: 0,
            },
          ]
        : [];

    return (
      <div
        key={q.id}
        id={`mcq-card-${globalIdx}`}
        className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4"
      >
        {/* Clean unboxed typographic metadata row + action affordances */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 flex-1 min-w-[220px]">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                Q{globalIdx + 1}/{totalCount}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {q.topic}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={`capitalize font-semibold ${
                  q.difficulty === 'easy'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : q.difficulty === 'hard'
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-sky-700 dark:text-sky-400'
                }`}
              >
                {q.difficulty}
              </span>
              {styleLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{styleLabel}</span>
                </>
              )}
              {q.bloomLevel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{q.bloomLevel}</span>
                </>
              )}
              {timeSpent > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{timeSpent}s</span>
                </>
              )}
            </div>
            <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug whitespace-pre-line">
              {q.question}
            </h4>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!showFeedback && !hasAnswered && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setShownHints((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                  }
                  title="Reveal conceptual hint (Shortcut: H)"
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    hintVisible
                      ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-400 text-amber-700 dark:text-amber-300'
                      : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-500'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Hint</span>
                </button>

                {q.options.length >= 4 && eliminated.length === 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setEliminatedMap((prev) => ({
                        ...prev,
                        [q.id]: computeEliminatedOptions(q),
                      }))
                    }
                    title="50/50 Lifeline: remove 2 incorrect options"
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
                  >
                    50/50
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() =>
                setFlaggedBySet((prev) => ({
                  ...prev,
                  [viewedDifficulty]: {
                    ...(prev[viewedDifficulty] || {}),
                    [q.id]: !isFlagged,
                  },
                }))
              }
              title={isFlagged ? 'Remove flag (F)' : 'Flag for review (F)'}
              className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                isFlagged
                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-400 text-amber-600 dark:text-amber-300'
                  : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-400 hover:text-amber-500'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
            </button>

            {showFeedback && hasAnswered && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border whitespace-nowrap ${
                  isRight
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                }`}
              >
                {isRight ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Correct</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Incorrect</span>
                  </>
                )}
              </span>
            )}
          </div>
        </div>

        {/* Conceptual Hint Drawer */}
        {hintVisible && !showFeedback && (
          <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>Hint:</strong>{' '}
              {q.hint || `Focus on the core rule of ${q.topic} in your study notes.`}
            </span>
          </div>
        )}

        {/* Options Grid with Manual Strike-Through Elimination */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {q.options.map((opt, optIdx) => {
            const letter = String.fromCharCode(65 + optIdx);
            const isChosen = chosenIdx === optIdx;
            const isCorrectOpt = optIdx === q.correctIndex;
            const isEliminated = !showFeedback && eliminated.includes(optIdx);
            const canInteract =
              !showFeedback && !(checkingMode === 'instant' && hasAnswered);

            let optStyle =
              'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200 hover:border-teal-500';
            if (isEliminated) {
              optStyle =
                'border-stone-200/60 dark:border-slate-800 bg-stone-100/60 dark:bg-[#0b0f17] text-slate-400 dark:text-slate-600 line-through opacity-55';
            } else if (showFeedback) {
              if (isCorrectOpt) {
                optStyle =
                  'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-100';
              } else if (isChosen) {
                optStyle =
                  'border-rose-500 bg-rose-50/90 dark:bg-rose-950/50 text-rose-900 dark:text-rose-100';
              } else {
                optStyle =
                  'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622]/60 text-slate-500 dark:text-slate-400';
              }
            } else if (isChosen) {
              optStyle =
                'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-100';
            }

            return (
              <div
                key={optIdx}
                className={`rounded-xl border flex items-stretch transition-colors ${optStyle}`}
              >
                <button
                  type="button"
                  disabled={
                    isEliminated ||
                    (checkingMode === 'instant' ? hasAnswered : isCurrentSubmitted)
                  }
                  onClick={() => recordAnswer(q.id, optIdx)}
                  className="flex-1 p-3.5 text-left text-xs sm:text-sm flex items-start gap-2.5 cursor-pointer disabled:cursor-default"
                >
                  <span className="w-5 h-5 rounded-md border border-current/25 flex items-center justify-center font-mono text-[11px] font-bold shrink-0 mt-0.5">
                    {letter}
                  </span>
                  <span className="flex-1 leading-snug">{opt}</span>
                  {showFeedback && isCorrectOpt && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  {showFeedback && isChosen && !isCorrectOpt && (
                    <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  )}
                </button>
                {canInteract && !isChosen && (
                  <button
                    type="button"
                    onClick={() => toggleManualEliminateOption(q.id, optIdx)}
                    title={
                      isEliminated
                        ? 'Restore option'
                        : 'Strike out option (rule out distractor)'
                    }
                    className="px-2.5 border-l border-stone-200/70 dark:border-slate-800 text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Explanation + Source Proof + Multi-Turn AI Tutor */}
        {showFeedback && (
          <div className="space-y-2.5 pt-1">
            {(q.explanation || q.sourceProof) && (
              <div className="p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <span className="font-semibold text-teal-700 dark:text-teal-400">
                      Explanation:{' '}
                    </span>
                    {q.explanation}
                  </div>
                  <button
                    type="button"
                    disabled={tutorLoading}
                    onClick={() => {
                      if (thread.length > 0 && !tutorOpen) {
                        setTutorOpenMap((prev) => ({ ...prev, [q.id]: true }));
                      } else if (tutorOpen) {
                        setTutorOpenMap((prev) => ({ ...prev, [q.id]: false }));
                      } else {
                        void handleAskAiTutor(q);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-teal-500/40 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-950/70 text-xs font-semibold text-teal-700 dark:text-teal-300 flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    {tutorLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <MessageSquare className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {thread.length > 0
                        ? tutorOpen
                          ? 'Hide Tutor'
                          : `Show Tutor (${thread.length})`
                        : 'Ask AI Tutor: Why?'}
                    </span>
                  </button>
                </div>

                {q.sourceProof && (
                  <div className="pt-2 border-t border-stone-200/70 dark:border-slate-800 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <Quote className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-slate-800 dark:text-slate-200">
                        Proof in Notes:
                      </strong>{' '}
                      &ldquo;{q.sourceProof}&rdquo;
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Multi-Turn AI Concept Tutor Drawer */}
            {tutorOpen && (
              <div className="p-4 rounded-xl border border-teal-500/35 bg-white dark:bg-[#111622] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-teal-700 dark:text-teal-300">
                    <Brain className="w-4 h-4" />
                    <span>1-on-1 Concept Tutor</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      {
                        label: 'Explain in বাংলা',
                        prompt:
                          'Explain this clearly in natural Bengali (বাংলা) with a quick memory trick.',
                      },
                      {
                        label: 'Why Traps Fail',
                        prompt:
                          'Explain why each incorrect option is a trap or scientifically wrong.',
                      },
                      {
                        label: 'Memory Trick',
                        prompt: 'Give me a memorable 1-line mnemonic or shortcut for this.',
                      },
                      {
                        label: 'Check Me',
                        prompt:
                          'Ask me 1 quick follow-up twist question on this concept to verify I really understood it.',
                      },
                    ].map((quick) => (
                      <button
                        key={quick.label}
                        type="button"
                        disabled={tutorLoading}
                        onClick={() => void handleAskAiTutor(q, quick.prompt)}
                        className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] hover:border-teal-500 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {quick.label}
                      </button>
                    ))}
                  </div>
                </div>

                {thread.length > 0 && (
                  <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-1">
                    {thread.map((msg) => (
                      <div
                        key={msg.id}
                        className={`p-3 rounded-xl text-xs sm:text-sm leading-relaxed whitespace-pre-line ${
                          msg.role === 'student'
                            ? 'bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 text-teal-950 dark:text-teal-100 ml-6'
                            : 'bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <div className="text-[10px] font-mono font-bold uppercase tracking-wider mb-1 text-slate-400">
                          {msg.role === 'student' ? 'You' : 'Mentor'}
                        </div>
                        {msg.text}
                      </div>
                    ))}
                  </div>
                )}

                {tutorLoading && (
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 py-1.5">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                    <span>Thinking through the concept...</span>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = (tutorInputs[q.id] || '').trim();
                    if (!text || tutorLoading) return;
                    void handleAskAiTutor(q, text);
                  }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    type="text"
                    value={tutorInputs[q.id] || ''}
                    onChange={(e) =>
                      setTutorInputs((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    placeholder="Ask a follow-up (e.g. Why isn't B correct? / সহজ বাংলায় বুঝিয়ে দাও)..."
                    className="flex-1 px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-teal-600"
                  />
                  <button
                    type="submit"
                    disabled={tutorLoading || !(tutorInputs[q.id] || '').trim()}
                    className="px-3 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Ask</span>
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const revisedCount = useMemo(
    () => Object.values(revisedSections).filter(Boolean).length,
    [revisedSections]
  );
  const masteredTermsCount = useMemo(
    () => Object.values(masteredTerms).filter(Boolean).length,
    [masteredTerms]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-12 space-y-6">
      {/* Clean Student Study with AI Hero */}
      <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] items-stretch">
        <div className="p-5 sm:p-7 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">
              Study with AI · 1st Year 2nd Semester &amp; Personal Notes
            </div>
            <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight leading-tight flex items-start gap-2.5">
              <GraduationCap className="w-7 h-7 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
              <span>Easy Study Studio — Course Notes, MCQ, Written &amp; Viva</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
              Step 1: Pick a 1st Year 2nd Semester course topic (or upload your own PDF/Notes). Step 2: Generate study notes &amp; MCQ, or jump straight into Written Exam (লিখিত) and Viva Board (মৌখিক) with instant AI grading.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-stone-200/80 dark:border-slate-800/80 text-xs">
            <div className="p-2.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-white">1. Pick Topic</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">1-2 Courses or PDF</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-white">2. Practice</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Notes, MCQ &amp; Mentor</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800">
              <div className="font-bold text-slate-900 dark:text-white">3. Exam &amp; Viva</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">AI Khata &amp; Viva Grade</div>
            </div>
          </div>
        </div>

        <div className="relative min-h-[190px] lg:min-h-full bg-slate-900 overflow-hidden border-t lg:border-t-0 lg:border-l border-stone-200 dark:border-slate-800">
          <img
            src="/src/assets/images/study_ai_academy_1796666831233.jpg"
            alt="University study desk with structured notes, textbook diagrams, and tablet"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent flex flex-col justify-end p-5">
            <div className="text-[11px] font-medium text-teal-300">
              Active Study Topic
            </div>
            <div className="text-sm font-bold text-white truncate mt-0.5">
              {sourceTitle}
            </div>
            <div className="text-[11px] text-slate-200 mt-1 tabular-nums">
              {sourceKindLabel} · {totalUniqueMcqCount} Saved MCQs
            </div>
          </div>
        </div>
      </section>

      {/* STEP 1: CLEAN 3-TAB SOURCE PICKER (1st Year 2nd Sem Courses · My Vault Docs · Upload/Paste) */}
      <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              Step 1 · Choose Study Material
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pick a 1st Year 2nd Semester syllabus topic, select a saved ScanDesk note, or upload your own PDF/photo.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-200/70 dark:bg-[#111827] border border-stone-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setSourcePickerTab('semester')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                sourcePickerTab === 'semester'
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              1st Year 2nd Sem Courses
            </button>
            <button
              type="button"
              onClick={() => setSourcePickerTab('vault')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                sourcePickerTab === 'vault'
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              My Vault Docs ({documents.length})
            </button>
            <button
              type="button"
              onClick={() => setSourcePickerTab('upload')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                sourcePickerTab === 'upload'
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Upload / Custom Topic
            </button>
          </div>
        </div>

        {/* TAB A: 1ST YEAR 2ND SEMESTER COURSES & TOPICS */}
        {sourcePickerTab === 'semester' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {FIRST_YEAR_SECOND_SEM_COURSES.map((course) => {
                const isSelected = activeSemesterCourse.id === course.id && !selectedDocId;
                return (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => selectSemesterCourseAndTopic(course, course.topics[0])}
                    className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all ${
                      isSelected
                        ? 'border-teal-600 bg-white dark:bg-[#111827] ring-1 ring-teal-500/30'
                        : 'border-stone-200 dark:border-slate-800 bg-white/70 dark:bg-[#111622] hover:border-teal-500/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-teal-700 dark:text-teal-400">
                        {course.code}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {course.topics.length} Topics
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mt-0.5 line-clamp-1">
                      {course.title}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                      {course.summary}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Topics for Selected Course */}
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  {activeSemesterCourse.code} · Select a Topic or Whole Course:
                </div>
                <button
                  type="button"
                  onClick={() => setShowTopicContentPreview((v) => !v)}
                  className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  {showTopicContentPreview ? 'Hide Topic Notes Preview' : 'Read Topic Notes Preview'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {activeSemesterCourse.topics.map((topic) => {
                  const active = selectedTopicId === topic.id && !selectedDocId;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      onClick={() => selectSemesterCourseAndTopic(activeSemesterCourse, topic)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors text-left ${
                        active
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-slate-800 dark:text-slate-200 hover:border-teal-500'
                      }`}
                    >
                      {topic.title}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => selectSemesterCourseAndTopic(activeSemesterCourse, 'ALL')}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                    selectedTopicId === 'ALL' && !selectedDocId
                      ? 'border-teal-600 bg-teal-600 text-white'
                      : 'border-dashed border-teal-500/60 bg-teal-50/40 dark:bg-teal-950/20 text-teal-800 dark:text-teal-300 hover:border-teal-600'
                  }`}
                >
                  Full Course (All Topics)
                </button>
              </div>

              {/* Clean Preview of Topic Key Points & Content */}
              {showTopicContentPreview && activeSemesterTopic && selectedTopicId !== 'ALL' && (
                <div className="p-3.5 rounded-xl bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200/80 dark:border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {activeSemesterTopic.title}
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeSemesterTopic.shortDesc}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {activeSemesterTopic.keyPoints.map((kp, i) => (
                      <div
                        key={i}
                        className="text-xs text-slate-700 dark:text-slate-300 flex items-start gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                        <span>{kp}</span>
                      </div>
                    ))}
                  </div>
                  <details className="text-xs text-slate-600 dark:text-slate-400">
                    <summary className="cursor-pointer font-semibold text-teal-700 dark:text-teal-400 hover:underline">
                      View Full Topic Study Content ({activeSemesterTopic.content.split(/\s+/).length} words)
                    </summary>
                    <pre className="mt-2 p-3 rounded-lg bg-white dark:bg-[#111622] border border-stone-200 dark:border-slate-800 whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                      {activeSemesterTopic.content}
                    </pre>
                  </details>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB B: MY SCANDESK VAULT DOCS */}
        {sourcePickerTab === 'vault' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {documents.length === 0 ? (
              <div className="col-span-full p-5 rounded-xl border border-dashed border-stone-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                No documents in your ScanDesk Vault yet. Scan a notebook or upload a PDF in the Upload tab!
              </div>
            ) : (
              documents.map((doc) => {
                const active = selectedDocId === doc.id;
                const thumb = doc.pages[0]?.processedUrl;
                const docSetCount = doc.studyPack
                  ? Object.values(getNormalizedDifficultySets(doc.studyPack)).reduce(
                      (acc, list) => acc + (list?.length || 0),
                      0
                    )
                  : 0;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => selectDocumentSource(doc)}
                    className={`flex items-center gap-3 p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      active
                        ? 'border-teal-600 dark:border-teal-500 bg-teal-50/70 dark:bg-teal-950/40'
                        : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] hover:border-teal-500'
                    }`}
                  >
                    {thumb && (
                      <img
                        src={thumb}
                        alt={doc.title}
                        referrerPolicy="no-referrer"
                        className="w-10 h-12 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {doc.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {doc.pages.length} page(s) · {doc.category}
                        {doc.studyPack ? ` · ${docSetCount} MCQs Ready` : ''}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* TAB C: UPLOAD PDF/PHOTOS OR ENTER ANY CUSTOM TOPIC */}
        {sourcePickerTab === 'upload' && (
          <div className="p-4 rounded-xl bg-white dark:bg-[#111622] border border-stone-200 dark:border-slate-800 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
              >
                <Upload className="w-4 h-4" />
                <span>Upload Lecture PDF or Note Photos</span>
              </button>

              <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                <input
                  type="text"
                  value={customCoursePrompt}
                  onChange={(e) => setCustomCoursePrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyCustomQuickTopic(customCoursePrompt);
                    }
                  }}
                  placeholder="Or type any topic name (e.g. Recursion, Kirchhoff Laws)..."
                  className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-teal-600"
                />
                <button
                  type="button"
                  disabled={!customCoursePrompt.trim()}
                  onClick={() => applyCustomQuickTopic(customCoursePrompt)}
                  className="px-3.5 py-2 rounded-xl border border-teal-600 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 disabled:opacity-45 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Use Topic
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Paste or Edit Study Text ({sourceTitle})
                </span>
                {sourceText.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSourceText('')}
                    className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Clear Text
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                value={sourceText}
                onChange={(e) => {
                  setSourceText(e.target.value);
                  if (!selectedDocId) setSourceKindLabel('Custom Study Text');
                }}
                placeholder="Paste any lecture notes, textbook chapter, Bangla/English notes here..."
                className="w-full p-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:border-teal-600"
              />
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleIncomingFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </section>

      {/* STEP 2: SETTINGS & 1-CLICK ACTION LAUNCHERS (NOTES · MCQ · WRITTEN · VIVA) */}
      <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {sourceThumbs[0] ? (
              <img
                src={sourceThumbs[0]}
                alt={sourceTitle}
                referrerPolicy="no-referrer"
                className="w-11 h-12 rounded-lg object-cover border border-stone-200 dark:border-slate-700 shrink-0 bg-white"
              />
            ) : (
              <div className="w-11 h-12 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                Step 2 · Ready to Generate or Test
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {sourceTitle}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {preparingSource ? 'Preparing pages...' : sourceKindLabel}
                {sourceText.trim().length > 0
                  ? ` · ${sourceText.trim().split(/\s+/).length} words ready`
                  : ''}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={outputLanguage}
              onChange={(e) =>
                setOutputLanguage(
                  e.target.value as 'auto' | 'English' | 'Bengali' | 'Bilingual'
                )
              }
              aria-label="Study pack language"
              className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer focus:outline-none focus:border-teal-600"
            >
              <option value="auto">Lang: Auto</option>
              <option value="English">English</option>
              <option value="Bengali">বাংলা</option>
              <option value="Bilingual">EN + বাংলা</option>
            </select>

            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as StudyDifficulty)}
              aria-label="Question difficulty level"
              className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer focus:outline-none focus:border-teal-600"
            >
              <option value="easy">Basic</option>
              <option value="medium">Intermediate</option>
              <option value="hard">Hard (Honors)</option>
              <option value="mixed">Balanced Mix</option>
            </select>

            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622]">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                MCQs
              </span>
              <input
                type="number"
                min={5}
                max={100}
                value={countInputText}
                aria-label="Custom MCQ count between 5 and 100"
                onChange={(e) => {
                  const val = e.target.value;
                  setCountInputText(val);
                  const num = Number(val);
                  if (Number.isFinite(num) && num >= 5 && num <= 100) {
                    setQuestionCount(Math.round(num));
                  }
                }}
                onBlur={() => updateQuestionCount(Number(countInputText) || questionCount)}
                className="w-10 text-center text-xs font-bold text-slate-900 dark:text-white bg-transparent border-b border-stone-300 dark:border-slate-700 focus:border-teal-600 focus:outline-none tabular-nums"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowTextEditor((v) => !v)}
              className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{showTextEditor ? 'Hide Text' : 'Edit Text'}</span>
            </button>
          </div>
        </div>

        {/* 4 Clear 1-Click Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {generating ? (
            <button
              type="button"
              onClick={stopGeneration}
              className="px-4 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <StopCircle className="w-4 h-4" />
              <span>Stop Generating</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={preparingSource}
              onClick={handleGenerateStudyPack}
              className="px-4 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Sparkles className="w-4 h-4" />
              <span>
                {studyPack ? 'Regenerate Notes & MCQ' : 'Generate Notes & MCQ'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleJumpToExamMode('mcq')}
            className="px-4 py-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <ListChecks className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>Timed MCQ Exam</span>
          </button>

          <button
            type="button"
            onClick={() => handleJumpToExamMode('written')}
            className="px-4 py-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <PenTool className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Written Exam (লিখিত)</span>
          </button>

          <button
            type="button"
            onClick={() => handleJumpToExamMode('viva')}
            className="px-4 py-3 rounded-xl border border-teal-600/40 bg-teal-50/70 dark:bg-teal-950/40 hover:border-teal-500 text-xs font-semibold text-teal-800 dark:text-teal-200 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Mic className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>Viva Board (মৌখিক)</span>
          </button>
        </div>

        {/* Optional Paste/Edit Text Drawer */}
        {showTextEditor && (
          <div className="p-3.5 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <label
                  htmlFor="study-custom-title"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0"
                >
                  Topic Title:
                </label>
                <input
                  id="study-custom-title"
                  type="text"
                  value={sourceTitle}
                  onChange={(e) => {
                    setSourceTitle(e.target.value);
                    setSelectedDocId(null);
                    setSourceKindLabel('Custom Pasted Notes');
                  }}
                  placeholder="Chapter or lecture title..."
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-teal-600"
                />
              </div>
              {sourceText.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => setSourceText('')}
                  className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  Clear Text
                </button>
              )}
            </div>
            <textarea
              rows={5}
              value={sourceText}
              onChange={(e) => {
                setSourceText(e.target.value);
                if (!selectedDocId) setSourceKindLabel('Custom Study Text');
              }}
              placeholder="Paste any lecture notes, textbook chapter, Bangla/English notes, or edit the extracted OCR text here before generating..."
              className="w-full p-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs text-slate-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:border-teal-600"
            />
          </div>
        )}

        {/* Quick Preset Count Strip + Custom Focus */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-stone-200/80 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
              Quick Count:
            </span>
            {MCQ_COUNT_PRESETS.map((preset) => {
              const active = questionCount === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={generating}
                  onClick={() => updateQuestionCount(preset)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold tabular-nums border cursor-pointer transition-colors disabled:opacity-50 ${
                    active
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-teal-500'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={examProfile}
              onChange={(e) => setExamProfile(e.target.value as StudyExamProfile)}
              aria-label="Exam context"
              className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              <option value="lecture">Style: Lecture Notes</option>
              <option value="midterm">Style: Midterm Quiz</option>
              <option value="final">Style: Semester Final</option>
              <option value="lab_viva">Style: Lab &amp; Viva</option>
            </select>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622]">
              <Target className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <input
                type="text"
                value={focusInstructions}
                onChange={(e) => setFocusInstructions(e.target.value)}
                placeholder="Optional subtopic focus..."
                className="w-44 sm:w-52 bg-transparent text-[11px] text-slate-800 dark:text-slate-200 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Multi-Batch Streaming Progress Bar */}
        {batchProgress && (
          <div className="p-3.5 rounded-xl border border-teal-500/30 bg-teal-50/70 dark:bg-teal-950/30 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-teal-800 dark:text-teal-200">
                <Loader2 className="w-4 h-4 animate-spin text-teal-600 dark:text-teal-400" />
                <span>{batchProgress.label}</span>
              </div>
              <span className="font-mono text-[11px] font-bold text-teal-700 dark:text-teal-300 tabular-nums">
                {batchProgress.loaded} / {batchProgress.target} MCQs ready
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-teal-200/70 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-teal-600 dark:bg-teal-400 transition-all duration-300"
                style={{
                  width: `${Math.max(
                    8,
                    Math.min(
                      100,
                      Math.round(
                        ((batchProgress.loaded || batchProgress.currentBatch - 0.5) /
                          Math.max(1, batchProgress.target)) *
                          100
                      )
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="Dismiss error"
              className="text-rose-500 hover:text-rose-700 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {localFallbackNotice && !errorMsg && (
          <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-3">
            <span>{localFallbackNotice}</span>
            <button
              type="button"
              onClick={() => setLocalFallbackNotice(null)}
              aria-label="Dismiss notice"
              className="text-amber-600 hover:text-amber-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* Study Output Workspace */}
      {!studyPack ? (
        <div className="space-y-4">
          <div className="flex items-center gap-1 p-1 bg-stone-200/70 dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setShowStandaloneExamHall(false)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                !showStandaloneExamHall
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Brain className="w-3.5 h-3.5" />
              <span>AI Mentor &amp; Guide</span>
            </button>
            <button
              type="button"
              onClick={() => setShowStandaloneExamHall(true)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                showStandaloneExamHall
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              <span>Exam &amp; Viva Hall (MCQ · Written · Viva)</span>
            </button>
          </div>

          {showStandaloneExamHall ? (
            <ScholarExamHall
              studyPack={null}
              sourceTitle={sourceTitle}
              sourceText={sourceText}
              sourceThumbs={sourceThumbs}
              outputLanguage={outputLanguage}
              examProfile={examProfile}
              difficultySets={{}}
              initialMode={examHallInitialMode}
              onSelectSemesterTopic={handleSelectTopicFromExamHall}
              onAskMentorQuestion={handleAskMentorFromExam}
            />
          ) : (
            <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    title: '1-2 Semester Syllabus Ready',
                    desc: 'Select any course & topic above to study key concepts or generate exams right away.',
                    icon: BookOpen,
                  },
                  {
                    title: 'MCQ + Study Notes',
                    desc: 'Generate clean notes, flashcards & 3-level MCQs from any topic or uploaded PDF.',
                    icon: ListChecks,
                  },
                  {
                    title: 'Written Exam & AI Khata',
                    desc: 'Write answers or upload notebook photos — AI Professor marks every question.',
                    icon: PenTool,
                  },
                  {
                    title: 'Viva Board Simulator',
                    desc: 'Practice oral viva with mic/text & receive AI Viva Khata grading + counter-questions.',
                    icon: Mic,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="p-4 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-2 studio-lift"
                    >
                      <div className="w-8 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {item.title}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {!showStandaloneExamHall && (
            <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                    <Brain className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <span>Ask AI Professor Mentor Directly (Even Before Generating a Pack)</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Ask any university concept, theorem, derivation, or request an intuitive Bengali/English breakdown.
                  </p>
                </div>
                {chapterMentorHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setChapterMentorHistory([])}
                    className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Clear Thread
                  </button>
                )}
              </div>

              {chapterMentorOpen && chapterMentorHistory.length > 0 && (
                <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                  {chapterMentorHistory.map((msg) => (
                    <div key={msg.id} className="space-y-2">
                      {msg.role === 'student' ? (
                        <div className="p-2.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 text-xs font-medium text-teal-950 dark:text-teal-100 ml-6">
                          {msg.text}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                            {msg.text}
                          </div>
                          {msg.followUpSuggestions && msg.followUpSuggestions.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pl-1">
                              {msg.followUpSuggestions.map((sugg, si) => (
                                <button
                                  key={si}
                                  type="button"
                                  disabled={chapterMentorLoading}
                                  onClick={() => void handleAskChapterMentor(sugg)}
                                  className="px-2.5 py-1 rounded-lg border border-teal-500/35 bg-teal-50/60 dark:bg-teal-950/30 hover:border-teal-500 text-[11px] font-medium text-teal-800 dark:text-teal-300 cursor-pointer disabled:opacity-50 text-left"
                                >
                                  {sugg}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {chapterMentorLoading && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                  <span>Professor Mentor is preparing your answer...</span>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAskChapterMentor();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={chapterMentorInput}
                  onChange={(e) => setChapterMentorInput(e.target.value)}
                  placeholder="Ask any university topic or paste a question (e.g. Derive Bayes' Theorem intuitively)..."
                  className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-teal-600"
                />
                <button
                  type="submit"
                  disabled={chapterMentorLoading || !chapterMentorInput.trim()}
                  className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Ask</span>
                </button>
              </form>
            </section>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Study Pack Header & Actions */}
          <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="text-xs text-teal-700 dark:text-teal-400 font-semibold tabular-nums">
                {studyPack.subject}
                {studyPack.language ? ` · ${studyPack.language}` : ''}
                {studyPack.examProfile
                  ? ` · ${EXAM_PROFILE_META[normalizeExamProfile(studyPack.examProfile)].shortLabel}`
                  : ''}
                {` · ${totalUniqueMcqCount} Saved MCQs`}
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                {studyPack.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    speakText(
                      `${studyPack.title}. ${studyPack.overview}. ${studyPack.feynmanAnalogy || ''}. ${studyPack.keyTakeaways.join('. ')}. ${studyPack.organizedNotes
                        .map((s) => `${s.heading}. ${s.bullets.join('. ')}`)
                        .join('. ')}`,
                      'full'
                    )
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    isSpeaking && speakingTag === 'full'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {isSpeaking && speakingTag === 'full' ? (
                    <>
                      <Square className="w-3 h-3" />
                      <span>Stop Audio</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      <span>Listen</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSpeechRate((r) => (r === 1.0 ? 1.25 : r === 1.25 ? 0.9 : 1.0))
                  }
                  title="Change read-aloud speed"
                  className="px-2 py-1.5 rounded-lg text-[11px] font-mono font-bold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer tabular-nums"
                >
                  {speechRate}x
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    studyPackToMarkdown(studyPack, activeSetMcqs)
                  );
                  setCopiedMarkdown(true);
                  setTimeout(() => setCopiedMarkdown(false), 1800);
                }}
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedMarkdown ? (
                  <Check className="w-3.5 h-3.5 text-teal-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedMarkdown ? 'Copied' : 'Copy All'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  downloadWordDocument(
                    `${studyPack.title}_Study_Notes`,
                    studyPackToMarkdown(studyPack, activeSetMcqs)
                  )
                }
                className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-sky-500" />
                <span>Notes .DOC</span>
              </button>

              {onSaveNotesAsDocument && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveNotesAsDocument(
                      `${studyPack.title} — Study Sheet`,
                      studyPackToMarkdown(studyPack, activeSetMcqs)
                    );
                    setSavedToVaultToast(true);
                    setTimeout(() => setSavedToVaultToast(false), 2200);
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {savedToVaultToast ? (
                    <Check className="w-3.5 h-3.5 text-teal-400" />
                  ) : (
                    <Layers className="w-3.5 h-3.5 text-teal-400" />
                  )}
                  <span>{savedToVaultToast ? 'Saved to Vault' : 'Save to Library'}</span>
                </button>
              )}
            </div>
          </div>

          {/* 5-Tab Switcher */}
          <div className="flex items-center gap-1 p-1 bg-stone-200/70 dark:bg-[#111827] border border-stone-200/80 dark:border-slate-800 rounded-xl w-fit max-w-full overflow-x-auto">
            {(
              [
                { id: 'overview', label: 'Overview & AI Mentor', icon: Sparkles },
                {
                  id: 'notes',
                  label: `Lecture Notes (${studyPack.organizedNotes.length})`,
                  icon: BookOpen,
                },
                {
                  id: 'cheatsheet',
                  label: 'Cheat Sheet & Mnemonics',
                  icon: Zap,
                },
                {
                  id: 'quiz',
                  label: `3-Level Practice & Cards (${activeSetMcqs.length})`,
                  icon: ListChecks,
                },
                {
                  id: 'exam',
                  label: 'Exam & Viva Hall (MCQ · Written · Viva)',
                  icon: Award,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: OVERVIEW, FEYNMAN ANALOGY, ROADMAP & CHAPTER MENTOR */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 space-y-5">
                <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                      Executive Briefing
                    </h3>
                    <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                      {studyPack.overview}
                    </p>
                  </div>

                  {studyPack.feynmanAnalogy && (
                    <div className="p-4 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/90 dark:border-slate-800 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-300">
                        <Lightbulb className="w-4 h-4 shrink-0" />
                        <span>Intuitive Mental Model (How a Mentor Explains It)</span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                        {studyPack.feynmanAnalogy}
                      </p>
                    </div>
                  )}

                  {studyPack.masteryRoadmap && studyPack.masteryRoadmap.length > 0 && (
                    <div className="pt-2 border-t border-stone-200/80 dark:border-slate-800 space-y-2">
                      <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        3-Step Chapter Mastery Plan
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {studyPack.masteryRoadmap.slice(0, 3).map((step, si) => (
                          <div
                            key={si}
                            className="p-3 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-snug space-y-1"
                          >
                            <div className="font-mono text-[11px] font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                              0{si + 1}
                            </div>
                            <p>{step.replace(/^Step\s*\d+\s*:\s*/i, '')}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    High-Yield Takeaways
                  </h3>
                  <div className="space-y-2.5">
                    {studyPack.keyTakeaways.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-3 p-3 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800"
                      >
                        <span className="w-6 h-6 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 font-mono text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                          {item}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Upgraded Multi-Turn AI Professor Mentor */}
                <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                        <Brain className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                        <span>AI Professor Mentor (Multi-Turn Doubt Solver)</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Remembers your follow-up questions and responds like a 1-on-1 university professor.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        {
                          label: 'Explain in বাংলা',
                          q: 'Explain the hardest core concept of this chapter in simple Bengali with an everyday university-level example.',
                        },
                        {
                          label: 'Likely Viva / Exam Qs',
                          q: 'What are the 3 most likely analytical exam or viva defense questions from this chapter, and how should I structure full-credit answers?',
                        },
                        {
                          label: 'Common Pitfalls',
                          q: 'What subtle misconceptions or derivation mistakes do students commonly make here?',
                        },
                      ].map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          disabled={chapterMentorLoading}
                          onClick={() => void handleAskChapterMentor(chip.q)}
                          className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {chip.label}
                        </button>
                      ))}
                      {chapterMentorHistory.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setChapterMentorHistory([])}
                          className="px-2 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
                          title="Clear mentor thread"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>

                  {chapterMentorOpen && chapterMentorHistory.length > 0 && (
                    <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                      {chapterMentorHistory.map((msg) => (
                        <div key={msg.id} className="space-y-2">
                          {msg.role === 'student' ? (
                            <div className="p-2.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 text-xs font-medium text-teal-950 dark:text-teal-100 ml-6">
                              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400 block mb-0.5">
                                You
                              </span>
                              {msg.text}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400 block mb-1">
                                  Professor Mentor
                                </span>
                                {msg.text}
                              </div>
                              {msg.followUpSuggestions && msg.followUpSuggestions.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pl-1">
                                  {msg.followUpSuggestions.map((sugg, si) => (
                                    <button
                                      key={si}
                                      type="button"
                                      disabled={chapterMentorLoading}
                                      onClick={() => void handleAskChapterMentor(sugg)}
                                      className="px-2.5 py-1 rounded-lg border border-teal-500/35 bg-teal-50/60 dark:bg-teal-950/30 hover:border-teal-500 text-[11px] font-medium text-teal-800 dark:text-teal-300 cursor-pointer disabled:opacity-50 text-left"
                                    >
                                      {sugg}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {chapterMentorLoading && (
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
                      <span>Professor Mentor is crafting an in-depth explanation...</span>
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAskChapterMentor();
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={chapterMentorInput}
                      onChange={(e) => setChapterMentorInput(e.target.value)}
                      placeholder="Ask any follow-up question, derivation doubt, or request সহজ বাংলা ব্যাখ্যা..."
                      className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-teal-600"
                    />
                    <button
                      type="submit"
                      disabled={chapterMentorLoading || !chapterMentorInput.trim()}
                      className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Ask</span>
                    </button>
                  </form>
                </div>
              </div>

              <div className="lg:col-span-5 bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 h-fit">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      Key Terms &amp; Active Recall
                    </h3>
                    {studyPack.keyTerms.length > 0 && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        Mastered {masteredTermsCount} of {studyPack.keyTerms.length} terms
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRecallHideTerms((v) => !v);
                      setRevealedTermIndices({});
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                      recallHideTerms
                        ? 'bg-teal-600 border-teal-600 text-white'
                        : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-teal-500'
                    }`}
                  >
                    {recallHideTerms ? (
                      <>
                        <Eye className="w-3 h-3" />
                        <span>Show All</span>
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3 h-3" />
                        <span>Recall Test</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="space-y-2.5">
                  {studyPack.keyTerms.map((kt, idx) => {
                    const isHidden = recallHideTerms && !revealedTermIndices[idx];
                    const isKnown = !!masteredTerms[idx];
                    return (
                      <div
                        key={idx}
                        className={`p-3 rounded-xl bg-white dark:bg-[#111622] border space-y-1 transition-colors ${
                          isKnown
                            ? 'border-emerald-300 dark:border-emerald-800/80'
                            : 'border-stone-200/80 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (!recallHideTerms) return;
                              setRevealedTermIndices((prev) => ({
                                ...prev,
                                [idx]: !prev[idx],
                              }));
                            }}
                            className={`text-left text-xs font-bold text-teal-800 dark:text-teal-300 flex-1 ${
                              recallHideTerms ? 'cursor-pointer' : 'cursor-default'
                            }`}
                          >
                            {kt.term}
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            {recallHideTerms && (
                              <span className="text-[10px] font-mono text-slate-400">
                                {isHidden ? 'Tap to reveal' : 'Revealed'}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setMasteredTerms((prev) => ({
                                  ...prev,
                                  [idx]: !prev[idx],
                                }))
                              }
                              title={isKnown ? 'Marked as mastered' : 'Mark term as mastered'}
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                                isKnown
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-[#faf9f5] dark:bg-[#0f1520] border-stone-200 dark:border-slate-700 text-slate-500 hover:border-emerald-500'
                              }`}
                            >
                              {isKnown ? 'Got it' : 'Mark'}
                            </button>
                          </div>
                        </div>
                        <p
                          onClick={() => {
                            if (!recallHideTerms) return;
                            setRevealedTermIndices((prev) => ({
                              ...prev,
                              [idx]: !prev[idx],
                            }));
                          }}
                          className={`text-xs text-slate-600 dark:text-slate-300 leading-relaxed transition-all ${
                            isHidden ? 'blur-sm select-none cursor-pointer' : ''
                          }`}
                        >
                          {kt.definition}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: ORGANIZED STUDY NOTES WITH SECTION CHECKOFF & MEMORY BLUR */}
          {activeTab === 'notes' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>
                    Revised{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {revisedCount} / {studyPack.organizedNotes.length}
                    </strong>{' '}
                    sections
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Use <strong>Hide Memory Highlights</strong> to quiz yourself while reading.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRecallHideNotesTips((v) => !v);
                    setRevealedNoteTips({});
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    recallHideNotesTips
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-500'
                  }`}
                >
                  {recallHideNotesTips ? (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      <span>Reveal All Tips</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Hide Memory Highlights</span>
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {studyPack.organizedNotes.map((sec, idx) => {
                  const tipHidden = recallHideNotesTips && !revealedNoteTips[idx];
                  const isRevised = !!revisedSections[idx];
                  const secTag = `sec-${idx}`;
                  const isPlayingThis = isSpeaking && speakingTag === secTag;

                  return (
                    <article
                      key={idx}
                      className={`bg-[#faf9f5] dark:bg-[#0f1520] border rounded-2xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                        isRevised
                          ? 'border-emerald-400/70 dark:border-emerald-700/80'
                          : 'border-stone-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="px-2 py-0.5 rounded-md bg-teal-600/10 text-teal-700 dark:text-teal-400 font-mono text-[11px] font-bold tabular-nums shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                              {sec.heading}
                            </h3>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                speakText(
                                  `${sec.heading}. ${sec.bullets.join('. ')}. ${sec.highlight || ''}`,
                                  secTag
                                )
                              }
                              title="Listen to this section"
                              className={`p-1.5 rounded-lg border cursor-pointer ${
                                isPlayingThis
                                  ? 'bg-rose-600 border-rose-500 text-white'
                                  : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-500 hover:border-teal-500'
                              }`}
                            >
                              {isPlayingThis ? (
                                <Square className="w-3 h-3" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setRevisedSections((prev) => ({
                                  ...prev,
                                  [idx]: !prev[idx],
                                }))
                              }
                              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                isRevised
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500'
                              }`}
                            >
                              <Check className="w-3 h-3" />
                              <span>{isRevised ? 'Revised' : 'Mark Done'}</span>
                            </button>
                          </div>
                        </div>

                        <ul className="space-y-2">
                          {sec.bullets.map((b, bi) => (
                            <li
                              key={bi}
                              className="flex items-start gap-2 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-teal-500 mt-2 shrink-0" />
                              <span>{b}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {sec.highlight && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!recallHideNotesTips) return;
                            setRevealedNoteTips((prev) => ({
                              ...prev,
                              [idx]: !prev[idx],
                            }));
                          }}
                          className={`p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/90 dark:border-amber-800/70 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200 text-left ${
                            recallHideNotesTips ? 'cursor-pointer' : 'cursor-default'
                          }`}
                        >
                          <Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          <span className={tipHidden ? 'blur-sm select-none' : ''}>
                            {sec.highlight}
                          </span>
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: EXAM CHEAT SHEET, COMPARISON MATRIX & MNEMONICS */}
          {activeTab === 'cheatsheet' && (
            <div className="space-y-5">
              {!studyPack.cheatSheet ? (
                <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-dashed border-stone-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-4">
                  <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 flex items-center justify-center mx-auto">
                    <Zap className="w-5 h-5" />
                  </div>
                  <div className="max-w-lg mx-auto space-y-1.5">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Build a 1-Page Exam Cheat Sheet &amp; Mnemonics
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Extracts catchy memory tricks (ছন্দ / acronyms), a side-by-side comparison matrix for multi-topic chapters, and top examiner traps to watch out for.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={cheatSheetLoading}
                    onClick={() => void handleGenerateCheatSheet()}
                    className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    {cheatSheetLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Crafting Mnemonics &amp; Matrix...</span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4" />
                        <span>Generate Cheat Sheet &amp; Mnemonics</span>
                      </>
                    )}
                  </button>
                </section>
              ) : (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      Last-Minute Exam Cheat Sheet · {studyPack.cheatSheet.mnemonics.length} Mnemonics
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRecallHideMnemonics((v) => !v);
                          setRevealedMnemonicIndices({});
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          recallHideMnemonics
                            ? 'bg-teal-600 border-teal-600 text-white'
                            : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-500'
                        }`}
                      >
                        {recallHideMnemonics ? (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>Reveal Meanings</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>Test Mnemonics</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          downloadWordDocument(
                            `${studyPack.title}_Cheat_Sheet`,
                            cheatSheetToMarkdown(studyPack, studyPack.cheatSheet!)
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5 text-sky-500" />
                        <span>Cheat Sheet .DOC</span>
                      </button>
                      <button
                        type="button"
                        disabled={cheatSheetLoading}
                        onClick={() => void handleGenerateCheatSheet()}
                        className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-teal-700 dark:text-teal-400 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${cheatSheetLoading ? 'animate-spin' : ''}`}
                        />
                        <span>Refresh</span>
                      </button>
                    </div>
                  </div>

                  {/* Mnemonics Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {studyPack.cheatSheet.mnemonics.map((m, idx) => {
                      const hiddenMeaning =
                        recallHideMnemonics && !revealedMnemonicIndices[idx];
                      return (
                        <div
                          key={idx}
                          onClick={() => {
                            if (!recallHideMnemonics) return;
                            setRevealedMnemonicIndices((prev) => ({
                              ...prev,
                              [idx]: !prev[idx],
                            }));
                          }}
                          className={`bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-2 ${
                            recallHideMnemonics ? 'cursor-pointer hover:border-teal-500' : ''
                          }`}
                        >
                          <div className="text-xs font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                            {idx + 1}. {m.title}
                          </div>
                          <div className="p-2.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                            {m.trick}
                          </div>
                          <p
                            className={`text-xs text-slate-600 dark:text-slate-300 leading-relaxed transition-all ${
                              hiddenMeaning ? 'blur-sm select-none' : ''
                            }`}
                          >
                            {m.meaning}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Comparison Matrix Table */}
                  {studyPack.cheatSheet.comparisonTable && (
                    <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                        <Table2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                        <span>{studyPack.cheatSheet.comparisonTable.title}</span>
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-slate-800">
                        <table className="w-full text-left text-xs tabular-nums">
                          <thead className="bg-stone-100 dark:bg-[#111827] text-slate-700 dark:text-slate-200">
                            <tr>
                              {studyPack.cheatSheet.comparisonTable.columns.map((col, ci) => (
                                <th key={ci} className="px-3.5 py-2.5 font-bold whitespace-nowrap">
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-200 dark:divide-slate-800 bg-white dark:bg-[#111622]">
                            {studyPack.cheatSheet.comparisonTable.rows.map((row, ri) => (
                              <tr key={ri}>
                                {row.map((cell, ci) => (
                                  <td
                                    key={ci}
                                    className={`px-3.5 py-2.5 leading-snug ${
                                      ci === 0
                                        ? 'font-semibold text-slate-900 dark:text-white'
                                        : 'text-slate-700 dark:text-slate-300'
                                    }`}
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Common Exam Traps */}
                  {studyPack.cheatSheet.commonTraps.length > 0 && (
                    <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                        <AlertTriangle className="w-4 h-4" />
                        <span>High-Frequency Exam Traps</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {studyPack.cheatSheet.commonTraps.map((trap, ti) => (
                          <div
                            key={ti}
                            className="p-3 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 leading-relaxed flex items-start gap-2.5"
                          >
                            <span className="font-mono font-bold text-rose-600 dark:text-rose-400 shrink-0 tabular-nums">
                              0{ti + 1}.
                            </span>
                            <span>{trap}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: PRO-MAX EXAM ARENA & SPACED-REPETITION FLASHCARDS */}
          {activeTab === 'quiz' && (
            <div className="space-y-4">
              {/* Separate 3-Tier University Question Sets Switcher (Fundamental, Intermediate, Hard) */}
              <div
                className={`grid gap-2.5 ${
                  difficultySets.mixed && difficultySets.mixed.length > 0
                    ? 'grid-cols-2 lg:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-3'
                }`}
              >
                {(
                  difficultySets.mixed && difficultySets.mixed.length > 0
                    ? (['easy', 'medium', 'hard', 'mixed'] as StudyDifficulty[])
                    : (['easy', 'medium', 'hard'] as StudyDifficulty[])
                ).map((tier) => {
                  const meta = DIFFICULTY_META[tier];
                  const tierQuestions = difficultySets[tier] || [];
                  const hasSet = tierQuestions.length > 0;
                  const isActiveTier = viewedDifficulty === tier;

                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => handleSelectDifficultyTab(tier)}
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        isActiveTier
                          ? `${meta.activeBorder} bg-white dark:bg-[#111827] ring-1 ring-teal-500/20`
                          : 'border-stone-200 dark:border-slate-800 bg-[#faf9f5] dark:bg-[#0f1520] hover:border-teal-500/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {meta.shortLabel}
                        </span>
                        <span
                          className={`text-[11px] font-mono font-bold tabular-nums ${
                            hasSet
                              ? 'text-teal-700 dark:text-teal-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {hasSet ? `${tierQuestions.length} Qs` : '+ Create'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                        {meta.subtitle}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Exam Arena Control Bar */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 p-1 bg-stone-200/70 dark:bg-slate-900 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setQuizSubMode('mcq')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          quizSubMode === 'mcq'
                            ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        MCQ Arena ({activeSetMcqs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuizSubMode('flashcards')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          quizSubMode === 'flashcards'
                            ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Flashcards ({studyPack.flashcards.length})
                      </button>
                    </div>

                    {quizSubMode === 'mcq' && activeSetMcqs.length > 0 && (
                      <>
                        {/* Focus vs Paper View */}
                        <div className="flex items-center gap-1 p-1 bg-stone-200/70 dark:bg-slate-900 rounded-xl">
                          <button
                            type="button"
                            onClick={() => setQuizLayoutMode('focus')}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                              quizLayoutMode === 'focus'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Focus 1-by-1
                          </button>
                          <button
                            type="button"
                            onClick={() => setQuizLayoutMode('paper')}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                              quizLayoutMode === 'paper'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Full Paper
                          </button>
                        </div>

                        {/* Instant Check vs CBT Exam */}
                        <div className="flex items-center gap-1 p-1 bg-stone-200/70 dark:bg-slate-900 rounded-xl">
                          <button
                            type="button"
                            onClick={() => {
                              setCheckingMode('instant');
                              setSubmittedBySet((prev) => ({
                                ...prev,
                                [viewedDifficulty]: false,
                              }));
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                              checkingMode === 'instant'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Instant Check
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCheckingMode('exam');
                              setExamElapsedSec(0);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                              checkingMode === 'exam'
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            CBT Exam
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {quizSubMode === 'mcq' && activeSetMcqs.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2 tabular-nums">
                      {/* Negative Marking Selector */}
                      <select
                        value={negativeMarking}
                        onChange={(e) =>
                          setNegativeMarking(Number(e.target.value) as 0 | 0.25 | 0.33 | 0.5)
                        }
                        aria-label="Negative marking per wrong answer"
                        className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <option value={0}>Neg: None</option>
                        <option value={0.25}>Neg: -0.25</option>
                        <option value={0.33}>Neg: -0.33</option>
                        <option value={0.5}>Neg: -0.50</option>
                      </select>

                      {checkingMode === 'exam' && (
                        <div
                          className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-mono font-bold ${
                            useCountdown && countdownTotalSec - examElapsedSec <= 120
                              ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300'
                              : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          <span>
                            {useCountdown
                              ? formatDuration(countdownTotalSec - examElapsedSec)
                              : formatDuration(examElapsedSec)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setUseCountdown((v) => !v);
                              setExamElapsedSec(0);
                            }}
                            title="Switch between Stopwatch and Countdown Timer"
                            className="ml-1 text-[10px] font-sans font-semibold text-teal-700 dark:text-teal-400 underline cursor-pointer"
                          >
                            {useCountdown ? 'Countdown' : 'Timer'}
                          </button>
                        </div>
                      )}

                      {quizStats.streak >= 2 && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1">
                          <Flame className="w-3.5 h-3.5" />
                          <span>{quizStats.streak} Streak</span>
                        </div>
                      )}

                      {(checkingMode === 'instant' || isCurrentSubmitted) && (
                        <div className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200">
                          Score: {quizStats.correct}/{quizStats.total} ({quizStats.pct}%)
                          {negativeMarking > 0 && ` · Net ${quizStats.netScore}`}
                        </div>
                      )}

                      {checkingMode === 'exam' && !isCurrentSubmitted && (
                        <button
                          type="button"
                          onClick={() =>
                            setSubmittedBySet((prev) => ({
                              ...prev,
                              [viewedDifficulty]: true,
                            }))
                          }
                          className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Submit Exam ({quizStats.answered}/{quizStats.total})
                        </button>
                      )}

                      {activeSetMcqs.length < 100 && (
                        <button
                          type="button"
                          disabled={generating}
                          onClick={() =>
                            void handleGenerateDifficultySet(
                              viewedDifficulty,
                              Math.min(15, 100 - activeSetMcqs.length),
                              true
                            )
                          }
                          className="px-3 py-1.5 rounded-lg border border-teal-500/40 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-950/70 text-xs font-semibold text-teal-700 dark:text-teal-300 flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add +{Math.min(15, 100 - activeSetMcqs.length)}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleShuffleActiveSet}
                        title="Shuffle question order"
                        className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Shuffle</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          downloadWordDocument(
                            `${studyPack.title}_${DIFFICULTY_META[viewedDifficulty].shortLabel.replace(/\s+/g, '_')}_Exam`,
                            examPaperToMarkdown(studyPack, activeSetMcqs, viewedDifficulty)
                          )
                        }
                        title="Export printable Exam Paper + Answer Key (.DOC)"
                        className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5 text-sky-500" />
                        <span className="hidden sm:inline">Exam .DOC</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => resetActiveSetProgress(viewedDifficulty)}
                        className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Reset</span>
                      </button>

                      <button
                        type="button"
                        disabled={generating}
                        onClick={() =>
                          void handleGenerateDifficultySet(
                            viewedDifficulty,
                            questionCount,
                            false
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-xs font-semibold text-teal-700 dark:text-teal-400 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`}
                        />
                        <span>Regenerate</span>
                      </button>
                    </div>
                  ) : quizSubMode === 'flashcards' ? (
                    <div className="flex items-center gap-2.5 tabular-nums">
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Mastered: {masteredCount} / {studyPack.flashcards.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const indices = Array.from(
                            { length: studyPack.flashcards.length },
                            (_, i) => i
                          );
                          for (let i = indices.length - 1; i > 0; i--) {
                            const j = Math.floor(Math.random() * (i + 1));
                            [indices[i], indices[j]] = [indices[j], indices[i]];
                          }
                          setDeckOrder(indices);
                          setFlashIdx(0);
                          setFlashFlipped(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        <span>Shuffle Deck</span>
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Filter & Mistake Actions Strip */}
                {quizSubMode === 'mcq' && activeSetMcqs.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-stone-200/80 dark:border-slate-800/80">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: `All (${activeSetMcqs.length})` },
                          {
                            id: 'easy',
                            label: `Easy (${performanceBreakdown.byDifficulty.easy.total})`,
                          },
                          {
                            id: 'medium',
                            label: `Medium (${performanceBreakdown.byDifficulty.medium.total})`,
                          },
                          {
                            id: 'hard',
                            label: `Hard (${performanceBreakdown.byDifficulty.hard.total})`,
                          },
                          { id: 'flagged', label: `Flagged (${flaggedCount})` },
                        ] as const
                      ).map((pill) => {
                        const active = questionFilter === pill.id;
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => {
                              setQuestionFilter(pill.id);
                              setCurrentPage(1);
                              setFocusIndex(0);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer tabular-nums transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-slate-900 dark:bg-teal-600 border-slate-900 dark:border-teal-500 text-white'
                                : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500'
                            }`}
                          >
                            {pill.label}
                          </button>
                        );
                      })}

                      {topicFilter && (
                        <button
                          type="button"
                          onClick={() => {
                            setTopicFilter(null);
                            setCurrentPage(1);
                            setFocusIndex(0);
                          }}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200 border border-teal-300 dark:border-teal-700 cursor-pointer flex items-center gap-1"
                        >
                          <span>Topic: {topicFilter}</span>
                          <X className="w-3 h-3" />
                        </button>
                      )}

                      {missedQuestionIds.length > 0 && !missedOnlyIds && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const nextAnswers = { ...selectedAnswers };
                              for (const id of missedQuestionIds) {
                                delete nextAnswers[id];
                              }
                              setAnswersBySet((prev) => ({
                                ...prev,
                                [viewedDifficulty]: nextAnswers,
                              }));
                              setMissedIdsBySet((prev) => ({
                                ...prev,
                                [viewedDifficulty]: missedQuestionIds,
                              }));
                              setSubmittedBySet((prev) => ({
                                ...prev,
                                [viewedDifficulty]: false,
                              }));
                              setCurrentPage(1);
                              setFocusIndex(0);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Retry Missed ({missedQuestionIds.length})
                          </button>

                          <button
                            type="button"
                            onClick={handleConvertMissedToFlashcards}
                            className="px-2.5 py-1 rounded-lg border border-teal-400/50 bg-teal-50/70 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            + Missed to Flashcards
                          </button>
                        </>
                      )}

                      {missedOnlyIds && (
                        <button
                          type="button"
                          onClick={() =>
                            setMissedIdsBySet((prev) => ({
                              ...prev,
                              [viewedDifficulty]: null,
                            }))
                          }
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 cursor-pointer flex items-center gap-1"
                        >
                          <span>Missed Only ({missedOnlyIds.length})</span>
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {quizLayoutMode === 'paper' && displayedMcqs.length > 8 && (
                      <button
                        type="button"
                        onClick={() => setShowPaperNavigator((v) => !v)}
                        className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:border-teal-500 cursor-pointer whitespace-nowrap"
                      >
                        {showPaperNavigator
                          ? 'Hide Navigator'
                          : `Question Grid (${displayedMcqs.length})`}
                      </button>
                    )}

                    {quizLayoutMode === 'focus' && (
                      <span className="hidden md:inline text-[11px] text-slate-400 font-mono">
                        Keys: 1–4 / A–D Answer · ←/→ Move · H Hint · F Flag
                      </span>
                    )}
                  </div>
                )}

                {missedAddedToast && (
                  <div className="px-3 py-2 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-300 dark:border-teal-700 text-xs font-medium text-teal-800 dark:text-teal-200">
                    {missedAddedToast}
                  </div>
                )}
              </div>

              {/* Performance Diagnostic Autopsy Card */}
              {quizSubMode === 'mcq' &&
                activeSetMcqs.length > 0 &&
                (isCurrentSubmitted ||
                  (checkingMode === 'instant' && quizStats.answered >= 3)) && (
                  <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                        <BarChart3 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                        <span>
                          Performance Diagnostic · {DIFFICULTY_META[viewedDifficulty].shortLabel}
                        </span>
                      </div>
                      <div className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        Accuracy: <strong>{quizStats.pct}%</strong> ({quizStats.correct}/
                        {quizStats.answered || quizStats.total})
                        {quizStats.avgPaceSec > 0 ? ` · Pace ${quizStats.avgPaceSec}s/Q` : ''}
                        {negativeMarking > 0 ? ` · Net Score ${quizStats.netScore}` : ''}
                        {checkingMode === 'exam' ? ` · Time ${formatDuration(examElapsedSec)}` : ''}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          By Difficulty
                        </div>
                        {(['easy', 'medium', 'hard'] as const).map((d) => {
                          const stat = performanceBreakdown.byDifficulty[d];
                          if (stat.total === 0) return null;
                          const pct =
                            stat.answered > 0
                              ? Math.round((stat.correct / stat.answered) * 100)
                              : 0;
                          return (
                            <div key={d} className="space-y-1">
                              <div className="flex justify-between text-[11px] tabular-nums">
                                <span className="capitalize font-semibold text-slate-700 dark:text-slate-300">
                                  {d} ({stat.correct}/{stat.answered || stat.total})
                                </span>
                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                  {stat.answered > 0 ? `${pct}%` : 'Not attempted'}
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full ${
                                    d === 'easy'
                                      ? 'bg-emerald-500'
                                      : d === 'medium'
                                      ? 'bg-sky-500'
                                      : 'bg-rose-500'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Topics Breakdown (Click to Drill)
                          </span>
                          {performanceBreakdown.weakestTopic && (
                            <button
                              type="button"
                              onClick={() => {
                                setTopicFilter(performanceBreakdown.weakestTopic!.topic);
                                setCurrentPage(1);
                                setFocusIndex(0);
                              }}
                              className="text-rose-600 dark:text-rose-400 font-semibold hover:underline cursor-pointer"
                            >
                              Drill Weakest: {performanceBreakdown.weakestTopic.topic}
                            </button>
                          )}
                        </div>
                        {performanceBreakdown.topTopics.map((t) => {
                          const pct =
                            t.answered > 0 ? Math.round((t.correct / t.answered) * 100) : 0;
                          const isFiltered = topicFilter === t.topic;
                          return (
                            <button
                              key={t.topic}
                              type="button"
                              onClick={() => {
                                setTopicFilter(isFiltered ? null : t.topic);
                                setCurrentPage(1);
                                setFocusIndex(0);
                              }}
                              className="w-full text-left space-y-1 cursor-pointer group"
                            >
                              <div className="flex justify-between gap-2 text-[11px] tabular-nums">
                                <span className="font-medium text-slate-700 dark:text-slate-300 group-hover:text-teal-600 dark:group-hover:text-teal-400 truncate">
                                  {t.topic}
                                </span>
                                <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                                  {t.correct}/{t.answered || t.total} (
                                  {t.answered > 0 ? `${pct}%` : '—'})
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full bg-teal-600 dark:bg-teal-400"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

              {/* Empty Difficulty Set CTA */}
              {quizSubMode === 'mcq' && activeSetMcqs.length === 0 ? (
                <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-dashed border-stone-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-4">
                  <div className="max-w-lg mx-auto space-y-1.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                      {DIFFICULTY_META[viewedDifficulty].label}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white pt-1">
                      No {DIFFICULTY_META[viewedDifficulty].shortLabel} Created Yet
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {DIFFICULTY_META[viewedDifficulty].subtitle}. Build this set independently without losing your existing notes or other difficulty sets.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {[10, 15, 25, 50, 100].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        disabled={generating}
                        onClick={() =>
                          void handleGenerateDifficultySet(viewedDifficulty, cnt, false)
                        }
                        className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer tabular-nums"
                      >
                        Generate {cnt} {DIFFICULTY_META[viewedDifficulty].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              ) : quizSubMode === 'mcq' ? (
                displayedMcqs.length === 0 ? (
                  <div className="p-8 text-center rounded-2xl border border-stone-200 dark:border-slate-800 bg-[#faf9f5] dark:bg-[#0f1520] text-xs text-slate-500 space-y-2">
                    <p>No questions match the current filter.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestionFilter('all');
                        setTopicFilter(null);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Show All Questions
                    </button>
                  </div>
                ) : quizLayoutMode === 'focus' ? (
                  /* TWO-ZONE CBT FOCUS ARENA: 70% Question Stage + 30% Live OMR Question Palette */
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    <div className="lg:col-span-8 space-y-4">
                      {renderMcqCard(
                        displayedMcqs[safeFocusIdx],
                        safeFocusIdx,
                        displayedMcqs.length
                      )}

                      <div className="flex items-center justify-between gap-3 bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-xl px-4 py-3 tabular-nums">
                        <button
                          type="button"
                          disabled={safeFocusIdx <= 0}
                          onClick={() => setFocusIndex((i) => Math.max(0, i - 1))}
                          className="px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          <span>Previous</span>
                        </button>

                        <span className="text-xs font-mono font-bold text-slate-600 dark:text-slate-300">
                          Question {safeFocusIdx + 1} of {displayedMcqs.length}
                        </span>

                        <button
                          type="button"
                          disabled={safeFocusIdx >= displayedMcqs.length - 1}
                          onClick={() =>
                            setFocusIndex((i) => Math.min(displayedMcqs.length - 1, i + 1))
                          }
                          className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>Next</span>
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* OMR Live Question Palette Deck */}
                    <aside className="lg:col-span-4 bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 lg:sticky lg:top-4">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          OMR Question Palette
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {quizStats.answered}/{activeSetMcqs.length} Done
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5 max-h-[320px] overflow-y-auto pr-1">
                        {displayedMcqs.map((q, idx) => {
                          const ans = selectedAnswers[q.id];
                          const answered = ans !== undefined;
                          const showResult =
                            checkingMode === 'instant' ? answered : isCurrentSubmitted;
                          const isRight = answered && ans === q.correctIndex;
                          const isFlagged = !!flaggedQuestions[q.id];
                          const isCurrent = idx === safeFocusIdx;

                          let tileStyle =
                            'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300';
                          if (showResult && answered) {
                            tileStyle = isRight
                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300';
                          } else if (answered) {
                            tileStyle =
                              'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300';
                          }

                          return (
                            <button
                              key={q.id}
                              type="button"
                              onClick={() => setFocusIndex(idx)}
                              className={`relative w-8 h-8 rounded-lg border text-[11px] font-mono font-bold tabular-nums cursor-pointer hover:border-teal-500 ${tileStyle} ${
                                isCurrent ? 'ring-2 ring-teal-500 ring-offset-1 dark:ring-offset-[#0f1520]' : ''
                              }`}
                            >
                              {idx + 1}
                              {isFlagged && (
                                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-500" />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-stone-200/80 dark:border-slate-800 tabular-nums">
                        <span>Answered: {quizStats.answered}</span>
                        <span>Remaining: {Math.max(0, quizStats.total - quizStats.answered)}</span>
                        <span>Flagged: {flaggedCount}</span>
                      </div>
                    </aside>
                  </div>
                ) : (
                  /* FULL PAPER MODE (with optional Question Grid + 20/page pagination) */
                  <div className="space-y-4">
                    {showPaperNavigator && (
                      <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            Jump to Question (1–{displayedMcqs.length})
                          </span>
                          <span>Green = Correct · Red = Wrong · Dot = Flagged</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {displayedMcqs.map((q, idx) => {
                            const ans = selectedAnswers[q.id];
                            const answered = ans !== undefined;
                            const showResult =
                              checkingMode === 'instant' ? answered : isCurrentSubmitted;
                            const isRight = answered && ans === q.correctIndex;
                            const isFlagged = !!flaggedQuestions[q.id];

                            let tileStyle =
                              'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300';
                            if (showResult && answered) {
                              tileStyle = isRight
                                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : 'border-rose-500 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300';
                            } else if (answered) {
                              tileStyle =
                                'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300';
                            }

                            return (
                              <button
                                key={q.id}
                                type="button"
                                onClick={() => jumpToQuestionIndex(idx)}
                                className={`relative w-8 h-8 rounded-lg border text-[11px] font-mono font-bold tabular-nums cursor-pointer hover:border-teal-500 ${tileStyle}`}
                              >
                                {idx + 1}
                                {isFlagged && (
                                  <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-500" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {displayedMcqs.length > PAGE_SIZE && (
                      <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 text-xs tabular-nums">
                        <span className="text-slate-600 dark:text-slate-300 font-medium">
                          Showing {(safePage - 1) * PAGE_SIZE + 1}–
                          {Math.min(safePage * PAGE_SIZE, displayedMcqs.length)} of{' '}
                          {displayedMcqs.length} questions
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={safePage <= 1}
                            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                            className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 font-semibold cursor-pointer flex items-center gap-1"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Prev</span>
                          </button>
                          <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            disabled={safePage >= totalPages}
                            onClick={() =>
                              setCurrentPage((p) => Math.min(totalPages, p + 1))
                            }
                            className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 font-semibold cursor-pointer flex items-center gap-1"
                          >
                            <span>Next</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {paginatedMcqs.map((q, localIdx) => {
                      const globalIdx = (safePage - 1) * PAGE_SIZE + localIdx;
                      return renderMcqCard(q, globalIdx, displayedMcqs.length);
                    })}

                    {displayedMcqs.length > PAGE_SIZE && (
                      <div className="flex items-center justify-between px-4 py-2.5 rounded-xl bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 text-xs tabular-nums">
                        <span className="text-slate-600 dark:text-slate-300 font-medium">
                          Page {safePage} of {totalPages}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={safePage <= 1}
                            onClick={() => {
                              setCurrentPage((p) => Math.max(1, p - 1));
                              window.scrollTo({ top: 240, behavior: 'smooth' });
                            }}
                            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 font-semibold cursor-pointer flex items-center gap-1"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Prev Page</span>
                          </button>
                          <button
                            type="button"
                            disabled={safePage >= totalPages}
                            onClick={() => {
                              setCurrentPage((p) => Math.min(totalPages, p + 1));
                              window.scrollTo({ top: 240, behavior: 'smooth' });
                            }}
                            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 font-semibold cursor-pointer flex items-center gap-1"
                          >
                            <span>Next Page</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              ) : studyPack.flashcards.length === 0 ? (
                <div className="p-8 text-center rounded-2xl border border-stone-200 dark:border-slate-800 bg-[#faf9f5] dark:bg-[#0f1520] text-xs text-slate-500">
                  No flashcards generated for this pack yet. Click Regenerate Pack to create flashcards.
                </div>
              ) : (
                /* SPACED-REPETITION ACTIVE-RECALL FLASHCARDS (WITH RE-QUEUE ON "AGAIN") */
                <div className="max-w-2xl mx-auto space-y-4">
                  {(() => {
                    const safeSlot = Math.min(flashIdx, effectiveCardOrder.length - 1);
                    const realIdx = effectiveCardOrder[safeSlot] ?? 0;
                    const card = studyPack.flashcards[realIdx];
                    const rating = cardRatings[realIdx];

                    return (
                      <>
                        <div className="h-1.5 w-full rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-teal-600 dark:bg-teal-400 transition-all duration-300"
                            style={{
                              width: `${Math.round(
                                ((safeSlot + 1) / Math.max(1, effectiveCardOrder.length)) * 100
                              )}%`,
                            }}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => setFlashFlipped((f) => !f)}
                          className="w-full min-h-[250px] rounded-2xl border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] hover:border-teal-500 p-6 sm:p-8 flex flex-col justify-between text-left transition-colors cursor-pointer shadow-sm"
                        >
                          <div className="flex items-center justify-between text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>
                              Card {safeSlot + 1} / {effectiveCardOrder.length}
                              {rating ? ` · ${rating.toUpperCase()}` : ''}
                            </span>
                            <span className="text-teal-700 dark:text-teal-400 font-semibold">
                              {flashFlipped ? 'Answer Side' : 'Prompt Side — Space/Tap to Flip'}
                            </span>
                          </div>

                          <div className="my-6 text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-relaxed">
                            {flashFlipped ? card.back : card.front}
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                            <span>
                              {flashFlipped
                                ? 'Rate recall below ("Again" re-queues card 3 steps ahead)'
                                : 'Click anywhere or press Space to reveal answer'}
                            </span>
                            <span className="font-mono hidden sm:inline">
                              1–3 Rate · ←/→ Move
                            </span>
                          </div>
                        </button>

                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                          <button
                            type="button"
                            disabled={safeSlot === 0}
                            onClick={() => {
                              setFlashIdx((i) => Math.max(0, i - 1));
                              setFlashFlipped(false);
                            }}
                            className="px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                            <span>Prev</span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            {(
                              [
                                {
                                  id: 'again',
                                  label: '1 · Again',
                                  style:
                                    rating === 'again'
                                      ? 'bg-rose-600 border-rose-500 text-white'
                                      : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-rose-700 dark:text-rose-300 hover:border-rose-500',
                                },
                                {
                                  id: 'good',
                                  label: '2 · Good',
                                  style:
                                    rating === 'good'
                                      ? 'bg-sky-600 border-sky-500 text-white'
                                      : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-sky-700 dark:text-sky-300 hover:border-sky-500',
                                },
                                {
                                  id: 'mastered',
                                  label: '3 · Mastered',
                                  style:
                                    rating === 'mastered'
                                      ? 'bg-emerald-600 border-emerald-500 text-white'
                                      : 'bg-white dark:bg-[#111622] border-stone-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-300 hover:border-emerald-500',
                                },
                              ] as const
                            ).map((btn) => (
                              <button
                                key={btn.id}
                                type="button"
                                onClick={() => handleRateFlashcard(btn.id, safeSlot, realIdx)}
                                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${btn.style}`}
                              >
                                {btn.label}
                              </button>
                            ))}
                          </div>

                          <button
                            type="button"
                            disabled={safeSlot >= effectiveCardOrder.length - 1}
                            onClick={() => {
                              setFlashIdx((i) =>
                                Math.min(effectiveCardOrder.length - 1, i + 1)
                              );
                              setFlashFlipped(false);
                            }}
                            className="px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>Next</span>
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: UNIVERSITY EXAM & VIVA HALL */}
          {activeTab === 'exam' && (
            <ScholarExamHall
              studyPack={studyPack}
              sourceTitle={sourceTitle}
              sourceText={sourceText}
              sourceThumbs={sourceThumbs}
              outputLanguage={outputLanguage}
              examProfile={examProfile}
              difficultySets={difficultySets}
              initialMode={examHallInitialMode}
              onSelectSemesterTopic={handleSelectTopicFromExamHall}
              onAskMentorQuestion={handleAskMentorFromExam}
            />
          )}
        </div>
      )}
    </div>
  );
};
