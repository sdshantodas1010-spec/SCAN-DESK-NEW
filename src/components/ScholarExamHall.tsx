import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Brain,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Flag,
  HelpCircle,
  Lightbulb,
  ListChecks,
  Loader2,
  Mic,
  MicOff,
  PenTool,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  StudyDifficulty,
  StudyExamProfile,
  StudyMcqQuestion,
  StudyPack,
  StudyVivaQuestion,
  StudyWrittenQuestion,
  VivaExamResult,
  VivaRoundType,
  WrittenExamResult,
} from '../types/scanner';
import { FIRST_YEAR_SECOND_SEM_COURSES } from '../data/semesterCourses';
import { ApiRequestError, postApiJson } from '../utils/apiClient';
import {
  buildLocalStudyPack,
  buildLocalVivaQuestions,
  buildLocalWrittenExam,
  gradeVivaOffline,
  gradeWrittenExamOffline,
  hasEnoughTextForLocalStudy,
} from '../utils/localStudyGenerator';
import { downloadWordDocument } from '../utils/pdfEngine';

interface ScholarExamHallProps {
  studyPack: StudyPack | null;
  sourceTitle: string;
  sourceText: string;
  sourceThumbs: string[];
  outputLanguage: 'auto' | 'English' | 'Bengali' | 'Bilingual';
  examProfile: StudyExamProfile;
  difficultySets: Partial<Record<StudyDifficulty, StudyMcqQuestion[]>>;
  initialMode?: 'mcq' | 'written' | 'viva';
  onSelectSemesterTopic?: (courseTitle: string, topicTitle: string, content: string) => void;
  onAskMentorQuestion?: (prompt: string) => void;
}

type ExamHallMode = 'mcq' | 'written' | 'viva';
type McqStage = 'setup' | 'running' | 'result';
type WrittenStage = 'setup' | 'running' | 'graded';
type VivaStage = 'setup' | 'running' | 'graded';

const LEVEL_OPTIONS: Array<{
  id: StudyDifficulty;
  label: string;
  shortLabel: string;
  hint: string;
}> = [
  {
    id: 'easy',
    label: 'Fundamental (Basic)',
    shortLabel: 'Fundamental',
    hint: 'Core definitions, laws, and direct foundational concepts',
  },
  {
    id: 'medium',
    label: 'Intermediate',
    shortLabel: 'Intermediate',
    hint: 'Applied mechanisms, comparisons, and standard coursework problems',
  },
  {
    id: 'hard',
    label: 'Hard (Honors)',
    shortLabel: 'Hard (Honors)',
    hint: 'Deep synthesis, edge cases, exceptions, and rigorous analysis',
  },
  {
    id: 'mixed',
    label: 'Balanced University Mix',
    shortLabel: 'Balanced Mix',
    hint: '30% Fundamental · 40% Intermediate · 30% Hard (Honors)',
  },
];

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeUniversityGrade(percentage: number): string {
  if (percentage >= 80) return 'A+';
  if (percentage >= 75) return 'A';
  if (percentage >= 70) return 'A-';
  if (percentage >= 65) return 'B+';
  if (percentage >= 60) return 'B';
  if (percentage >= 55) return 'B-';
  if (percentage >= 50) return 'C+';
  if (percentage >= 45) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}

function isOfflineFallbackError(err: unknown): boolean {
  if (err instanceof ApiRequestError) {
    return (
      err.code === 'MISSING_API_KEY' ||
      err.status === 501 ||
      err.code === 'NON_JSON_GATEWAY'
    );
  }
  return err instanceof Error && err.message.toLowerCase().includes('failed to fetch');
}

async function compressFileToCompactJpeg(file: File, maxDim = 1200): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read photo'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || 900;
        const h = img.naturalHeight || 1100;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const outW = Math.max(64, Math.round(w * scale));
        const outH = Math.max(64, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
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
    img.onerror = () => reject(new Error('Unable to process handwritten photo'));
    img.src = dataUrl;
  });
}

async function compressSrcToCompactJpeg(src: string, maxDim = 1200): Promise<string> {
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
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function buildSynthesizedNotesContext(pack: StudyPack | null, rawText: string): string {
  if (rawText.trim().length > 0) return rawText.trim().slice(0, 26000);
  if (!pack) return '';
  const parts = [
    `Course: ${pack.title} (${pack.subject})`,
    pack.overview,
    pack.keyTakeaways.map((t) => `- ${t}`).join('\n'),
    pack.organizedNotes
      .map((s) => `## ${s.heading}\n${s.bullets.map((b) => `- ${b}`).join('\n')}`)
      .join('\n\n'),
    pack.keyTerms.map((k) => `${k.term}: ${k.definition}`).join('\n'),
  ];
  return parts.filter(Boolean).join('\n\n').slice(0, 26000);
}

export const ScholarExamHall: React.FC<ScholarExamHallProps> = ({
  studyPack,
  sourceTitle,
  sourceText,
  sourceThumbs,
  outputLanguage,
  examProfile,
  difficultySets,
  initialMode,
  onSelectSemesterTopic,
  onAskMentorQuestion,
}) => {
  const [hallMode, setHallMode] = useState<ExamHallMode>(initialMode || 'mcq');
  const [hallError, setHallError] = useState<string | null>(null);
  const [hallNotice, setHallNotice] = useState<string | null>(null);
  const [showQuickCoursePicker, setShowQuickCoursePicker] = useState<boolean>(false);
  const [quickCourseId, setQuickCourseId] = useState<string>(FIRST_YEAR_SECOND_SEM_COURSES[0]?.id || 'cse-1201');

  useEffect(() => {
    if (initialMode) {
      setHallMode(initialMode);
    }
  }, [initialMode]);

  // ==================== TIMED MCQ EXAM STATE ====================
  const [mcqStage, setMcqStage] = useState<McqStage>('setup');
  const [mcqSourceMode, setMcqSourceMode] = useState<'bank' | 'fresh'>('fresh');
  const [mcqLevel, setMcqLevel] = useState<StudyDifficulty>('medium');
  const [mcqTopicPrompt, setMcqTopicPrompt] = useState<string>('');
  const [mcqCount, setMcqCount] = useState<number>(15);
  const [mcqMinutes, setMcqMinutes] = useState<number>(15);
  const [mcqNegMarking, setMcqNegMarking] = useState<0 | 0.25 | 0.33 | 0.5>(0.25);
  const [mcqShuffle, setMcqShuffle] = useState<boolean>(true);
  const [mcqLoading, setMcqLoading] = useState<boolean>(false);

  const [mcqQuestions, setMcqQuestions] = useState<StudyMcqQuestion[]>([]);
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, number>>({});
  const [mcqFlags, setMcqFlags] = useState<Record<string, boolean>>({});
  const [mcqActiveIdx, setMcqActiveIdx] = useState<number>(0);
  const [mcqRemainingSec, setMcqRemainingSec] = useState<number>(900);
  const [mcqElapsedSec, setMcqElapsedSec] = useState<number>(0);
  const [mcqExamTitle, setMcqExamTitle] = useState<string>('');

  // ==================== WRITTEN EXAM (লিখিত পরীক্ষা) STATE ====================
  const [writtenStage, setWrittenStage] = useState<WrittenStage>('setup');
  const [writtenTopicPrompt, setWrittenTopicPrompt] = useState<string>('');
  const [writtenLevel, setWrittenLevel] = useState<StudyDifficulty>('medium');
  const [writtenFormatMix, setWrittenFormatMix] = useState<'mixed' | 'short' | 'analytical'>('mixed');
  const [writtenCount, setWrittenCount] = useState<number>(4);
  const [writtenMinutes, setWrittenMinutes] = useState<number>(25);
  const [writtenGenerating, setWrittenGenerating] = useState<boolean>(false);
  const [writtenGrading, setWrittenGrading] = useState<boolean>(false);

  const [writtenTitle, setWrittenTitle] = useState<string>('');
  const [writtenQuestions, setWrittenQuestions] = useState<StudyWrittenQuestion[]>([]);
  const [writtenAnswers, setWrittenAnswers] = useState<Record<string, string>>({});
  const [writtenPhotos, setWrittenPhotos] = useState<Record<string, string>>({});
  const [writtenActiveIdx, setWrittenActiveIdx] = useState<number>(0);
  const [writtenHintsShown, setWrittenHintsShown] = useState<Record<string, boolean>>({});
  const [writtenRemainingSec, setWrittenRemainingSec] = useState<number>(1500);
  const [writtenElapsedSec, setWrittenElapsedSec] = useState<number>(0);
  const [writtenResult, setWrittenResult] = useState<WrittenExamResult | null>(null);
  const [expandedModelAnswers, setExpandedModelAnswers] = useState<Record<string, boolean>>({});

  // ==================== VIVA BOARD (মৌখিক পরীক্ষা) STATE ====================
  const [vivaStage, setVivaStage] = useState<VivaStage>('setup');
  const [vivaType, setVivaType] = useState<VivaRoundType>('theory');
  const [vivaLevel, setVivaLevel] = useState<StudyDifficulty>('medium');
  const [vivaTopicPrompt, setVivaTopicPrompt] = useState<string>('');
  const [vivaCount, setVivaCount] = useState<number>(5);
  const [vivaGenerating, setVivaGenerating] = useState<boolean>(false);
  const [vivaGrading, setVivaGrading] = useState<boolean>(false);

  const [vivaTitle, setVivaTitle] = useState<string>('');
  const [vivaQuestions, setVivaQuestions] = useState<StudyVivaQuestion[]>([]);
  const [vivaAnswers, setVivaAnswers] = useState<Record<string, string>>({});
  const [vivaPhotos, setVivaPhotos] = useState<Record<string, string>>({});
  const [vivaActiveIdx, setVivaActiveIdx] = useState<number>(0);
  const [vivaHintsShown, setVivaHintsShown] = useState<Record<string, boolean>>({});
  const [vivaElapsedSec, setVivaElapsedSec] = useState<number>(0);
  const [vivaResult, setVivaResult] = useState<VivaExamResult | null>(null);
  const [expandedVivaModels, setExpandedVivaModels] = useState<Record<string, boolean>>({});
  const [vivaSpeakingQId, setVivaSpeakingQId] = useState<string | null>(null);
  const [vivaListeningQId, setVivaListeningQId] = useState<string | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const speechRecRef = useRef<any>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoTargetQIdRef = useRef<string | null>(null);
  const photoTargetModeRef = useRef<'written' | 'viva'>('written');

  const effectiveContext = useMemo(
    () => buildSynthesizedNotesContext(studyPack, sourceText),
    [studyPack, sourceText]
  );

  const availableBankCounts = useMemo(
    () => ({
      easy: difficultySets.easy?.length || 0,
      medium: difficultySets.medium?.length || 0,
      hard: difficultySets.hard?.length || 0,
      mixed:
        difficultySets.mixed?.length ||
        (difficultySets.easy?.length || 0) +
          (difficultySets.medium?.length || 0) +
          (difficultySets.hard?.length || 0),
    }),
    [difficultySets]
  );

  const hasAnyBankQuestions =
    availableBankCounts.easy + availableBankCounts.medium + availableBankCounts.hard + (difficultySets.mixed?.length || 0) >
    0;

  useEffect(() => {
    if (!hasAnyBankQuestions && mcqSourceMode === 'bank') {
      setMcqSourceMode('fresh');
    }
  }, [hasAnyBankQuestions, mcqSourceMode]);

  // Live MCQ countdown timer with auto-submit
  useEffect(() => {
    if (hallMode !== 'mcq' || mcqStage !== 'running') return;
    const id = window.setInterval(() => {
      setMcqElapsedSec((e) => e + 1);
      setMcqRemainingSec((prev) => {
        if (prev <= 1) {
          setMcqStage('result');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [hallMode, mcqStage]);

  // Live Written Exam countdown timer with auto-submit & instant AI grading
  useEffect(() => {
    if (hallMode !== 'written' || writtenStage !== 'running' || writtenGrading) return;
    const id = window.setInterval(() => {
      setWrittenElapsedSec((e) => e + 1);
      setWrittenRemainingSec((prev) => {
        if (prev <= 1) {
          void handleSubmitWrittenForGrading();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hallMode, writtenStage, writtenGrading]);

  // Live Viva elapsed clock + speech cleanup on unmount
  useEffect(() => {
    if (hallMode !== 'viva' || vivaStage !== 'running' || vivaGrading) return;
    const id = window.setInterval(() => {
      setVivaElapsedSec((e) => e + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [hallMode, vivaStage, vivaGrading]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, []);

  const prepareSourceImages = async (): Promise<Array<{ base64: string; mimeType: string }>> => {
    if (sourceThumbs.length === 0 || effectiveContext.length > 2600) return [];
    return Promise.all(
      sourceThumbs.slice(0, 4).map(async (src) => ({
        base64: await compressSrcToCompactJpeg(src, 1100),
        mimeType: 'image/jpeg',
      }))
    );
  };

  // ==================== START TIMED MCQ EXAM ====================
  const handleStartTimedMcqExam = async () => {
    setHallError(null);
    setHallNotice(null);

    const safeCount = Math.max(5, Math.min(50, Math.round(Number(mcqCount) || 15)));
    const safeMinutes = Math.max(1, Math.min(180, Math.round(Number(mcqMinutes) || 15)));
    const cleanTopic = mcqTopicPrompt.trim();

    // Option A: From Existing 3-Tier Question Bank
    if (mcqSourceMode === 'bank' && hasAnyBankQuestions) {
      let pool: StudyMcqQuestion[] = [];
      if (mcqLevel === 'mixed') {
        pool = [
          ...(difficultySets.easy || []),
          ...(difficultySets.medium || []),
          ...(difficultySets.hard || []),
          ...(difficultySets.mixed || []),
        ];
      } else {
        pool = [...(difficultySets[mcqLevel] || [])];
      }

      if (pool.length === 0) {
        setHallError(
          `No saved questions found in "${LEVEL_OPTIONS.find((l) => l.id === mcqLevel)?.shortLabel}" yet. Switch to "Generate Fresh AI Exam" or pick another level.`
        );
        return;
      }

      if (mcqShuffle) {
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
      }

      const selected = pool.slice(0, safeCount);
      setMcqQuestions(selected);
      setMcqAnswers({});
      setMcqFlags({});
      setMcqActiveIdx(0);
      setMcqRemainingSec(safeMinutes * 60);
      setMcqElapsedSec(0);
      setMcqExamTitle(
        `${studyPack?.title || sourceTitle} — ${LEVEL_OPTIONS.find((l) => l.id === mcqLevel)?.shortLabel} Bank Exam`
      );
      setMcqStage('running');
      return;
    }

    // Option B: Generate Fresh Random AI Exam (from Course Notes or Custom Topic)
    if (!cleanTopic && !effectiveContext && sourceThumbs.length === 0) {
      setHallError(
        'Enter any university topic above (e.g. "Algorithm Time Complexity", "Microeconomics Elasticity") OR upload/select study notes first.'
      );
      return;
    }

    setMcqLoading(true);
    try {
      const compactImages = cleanTopic && !effectiveContext ? [] : await prepareSourceImages();
      const targetPerCall = 22;
      const collected: StudyMcqQuestion[] = [];
      const seenStems = new Set<string>();

      while (collected.length < safeCount) {
        const batchSize = Math.min(targetPerCall, safeCount - collected.length);
        const res = await postApiJson<{ mcqs?: StudyMcqQuestion[] }>('/api/study-pack/more-mcqs', {
          text: effectiveContext,
          images: compactImages,
          customTopic: cleanTopic,
          title: cleanTopic || studyPack?.title || sourceTitle,
          subject: studyPack?.subject || cleanTopic || sourceTitle,
          language: outputLanguage,
          batchSize,
          difficulty: mcqLevel,
          examProfile,
          existingQuestions: collected.map((q) => q.question),
        });
        const incoming = Array.isArray(res.mcqs) ? res.mcqs : [];
        if (incoming.length === 0) break;
        let added = 0;
        for (const q of incoming) {
          if (collected.length >= safeCount) break;
          const k = q.question.toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]/g, '').slice(0, 80);
          if (!k || seenStems.has(k)) continue;
          seenStems.add(k);
          collected.push(q);
          added += 1;
        }
        if (added === 0) break;
      }

      if (collected.length === 0) {
        throw new Error('Could not generate exam questions. Try refining the topic or adding notes.');
      }

      if (mcqShuffle) {
        for (let i = collected.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [collected[i], collected[j]] = [collected[j], collected[i]];
        }
      }

      setMcqQuestions(collected);
      setMcqAnswers({});
      setMcqFlags({});
      setMcqActiveIdx(0);
      setMcqRemainingSec(safeMinutes * 60);
      setMcqElapsedSec(0);
      setMcqExamTitle(
        cleanTopic
          ? `${cleanTopic} — Timed University MCQ Exam`
          : `${studyPack?.title || sourceTitle} — Timed AI Exam`
      );
      setMcqStage('running');
    } catch (err) {
      if (isOfflineFallbackError(err) && hasEnoughTextForLocalStudy(effectiveContext)) {
        const local = buildLocalStudyPack(
          cleanTopic || sourceTitle,
          effectiveContext,
          safeCount,
          mcqLevel,
          examProfile
        );
        setMcqQuestions(local.mcqs);
        setMcqAnswers({});
        setMcqFlags({});
        setMcqActiveIdx(0);
        setMcqRemainingSec(safeMinutes * 60);
        setMcqElapsedSec(0);
        setMcqExamTitle(`${cleanTopic || sourceTitle} — Offline Timed Exam`);
        setMcqStage('running');
        setHallNotice('Generated using Offline Study Mode (text-based) since AI API key is unavailable.');
      } else {
        setHallError(
          err instanceof Error ? err.message : 'Unable to generate timed MCQ exam.'
        );
      }
    } finally {
      setMcqLoading(false);
    }
  };

  // ==================== START WRITTEN EXAM ("লিখিত পরীক্ষা") ====================
  const handleStartWrittenExam = async () => {
    setHallError(null);
    setHallNotice(null);
    const cleanTopic = writtenTopicPrompt.trim();
    const safeCount = Math.max(2, Math.min(10, Math.round(Number(writtenCount) || 4)));
    const safeMinutes = Math.max(3, Math.min(180, Math.round(Number(writtenMinutes) || 25)));

    if (!cleanTopic && !effectiveContext && sourceThumbs.length === 0) {
      setHallError(
        'Enter any university topic (e.g. "BST vs AVL Trees", "Thermodynamics 2nd Law") OR select/upload notes to create a written exam.'
      );
      return;
    }

    setWrittenGenerating(true);
    try {
      const compactImages = cleanTopic && !effectiveContext ? [] : await prepareSourceImages();
      const res = await postApiJson<{
        title?: string;
        totalMarks?: number;
        questions?: StudyWrittenQuestion[];
      }>('/api/study-pack/written-exam', {
        text: effectiveContext,
        images: compactImages,
        customTopic: cleanTopic,
        title: cleanTopic || studyPack?.title || sourceTitle,
        subject: studyPack?.subject || cleanTopic || 'University Course',
        language: outputLanguage,
        difficulty: writtenLevel,
        examProfile,
        formatMix: writtenFormatMix,
        questionCount: safeCount,
        existingQuestions: writtenQuestions.map((q) => q.question),
      });

      const qs = Array.isArray(res.questions) ? res.questions : [];
      if (qs.length === 0) {
        throw new Error('Could not generate written exam questions.');
      }

      setWrittenQuestions(qs);
      setWrittenTitle(res.title || cleanTopic || studyPack?.title || sourceTitle);
      setWrittenAnswers({});
      setWrittenPhotos({});
      setWrittenActiveIdx(0);
      setWrittenHintsShown({});
      setWrittenResult(null);
      setExpandedModelAnswers({});
      setWrittenRemainingSec(safeMinutes * 60);
      setWrittenElapsedSec(0);
      setWrittenStage('running');
    } catch (err) {
      if (
        isOfflineFallbackError(err) &&
        (hasEnoughTextForLocalStudy(effectiveContext) || cleanTopic.length > 3)
      ) {
        const localPaper = buildLocalWrittenExam(
          cleanTopic || studyPack?.title || sourceTitle,
          effectiveContext,
          safeCount,
          writtenLevel,
          writtenFormatMix
        );
        setWrittenQuestions(localPaper.questions);
        setWrittenTitle(localPaper.title);
        setWrittenAnswers({});
        setWrittenPhotos({});
        setWrittenActiveIdx(0);
        setWrittenHintsShown({});
        setWrittenResult(null);
        setExpandedModelAnswers({});
        setWrittenRemainingSec(safeMinutes * 60);
        setWrittenElapsedSec(0);
        setWrittenStage('running');
        setHallNotice('Built Written Exam using Offline Rubric Engine.');
      } else {
        setHallError(
          err instanceof Error ? err.message : 'Unable to create written exam paper.'
        );
      }
    } finally {
      setWrittenGenerating(false);
    }
  };

  // ==================== SUBMIT KHATA FOR INSTANT AI GRADING ====================
  const handleSubmitWrittenForGrading = async () => {
    if (writtenQuestions.length === 0 || writtenGrading) return;
    setHallError(null);
    setWrittenGrading(true);

    try {
      const payloadItems = writtenQuestions.map((q) => ({
        questionId: q.id,
        question: q.question,
        marks: q.marks,
        format: q.format,
        expectedPoints: q.expectedPoints,
        modelAnswer: q.modelAnswer,
        studentAnswer: writtenAnswers[q.id] || '',
        answerImageBase64: writtenPhotos[q.id] || undefined,
      }));

      const graded = await postApiJson<WrittenExamResult>('/api/study-pack/grade-written-exam', {
        title: writtenTitle,
        subject: studyPack?.subject || writtenTopicPrompt.trim() || 'University Course',
        language: outputLanguage,
        studyContext: effectiveContext.slice(0, 8000),
        items: payloadItems,
      });

      setWrittenResult(graded);
      setWrittenStage('graded');
    } catch (err) {
      if (isOfflineFallbackError(err)) {
        const offlineGrade = gradeWrittenExamOffline(writtenQuestions, writtenAnswers);
        setWrittenResult(offlineGrade);
        setWrittenStage('graded');
        setHallNotice('Graded script using Offline Rubric Checker.');
      } else {
        setHallError(
          err instanceof Error ? err.message : 'Unable to grade your written script right now.'
        );
      }
    } finally {
      setWrittenGrading(false);
    }
  };

  const handlePhotoAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetQId = photoTargetQIdRef.current;
    const targetMode = photoTargetModeRef.current;
    e.target.value = '';
    if (!file || !targetQId) return;
    try {
      const jpeg = await compressFileToCompactJpeg(file, 1200);
      if (targetMode === 'viva') {
        setVivaPhotos((prev) => ({ ...prev, [targetQId]: jpeg }));
      } else {
        setWrittenPhotos((prev) => ({ ...prev, [targetQId]: jpeg }));
      }
    } catch (err) {
      setHallError(err instanceof Error ? err.message : 'Failed to attach handwritten photo.');
    }
  };

  // ==================== START VIVA BOARD ("মৌখিক পরীক্ষা") ====================
  const stopVivaAudio = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setVivaSpeakingQId(null);
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore stop errors
      }
      speechRecRef.current = null;
    }
    setVivaListeningQId(null);
  };

  const handleSpeakVivaQuestion = (q: StudyVivaQuestion) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setHallNotice('Voice playback is not supported in this browser.');
      return;
    }
    if (vivaSpeakingQId === q.id) {
      window.speechSynthesis.cancel();
      setVivaSpeakingQId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(q.question);
    utter.rate = 0.98;
    utter.onend = () => setVivaSpeakingQId(null);
    utter.onerror = () => setVivaSpeakingQId(null);
    setVivaSpeakingQId(q.id);
    window.speechSynthesis.speak(utter);
  };

  const handleToggleVivaMic = (qId: string) => {
    if (vivaListeningQId === qId) {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      setVivaListeningQId(null);
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    const SpeechRecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecCtor) {
      setHallNotice('Voice dictation works best in Chrome/Edge. You can type or attach a note photo anytime.');
      return;
    }

    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
    }

    const rec = new SpeechRecCtor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = outputLanguage === 'Bengali' ? 'bn-BD' : 'en-US';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (event: any) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          transcript += `${event.results[i][0].transcript} `;
        }
      }
      const clean = transcript.trim();
      if (clean) {
        setVivaAnswers((prev) => ({
          ...prev,
          [qId]: prev[qId]?.trim() ? `${prev[qId].trim()} ${clean}` : clean,
        }));
      }
    };
    rec.onerror = () => {
      setVivaListeningQId(null);
    };
    rec.onend = () => {
      setVivaListeningQId((curr) => (curr === qId ? null : curr));
    };

    speechRecRef.current = rec;
    setVivaListeningQId(qId);
    rec.start();
  };

  const handleStartVivaBoard = async () => {
    stopVivaAudio();
    setHallError(null);
    setHallNotice(null);
    const cleanTopic = vivaTopicPrompt.trim();
    const safeCount = Math.max(2, Math.min(10, Math.round(Number(vivaCount) || 5)));

    if (!cleanTopic && !effectiveContext && sourceThumbs.length === 0) {
      setHallError(
        'Pick a 1st Year 2nd Semester topic above OR type any viva topic to begin the Viva Board.'
      );
      return;
    }

    setVivaGenerating(true);
    try {
      const compactImages = cleanTopic && !effectiveContext ? [] : await prepareSourceImages();
      const res = await postApiJson<{
        title?: string;
        totalMarks?: number;
        questions?: StudyVivaQuestion[];
      }>('/api/study-pack/viva-questions', {
        text: effectiveContext,
        images: compactImages,
        customTopic: cleanTopic,
        title: cleanTopic || studyPack?.title || sourceTitle,
        subject: studyPack?.subject || cleanTopic || '1st Year 2nd Semester',
        language: outputLanguage,
        difficulty: vivaLevel,
        vivaType,
        questionCount: safeCount,
        existingQuestions: vivaQuestions.map((q) => q.question),
      });

      const qs = Array.isArray(res.questions) ? res.questions : [];
      if (qs.length === 0) {
        throw new Error('Could not generate Viva Board questions.');
      }

      setVivaQuestions(qs);
      setVivaTitle(res.title || cleanTopic || studyPack?.title || sourceTitle);
      setVivaAnswers({});
      setVivaPhotos({});
      setVivaActiveIdx(0);
      setVivaHintsShown({});
      setVivaElapsedSec(0);
      setVivaResult(null);
      setExpandedVivaModels({});
      setVivaStage('running');
    } catch (err) {
      if (
        isOfflineFallbackError(err) &&
        (hasEnoughTextForLocalStudy(effectiveContext) || cleanTopic.length > 2)
      ) {
        const localViva = buildLocalVivaQuestions(
          cleanTopic || studyPack?.title || sourceTitle,
          effectiveContext,
          safeCount,
          vivaLevel,
          vivaType
        );
        setVivaQuestions(localViva.questions);
        setVivaTitle(localViva.title);
        setVivaAnswers({});
        setVivaPhotos({});
        setVivaActiveIdx(0);
        setVivaHintsShown({});
        setVivaElapsedSec(0);
        setVivaResult(null);
        setExpandedVivaModels({});
        setVivaStage('running');
        setHallNotice('Built Viva Board using Offline Rubric Engine.');
      } else {
        setHallError(
          err instanceof Error ? err.message : 'Unable to start Viva Board right now.'
        );
      }
    } finally {
      setVivaGenerating(false);
    }
  };

  const handleSubmitVivaForGrading = async () => {
    if (vivaQuestions.length === 0 || vivaGrading) return;
    stopVivaAudio();
    setHallError(null);
    setVivaGrading(true);

    try {
      const payloadItems = vivaQuestions.map((q) => ({
        questionId: q.id,
        question: q.question,
        marks: q.marks,
        keyPointsToMention: q.keyPointsToMention,
        idealVivaAnswer: q.idealVivaAnswer,
        studentAnswer: vivaAnswers[q.id] || '',
        answerImageBase64: vivaPhotos[q.id] || undefined,
      }));

      const graded = await postApiJson<VivaExamResult>('/api/study-pack/grade-viva', {
        title: vivaTitle,
        subject: studyPack?.subject || vivaTopicPrompt.trim() || '1st Year 2nd Semester',
        language: outputLanguage,
        studyContext: effectiveContext.slice(0, 8000),
        items: payloadItems,
      });

      setVivaResult(graded);
      setVivaStage('graded');
    } catch (err) {
      if (isOfflineFallbackError(err)) {
        const offline = gradeVivaOffline(vivaQuestions, vivaAnswers);
        setVivaResult(offline);
        setVivaStage('graded');
        setHallNotice('Evaluated Viva answers using Offline Viva Rubric.');
      } else {
        setHallError(
          err instanceof Error ? err.message : 'Unable to evaluate Viva responses right now.'
        );
      }
    } finally {
      setVivaGrading(false);
    }
  };

  // Computed stats for Timed MCQ Exam
  const mcqSummary = useMemo(() => {
    const total = mcqQuestions.length;
    let answered = 0;
    let correct = 0;
    let wrong = 0;
    const byTier: Record<'easy' | 'medium' | 'hard', { total: number; correct: number }> = {
      easy: { total: 0, correct: 0 },
      medium: { total: 0, correct: 0 },
      hard: { total: 0, correct: 0 },
    };

    for (const q of mcqQuestions) {
      byTier[q.difficulty].total += 1;
      const ans = mcqAnswers[q.id];
      if (ans !== undefined) {
        answered += 1;
        if (ans === q.correctIndex) {
          correct += 1;
          byTier[q.difficulty].correct += 1;
        } else {
          wrong += 1;
        }
      }
    }

    const netScore = Math.max(0, Number((correct - wrong * mcqNegMarking).toFixed(2)));
    const pct = total > 0 ? Math.round((netScore / total) * 100) : 0;
    const rawPct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const letterGrade = computeUniversityGrade(pct);

    return { total, answered, correct, wrong, netScore, pct, rawPct, letterGrade, byTier };
  }, [mcqQuestions, mcqAnswers, mcqNegMarking]);

  const writtenTotalMaxMarks = useMemo(
    () => writtenQuestions.reduce((s, q) => s + q.marks, 0),
    [writtenQuestions]
  );

  const writtenAttemptedCount = useMemo(
    () =>
      writtenQuestions.filter(
        (q) => (writtenAnswers[q.id] || '').trim().length > 0 || Boolean(writtenPhotos[q.id])
      ).length,
    [writtenQuestions, writtenAnswers, writtenPhotos]
  );

  const exportWrittenResultToDoc = () => {
    if (!writtenResult) return;
    const lines: string[] = [
      `# ${writtenTitle} — Graded Written Exam Script`,
      `Score: ${writtenResult.totalAwarded} / ${writtenResult.totalMax} (${writtenResult.percentage}% · Grade ${writtenResult.letterGrade})`,
      `Time Taken: ${formatClock(writtenElapsedSec)}`,
      '',
      '## Professor Overall Verdict',
      writtenResult.overallVerdict,
      '',
    ];

    writtenQuestions.forEach((q, idx) => {
      const g = writtenResult.grades.find((item) => item.questionId === q.id);
      lines.push(`### Q${idx + 1}. (${q.marks} Marks · ${q.topic}) ${q.question}`);
      lines.push(`**Your Answer:** ${writtenAnswers[q.id]?.trim() || '(Handwritten photo / unattempted)'}`);
      if (g) {
        lines.push(`**Marks Awarded:** ${g.marksAwarded} / ${g.maxMarks} (${g.verdict})`);
        if (g.strengths.length > 0) lines.push(`- Strengths: ${g.strengths.join('; ')}`);
        if (g.deductions.length > 0) lines.push(`- Deductions: ${g.deductions.join('; ')}`);
        lines.push(`- Examiner Remark: ${g.examinerRemark}`);
        lines.push(`- Improvement Tip: ${g.improvementTip}`);
        lines.push(`- Model Answer: ${g.modelAnswer}`);
      }
      lines.push('');
    });

    downloadWordDocument(`${writtenTitle}_Graded_Khata`, lines.join('\n'));
  };

  const vivaTotalMaxMarks = useMemo(
    () => vivaQuestions.reduce((s, q) => s + q.marks, 0),
    [vivaQuestions]
  );

  const vivaAttemptedCount = useMemo(
    () =>
      vivaQuestions.filter(
        (q) => (vivaAnswers[q.id] || '').trim().length > 0 || Boolean(vivaPhotos[q.id])
      ).length,
    [vivaQuestions, vivaAnswers, vivaPhotos]
  );

  const exportVivaResultToDoc = () => {
    if (!vivaResult) return;
    const lines: string[] = [
      `# ${vivaTitle} — Graded Viva Board Report`,
      `Score: ${vivaResult.totalAwarded} / ${vivaResult.totalMax} (${vivaResult.percentage}% · Grade ${vivaResult.letterGrade})`,
      `Duration: ${formatClock(vivaElapsedSec)}`,
      '',
      '## Board Overall Remark',
      vivaResult.overallBoardRemark,
      '',
    ];

    vivaQuestions.forEach((q, idx) => {
      const g = vivaResult.grades.find((item) => item.questionId === q.id);
      lines.push(`### V${idx + 1}. (${q.marks} Marks · ${q.topic}) ${q.question}`);
      lines.push(`**Your Answer:** ${vivaAnswers[q.id]?.trim() || '(Diagram/Note image or skipped)'}`);
      if (g) {
        lines.push(
          `**Score:** ${g.marksAwarded} / ${g.maxMarks} (${g.verdict}) · Clarity ${g.clarityScore}/10 · Depth ${g.depthScore}/10`
        );
        if (g.whatWorked.length > 0) lines.push(`- What Worked: ${g.whatWorked.join('; ')}`);
        if (g.missingPoints.length > 0) lines.push(`- Missing Points: ${g.missingPoints.join('; ')}`);
        lines.push(`- Examiner Feedback: ${g.examinerFeedback}`);
        lines.push(`- Ideal Viva Answer: ${g.idealVivaAnswer}`);
        lines.push(`- Follow-Up Counter-Question: ${g.nextCounterQuestion}`);
      }
      lines.push('');
    });

    downloadWordDocument(`${vivaTitle}_Viva_Report`, lines.join('\n'));
  };

  const quickCourseObj = useMemo(
    () =>
      FIRST_YEAR_SECOND_SEM_COURSES.find((c) => c.id === quickCourseId) ||
      FIRST_YEAR_SECOND_SEM_COURSES[0],
    [quickCourseId]
  );

  return (
    <div className="space-y-5">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handlePhotoAttach(e)}
      />

      {/* Exam Hall Mode Switcher + Active Course/Topic Bar */}
      <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              University Exam &amp; Viva Hall
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Active Material: <strong className="text-slate-900 dark:text-white">{studyPack?.title || sourceTitle}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-stone-200/70 dark:bg-[#111827] border border-stone-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setHallMode('mcq');
                setHallError(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                hallMode === 'mcq'
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              <span>Timed MCQ Exam</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setHallMode('written');
                setHallError(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                hallMode === 'written'
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Written Exam (লিখিত)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setHallMode('viva');
                setHallError(null);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                hallMode === 'viva'
                  ? 'bg-white dark:bg-teal-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Viva Board (মৌখিক)</span>
            </button>
          </div>
        </div>

        {onSelectSemesterTopic && (
          <div className="pt-2 border-t border-stone-200/80 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Want to change topic for this test? Switch any 1st Year 2nd Semester topic directly here:
              </span>
              <button
                type="button"
                onClick={() => setShowQuickCoursePicker((v) => !v)}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                {showQuickCoursePicker ? 'Hide 1-2 Course Picker' : 'Switch 1-2 Course / Topic'}
              </button>
            </div>

            {showQuickCoursePicker && quickCourseObj && (
              <div className="mt-3 p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200 dark:border-slate-700 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {FIRST_YEAR_SECOND_SEM_COURSES.map((course) => (
                    <button
                      key={course.id}
                      type="button"
                      onClick={() => setQuickCourseId(course.id)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                        quickCourseObj.id === course.id
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                          : 'border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500'
                      }`}
                    >
                      {course.code}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  {quickCourseObj.topics.map((topic) => (
                    <button
                      key={topic.id}
                      type="button"
                      onClick={() => {
                        onSelectSemesterTopic(
                          `${quickCourseObj.code} ${quickCourseObj.title}`,
                          topic.title,
                          topic.content
                        );
                        setShowQuickCoursePicker(false);
                        setHallNotice(`Loaded topic: ${quickCourseObj.code} — ${topic.title}`);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] hover:border-teal-500 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer text-left"
                    >
                      {topic.title}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {hallError && (
        <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{hallError}</span>
          </span>
          <button
            type="button"
            onClick={() => setHallError(null)}
            className="text-rose-500 hover:text-rose-700 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {hallNotice && (
        <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-3">
          <span>{hallNotice}</span>
          <button
            type="button"
            onClick={() => setHallNotice(null)}
            className="text-amber-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== MODE 1: TIMED MCQ EXAM ==================== */}
      {hallMode === 'mcq' && (
        <>
          {mcqStage === 'setup' && (
            <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Configure Timed MCQ Examination
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Test yourself with your existing 3-level question banks OR generate random university questions from notes or any topic prompt.
                  </p>
                </div>
              </div>

              {/* Question Source */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!hasAnyBankQuestions}
                  onClick={() => setMcqSourceMode('bank')}
                  className={`p-4 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    mcqSourceMode === 'bank'
                      ? 'border-teal-600 bg-white dark:bg-[#111827]'
                      : 'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622] hover:border-teal-500/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      From Saved 3-Tier Question Bank
                    </span>
                    <span className="text-[11px] font-mono font-bold text-teal-700 dark:text-teal-400 tabular-nums">
                      {hasAnyBankQuestions ? `${availableBankCounts.mixed} Qs Ready` : 'Generate pack first'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Instant start from your Fundamental ({availableBankCounts.easy}), Intermediate ({availableBankCounts.medium}), or Hard ({availableBankCounts.hard}) sets.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMcqSourceMode('fresh')}
                  className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                    mcqSourceMode === 'fresh'
                      ? 'border-teal-600 bg-white dark:bg-[#111827]'
                      : 'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622] hover:border-teal-500/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      <span>Generate Fresh Random AI Exam</span>
                    </span>
                    <span className="text-[11px] font-mono font-bold text-teal-700 dark:text-teal-400">
                      Notes or Topic
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Ask AI to create brand-new unseen questions from your notes or type any university topic below.
                  </p>
                </button>
              </div>

              {mcqSourceMode === 'fresh' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Custom Topic Prompt (optional if study notes are loaded)
                  </label>
                  <input
                    type="text"
                    value={mcqTopicPrompt}
                    onChange={(e) => setMcqTopicPrompt(e.target.value)}
                    placeholder={
                      effectiveContext
                        ? `Leave blank to use "${studyPack?.title || sourceTitle}", or enter a specific subtopic...`
                        : 'e.g. Graph Traversal (BFS & DFS), Thermodynamics Entropy, Macro IS-LM...'
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-teal-600"
                  />
                </div>
              )}

              {/* 3-Tier University Level + Balanced Mix */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  University Difficulty Level
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {LEVEL_OPTIONS.map((lvl) => {
                    const active = mcqLevel === lvl.id;
                    const bankCount = availableBankCounts[lvl.id];
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => setMcqLevel(lvl.id)}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'border-teal-600 bg-white dark:bg-[#111827]'
                            : 'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622] hover:border-teal-500/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {lvl.shortLabel}
                          </span>
                          {mcqSourceMode === 'bank' && (
                            <span className="text-[11px] font-mono text-teal-700 dark:text-teal-400 tabular-nums">
                              {bankCount} Qs
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                          {lvl.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Timer, Question Count, Negative Marking, Shuffle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Question Count (5–50)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={5}
                      max={50}
                      value={mcqCount}
                      onChange={(e) => setMcqCount(Math.max(5, Math.min(50, Number(e.target.value) || 5)))}
                      className="w-20 px-2 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-bold text-slate-900 dark:text-white tabular-nums"
                    />
                    <div className="flex gap-1">
                      {[10, 15, 25].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setMcqCount(preset);
                            setMcqMinutes(preset);
                          }}
                          className="px-2 py-1 rounded-md border border-stone-200 dark:border-slate-700 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-teal-500 cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Countdown Timer (Minutes)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={mcqMinutes}
                      onChange={(e) => setMcqMinutes(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
                      className="w-20 px-2 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-bold text-slate-900 dark:text-white tabular-nums"
                    />
                    <div className="flex gap-1">
                      {[5, 15, 30].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMcqMinutes(m)}
                          className="px-2 py-1 rounded-md border border-stone-200 dark:border-slate-700 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-teal-500 cursor-pointer"
                        >
                          {m}m
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Negative Marking
                  </label>
                  <select
                    value={mcqNegMarking}
                    onChange={(e) => setMcqNegMarking(Number(e.target.value) as 0 | 0.25 | 0.33 | 0.5)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-medium text-slate-900 dark:text-white cursor-pointer"
                  >
                    <option value={0}>No Negative Marking</option>
                    <option value={0.25}>-0.25 per wrong answer</option>
                    <option value={0.33}>-0.33 per wrong answer</option>
                    <option value={0.5}>-0.50 per wrong answer</option>
                  </select>
                </div>

                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] flex flex-col justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Order Mode
                  </span>
                  <button
                    type="button"
                    onClick={() => setMcqShuffle((s) => !s)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      mcqShuffle
                        ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
                        : 'border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {mcqShuffle ? 'Shuffled Order' : 'Original Order'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-stone-200/80 dark:border-slate-800">
                <button
                  type="button"
                  disabled={mcqLoading}
                  onClick={() => void handleStartTimedMcqExam()}
                  className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
                >
                  {mcqLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Preparing Timed Exam Paper...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      <span>Start Timed MCQ Exam ({mcqMinutes} min)</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          )}

          {mcqStage === 'running' && mcqQuestions.length > 0 && (
            <div className="space-y-4">
              {/* Live Exam Top Bar */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 sticky top-3 z-20">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {mcqExamTitle}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Attempted {mcqSummary.answered}/{mcqSummary.total}
                    {mcqNegMarking > 0 ? ` · Negative -${mcqNegMarking}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 tabular-nums">
                  <div
                    className={`px-3 py-1.5 rounded-xl border font-mono text-xs font-bold flex items-center gap-1.5 ${
                      mcqRemainingSec <= 120
                        ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                        : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    <span>{formatClock(mcqRemainingSec)}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setMcqStage('result')}
                    className="px-4 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Finish &amp; Grade Exam
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-8 space-y-4">
                  {(() => {
                    const q = mcqQuestions[Math.min(mcqActiveIdx, mcqQuestions.length - 1)];
                    if (!q) return null;
                    const chosen = mcqAnswers[q.id];
                    const flagged = !!mcqFlags[q.id];
                    return (
                      <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                Q{mcqActiveIdx + 1}/{mcqQuestions.length}
                              </span>
                              {' · '}
                              <span>{q.topic}</span>
                              {' · '}
                              <span className="capitalize">{q.difficulty}</span>
                            </div>
                            <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug whitespace-pre-line">
                              {q.question}
                            </h4>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setMcqFlags((prev) => ({ ...prev, [q.id]: !flagged }))
                            }
                            className={`p-1.5 rounded-lg border cursor-pointer shrink-0 ${
                              flagged
                                ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/60 text-amber-600'
                                : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-400'
                            }`}
                            title="Flag for review"
                          >
                            <Flag className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {q.options.map((opt, oi) => {
                            const selected = chosen === oi;
                            const letter = String.fromCharCode(65 + oi);
                            return (
                              <button
                                key={oi}
                                type="button"
                                onClick={() =>
                                  setMcqAnswers((prev) => ({ ...prev, [q.id]: oi }))
                                }
                                className={`p-3.5 rounded-xl border text-left text-xs sm:text-sm flex items-start gap-2.5 cursor-pointer transition-colors ${
                                  selected
                                    ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-950 dark:text-teal-100'
                                    : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200 hover:border-teal-500'
                                }`}
                              >
                                <span className="w-5 h-5 rounded-md border border-current/25 flex items-center justify-center font-mono text-[11px] font-bold shrink-0 mt-0.5">
                                  {letter}
                                </span>
                                <span className="flex-1 leading-snug">{opt}</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center justify-between pt-2">
                          <button
                            type="button"
                            disabled={mcqActiveIdx === 0}
                            onClick={() => setMcqActiveIdx((i) => Math.max(0, i - 1))}
                            className="px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                            <span>Previous</span>
                          </button>

                          {mcqActiveIdx < mcqQuestions.length - 1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setMcqActiveIdx((i) => Math.min(mcqQuestions.length - 1, i + 1))
                              }
                              className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <span>Next Question</span>
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setMcqStage('result')}
                              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer"
                            >
                              Submit Exam
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* OMR Navigator */}
                <aside className="lg:col-span-4 bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-800 dark:text-slate-200">
                    <span>Exam OMR Sheet</span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {mcqSummary.answered}/{mcqSummary.total}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {mcqQuestions.map((q, idx) => {
                      const answered = mcqAnswers[q.id] !== undefined;
                      const flagged = !!mcqFlags[q.id];
                      const active = idx === mcqActiveIdx;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setMcqActiveIdx(idx)}
                          className={`relative w-8 h-8 rounded-lg border font-mono text-[11px] font-bold cursor-pointer tabular-nums ${
                            answered
                              ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                              : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300'
                          } ${active ? 'ring-2 ring-teal-500' : ''}`}
                        >
                          {idx + 1}
                          {flagged && (
                            <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </aside>
              </div>
            </div>
          )}

          {mcqStage === 'result' && (
            <div className="space-y-5">
              {/* Grade Banner */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-teal-600 text-white flex flex-col items-center justify-center shrink-0 tabular-nums">
                    <span className="text-[10px] font-mono uppercase opacity-80">Grade</span>
                    <span className="text-xl font-extrabold leading-none">
                      {mcqSummary.letterGrade}
                    </span>
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {mcqExamTitle} — Graded Result
                    </h3>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
                      Score: <strong>{mcqSummary.netScore}/{mcqSummary.total}</strong> ({mcqSummary.pct}%)
                      {' · '}Correct: {mcqSummary.correct} · Wrong: {mcqSummary.wrong} · Time: {formatClock(mcqElapsedSec)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMcqAnswers({});
                      setMcqFlags({});
                      setMcqActiveIdx(0);
                      setMcqRemainingSec(mcqMinutes * 60);
                      setMcqElapsedSec(0);
                      setMcqStage('running');
                    }}
                    className="px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retake Exam</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMcqStage('setup')}
                    className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>New Timed Exam</span>
                  </button>
                </div>
              </div>

              {/* Detailed Review List */}
              <div className="space-y-3">
                {mcqQuestions.map((q, idx) => {
                  const chosen = mcqAnswers[q.id];
                  const isCorrect = chosen === q.correctIndex;
                  const correctLetter = String.fromCharCode(65 + q.correctIndex);
                  return (
                    <div
                      key={q.id}
                      className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                          {idx + 1}. {q.question}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                            chosen === undefined
                              ? 'border-stone-200 dark:border-slate-700 text-slate-500'
                              : isCorrect
                              ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-300 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {chosen === undefined ? (
                            'Unanswered'
                          ) : isCorrect ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Correct</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Wrong</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <div>
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            Correct Answer ({correctLetter}):
                          </strong>{' '}
                          {q.options[q.correctIndex]}
                          {chosen !== undefined && chosen !== q.correctIndex && (
                            <span className="ml-2 text-rose-600 dark:text-rose-400">
                              (You picked {String.fromCharCode(65 + chosen)}: {q.options[chosen]})
                            </span>
                          )}
                        </div>
                        {q.explanation && (
                          <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                            {q.explanation}
                          </div>
                        )}
                      </div>

                      {onAskMentorQuestion && (
                        <button
                          type="button"
                          onClick={() =>
                            onAskMentorQuestion(
                              `Explain this MCQ concept deeply with why the correct answer is "${q.options[q.correctIndex]}": ${q.question}`
                            )
                          }
                          className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <Brain className="w-3.5 h-3.5" />
                          <span>Ask AI Mentor to explain this question</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== MODE 2: WRITTEN EXAM & INSTANT AI KHATA GRADING ==================== */}
      {hallMode === 'written' && (
        <>
          {writtenStage === 'setup' && (
            <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  University Written Exam (লিখিত পরীক্ষা) &amp; Instant AI Khata Grading
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Generate a custom university written paper from your notes or any topic prompt. Type answers or upload handwritten notebook photos — AI Professor evaluates every answer immediately with marks, feedback &amp; model answers.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Topic or Syllabus Prompt (optional if notes are loaded)
                </label>
                <input
                  type="text"
                  value={writtenTopicPrompt}
                  onChange={(e) => setWrittenTopicPrompt(e.target.value)}
                  placeholder={
                    effectiveContext
                      ? `Leave blank to use "${studyPack?.title || sourceTitle}", or type any specific chapter/topic...`
                      : 'e.g. Normalization (1NF to BCNF), Laplace Transforms, Macroeconomics Policy...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-teal-600"
                />
              </div>

              {/* 3-Tier University Level + Balanced Mix */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Question Difficulty Level
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {LEVEL_OPTIONS.map((lvl) => {
                    const active = writtenLevel === lvl.id;
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => setWrittenLevel(lvl.id)}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'border-teal-600 bg-white dark:bg-[#111827]'
                            : 'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622] hover:border-teal-500/50'
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {lvl.shortLabel}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                          {lvl.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Question Style
                  </label>
                  <select
                    value={writtenFormatMix}
                    onChange={(e) =>
                      setWrittenFormatMix(e.target.value as 'mixed' | 'short' | 'analytical')
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-medium text-slate-900 dark:text-white cursor-pointer"
                  >
                    <option value="mixed">Mixed (Short + Analytical)</option>
                    <option value="short">Concise Short Answer (3–5 Marks)</option>
                    <option value="analytical">Deep Analytical / Derivation (6–10 Marks)</option>
                  </select>
                </div>

                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Questions (2–10)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={2}
                      max={10}
                      value={writtenCount}
                      onChange={(e) =>
                        setWrittenCount(Math.max(2, Math.min(10, Number(e.target.value) || 2)))
                      }
                      className="w-16 px-2 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-bold text-slate-900 dark:text-white tabular-nums"
                    />
                    {[3, 5, 8].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => {
                          setWrittenCount(cnt);
                          setWrittenMinutes(cnt * 6);
                        }}
                        className="px-2 py-1 rounded-md border border-stone-200 dark:border-slate-700 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-teal-500 cursor-pointer"
                      >
                        {cnt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#111622] space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Exam Timer (Minutes)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={3}
                      max={180}
                      value={writtenMinutes}
                      onChange={(e) =>
                        setWrittenMinutes(Math.max(3, Math.min(180, Number(e.target.value) || 3)))
                      }
                      className="w-16 px-2 py-1 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-xs font-bold text-slate-900 dark:text-white tabular-nums"
                    />
                    {[15, 25, 45].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setWrittenMinutes(m)}
                        className="px-2 py-1 rounded-md border border-stone-200 dark:border-slate-700 text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 hover:border-teal-500 cursor-pointer"
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-stone-200/80 dark:border-slate-800">
                <button
                  type="button"
                  disabled={writtenGenerating}
                  onClick={() => void handleStartWrittenExam()}
                  className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
                >
                  {writtenGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Preparing Written Exam Paper...</span>
                    </>
                  ) : (
                    <>
                      <PenTool className="w-4 h-4" />
                      <span>Start Written Exam ({writtenMinutes} min)</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          )}

          {writtenStage === 'running' && writtenQuestions.length > 0 && (
            <div className="space-y-4">
              {/* Written Exam Sticky Bar */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 sticky top-3 z-20">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {writtenTitle} — Written Khata
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Attempted {writtenAttemptedCount}/{writtenQuestions.length} · Total Marks:{' '}
                    {writtenTotalMaxMarks}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 tabular-nums">
                  <div
                    className={`px-3 py-1.5 rounded-xl border font-mono text-xs font-bold flex items-center gap-1.5 ${
                      writtenRemainingSec <= 120
                        ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                        : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    <span>{formatClock(writtenRemainingSec)}</span>
                  </div>

                  <button
                    type="button"
                    disabled={writtenGrading}
                    onClick={() => void handleSubmitWrittenForGrading()}
                    className="px-4 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {writtenGrading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>AI Professor Grading Khata...</span>
                      </>
                    ) : (
                      <>
                        <Award className="w-3.5 h-3.5" />
                        <span>Submit Khata for AI Grading</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Question Strip */}
              <div className="flex flex-wrap items-center gap-1.5">
                {writtenQuestions.map((q, idx) => {
                  const hasWork =
                    (writtenAnswers[q.id] || '').trim().length > 0 || Boolean(writtenPhotos[q.id]);
                  const active = idx === writtenActiveIdx;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setWrittenActiveIdx(idx)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer tabular-nums ${
                        active
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : hasWork
                          ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : 'border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      Q{idx + 1} · {q.marks}m
                    </button>
                  );
                })}
              </div>

              {/* Active Written Question Card */}
              {(() => {
                const q =
                  writtenQuestions[Math.min(writtenActiveIdx, writtenQuestions.length - 1)];
                if (!q) return null;
                const answerText = writtenAnswers[q.id] || '';
                const wordCount = answerText.trim()
                  ? answerText.trim().split(/\s+/).length
                  : 0;
                const attachedPhoto = writtenPhotos[q.id];
                const showHint = !!writtenHintsShown[q.id];

                return (
                  <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 flex-1">
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            Question {writtenActiveIdx + 1} of {writtenQuestions.length}
                          </span>
                          {' · '}
                          <span className="font-semibold text-teal-700 dark:text-teal-400">
                            {q.marks} Marks
                          </span>
                          {' · '}
                          <span className="capitalize">{q.format}</span>
                          {' · '}
                          <span>{q.topic}</span>
                        </div>
                        <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug whitespace-pre-line">
                          {q.question}
                        </h4>
                      </div>

                      {q.hint && (
                        <button
                          type="button"
                          onClick={() =>
                            setWrittenHintsShown((prev) => ({ ...prev, [q.id]: !showHint }))
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-amber-500 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                          <span>{showHint ? 'Hide Clue' : 'Structure Clue'}</span>
                        </button>
                      )}
                    </div>

                    {showHint && q.hint && (
                      <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                        <Lightbulb className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>{q.hint}</span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>Write your answer below or attach a handwritten khata photo</span>
                        <span className="font-mono">{wordCount} words</span>
                      </div>
                      <textarea
                        rows={8}
                        value={answerText}
                        onChange={(e) =>
                          setWrittenAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Write your clear, structured university answer (definitions, steps, equations, and example)..."
                        className="w-full p-3.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:border-teal-600"
                      />
                    </div>

                    {/* Optional Handwritten Khata Photo Attachment */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            photoTargetModeRef.current = 'written';
                            photoTargetQIdRef.current = q.id;
                            photoInputRef.current?.click();
                          }}
                          className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Camera className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          <span>{attachedPhoto ? 'Replace Khata Photo' : 'Attach Handwritten Photo'}</span>
                        </button>

                        {attachedPhoto && (
                          <div className="flex items-center gap-2">
                            <img
                              src={attachedPhoto}
                              alt="Handwritten answer"
                              className="w-10 h-10 rounded-lg object-cover border border-stone-300 dark:border-slate-700"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setWrittenPhotos((prev) => {
                                  const next = { ...prev };
                                  delete next[q.id];
                                  return next;
                                })
                              }
                              className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer"
                              title="Remove photo"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={writtenActiveIdx === 0}
                          onClick={() => setWrittenActiveIdx((i) => Math.max(0, i - 1))}
                          className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Prev
                        </button>
                        {writtenActiveIdx < writtenQuestions.length - 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setWrittenActiveIdx((i) =>
                                Math.min(writtenQuestions.length - 1, i + 1)
                              )
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer"
                          >
                            Next Question
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={writtenGrading}
                            onClick={() => void handleSubmitWrittenForGrading()}
                            className="px-4 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold cursor-pointer"
                          >
                            {writtenGrading ? 'Grading...' : 'Submit Khata'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {writtenStage === 'graded' && writtenResult && (
            <div className="space-y-5">
              {/* Professor Script Evaluation Header */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-teal-600 text-white flex flex-col items-center justify-center shrink-0 tabular-nums">
                      <span className="text-[10px] font-mono uppercase opacity-85">Grade</span>
                      <span className="text-2xl font-extrabold leading-none">
                        {writtenResult.letterGrade}
                      </span>
                    </div>
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                        AI Khata Evaluation Complete
                      </div>
                      <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                        {writtenTitle}
                      </h3>
                      <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                        Total Score:{' '}
                        <strong>
                          {writtenResult.totalAwarded} / {writtenResult.totalMax}
                        </strong>{' '}
                        ({writtenResult.percentage}%) · Time: {formatClock(writtenElapsedSec)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={exportWrittenResultToDoc}
                      className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5 text-sky-500" />
                      <span>Graded Khata .DOC</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setWrittenAnswers({});
                        setWrittenPhotos({});
                        setWrittenResult(null);
                        setWrittenActiveIdx(0);
                        setWrittenRemainingSec(writtenMinutes * 60);
                        setWrittenElapsedSec(0);
                        setWrittenStage('running');
                      }}
                      className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retake Paper</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setWrittenStage('setup')}
                      className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>New Written Exam</span>
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong className="text-slate-900 dark:text-white">Examiner Summary: </strong>
                  {writtenResult.overallVerdict}
                </div>
              </div>

              {/* Per-Question Khata Markup */}
              <div className="space-y-4">
                {writtenQuestions.map((q, idx) => {
                  const grade = writtenResult.grades.find((g) => g.questionId === q.id);
                  if (!grade) return null;
                  const showModel = !!expandedModelAnswers[q.id];
                  const studentAns = (writtenAnswers[q.id] || '').trim();
                  const photo = writtenPhotos[q.id];
                  const verdictColor =
                    grade.verdict === 'Full Credit'
                      ? 'text-emerald-700 dark:text-emerald-300 border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50'
                      : grade.verdict === 'Strong Answer'
                      ? 'text-sky-700 dark:text-sky-300 border-sky-300 bg-sky-50 dark:bg-sky-950/50'
                      : grade.verdict === 'Partial Credit'
                      ? 'text-amber-700 dark:text-amber-300 border-amber-300 bg-amber-50 dark:bg-amber-950/50'
                      : 'text-rose-700 dark:text-rose-300 border-rose-300 bg-rose-50 dark:bg-rose-950/50';

                  return (
                    <div
                      key={q.id}
                      className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 flex-1 min-w-[220px]">
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            Q{idx + 1} · {q.topic} · <span className="capitalize">{q.format}</span>
                          </div>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                            {q.question}
                          </h4>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span
                            className={`px-3 py-1 rounded-lg border text-xs font-bold ${verdictColor}`}
                          >
                            {grade.marksAwarded} / {grade.maxMarks} · {grade.verdict}
                          </span>
                        </div>
                      </div>

                      {(studentAns || photo) && (
                        <div className="p-3 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-2">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                            Your Submitted Answer
                          </div>
                          {studentAns && <p className="whitespace-pre-line">{studentAns}</p>}
                          {photo && (
                            <img
                              src={photo}
                              alt={`Handwritten answer Q${idx + 1}`}
                              className="max-h-44 rounded-lg border border-stone-200 dark:border-slate-700 object-contain"
                            />
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        {grade.strengths.length > 0 && (
                          <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900 space-y-1">
                            <div className="font-bold text-emerald-800 dark:text-emerald-300">
                              Strengths
                            </div>
                            <ul className="space-y-1 text-emerald-950 dark:text-emerald-100">
                              {grade.strengths.map((s, si) => (
                                <li key={si}>• {s}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {grade.deductions.length > 0 && (
                          <div className="p-3 rounded-xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-900 space-y-1">
                            <div className="font-bold text-rose-800 dark:text-rose-300">
                              Deductions / Missing Points
                            </div>
                            <ul className="space-y-1 text-rose-950 dark:text-rose-100">
                              {grade.deductions.map((d, di) => (
                                <li key={di}>• {d}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1">
                        <div>
                          <strong className="text-slate-900 dark:text-white">
                            Examiner Remark:{' '}
                          </strong>
                          {grade.examinerRemark}
                        </div>
                        <div className="text-teal-700 dark:text-teal-400">
                          <strong>How to Score 100%: </strong>
                          {grade.improvementTip}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedModelAnswers((prev) => ({
                              ...prev,
                              [q.id]: !showModel,
                            }))
                          }
                          className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                        >
                          {showModel ? 'Hide A+ Model Answer' : 'View A+ Model Answer'}
                        </button>

                        {onAskMentorQuestion && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskMentorQuestion(
                                `Coach me on how to write a full-marks university answer for: "${q.question}"`
                              )
                            }
                            className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-teal-600 flex items-center gap-1 cursor-pointer"
                          >
                            <Brain className="w-3.5 h-3.5" />
                            <span>Ask AI Mentor</span>
                          </button>
                        )}
                      </div>

                      {showModel && (
                        <div className="p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-teal-500/30 text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                          <div className="font-bold text-teal-700 dark:text-teal-400 mb-1">
                            Reference A+ Model Answer
                          </div>
                          {grade.modelAnswer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== MODE 3: VIVA BOARD (মৌখিক পরীক্ষা) ==================== */}
      {hallMode === 'viva' && (
        <>
          {vivaStage === 'setup' && (
            <section className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  University Viva Board Simulator (মৌখিক পরীক্ষা ও AI খাতা মূল্যায়ন)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Face an AI Viva Examiner just like your semester viva board. Speak via mic, type your defense, or attach a diagram sketch — AI grades every answer with Clarity &amp; Depth scores plus follow-up counter-questions.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Viva Topic Focus (optional if a 1-2 Course Topic or Note is active)
                </label>
                <input
                  type="text"
                  value={vivaTopicPrompt}
                  onChange={(e) => setVivaTopicPrompt(e.target.value)}
                  placeholder={
                    effectiveContext
                      ? `Leave blank to examine "${studyPack?.title || sourceTitle}", or type a specific viva focus...`
                      : 'e.g. Polymorphism & Dynamic Dispatch, BST Deletion Cases, Eigenvalues...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-teal-600"
                />
              </div>

              {/* Viva Board Format */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Viva Board Style
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {[
                    {
                      id: 'theory' as VivaRoundType,
                      title: 'Theory Oral Viva',
                      desc: 'Core definitions, why/how reasoning & conceptual differences (3–5 Marks each)',
                    },
                    {
                      id: 'lab_practical' as VivaRoundType,
                      title: 'Lab & Practical Defense',
                      desc: 'Code/circuit tracing, debugging decisions & edge cases (3–5 Marks each)',
                    },
                    {
                      id: 'rapid_fire' as VivaRoundType,
                      title: 'Rapid-Fire Viva Board',
                      desc: 'Crisp 1–2 sentence instant defense questions (2 Marks each)',
                    },
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setVivaType(mode.id)}
                      className={`p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
                        vivaType === mode.id
                          ? 'border-teal-600 bg-white dark:bg-[#111827]'
                          : 'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622] hover:border-teal-500/50'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {mode.title}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                        {mode.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Difficulty + Count */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Examiner Strictness &amp; Difficulty
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {LEVEL_OPTIONS.map((lvl) => {
                    const active = vivaLevel === lvl.id;
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => setVivaLevel(lvl.id)}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'border-teal-600 bg-white dark:bg-[#111827]'
                            : 'border-stone-200 dark:border-slate-800 bg-white/60 dark:bg-[#111622] hover:border-teal-500/50'
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {lvl.shortLabel}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                          {lvl.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-stone-200/80 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Viva Questions:
                  </span>
                  {[3, 5, 8].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setVivaCount(cnt)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold cursor-pointer ${
                        vivaCount === cnt
                          ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200'
                          : 'border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {cnt} Qs
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={vivaGenerating}
                  onClick={() => void handleStartVivaBoard()}
                  className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-sm"
                >
                  {vivaGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Preparing Viva Board...</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      <span>Enter Viva Board ({vivaCount} Questions)</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          )}

          {vivaStage === 'running' && vivaQuestions.length > 0 && (
            <div className="space-y-4">
              {/* Sticky Viva Bar */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 sticky top-3 z-20">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {vivaTitle} — Live Viva Board
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Answered {vivaAttemptedCount}/{vivaQuestions.length} · Total Marks: {vivaTotalMaxMarks}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 tabular-nums">
                  <div className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200 font-mono text-xs font-bold flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    <span>{formatClock(vivaElapsedSec)}</span>
                  </div>

                  <button
                    type="button"
                    disabled={vivaGrading}
                    onClick={() => void handleSubmitVivaForGrading()}
                    className="px-4 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {vivaGrading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>AI Examiner Grading Viva...</span>
                      </>
                    ) : (
                      <>
                        <Award className="w-3.5 h-3.5" />
                        <span>Submit Viva for AI Grading</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Question Strip */}
              <div className="flex flex-wrap items-center gap-1.5">
                {vivaQuestions.map((q, idx) => {
                  const hasWork =
                    (vivaAnswers[q.id] || '').trim().length > 0 || Boolean(vivaPhotos[q.id]);
                  const active = idx === vivaActiveIdx;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setVivaActiveIdx(idx)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer tabular-nums ${
                        active
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : hasWork
                          ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : 'border-stone-200 dark:border-slate-700 bg-[#faf9f5] dark:bg-[#0f1520] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      V{idx + 1} · {q.marks}m
                    </button>
                  );
                })}
              </div>

              {/* Active Viva Question Card */}
              {(() => {
                const q = vivaQuestions[Math.min(vivaActiveIdx, vivaQuestions.length - 1)];
                if (!q) return null;
                const answerText = vivaAnswers[q.id] || '';
                const wordCount = answerText.trim() ? answerText.trim().split(/\s+/).length : 0;
                const attachedPhoto = vivaPhotos[q.id];
                const showHint = !!vivaHintsShown[q.id];
                const isSpeaking = vivaSpeakingQId === q.id;
                const isListening = vivaListeningQId === q.id;

                return (
                  <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 flex-1">
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            Viva Question {vivaActiveIdx + 1} of {vivaQuestions.length}
                          </span>
                          {' · '}
                          <span className="font-semibold text-teal-700 dark:text-teal-400">
                            {q.marks} Marks
                          </span>
                          {' · '}
                          <span>{q.topic}</span>
                        </div>
                        <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug whitespace-pre-line">
                          &ldquo;{q.question}&rdquo;
                        </h4>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSpeakVivaQuestion(q)}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                            isSpeaking
                              ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                              : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-200 hover:border-teal-500'
                          }`}
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>{isSpeaking ? 'Stop Audio' : 'Listen'}</span>
                        </button>

                        {q.hint && (
                          <button
                            type="button"
                            onClick={() =>
                              setVivaHintsShown((prev) => ({ ...prev, [q.id]: !showHint }))
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-amber-500 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <HelpCircle className="w-3.5 h-3.5" />
                            <span>{showHint ? 'Hide Hint' : 'Examiner Hint'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {showHint && q.hint && (
                      <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                        <Lightbulb className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>{q.hint}</span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>Speak via microphone or type your direct viva response below</span>
                        <span className="font-mono">{wordCount} words</span>
                      </div>
                      <textarea
                        rows={6}
                        value={answerText}
                        onChange={(e) =>
                          setVivaAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Speak or type as you would answer your viva examiner face-to-face: direct definition -> why/how it works -> brief example..."
                        className="w-full p-3.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-xs sm:text-sm text-slate-900 dark:text-white leading-relaxed focus:outline-none focus:border-teal-600"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleVivaMic(q.id)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                            isListening
                              ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                              : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-200 hover:border-teal-500'
                          }`}
                        >
                          {isListening ? (
                            <>
                              <MicOff className="w-3.5 h-3.5" />
                              <span>Stop Voice Input</span>
                            </>
                          ) : (
                            <>
                              <Mic className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                              <span>Speak Answer (Mic)</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            photoTargetModeRef.current = 'viva';
                            photoTargetQIdRef.current = q.id;
                            photoInputRef.current?.click();
                          }}
                          className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Camera className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          <span>{attachedPhoto ? 'Replace Diagram' : 'Attach Diagram / Sketch'}</span>
                        </button>

                        {attachedPhoto && (
                          <div className="flex items-center gap-2">
                            <img
                              src={attachedPhoto}
                              alt="Viva sketch"
                              className="w-10 h-10 rounded-lg object-cover border border-stone-300 dark:border-slate-700"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setVivaPhotos((prev) => {
                                  const next = { ...prev };
                                  delete next[q.id];
                                  return next;
                                })
                              }
                              className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer"
                              title="Remove diagram"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={vivaActiveIdx === 0}
                          onClick={() => setVivaActiveIdx((i) => Math.max(0, i - 1))}
                          className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] disabled:opacity-40 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Prev
                        </button>
                        {vivaActiveIdx < vivaQuestions.length - 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setVivaActiveIdx((i) => Math.min(vivaQuestions.length - 1, i + 1))
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer"
                          >
                            Next Viva Question
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={vivaGrading}
                            onClick={() => void handleSubmitVivaForGrading()}
                            className="px-4 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-55 text-white text-xs font-semibold cursor-pointer"
                          >
                            {vivaGrading ? 'Grading Viva...' : 'Finish & Grade Viva'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {vivaStage === 'graded' && vivaResult && (
            <div className="space-y-5">
              {/* Viva Khata Grade Banner */}
              <div className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-teal-600 text-white flex flex-col items-center justify-center shrink-0 tabular-nums">
                      <span className="text-[10px] font-mono uppercase opacity-85">Viva</span>
                      <span className="text-2xl font-extrabold leading-none">
                        {vivaResult.letterGrade}
                      </span>
                    </div>
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                        AI Viva Khata Evaluation Complete
                      </div>
                      <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                        {vivaTitle}
                      </h3>
                      <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                        Viva Marks:{' '}
                        <strong>
                          {vivaResult.totalAwarded} / {vivaResult.totalMax}
                        </strong>{' '}
                        ({vivaResult.percentage}%) · Duration: {formatClock(vivaElapsedSec)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={exportVivaResultToDoc}
                      className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5 text-sky-500" />
                      <span>Viva Report .DOC</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setVivaAnswers({});
                        setVivaPhotos({});
                        setVivaResult(null);
                        setVivaActiveIdx(0);
                        setVivaElapsedSec(0);
                        setVivaStage('running');
                      }}
                      className="px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-[#111622] hover:border-teal-500 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retake Viva</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setVivaStage('setup')}
                      className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>New Viva Board</span>
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <strong className="text-slate-900 dark:text-white">Board Overall Remark: </strong>
                  {vivaResult.overallBoardRemark}
                </div>
              </div>

              {/* Per-Question Viva Khata Breakdown */}
              <div className="space-y-4">
                {vivaQuestions.map((q, idx) => {
                  const grade = vivaResult.grades.find((g) => g.questionId === q.id);
                  if (!grade) return null;
                  const showModel = !!expandedVivaModels[q.id];
                  const studentAns = (vivaAnswers[q.id] || '').trim();
                  const photo = vivaPhotos[q.id];
                  const verdictBadge =
                    grade.verdict === 'Distinction'
                      ? 'text-emerald-700 dark:text-emerald-300 border-emerald-300 bg-emerald-50 dark:bg-emerald-950/50'
                      : grade.verdict === 'Confident'
                      ? 'text-sky-700 dark:text-sky-300 border-sky-300 bg-sky-50 dark:bg-sky-950/50'
                      : grade.verdict === 'Partial'
                      ? 'text-amber-700 dark:text-amber-300 border-amber-300 bg-amber-50 dark:bg-amber-950/50'
                      : 'text-rose-700 dark:text-rose-300 border-rose-300 bg-rose-50 dark:bg-rose-950/50';

                  return (
                    <div
                      key={q.id}
                      className="bg-[#faf9f5] dark:bg-[#0f1520] border border-stone-200 dark:border-slate-800 rounded-2xl p-5 space-y-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 flex-1 min-w-[220px]">
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            Viva {idx + 1} · {q.topic}
                          </div>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                            {q.question}
                          </h4>
                        </div>

                        <span
                          className={`px-3 py-1 rounded-lg border text-xs font-bold shrink-0 tabular-nums ${verdictBadge}`}
                        >
                          {grade.marksAwarded} / {grade.maxMarks} · {grade.verdict}
                        </span>
                      </div>

                      {/* Clarity & Depth Meters */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div className="p-2.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                            <span>Spoken Clarity &amp; Structure</span>
                            <span className="font-mono text-teal-700 dark:text-teal-400">
                              {grade.clarityScore}/10
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-teal-600 rounded-full"
                              style={{ width: `${Math.min(100, grade.clarityScore * 10)}%` }}
                            />
                          </div>
                        </div>

                        <div className="p-2.5 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                            <span>Technical Depth &amp; Precision</span>
                            <span className="font-mono text-sky-700 dark:text-sky-400">
                              {grade.depthScore}/10
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-sky-600 rounded-full"
                              style={{ width: `${Math.min(100, grade.depthScore * 10)}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {(studentAns || photo) && (
                        <div className="p-3 rounded-xl bg-white dark:bg-[#111622] border border-stone-200/80 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-2">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                            Your Viva Defense
                          </div>
                          {studentAns && <p className="whitespace-pre-line">{studentAns}</p>}
                          {photo && (
                            <img
                              src={photo}
                              alt={`Viva diagram ${idx + 1}`}
                              className="max-h-40 rounded-lg border border-stone-200 dark:border-slate-700 object-contain"
                            />
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        {grade.whatWorked.length > 0 && (
                          <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900 space-y-1">
                            <div className="font-bold text-emerald-800 dark:text-emerald-300">
                              What Worked Well
                            </div>
                            <ul className="space-y-1 text-emerald-950 dark:text-emerald-100">
                              {grade.whatWorked.map((s, si) => (
                                <li key={si}>• {s}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {grade.missingPoints.length > 0 && (
                          <div className="p-3 rounded-xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-900 space-y-1">
                            <div className="font-bold text-rose-800 dark:text-rose-300">
                              Missed Key Concepts
                            </div>
                            <ul className="space-y-1 text-rose-950 dark:text-rose-100">
                              {grade.missingPoints.map((d, di) => (
                                <li key={di}>• {d}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>

                      <div className="text-xs text-slate-700 dark:text-slate-300">
                        <strong className="text-slate-900 dark:text-white">Examiner Feedback: </strong>
                        {grade.examinerFeedback}
                      </div>

                      <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/60 text-xs space-y-1.5">
                        <div className="font-bold text-amber-900 dark:text-amber-300">
                          Examiner Counter-Question to Prepare Next:
                        </div>
                        <p className="text-amber-950 dark:text-amber-100">{grade.nextCounterQuestion}</p>
                        {onAskMentorQuestion && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskMentorQuestion(
                                `Prepare me for this follow-up Viva counter-question on "${q.topic}": "${grade.nextCounterQuestion}"`
                              )
                            }
                            className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline flex items-center gap-1 cursor-pointer pt-0.5"
                          >
                            <Brain className="w-3.5 h-3.5" />
                            <span>Practice Counter-Question with AI Mentor</span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedVivaModels((prev) => ({
                              ...prev,
                              [q.id]: !showModel,
                            }))
                          }
                          className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                        >
                          {showModel ? 'Hide Ideal Spoken Answer' : 'View Ideal Spoken Viva Answer'}
                        </button>
                      </div>

                      {showModel && (
                        <div className="p-3.5 rounded-xl bg-white dark:bg-[#111622] border border-teal-500/30 text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                          <div className="font-bold text-teal-700 dark:text-teal-400 mb-1">
                            Model Spoken Viva Answer
                          </div>
                          {grade.idealVivaAnswer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
